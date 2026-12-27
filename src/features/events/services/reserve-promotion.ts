import { resolveAssociationConfig } from "@associations/index";
import type { SupportedLocale } from "@associations/schema";
import { eq, inArray } from "drizzle-orm";
import { createDb } from "@/platform/database";
import { getValidAccountEmail } from "@/platform/email/placeholder";
import type { PlatformEnv } from "@/platform/env";
import { pickLocalizedText } from "@/platform/i18n";
import {
  dispatchOutboxEntriesFastPath,
  insertOutboxEntryStandalone,
  type PreparedOutboxEntry,
  prepareOutboxEntry,
} from "@/platform/jobs/outbox";
import { scrubPiiFromAlertText } from "@/platform/observability/alerts";
import { resolveTrustedSiteOrigin } from "@/platform/security/origin";
import { events } from "../schema";
import { getRegistrationCancelDeadline, isEventPublished } from "../validation";
import { buildEventReservePromotedEmail } from "./reserve-promotion-email";
import { EVENT_IN_CHUNK_SIZE } from "./shared";

export interface ReserveWaitlistSnapshotEvent {
  id: string;
  slug: string;
  titleSv: string;
  titleEn: string | null;
  titleFi: string | null;
  eventDateStart: Date;
  eventDateEnd: Date;
  signUpMaxParticipants: number;
  signUpCancelling: boolean;
  signUpCancellingDeadline: Date | null;
  signUpDeadline: Date | null;
}

export interface ReserveWaitlistSnapshot {
  storageEvent: ReserveWaitlistSnapshotEvent;
  reserveIds: Set<string>;
}

interface RawPromotedRow {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  original_event_id: string | null;
}

export function buildReservePromotionOutboxId(storageEventId: string, attendeeId: string): string {
  return `event-reserve-promoted:${storageEventId}:${attendeeId}`;
}

export async function captureReserveWaitlistSnapshotForEvent(
  env: PlatformEnv,
  eventId: string,
  now = new Date(),
): Promise<ReserveWaitlistSnapshot | null> {
  const db = createDb(env.DB);
  const event = await db.query.events.findFirst({
    where: eq(events.id, eventId),
    columns: { id: true, parentEventId: true },
  });
  if (!event) return null;
  return captureReserveWaitlistSnapshot(env, event.parentEventId ?? event.id, now);
}

/**
 * Captures the attendee IDs currently sitting on the reserve list (position >=
 * `signUpMaxParticipants`) for a published, active parent/standalone event
 * BEFORE one or more attendees are removed.
 */
export async function captureReserveWaitlistSnapshot(
  env: PlatformEnv,
  storageEventId: string,
  now = new Date(),
): Promise<ReserveWaitlistSnapshot | null> {
  const db = createDb(env.DB);
  const storageEvent = await db.query.events.findFirst({
    where: eq(events.id, storageEventId),
    columns: {
      id: true,
      slug: true,
      parentEventId: true,
      titleSv: true,
      titleEn: true,
      titleFi: true,
      eventDateStart: true,
      eventDateEnd: true,
      signUpMaxParticipants: true,
      signUpCancelling: true,
      signUpCancellingDeadline: true,
      signUpDeadline: true,
      publishedAt: true,
    },
  });

  if (
    !storageEvent ||
    storageEvent.parentEventId !== null ||
    storageEvent.signUpMaxParticipants <= 0 ||
    !isEventPublished(storageEvent, now) ||
    storageEvent.eventDateEnd.getTime() <= now.getTime()
  ) {
    return null;
  }

  const reserveQuery = await env.DB.prepare(
    `SELECT id
     FROM event_attendees
     WHERE event_id = ?
     ORDER BY attendee_nr ASC, created_at ASC
     LIMIT -1 OFFSET ?`,
  )
    .bind(storageEvent.id, storageEvent.signUpMaxParticipants)
    .all<{ id: string }>();

  const reserveIds = new Set((reserveQuery.results ?? []).map((row) => row.id));
  if (reserveIds.size === 0) {
    return null;
  }

  return {
    storageEvent: {
      id: storageEvent.id,
      slug: storageEvent.slug,
      titleSv: storageEvent.titleSv,
      titleEn: storageEvent.titleEn,
      titleFi: storageEvent.titleFi,
      eventDateStart: storageEvent.eventDateStart,
      eventDateEnd: storageEvent.eventDateEnd,
      signUpMaxParticipants: storageEvent.signUpMaxParticipants,
      signUpCancelling: storageEvent.signUpCancelling,
      signUpCancellingDeadline: storageEvent.signUpCancellingDeadline,
      signUpDeadline: storageEvent.signUpDeadline,
    },
    reserveIds,
  };
}

/**
 * Compares the current confirmed attendee slots against a pre-removal reserve
 * snapshot and enqueues one deduplicated notification email per attendee who
 * moved from the reserve list into confirmed capacity.
 *
 * Uses deterministic `job_outbox` IDs (`event-reserve-promoted:<eventId>:<attendeeId>`)
 * so concurrent cancellations or repeated removals never emit duplicate emails.
 */
