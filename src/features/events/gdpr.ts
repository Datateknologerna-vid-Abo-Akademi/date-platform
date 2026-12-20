import { and, eq, inArray, or, sql } from "drizzle-orm";
import {
  chunkGdprValues,
  type GdprErasureContext,
  type GdprExportContext,
} from "@/platform/gdpr/types";
import {
  buildOutboxInsertStmt,
  deleteOutboxEntry,
  dispatchOutboxEntriesFastPath,
  type PreparedOutboxEntry,
  prepareOutboxEntry,
} from "@/platform/jobs/outbox";
import { eventAttendees, events } from "./schema";
import { syncEventRoomWithD1 } from "./services/reconciliation";

export interface GdprEventRegistrationRow {
  id: string;
  eventId: string;
  email: string;
  firstName: string;
  lastName: string;
  attendeeNr: number;
  preferencesJson: string;
  createdAt: Date;
}

export interface GdprAuthoredEventRow {
  id: string;
  slug: string;
  titleSv: string;
  eventDateStart: Date;
}

export interface EventGdprExportData {
  eventRegistrations: GdprEventRegistrationRow[];
  authoredEvents: GdprAuthoredEventRow[];
}

export async function exportEventGdprData(ctx: GdprExportContext): Promise<EventGdprExportData> {
  const { db, subject } = ctx;
  const { normalizedEmail, userIds } = subject;
  const userIdChunks = chunkGdprValues(userIds, 50);

  const loadRegistrations = async (): Promise<GdprEventRegistrationRow[]> => {
    const selectFields = {
      id: eventAttendees.id,
      eventId: eventAttendees.eventId,
      email: eventAttendees.email,
      firstName: eventAttendees.firstName,
      lastName: eventAttendees.lastName,
      attendeeNr: eventAttendees.attendeeNr,
      preferencesJson: eventAttendees.preferencesJson,
      createdAt: eventAttendees.createdAt,
    };

    if (userIdChunks.length === 0) {
      return db
        .select(selectFields)
        .from(eventAttendees)
        .where(sql`LOWER(${eventAttendees.email}) = ${normalizedEmail}`);
    }

    if (userIdChunks.length === 1 && userIdChunks[0]) {
      return db
        .select(selectFields)
        .from(eventAttendees)
        .where(
          or(
            inArray(eventAttendees.userId, userIdChunks[0]),
            sql`LOWER(${eventAttendees.email}) = ${normalizedEmail}`,
          ),
        );
    }

    const [byEmail, ...byUserChunks] = await Promise.all([
      db
        .select(selectFields)
        .from(eventAttendees)
        .where(sql`LOWER(${eventAttendees.email}) = ${normalizedEmail}`),
      ...userIdChunks.map((chunk) =>
        db.select(selectFields).from(eventAttendees).where(inArray(eventAttendees.userId, chunk)),
      ),
    ]);
    const merged = new Map<string, GdprEventRegistrationRow>();
    for (const row of [...byEmail, ...byUserChunks.flat()]) {
      merged.set(row.id, row);
    }
    return Array.from(merged.values());
  };

  const loadAuthoredEvents = async (): Promise<GdprAuthoredEventRow[]> => {
    if (userIdChunks.length === 0) return [];
    const results = await Promise.all(
      userIdChunks.map((chunk) =>
        db
          .select({
            id: events.id,
            slug: events.slug,
            titleSv: events.titleSv,
            eventDateStart: events.eventDateStart,
          })
          .from(events)
          .where(inArray(events.authorId, chunk)),
      ),
    );
    return results.flat();
  };

  const [eventRegistrations, authoredEvents] = await Promise.all([
    loadRegistrations(),
    loadAuthoredEvents(),
  ]);

  return { eventRegistrations, authoredEvents };
}

