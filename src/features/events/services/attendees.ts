import { and, asc, count, desc, eq, gt, inArray, isNull, lt, sql } from "drizzle-orm";
import { eventInvoices } from "@/features/billing/schema";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import type { PlatformEnv } from "@/platform/env";
import { assertFeatureFlag } from "@/platform/features";
import { adminAuditLog } from "@/platform/permissions/schema";
import { escapeCsvCell } from "@/platform/security/csv";
import { eventAttendees, eventRegistrationFields, events } from "../schema";
import { parseStoredPreferenceRecord, validateDynamicRegistrationAnswers } from "../validation";
import {
  notifyEventRoomInvalidated,
  scheduleEventRoomReconciliationFallback,
  syncEventRoomWithD1,
} from "./reconciliation";
import {
  EVENT_IN_CHUNK_SIZE,
  getEventSlugById,
  isAttendeeNrUniqueError,
  isForeignKeyConstraintError,
  purgeEventPublicCache,
  toDynamicFieldSpecs,
} from "./shared";

export async function listAdminEventAttendees(env: PlatformEnv, eventId: string) {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const event = await db
    .select({
      id: events.id,
      parentEventId: events.parentEventId,
      signUpMaxParticipants: events.signUpMaxParticipants,
    })
    .from(events)
    .where(eq(events.id, eventId))
    .limit(1);
  if (!event[0]) return [];

  const storageEventId = event[0].parentEventId ?? event[0].id;
  const attendeeWhere = event[0].parentEventId
    ? and(
        eq(eventAttendees.eventId, storageEventId),
        eq(eventAttendees.originalEventId, event[0].id),
      )
    : eq(eventAttendees.eventId, storageEventId);
  return db
    .select({
      id: eventAttendees.id,
      eventId: eventAttendees.eventId,
      originalEventId: eventAttendees.originalEventId,
      userId: eventAttendees.userId,
      email: eventAttendees.email,
      firstName: eventAttendees.firstName,
      lastName: eventAttendees.lastName,
      anonymous: eventAttendees.anonymous,
      attendeeNr: eventAttendees.attendeeNr,
      avecForId: eventAttendees.avecForId,
      preferencesJson: eventAttendees.preferencesJson,
      createdAt: eventAttendees.createdAt,
      updatedAt: eventAttendees.updatedAt,
    })
    .from(eventAttendees)
    .where(attendeeWhere)
    .orderBy(asc(eventAttendees.attendeeNr), asc(eventAttendees.createdAt));
}

export type EventAttendeeAdminListParams = {
  query?: string;
  page?: number;
  pageSize?: number;
};