export async function notifyPromotedReserveAttendees(
  env: PlatformEnv,
  snapshot: ReserveWaitlistSnapshot | null,
  options?: { now?: Date; locale?: SupportedLocale },
): Promise<{ promotedAttendeeIds: string[]; queuedCount: number }> {
  if (!snapshot || snapshot.reserveIds.size === 0) {
    return { promotedAttendeeIds: [], queuedCount: 0 };
  }

  const now = options?.now ?? new Date();
  const { storageEvent, reserveIds } = snapshot;

  const confirmedQuery = await env.DB.prepare(
    `SELECT id, email, first_name, last_name, original_event_id
     FROM event_attendees
     WHERE event_id = ?
     ORDER BY attendee_nr ASC, created_at ASC
     LIMIT ?`,
  )
    .bind(storageEvent.id, storageEvent.signUpMaxParticipants)
    .all<RawPromotedRow>();

  const promotedRows = (confirmedQuery.results ?? []).filter((row) => reserveIds.has(row.id));
  if (promotedRows.length === 0) {
    return { promotedAttendeeIds: [], queuedCount: 0 };
  }

  const childEventIds = Array.from(
    new Set(
      promotedRows
        .map((row) => row.original_event_id)
        .filter((id): id is string => Boolean(id && id !== storageEvent.id)),
    ),
  );
  const childEventMap = new Map<string, ReserveWaitlistSnapshotEvent>();
  if (childEventIds.length > 0) {
    const db = createDb(env.DB);
    for (let i = 0; i < childEventIds.length; i += EVENT_IN_CHUNK_SIZE) {
      const chunk = childEventIds.slice(i, i + EVENT_IN_CHUNK_SIZE);
      const childRows = await db
        .select({
          id: events.id,
          slug: events.slug,
          titleSv: events.titleSv,
          titleEn: events.titleEn,
          titleFi: events.titleFi,
          eventDateStart: events.eventDateStart,
          eventDateEnd: events.eventDateEnd,
          signUpMaxParticipants: events.signUpMaxParticipants,
          signUpCancelling: events.signUpCancelling,
          signUpCancellingDeadline: events.signUpCancellingDeadline,
          signUpDeadline: events.signUpDeadline,
          publishedAt: events.publishedAt,
        })
        .from(events)
        .where(inArray(events.id, chunk));
      for (const child of childRows) {
        if (isEventPublished(child, now)) {
          childEventMap.set(child.id, child);
        }
      }
    }
  }

  const association = resolveAssociationConfig(env.ASSOCIATION_ID, env.ASSOCIATION_CONFIG);
  const locale = options?.locale ?? association.defaultLocale;
  const siteUrl = resolveTrustedSiteOrigin(env, association.siteUrl).replace(/\/+$/, "");

  const insertedEntries: PreparedOutboxEntry[] = [];
  const promotedAttendeeIds: string[] = [];

  for (const row of promotedRows) {
    const normalizedEmail = getValidAccountEmail(row.email);
    if (!normalizedEmail) {
      continue;
    }

    const displayEvent =
      (row.original_event_id ? childEventMap.get(row.original_event_id) : undefined) ??
      storageEvent;
    const eventTitle = pickLocalizedText(
      { sv: displayEvent.titleSv, en: displayEvent.titleEn, fi: displayEvent.titleFi },
      locale,
    );
    const attendeeName = `${row.first_name} ${row.last_name}`.trim() || normalizedEmail;
    const eventUrl = `${siteUrl}/events/${encodeURIComponent(displayEvent.slug)}`;
    const cancellingDeadline = getRegistrationCancelDeadline(displayEvent);

    try {
      const rendered = buildEventReservePromotedEmail({
        association,
        locale,
        eventTitle,
        eventDate: displayEvent.eventDateStart,
        eventUrl,
        attendeeName,
        cancellingDeadline,
      });

      const outboxId = buildReservePromotionOutboxId(storageEvent.id, row.id);
      const entry = prepareOutboxEntry(
        {
          type: "email.send",
          to: normalizedEmail,
          subject: rendered.subject,
          textBody: rendered.textBody,
          htmlBody: rendered.htmlBody,
          locale: rendered.locale,
        },
        { id: outboxId, now, subjectEmail: normalizedEmail },
      );

      const inserted = await insertOutboxEntryStandalone(env, entry);
      if (inserted) {
        insertedEntries.push(entry);
        promotedAttendeeIds.push(row.id);
      }
    } catch (rowError) {
      console.warn(
        JSON.stringify({
          level: "warn",
          event: "events.reserve_promotion_row_failed",
          association: env.ASSOCIATION_ID,
          storageEventId: storageEvent.id,
          attendeeId: row.id,
          error: scrubPiiFromAlertText(
            rowError instanceof Error ? rowError.message : String(rowError),
          ),
        }),
      );
    }
  }

  if (insertedEntries.length > 0) {
    await dispatchOutboxEntriesFastPath(env, insertedEntries, { now });
  }

  return {
    promotedAttendeeIds,
    queuedCount: insertedEntries.length,
  };
}

/**
 * Post-commit best-effort wrapper so a transient email/queue hiccup never
 * rolls back or surfaces an error on an already-committed cancellation or removal.
 */
export async function notifyPromotedReserveAttendeesBestEffort(
  env: PlatformEnv,
  snapshot: ReserveWaitlistSnapshot | null,
  options?: { now?: Date; locale?: SupportedLocale },
): Promise<void> {
  if (!snapshot) return;
  try {
    await notifyPromotedReserveAttendees(env, snapshot, options);
  } catch (error) {
    console.warn(
      JSON.stringify({
        level: "warn",
        event: "events.reserve_promotion_notify_failed",
        association: env.ASSOCIATION_ID,
        storageEventId: snapshot.storageEvent.id,
        error: scrubPiiFromAlertText(error instanceof Error ? error.message : String(error)),
      }),
    );
  }
}