export async function anonymizeEventGdprData(
  ctx: GdprErasureContext,
): Promise<{ affectedCount: number }> {
  const { env, db, normalizedEmail, userIds, dryRun, now, anonymizedEmail } = ctx;
  const userIdChunks = chunkGdprValues(userIds, 50);

  let eventRegistrations: Array<{ id: string; eventId: string }>;
  if (userIdChunks.length === 0) {
    eventRegistrations = await db
      .select({ id: eventAttendees.id, eventId: eventAttendees.eventId })
      .from(eventAttendees)
      .where(sql`LOWER(${eventAttendees.email}) = ${normalizedEmail}`);
  } else if (userIdChunks.length === 1 && userIdChunks[0]) {
    eventRegistrations = await db
      .select({ id: eventAttendees.id, eventId: eventAttendees.eventId })
      .from(eventAttendees)
      .where(
        or(
          inArray(eventAttendees.userId, userIdChunks[0]),
          sql`LOWER(${eventAttendees.email}) = ${normalizedEmail}`,
        ),
      );
  } else {
    const [byEmail, ...byUserChunks] = await Promise.all([
      db
        .select({ id: eventAttendees.id, eventId: eventAttendees.eventId })
        .from(eventAttendees)
        .where(sql`LOWER(${eventAttendees.email}) = ${normalizedEmail}`),
      ...userIdChunks.map((chunk) =>
        db
          .select({ id: eventAttendees.id, eventId: eventAttendees.eventId })
          .from(eventAttendees)
          .where(inArray(eventAttendees.userId, chunk)),
      ),
    ]);
    const merged = new Map<string, { id: string; eventId: string }>();
    for (const row of [...byEmail, ...byUserChunks.flat()]) {
      merged.set(row.id, row);
    }
    eventRegistrations = Array.from(merged.values());
  }

  if (dryRun) {
    return { affectedCount: eventRegistrations.length };
  }

  const sortedEventRegistrations = [...eventRegistrations].sort((a, b) =>
    a.eventId.localeCompare(b.eventId),
  );
  const reconcileEntriesByEventId = new Map<string, PreparedOutboxEntry[]>();

  for (let i = 0; i < sortedEventRegistrations.length; i += 25) {
    const chunk = sortedEventRegistrations.slice(i, i + 25);
    const stmts = chunk.map((reg) =>
      db
        .update(eventAttendees)
        .set({
          userId: null,
          email: anonymizedEmail(reg.id),
          firstName: "Anonym",
          lastName: "",
          anonymous: true,
          idempotencyKeyHash: null,
          preferencesJson: "{}",
          updatedAt: now,
        })
        .where(and(eq(eventAttendees.id, reg.id), eq(eventAttendees.eventId, reg.eventId))),
    );
    const chunkEventIds = Array.from(new Set(chunk.map((reg) => reg.eventId)));
    const chunkReconcileEntries = chunkEventIds.map((storageEventId) =>
      prepareOutboxEntry(
        {
          type: "event.reconcile_room",
          storageEventId,
        },
        { now },
      ),
    );
    const chunkReconcileStmts = chunkReconcileEntries.map((entry) =>
      buildOutboxInsertStmt(db, entry),
    );
    const batchStmts = [...stmts, ...chunkReconcileStmts];
    if (batchStmts[0]) {
      await db.batch([batchStmts[0], ...batchStmts.slice(1)]);
    }
    for (const entry of chunkReconcileEntries) {
      if (entry.job.type !== "event.reconcile_room") continue;
      const existing = reconcileEntriesByEventId.get(entry.job.storageEventId) ?? [];
      existing.push(entry);
      reconcileEntriesByEventId.set(entry.job.storageEventId, existing);
    }
  }

  // Immediately reconcile affected EventRegistrationRoom Durable Objects so erased
  // emails are removed from DO SQLite `claimed_emails`; any failed reconcile stays
  // durable in `job_outbox` for automatic queue/cron recovery.
  for (const [storageEventId, entries] of reconcileEntriesByEventId) {
    const synced = await syncEventRoomWithD1(env, storageEventId, {
      scheduleFallbackOnError: false,
      notifyInvalidate: true,
    });
    if (synced) {
      for (const entry of entries) {
        await deleteOutboxEntry(env, entry.id).catch(() => undefined);
      }
    } else {
      const [primaryEntry, ...duplicateEntries] = entries;
      if (primaryEntry) {
        await dispatchOutboxEntriesFastPath(env, [primaryEntry], { now });
      }
      for (const duplicate of duplicateEntries) {
        await deleteOutboxEntry(env, duplicate.id).catch(() => undefined);
      }
    }
  }

  return { affectedCount: eventRegistrations.length };
}