export async function listAdminEventAttendeesPage(
  env: PlatformEnv,
  eventId: string,
  params: EventAttendeeAdminListParams = {},
) {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const event = await db
    .select({
      id: events.id,
      parentEventId: events.parentEventId,
    })
    .from(events)
    .where(eq(events.id, eventId))
    .limit(1);
  if (!event[0]) {
    return { items: [], totalCount: 0, page: 1, pageSize: 25, totalPages: 1 };
  }
  const storageEventId = event[0].parentEventId ?? event[0].id;
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [eq(eventAttendees.eventId, storageEventId)];
  if (event[0].parentEventId) {
    conditions.push(eq(eventAttendees.originalEventId, event[0].id));
  }
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${eventAttendees.firstName}) LIKE ${pattern} OR LOWER(${eventAttendees.lastName}) LIKE ${pattern} OR LOWER(${eventAttendees.email}) LIKE ${pattern} OR CAST(${eventAttendees.attendeeNr} AS TEXT) LIKE ${pattern})`,
    );
  }
  const whereClause = and(...conditions);
  const [countRow] = await db.select({ total: count() }).from(eventAttendees).where(whereClause);
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;

  const scopeWhere = event[0].parentEventId
    ? "event_id = ? AND original_event_id = ?"
    : "event_id = ?";
  const scopeBindings: Array<string | number> = event[0].parentEventId
    ? [storageEventId, event[0].id]
    : [storageEventId];
  const filterWhere = needle
    ? "WHERE (LOWER(first_name) LIKE ? OR LOWER(last_name) LIKE ? OR LOWER(email) LIKE ? OR CAST(attendee_nr AS TEXT) LIKE ?)"
    : "";
  const filterBindings: string[] = needle
    ? [`%${needle}%`, `%${needle}%`, `%${needle}%`, `%${needle}%`]
    : [];

  const rowsResult = await env.DB.prepare(
    `WITH ranked AS (
       SELECT
         id,
         event_id,
         original_event_id,
         user_id,
         email,
         first_name,
         last_name,
         anonymous,
         attendee_nr,
         avec_for_id,
         preferences_json,
         created_at,
         updated_at,
         (ROW_NUMBER() OVER (ORDER BY attendee_nr ASC, created_at ASC) - 1) AS position
       FROM event_attendees
       WHERE ${scopeWhere}
     ),
     page AS (
       SELECT
         id,
         event_id,
         original_event_id,
         user_id,
         email,
         first_name,
         last_name,
         anonymous,
         attendee_nr,
         avec_for_id,
         preferences_json,
         created_at,
         updated_at,
         position
       FROM ranked
       ${filterWhere}
       ORDER BY attendee_nr ASC, created_at ASC
       LIMIT ? OFFSET ?
     )
     SELECT
       page.id,
       page.event_id,
       page.original_event_id,
       page.user_id,
       page.email,
       page.first_name,
       page.last_name,
       page.anonymous,
       page.attendee_nr,
       page.avec_for_id,
       CASE
         WHEN primary_att.id IS NOT NULL THEN TRIM(primary_att.first_name || ' ' || primary_att.last_name)
         ELSE NULL
       END AS avec_for_name,
       page.preferences_json,
       page.created_at,
       page.updated_at,
       page.position,
       EXISTS (
         SELECT 1 FROM event_invoices ei
         WHERE ei.attendee_id = page.id
            OR ei.attendee_id IN (
              SELECT a.id FROM event_attendees a WHERE a.avec_for_id = page.id
            )
       ) AS has_invoice
     FROM page
     LEFT JOIN event_attendees primary_att ON primary_att.id = page.avec_for_id
     ORDER BY page.attendee_nr ASC, page.created_at ASC`,
  )
    .bind(...scopeBindings, ...filterBindings, pageSize, offset)
    .all<{
      id: string;
      event_id: string;
      original_event_id: string | null;
      user_id: string | null;
      email: string;
      first_name: string;
      last_name: string;
      anonymous: number;
      attendee_nr: number;
      avec_for_id: string | null;
      avec_for_name: string | null;
      preferences_json: string;
      created_at: number;
      updated_at: number;
      position: number;
      has_invoice: number;
    }>();

  return {
    items: (rowsResult.results ?? []).map((row) => ({
      id: row.id,
      eventId: row.event_id,
      originalEventId: row.original_event_id,
      userId: row.user_id,
      email: row.email,
      firstName: row.first_name,
      lastName: row.last_name,
      anonymous: Boolean(row.anonymous),
      attendeeNr: Number(row.attendee_nr),
      avecForId: row.avec_for_id,
      avecForName: row.avec_for_name,
      preferencesJson: row.preferences_json,
      createdAt: new Date(Number(row.created_at)),
      updatedAt: new Date(Number(row.updated_at)),
      position: Number(row.position),
      hasInvoice: Boolean(row.has_invoice),
    })),
    totalCount,
    page,
    pageSize,
    totalPages,
  };
}

export async function listAdminEventAttendeePairingOptions(env: PlatformEnv, eventId: string) {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const event = await db
    .select({ id: events.id, parentEventId: events.parentEventId })
    .from(events)
    .where(eq(events.id, eventId))
    .limit(1);
  if (!event[0]) return [];

  const storageEventId = event[0].parentEventId ?? event[0].id;
  const conditions = [eq(eventAttendees.eventId, storageEventId), isNull(eventAttendees.avecForId)];
  if (event[0].parentEventId) {
    conditions.push(eq(eventAttendees.originalEventId, event[0].id));
  }
  return db
    .select({
      id: eventAttendees.id,
      attendeeNr: eventAttendees.attendeeNr,
      firstName: eventAttendees.firstName,
      lastName: eventAttendees.lastName,
      email: eventAttendees.email,
    })
    .from(eventAttendees)
    .where(and(...conditions))
    .orderBy(asc(eventAttendees.attendeeNr), asc(eventAttendees.createdAt))
    .limit(500);
}

export async function exportAdminEventAttendeesCsv(
  env: PlatformEnv,
  eventId: string,
): Promise<string | null> {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const event = await db.query.events.findFirst({ where: eq(events.id, eventId) });
  if (!event) return null;

  const storageEventId = event.parentEventId ?? event.id;
  const conditions = [eq(eventAttendees.eventId, storageEventId)];
  if (event.parentEventId) {
    conditions.push(eq(eventAttendees.originalEventId, event.id));
  }
  const [rows, fieldRows] = await Promise.all([
    db
      .select()
      .from(eventAttendees)
      .where(and(...conditions))
      .orderBy(asc(eventAttendees.attendeeNr), asc(eventAttendees.createdAt)),
    db
      .select({ name: eventRegistrationFields.name })
      .from(eventRegistrationFields)
      .where(eq(eventRegistrationFields.eventId, event.id))
      .orderBy(asc(eventRegistrationFields.choiceNumber)),
  ]);

  const attendeeNameById = new Map<string, string>();
  for (const row of rows) {
    attendeeNameById.set(row.id, `${row.firstName} ${row.lastName}`.trim());
  }
  const missingPrimaryIds = Array.from(
    new Set(
      rows
        .map((row) => row.avecForId)
        .filter(
          (id): id is string =>
            typeof id === "string" && id.length > 0 && !attendeeNameById.has(id),
        ),
    ),
  );
  for (let i = 0; i < missingPrimaryIds.length; i += EVENT_IN_CHUNK_SIZE) {
    const chunk = missingPrimaryIds.slice(i, i + EVENT_IN_CHUNK_SIZE);
    const primaries = await db
      .select({
        id: eventAttendees.id,
        firstName: eventAttendees.firstName,
        lastName: eventAttendees.lastName,
      })
      .from(eventAttendees)
      .where(inArray(eventAttendees.id, chunk));
    for (const primary of primaries) {
      attendeeNameById.set(primary.id, `${primary.firstName} ${primary.lastName}`.trim());
    }
  }

  const parsedPrefs = rows.map((row) => parseStoredPreferenceRecord(row.preferencesJson));
  const fieldNames: string[] = [];
  const seenFields = new Set<string>();
  for (const field of fieldRows) {
    if (field.name && !seenFields.has(field.name)) {
      seenFields.add(field.name);
      fieldNames.push(field.name);
    }
  }
  for (const prefs of parsedPrefs) {
    for (const key of Object.keys(prefs)) {
      if (!seenFields.has(key)) {
        seenFields.add(key);
        fieldNames.push(key);
      }
    }
  }

  const maxParticipants = event.signUpMaxParticipants ?? 0;
  const header = [
    "#",
    "First name",
    "Last name",
    "Email",
    "Anonymous",
    "Avec",
    "Reserve",
    "Registered at",
    ...fieldNames,
  ];
  const lines = [header.map(escapeCsvCell).join(",")];
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    if (!row) continue;
    const prefs = parsedPrefs[index] ?? {};
    const isReserve = maxParticipants > 0 && index >= maxParticipants;
    const cells = [
      String(row.attendeeNr),
      row.firstName,
      row.lastName,
      row.email,
      row.anonymous ? "true" : "false",
      row.avecForId ? (attendeeNameById.get(row.avecForId) ?? "") : "",
      isReserve ? "true" : "false",
      new Date(row.createdAt).toISOString(),
      ...fieldNames.map((name) => {
        const value = prefs[name];
        return value === undefined ? "" : String(value);
      }),
    ];
    lines.push(cells.map(escapeCsvCell).join(","));
  }
  return lines.join("\n");
}

export async function adminAddEventAttendee(
  env: PlatformEnv,
  eventId: string,
  input: {
    firstName: string;
    lastName: string;
    email: string;
    anonymous: boolean;
    preferences?: Record<string, string | boolean | number>;
  },
  actorUserId?: string,
): Promise<
  | { ok: true; id: string; attendeeNr: number }
  | { ok: false; code: "event_not_found" | "duplicate_email" | "invalid_field" }
> {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const event = await db.query.events.findFirst({ where: eq(events.id, eventId) });
  if (!event) return { ok: false, code: "event_not_found" };

  const storageEventId = event.parentEventId ?? event.id;
  const storageEvent =
    storageEventId === event.id
      ? event
      : await db.query.events.findFirst({ where: eq(events.id, storageEventId) });
  if (!storageEvent) return { ok: false, code: "event_not_found" };

  const normalizedEmail = input.email.trim().toLowerCase();
  const duplicate = await db
    .select({ id: eventAttendees.id })
    .from(eventAttendees)
    .where(
      and(eq(eventAttendees.eventId, storageEventId), eq(eventAttendees.email, normalizedEmail)),
    )
    .limit(1);
  if (duplicate.length > 0) return { ok: false, code: "duplicate_email" };

  const [countRows, maxRow, eventFields] = await Promise.all([
    event.parentEventId
      ? db
          .select({
            total: count(),
            childTotal: sql<number>`COALESCE(SUM(CASE WHEN ${eventAttendees.originalEventId} = ${event.id} THEN 1 ELSE 0 END), 0)`,
          })
          .from(eventAttendees)
          .where(eq(eventAttendees.eventId, storageEventId))
      : db
          .select({
            total: count(),
            childTotal: sql<number>`0`,
          })
          .from(eventAttendees)
          .where(eq(eventAttendees.eventId, storageEventId)),
    db
      .select({ maxNr: sql<number>`COALESCE(MAX(${eventAttendees.attendeeNr}), 0)` })
      .from(eventAttendees)
      .where(eq(eventAttendees.eventId, storageEventId)),
    db
      .select()
      .from(eventRegistrationFields)
      .where(eq(eventRegistrationFields.eventId, event.id))
      .orderBy(asc(eventRegistrationFields.choiceNumber)),
  ]);

  // Admin manual additions do not collect custom registration fields in the UI,
  // so allow missing required answers while still validating any supplied answers.
  const adminFieldSpecs = toDynamicFieldSpecs(eventFields).map((spec) => ({
    ...spec,
    required: false,
  }));
  const dynamicCheck = validateDynamicRegistrationAnswers(adminFieldSpecs, input.preferences ?? {});
  if (!dynamicCheck.ok) {
    return { ok: false, code: "invalid_field" };
  }

  const d1AttendeeCount = Number(countRows[0]?.total ?? 0);
  const d1ChildAttendeeCount = event.parentEventId
    ? Number(countRows[0]?.childTotal ?? 0)
    : undefined;
  const currentMax = Math.max(storageEvent.attendeeNrCounter, Number(maxRow[0]?.maxNr ?? 0));
  const roomStub = env.EVENT_ROOM.getByName(storageEventId);

  for (let attempt = 0; attempt < 2; attempt++) {
    const reservation = await roomStub.reserveSlot({
      email: normalizedEmail,
      seats: 1,
      maxParticipants: 0,
      isChildEvent: event.parentEventId !== null,
      eventId: event.id,
      storageEventId,
      d1AttendeeCount,
      d1ChildAttendeeCount,
      d1AttendeeNrCounter: currentMax,
    });
    if (!reservation.ok) {
      return { ok: false, code: "duplicate_email" };
    }

    const nextNr = reservation.assignedNumbers[0] ?? reservation.nextCounter;
    const id = crypto.randomUUID();
    const now = new Date();

    try {
      await db.batch([
        db
          .update(events)
          .set({
            attendeeNrCounter: sql`MAX(${events.attendeeNrCounter}, ${reservation.nextCounter})`,
            updatedAt: now,
          })
          .where(eq(events.id, storageEventId)),
        db.insert(eventAttendees).values({
          id,
          eventId: storageEventId,
          originalEventId: event.parentEventId ? event.id : null,
          userId: null,
          email: normalizedEmail,
          firstName: input.firstName.trim(),
          lastName: input.lastName.trim(),
          anonymous: input.anonymous,
          attendeeNr: nextNr,
          preferencesJson: JSON.stringify(dynamicCheck.cleaned),
          createdAt: now,
          updatedAt: now,
        }),
        ...(actorUserId
          ? [
              db.insert(adminAuditLog).values({
                id: crypto.randomUUID(),
                actorUserId,
                action: "event.attendee.add",
                targetType: "event_attendee",
                targetId: id,
                summary: `Added attendee #${nextNr} to event ${event.slug}`,
                detailsJson: JSON.stringify({ eventId: storageEventId, attendeeNr: nextNr }),
                createdAt: now,
              }),
            ]
          : []),
      ]);

      if (typeof roomStub.confirmReservation === "function") {
        try {
          await roomStub.confirmReservation(reservation.reservationId);
        } catch {
          // Best-effort: D1 is already durable.
        }
      }

      await purgeEventPublicCache(env, [event.slug, storageEvent.slug]);
      await notifyEventRoomInvalidated(env, storageEventId, [event.slug, storageEvent.slug]);
      return { ok: true, id, attendeeNr: nextNr };
    } catch (error) {
      try {
        await roomStub.releaseClaimedEmail(
          normalizedEmail,
          1,
          event.parentEventId ? event.id : null,
        );
      } catch (releaseError) {
        console.warn(
          JSON.stringify({
            level: "warn",
            event: "events.admin_add_do_release_failed",
            storageEventId,
            error: releaseError instanceof Error ? releaseError.message : String(releaseError),
          }),
        );
        await scheduleEventRoomReconciliationFallback(env, storageEventId, {
          dropAttendeeNrs: reservation.assignedNumbers,
          dropReservationId: reservation.reservationId,
        });
      }
      if (isUniqueConstraintError(error)) {
        if (isAttendeeNrUniqueError(error)) {
          if (attempt === 0) {
            await syncEventRoomWithD1(env, storageEventId, {
              dropAttendeeNrs: reservation.assignedNumbers,
              dropReservationId: reservation.reservationId,
            });
            continue;
          }
          throw error;
        }
        return { ok: false, code: "duplicate_email" };
      }
      throw error;
    }
  }

  throw new Error("Failed to allocate unique attendee number.");
}

export async function adminUpdateEventAttendee(
  env: PlatformEnv,
  eventId: string,
  attendeeId: string,
  input: {
    firstName: string;
    lastName: string;
    email: string;
    anonymous: boolean;
    preferencesJson?: string;
    preferences?: Record<string, string | boolean | number>;
    avecForId?: string | null;
  },
  actorUserId?: string,
): Promise<
  | { ok: true }
  | { ok: false; code: "not_found" | "duplicate_email" | "invalid_preferences" | "invalid_avec" }
> {
  assertFeatureFlag(env, "events");
  let nextPreferencesJson: string | undefined;
  if (input.preferences !== undefined) {
    const normalized: Record<string, string | boolean | number> = {};
    for (const [rawKey, rawValue] of Object.entries(input.preferences)) {
      const key = rawKey.trim();
      if (!key) continue;
      if (typeof rawValue === "string") {
        const trimmed = rawValue.trim();
        if (trimmed) normalized[key] = trimmed;
      } else if (typeof rawValue === "boolean") {
        normalized[key] = rawValue;
      } else if (typeof rawValue === "number" && Number.isFinite(rawValue)) {
        normalized[key] = rawValue;
      } else {
        return { ok: false, code: "invalid_preferences" };
      }
    }
    nextPreferencesJson = JSON.stringify(normalized);
  } else if (input.preferencesJson !== undefined) {
    try {
      const parsed: unknown = JSON.parse(input.preferencesJson);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return { ok: false, code: "invalid_preferences" };
      }
      nextPreferencesJson = input.preferencesJson;
    } catch {
      return { ok: false, code: "invalid_preferences" };
    }
  }
  const db = createDb(env.DB);
  const event = await db.query.events.findFirst({ where: eq(events.id, eventId) });
  if (!event) return { ok: false, code: "not_found" };
  const storageEventId = event.parentEventId ?? event.id;

  const existing = await db.query.eventAttendees.findFirst({
    where: event.parentEventId
      ? and(
          eq(eventAttendees.id, attendeeId),
          eq(eventAttendees.eventId, storageEventId),
          eq(eventAttendees.originalEventId, event.id),
        )
      : and(eq(eventAttendees.id, attendeeId), eq(eventAttendees.eventId, storageEventId)),
  });
  if (!existing) return { ok: false, code: "not_found" };

  let nextAvecForId: string | null | undefined;
  if (input.avecForId !== undefined) {
    const trimmedAvec = input.avecForId ? input.avecForId.trim() || null : null;
    if (trimmedAvec !== null) {
      if (trimmedAvec === attendeeId) {
        return { ok: false, code: "invalid_avec" };
      }
      const [targetPrimary, ownLinkedAvec] = await Promise.all([
        db.query.eventAttendees.findFirst({
          where: event.parentEventId
            ? and(
                eq(eventAttendees.id, trimmedAvec),
                eq(eventAttendees.eventId, storageEventId),
                eq(eventAttendees.originalEventId, event.id),
              )
            : and(eq(eventAttendees.id, trimmedAvec), eq(eventAttendees.eventId, storageEventId)),
          columns: { id: true, avecForId: true },
        }),
        db
          .select({ id: eventAttendees.id })
          .from(eventAttendees)
          .where(eq(eventAttendees.avecForId, attendeeId))
          .limit(1),
      ]);
      if (!targetPrimary || targetPrimary.avecForId !== null || ownLinkedAvec.length > 0) {
        return { ok: false, code: "invalid_avec" };
      }
    }
    nextAvecForId = trimmedAvec;
  }

  const normalizedEmail = input.email.trim().toLowerCase();

  const now = new Date();
  try {
    await db.batch([
      db
        .update(eventAttendees)
        .set({
          firstName: input.firstName.trim(),
          lastName: input.lastName.trim(),
          email: normalizedEmail,
          anonymous: input.anonymous,
          ...(nextPreferencesJson !== undefined ? { preferencesJson: nextPreferencesJson } : {}),
          ...(nextAvecForId !== undefined ? { avecForId: nextAvecForId } : {}),
          updatedAt: now,
        })
        .where(eq(eventAttendees.id, attendeeId)),
      ...(actorUserId
        ? [
            db.insert(adminAuditLog).values({
              id: crypto.randomUUID(),
              actorUserId,
              action: "event.attendee.change",
              targetType: "event_attendee",
              targetId: attendeeId,
              summary: `Updated attendee #${existing.attendeeNr} on event ${event.slug}`,
              detailsJson: JSON.stringify({ eventId: storageEventId }),
              createdAt: now,
            }),
          ]
        : []),
    ]);
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "duplicate_email" };
    }
    throw error;
  }

  if (normalizedEmail !== existing.email.toLowerCase()) {
    await syncEventRoomWithD1(env, storageEventId);
  }
  const parentSlug = event.parentEventId ? await getEventSlugById(env, event.parentEventId) : null;
  await purgeEventPublicCache(env, [event.slug, parentSlug], false);
  await notifyEventRoomInvalidated(env, storageEventId, [event.slug, parentSlug]);
  return { ok: true };
}

export async function reorderEventAttendeeAdmin(
  env: PlatformEnv,
  eventId: string,
  attendeeId: string,
  direction: "up" | "down",
  actorUserId?: string,
): Promise<
  | { ok: true; swapped: boolean; attendeeNr: number; swappedWithId?: string }
  | { ok: false; code: "not_found" }
> {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const event = await db.query.events.findFirst({ where: eq(events.id, eventId) });
  if (!event) return { ok: false, code: "not_found" };

  const storageEventId = event.parentEventId ?? event.id;
  const scopeConditions = [eq(eventAttendees.eventId, storageEventId)];
  if (event.parentEventId) {
    scopeConditions.push(eq(eventAttendees.originalEventId, event.id));
  }

  const current = await db.query.eventAttendees.findFirst({
    where: and(eq(eventAttendees.id, attendeeId), ...scopeConditions),
    columns: { id: true, attendeeNr: true },
  });
  if (!current) return { ok: false, code: "not_found" };

  const [neighborRows, minRows] = await Promise.all([
    db
      .select({ id: eventAttendees.id, attendeeNr: eventAttendees.attendeeNr })
      .from(eventAttendees)
      .where(
        and(
          ...scopeConditions,
          direction === "up"
            ? lt(eventAttendees.attendeeNr, current.attendeeNr)
            : gt(eventAttendees.attendeeNr, current.attendeeNr),
        ),
      )
      .orderBy(
        direction === "up" ? desc(eventAttendees.attendeeNr) : asc(eventAttendees.attendeeNr),
      )
      .limit(1),
    db
      .select({ minNr: sql<number>`COALESCE(MIN(${eventAttendees.attendeeNr}), 0)` })
      .from(eventAttendees)
      .where(eq(eventAttendees.eventId, storageEventId)),
  ]);

  const neighbor = neighborRows[0];
  if (!neighbor) {
    return { ok: true, swapped: false, attendeeNr: current.attendeeNr };
  }

  // Use a temporary non-colliding negative attendeeNr so the unique index on
  // (event_id, attendee_nr) is never violated mid-batch.
  const minNr = Number(minRows[0]?.minNr ?? 0);
  const tempNr = Math.min(0, minNr) - 1;
  const now = new Date();

  await db.batch([
    db
      .update(eventAttendees)
      .set({ attendeeNr: tempNr, updatedAt: now })
      .where(and(eq(eventAttendees.id, current.id), eq(eventAttendees.eventId, storageEventId))),
    db
      .update(eventAttendees)
      .set({ attendeeNr: current.attendeeNr, updatedAt: now })
      .where(and(eq(eventAttendees.id, neighbor.id), eq(eventAttendees.eventId, storageEventId))),
    db
      .update(eventAttendees)
      .set({ attendeeNr: neighbor.attendeeNr, updatedAt: now })
      .where(and(eq(eventAttendees.id, current.id), eq(eventAttendees.eventId, storageEventId))),
    ...(actorUserId
      ? [
          db.insert(adminAuditLog).values({
            id: crypto.randomUUID(),
            actorUserId,
            action: "event.attendee.reorder",
            targetType: "event_attendee",
            targetId: current.id,
            summary: `Moved attendee #${current.attendeeNr} ${direction} to #${neighbor.attendeeNr} on event ${event.slug}`,
            detailsJson: JSON.stringify({
              eventId: storageEventId,
              direction,
              fromNr: current.attendeeNr,
              toNr: neighbor.attendeeNr,
              swappedWithId: neighbor.id,
            }),
            createdAt: now,
          }),
        ]
      : []),
  ]);

  await syncEventRoomWithD1(env, storageEventId);
  const parentSlug = event.parentEventId ? await getEventSlugById(env, event.parentEventId) : null;
  await purgeEventPublicCache(env, [event.slug, parentSlug], false);
  await notifyEventRoomInvalidated(env, storageEventId, [event.slug, parentSlug]);
  return {
    ok: true,
    swapped: true,
    attendeeNr: neighbor.attendeeNr,
    swappedWithId: neighbor.id,
  };
}

export async function adminDeleteEventAttendee(
  env: PlatformEnv,
  eventId: string,
  attendeeId: string,
  actorUserId?: string,
  options?: { deleteInvoice?: boolean },
): Promise<
  | { ok: true; deletedCount: number; deletedInvoiceCount?: number }
  | { ok: false; code: "not_found" | "has_invoice" }
> {
  assertFeatureFlag(env, "events");
  const deleteInvoice = options?.deleteInvoice ?? true;
  const db = createDb(env.DB);
  const event = await db.query.events.findFirst({ where: eq(events.id, eventId) });
  if (!event) return { ok: false, code: "not_found" };
  const storageEventId = event.parentEventId ?? event.id;

  const existing = await db.query.eventAttendees.findFirst({
    where: event.parentEventId
      ? and(
          eq(eventAttendees.id, attendeeId),
          eq(eventAttendees.eventId, storageEventId),
          eq(eventAttendees.originalEventId, event.id),
        )
      : and(eq(eventAttendees.id, attendeeId), eq(eventAttendees.eventId, storageEventId)),
  });
  if (!existing) return { ok: false, code: "not_found" };

  const linkedAvecs = await db
    .select({ id: eventAttendees.id })
    .from(eventAttendees)
    .where(eq(eventAttendees.avecForId, attendeeId));
  const idsToDelete = [attendeeId, ...linkedAvecs.map((row) => row.id)];

  let deletedRows: Array<{ id: string; email: string; attendeeNr: number }>;
  let deletedInvoiceCount = 0;

  if (deleteInvoice) {
    const deleteInvoicesStmt = db
      .delete(eventInvoices)
      .where(inArray(eventInvoices.attendeeId, idsToDelete))
      .returning({ id: eventInvoices.id });
    const deleteAttendeesStmt = db
      .delete(eventAttendees)
      .where(inArray(eventAttendees.id, idsToDelete))
      .returning({
        id: eventAttendees.id,
        email: eventAttendees.email,
        attendeeNr: eventAttendees.attendeeNr,
      });
    const [deletedInvoices, deletedAttendees] = await db.batch([
      deleteInvoicesStmt,
      deleteAttendeesStmt,
    ]);
    deletedInvoiceCount = deletedInvoices.length;
    deletedRows = deletedAttendees;
  } else {
    const invoiceCheckIds = [...idsToDelete, ...(existing.avecForId ? [existing.avecForId] : [])];
    const existingInvoices = await db
      .select({ id: eventInvoices.id })
      .from(eventInvoices)
      .where(inArray(eventInvoices.attendeeId, invoiceCheckIds))
      .limit(1);
    if (existingInvoices.length > 0) {
      return { ok: false, code: "has_invoice" };
    }

    try {
      deletedRows = await db
        .delete(eventAttendees)
        .where(inArray(eventAttendees.id, idsToDelete))
        .returning({
          id: eventAttendees.id,
          email: eventAttendees.email,
          attendeeNr: eventAttendees.attendeeNr,
        });
    } catch (error) {
      if (isForeignKeyConstraintError(error)) {
        return { ok: false, code: "has_invoice" };
      }
      throw error;
    }
  }

  if (deletedRows.length === 0) {
    return { ok: false, code: "not_found" };
  }

  if (actorUserId) {
    await db.insert(adminAuditLog).values({
      id: crypto.randomUUID(),
      actorUserId,
      action: "event.attendee.delete",
      targetType: "event_attendee",
      targetId: attendeeId,
      summary:
        deletedInvoiceCount > 0
          ? `Removed attendee #${existing.attendeeNr} from event ${event.slug} (deleted ${deletedInvoiceCount} linked ${deletedInvoiceCount === 1 ? "invoice" : "invoices"})`
          : `Removed attendee #${existing.attendeeNr} from event ${event.slug}`,
      detailsJson: JSON.stringify({
        eventId: storageEventId,
        deletedCount: deletedRows.length,
        ...(deletedInvoiceCount > 0 ? { deletedInvoiceCount } : {}),
      }),
      createdAt: new Date(),
    });
  }

  try {
    const roomStub = env.EVENT_ROOM.getByName(storageEventId);
    await roomStub.releaseClaimedEmail(
      deletedRows.map((row) => row.email),
      deletedRows.length,
      event.parentEventId ? event.id : null,
    );
  } catch (releaseError) {
    console.warn(
      JSON.stringify({
        level: "warn",
        event: "events.admin_delete_do_release_failed",
        storageEventId,
        attendeeId,
        error: releaseError instanceof Error ? releaseError.message : String(releaseError),
      }),
    );
  }
  await syncEventRoomWithD1(env, storageEventId, {
    dropAttendeeNrs: deletedRows.map((row) => row.attendeeNr),
  });
  const parentSlug = event.parentEventId ? await getEventSlugById(env, event.parentEventId) : null;
  await purgeEventPublicCache(env, [event.slug, parentSlug]);
  await notifyEventRoomInvalidated(env, storageEventId, [event.slug, parentSlug]);
  return {
    ok: true,
    deletedCount: deletedRows.length,
    ...(deletedInvoiceCount > 0 ? { deletedInvoiceCount } : {}),
  };
}

export async function adminBulkDeleteEventAttendees(
  env: PlatformEnv,
  eventId: string,
  attendeeIds: string[],
  actorUserId?: string,
  options?: { deleteInvoice?: boolean },
): Promise<{
  deletedCount: number;
  skippedInvoicedCount: number;
  skippedMissingCount: number;
}> {
  assertFeatureFlag(env, "events");
  const deleteInvoice = options?.deleteInvoice ?? false;
  const uniqueIds = Array.from(new Set(attendeeIds.filter(Boolean))).slice(0, 100);
  let deletedCount = 0;
  let skippedInvoicedCount = 0;
  let skippedMissingCount = 0;
  for (const attendeeId of uniqueIds) {
    const res = await adminDeleteEventAttendee(env, eventId, attendeeId, actorUserId, {
      deleteInvoice,
    });
    if (res.ok) {
      deletedCount += res.deletedCount;
    } else if (res.code === "has_invoice") {
      skippedInvoicedCount += 1;
    } else {
      skippedMissingCount += 1;
    }
  }
  return { deletedCount, skippedInvoicedCount, skippedMissingCount };
}
