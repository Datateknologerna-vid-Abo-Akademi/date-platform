import { and, asc, count, desc, eq, inArray, ne, or, sql } from "drizzle-orm";
import { eventInvoices } from "@/features/billing/schema";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import { runBatchedPaginatedQuery } from "@/platform/database/pagination";
import type { PlatformEnv } from "@/platform/env";
import { assertFeatureFlag } from "@/platform/features-server";
import { adminAuditLog } from "@/platform/permissions/schema";
import { buildPublicMediaUrl } from "@/platform/storage";
import { normalizeHexColor } from "../dominant-color";
import { eventAttendees, eventRegistrationFields, events } from "../schema";
import { validateRegistrationFieldDefinition } from "../validation";
import {
  deleteEventBackgroundBestEffort,
  getEventSlugById,
  getEventSlugsByIds,
  notifyEventRoomInvalidated,
  purgeEventPublicCache,
} from "./shared";

export async function listAdminEventParentOptions(env: PlatformEnv) {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  return db
    .select({
      id: events.id,
      titleSv: events.titleSv,
      parentEventId: events.parentEventId,
    })
    .from(events)
    .orderBy(desc(events.eventDateStart))
    .limit(100);
}

export type EventAdminListParams = {
  query?: string;
  status?: "all" | "published" | "scheduled" | "draft";
  registration?: "all" | "open" | "closed";
  startsFrom?: string;
  startsTo?: string;
  page?: number;
  pageSize?: number;
};

export async function listAdminEventsPage(env: PlatformEnv, params: EventAdminListParams = {}) {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const nowMs = Date.now();
  const conditions = [];

  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${events.titleSv}) LIKE ${pattern} OR LOWER(COALESCE(${events.titleEn}, '')) LIKE ${pattern} OR LOWER(COALESCE(${events.titleFi}, '')) LIKE ${pattern} OR LOWER(${events.slug}) LIKE ${pattern})`,
    );
  }
  if (params.status === "published")
    conditions.push(sql`${events.publishedAt} IS NOT NULL AND ${events.publishedAt} <= ${nowMs}`);
  else if (params.status === "scheduled")
    conditions.push(sql`${events.publishedAt} IS NOT NULL AND ${events.publishedAt} > ${nowMs}`);
  else if (params.status === "draft") conditions.push(sql`${events.publishedAt} IS NULL`);
  if (params.registration === "open") conditions.push(eq(events.signUpEnabled, true));
  else if (params.registration === "closed") conditions.push(eq(events.signUpEnabled, false));
  if (params.startsFrom) {
    const fromMs = new Date(params.startsFrom).getTime();
    if (Number.isFinite(fromMs)) conditions.push(sql`${events.eventDateStart} >= ${fromMs}`);
  }
  if (params.startsTo) {
    const toMs = new Date(params.startsTo).getTime();
    if (Number.isFinite(toMs)) conditions.push(sql`${events.eventDateStart} <= ${toMs}`);
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  // Paginate events in a LIMIT/OFFSET subquery first (SQLite never flattens a
  // subquery with LIMIT) so attendee counts run only for the page's rows in 1 D1 RT.
  const selectEventRows = (limit: number, offset: number) => {
    const pagedEvents = db
      .select({
        id: events.id,
        slug: events.slug,
        titleSv: events.titleSv,
        titleEn: events.titleEn,
        titleFi: events.titleFi,
        eventDateStart: events.eventDateStart,
        eventDateEnd: events.eventDateEnd,
        publishedAt: events.publishedAt,
        signUpEnabled: events.signUpEnabled,
        signUpMaxParticipants: events.signUpMaxParticipants,
        createdAt: events.createdAt,
      })
      .from(events)
      .where(whereClause)
      .orderBy(desc(events.eventDateStart), desc(events.createdAt), desc(events.id))
      .limit(limit)
      .offset(offset)
      .as("paged_events");

    return db
      .select({
        id: pagedEvents.id,
        slug: pagedEvents.slug,
        titleSv: pagedEvents.titleSv,
        titleEn: pagedEvents.titleEn,
        titleFi: pagedEvents.titleFi,
        eventDateStart: pagedEvents.eventDateStart,
        eventDateEnd: pagedEvents.eventDateEnd,
        publishedAt: pagedEvents.publishedAt,
        signUpEnabled: pagedEvents.signUpEnabled,
        signUpMaxParticipants: pagedEvents.signUpMaxParticipants,
        createdAt: pagedEvents.createdAt,
        attendeeCount:
          sql<number>`(SELECT COUNT(*) FROM event_attendees WHERE event_attendees.event_id = paged_events.id)`.as(
            "attendee_count",
          ),
      })
      .from(pagedEvents);
  };

  const normalizeRows = (rows: Awaited<ReturnType<typeof selectEventRows>>) =>
    rows.map((row) => ({ ...row, attendeeCount: Number(row.attendeeCount ?? 0) }));

  return runBatchedPaginatedQuery({
    ...params,
    fetchInitial: async ({ limit, offset }) => {
      const [countRows, rows] = await db.batch([
        db.select({ total: count() }).from(events).where(whereClause),
        selectEventRows(limit, offset),
      ]);
      return { totalCount: Number(countRows[0]?.total ?? 0), items: normalizeRows(rows) };
    },
    fetchPage: async ({ limit, offset }) => normalizeRows(await selectEventRows(limit, offset)),
  });
}

export interface AdminEventFields {
  slug: string;
  titleSv: string;
  titleEn?: string | null;
  titleFi?: string | null;
  contentSv: string;
  contentEn?: string | null;
  contentFi?: string | null;
  eventDateStart: Date;
  eventDateEnd: Date;
  signUpEnabled: boolean;
  requireRegistrationTerms?: boolean;
  signUpMembersOnly: boolean;
  signUpOpenMembers: Date | null;
  signUpOpenOthers: Date | null;
  signUpDeadline: Date | null;
  signUpCancelling: boolean;
  signUpCancellingDeadline: Date | null;
  signUpMaxParticipants: number;
  avecAllowed: boolean;
  passcode: string | null;
  captchaRequired: boolean;
  titleShine: boolean;
  template?: string | null;
  redirectLink?: string | null;
  backgroundImageKey: string | null;
  backgroundImageLayout: string;
  backgroundImageColor?: string | null;
  parentEventId: string | null;
  publishedAt: Date | null;
}

export interface CreateAdminEventInput extends AdminEventFields {
  authorId: string;
}

export type CreateAdminEventResult =
  | { ok: true; id: string; slug: string }
  | {
      ok: false;
      code: "duplicate_slug" | "invalid_dates" | "invalid_parent";
      id: "";
      slug: "";
    };

export async function createAdminEvent(
  env: PlatformEnv,
  input: CreateAdminEventInput,
): Promise<CreateAdminEventResult> {
  assertFeatureFlag(env, "events");
  if (
    Number.isNaN(input.eventDateStart.getTime()) ||
    Number.isNaN(input.eventDateEnd.getTime()) ||
    input.eventDateEnd.getTime() <= input.eventDateStart.getTime()
  ) {
    return { ok: false, code: "invalid_dates", id: "", slug: "" };
  }
  const db = createDb(env.DB);
  const now = new Date();
  const id = crypto.randomUUID();
  const slug = input.slug.trim().toLowerCase();
  const normalizedParentId = input.parentEventId?.trim() || null;

  if (normalizedParentId) {
    const parent = await db
      .select({ id: events.id, parentEventId: events.parentEventId })
      .from(events)
      .where(eq(events.id, normalizedParentId))
      .limit(1);
    if (!parent[0] || parent[0].parentEventId !== null) {
      return { ok: false, code: "invalid_parent", id: "", slug: "" };
    }
  }

  try {
    await db.insert(events).values({
      id,
      slug,
      titleSv: input.titleSv.trim(),
      titleEn: input.titleEn?.trim() || null,
      titleFi: input.titleFi?.trim() || null,
      contentSv: input.contentSv,
      contentEn: input.contentEn?.trim() || null,
      contentFi: input.contentFi?.trim() || null,
      eventDateStart: input.eventDateStart,
      eventDateEnd: input.eventDateEnd,
      signUpEnabled: input.signUpEnabled,
      requireRegistrationTerms: input.requireRegistrationTerms ?? true,
      signUpMembersOnly: input.signUpMembersOnly,
      signUpOpenMembers: input.signUpOpenMembers,
      signUpOpenOthers: input.signUpOpenOthers,
      signUpDeadline: input.signUpDeadline,
      signUpCancelling: input.signUpCancelling,
      signUpCancellingDeadline: input.signUpCancellingDeadline,
      signUpMaxParticipants: Math.max(0, input.signUpMaxParticipants),
      avecAllowed: input.avecAllowed,
      passcode: input.passcode?.trim() || null,
      captchaRequired: input.captchaRequired,
      titleShine: input.titleShine,
      template: input.template?.trim() || null,
      redirectLink: input.redirectLink?.trim() || null,
      backgroundImageKey: input.backgroundImageKey?.trim() || null,
      backgroundImageLayout: input.backgroundImageLayout,
      backgroundImageColor: input.backgroundImageKey?.trim()
        ? normalizeHexColor(input.backgroundImageColor)
        : null,
      parentEventId: normalizedParentId,
      publishedAt: input.publishedAt,
      authorId: input.authorId,
      createdAt: now,
      updatedAt: now,
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "duplicate_slug", id: "", slug: "" };
    }
    throw error;
  }

  await purgeEventPublicCache(env, [slug]);
  return { ok: true as const, id, slug };
}

export type UpdateAdminEventResult =
  | { ok: true; id: string; slug: string }
  | {
      ok: false;
      code:
        | "duplicate_slug"
        | "invalid_dates"
        | "invalid_parent"
        | "cannot_reparent_with_attendees"
        | "forbidden_publish";
      id: "";
      slug: "";
    };

export async function updateAdminEvent(
  env: PlatformEnv,
  eventId: string,
  input: AdminEventFields,
  options?: { canPublish?: boolean },
): Promise<UpdateAdminEventResult | null> {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const now = new Date();
  const slug = input.slug.trim().toLowerCase();
  const normalizedParentId = input.parentEventId?.trim() || null;
  const existing = await db
    .select({
      id: events.id,
      slug: events.slug,
      parentEventId: events.parentEventId,
      publishedAt: events.publishedAt,
    })
    .from(events)
    .where(eq(events.id, eventId))
    .limit(1);
  if (!existing[0]) {
    return null;
  }

  if (options?.canPublish === false) {
    const prevMs = existing[0].publishedAt ? existing[0].publishedAt.getTime() : null;
    const nextMs = input.publishedAt ? input.publishedAt.getTime() : null;
    if (prevMs !== nextMs) {
      return { ok: false, code: "forbidden_publish", id: "", slug: "" };
    }
  }

  if (
    Number.isNaN(input.eventDateStart.getTime()) ||
    Number.isNaN(input.eventDateEnd.getTime()) ||
    input.eventDateEnd.getTime() <= input.eventDateStart.getTime()
  ) {
    return { ok: false, code: "invalid_dates", id: "", slug: "" };
  }

  if (normalizedParentId) {
    if (normalizedParentId === eventId) {
      return { ok: false, code: "invalid_parent", id: "", slug: "" };
    }
    const [parent, ownChild] = await Promise.all([
      db
        .select({ id: events.id, parentEventId: events.parentEventId })
        .from(events)
        .where(eq(events.id, normalizedParentId))
        .limit(1),
      db.select({ id: events.id }).from(events).where(eq(events.parentEventId, eventId)).limit(1),
    ]);
    if (!parent[0] || parent[0].parentEventId !== null || ownChild.length > 0) {
      return { ok: false, code: "invalid_parent", id: "", slug: "" };
    }
  }

  if (normalizedParentId !== existing[0].parentEventId) {
    const linkedAttendee = await db
      .select({ id: eventAttendees.id })
      .from(eventAttendees)
      .where(or(eq(eventAttendees.eventId, eventId), eq(eventAttendees.originalEventId, eventId)))
      .limit(1);
    if (linkedAttendee.length > 0) {
      return { ok: false, code: "cannot_reparent_with_attendees", id: "", slug: "" };
    }
  }

  let updated: Array<{ id: string; slug: string }>;
  try {
    updated = await db
      .update(events)
      .set({
        slug,
        titleSv: input.titleSv.trim(),
        titleEn: input.titleEn?.trim() || null,
        titleFi: input.titleFi?.trim() || null,
        contentSv: input.contentSv,
        contentEn: input.contentEn?.trim() || null,
        contentFi: input.contentFi?.trim() || null,
        eventDateStart: input.eventDateStart,
        eventDateEnd: input.eventDateEnd,
        signUpEnabled: input.signUpEnabled,
        requireRegistrationTerms: input.requireRegistrationTerms ?? true,
        signUpMembersOnly: input.signUpMembersOnly,
        signUpOpenMembers: input.signUpOpenMembers,
        signUpOpenOthers: input.signUpOpenOthers,
        signUpDeadline: input.signUpDeadline,
        signUpCancelling: input.signUpCancelling,
        signUpCancellingDeadline: input.signUpCancellingDeadline,
        signUpMaxParticipants: Math.max(0, input.signUpMaxParticipants),
        avecAllowed: input.avecAllowed,
        passcode: input.passcode?.trim() || null,
        captchaRequired: input.captchaRequired,
        titleShine: input.titleShine,
        template: input.template?.trim() || null,
        redirectLink: input.redirectLink?.trim() || null,
        backgroundImageKey: input.backgroundImageKey?.trim() || null,
        backgroundImageLayout: input.backgroundImageLayout,
        backgroundImageColor: input.backgroundImageKey?.trim()
          ? normalizeHexColor(input.backgroundImageColor)
          : null,
        parentEventId: normalizedParentId,
        publishedAt: input.publishedAt,
        updatedAt: now,
      })
      .where(eq(events.id, eventId))
      .returning({ id: events.id, slug: events.slug });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "duplicate_slug", id: "", slug: "" };
    }
    throw error;
  }
  if (updated[0]) {
    await purgeEventPublicCache(env, [existing[0].slug, updated[0].slug]);
  }
  return updated[0] ? { ok: true as const, ...updated[0] } : null;
}

export async function getAdminEventById(env: PlatformEnv, eventId: string) {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const rows = await db.select().from(events).where(eq(events.id, eventId)).limit(1);
  if (!rows[0]) return null;
  return {
    ...rows[0],
    backgroundImageUrl: rows[0].backgroundImageKey
      ? buildPublicMediaUrl(env, rows[0].backgroundImageKey)
      : null,
  };
}

export async function listEventRegistrationFieldsAdmin(env: PlatformEnv, eventId: string) {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  return db
    .select()
    .from(eventRegistrationFields)
    .where(eq(eventRegistrationFields.eventId, eventId))
    .orderBy(asc(eventRegistrationFields.choiceNumber));
}

export type RegistrationFieldMutationErrorCode =
  | "not_found"
  | "name_locked_by_attendees"
  | "empty_name"
  | "reserved_field_name"
  | "duplicate_field_name"
  | "empty_choices"
  | "duplicate_choice";

export async function addEventRegistrationField(
  env: PlatformEnv,
  input: {
    eventId: string;
    name: string;
    labelSv: string;
    labelEn?: string | null;
    labelFi?: string | null;
    fieldType: "text" | "choice" | "checkbox" | "number";
    required: boolean;
    publicInfo: boolean;
    hideForAvec?: boolean;
    choiceList: string;
    choiceNumber: number;
  },
): Promise<{ ok: true } | { ok: false; code: RegistrationFieldMutationErrorCode }> {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const existingFields = await db
    .select({ name: eventRegistrationFields.name })
    .from(eventRegistrationFields)
    .where(eq(eventRegistrationFields.eventId, input.eventId));
  const validation = validateRegistrationFieldDefinition(
    { name: input.name, fieldType: input.fieldType, choiceList: input.choiceList },
    existingFields.map((row) => row.name),
  );
  if (!validation.ok) {
    return { ok: false, code: validation.code };
  }
  await db.insert(eventRegistrationFields).values({
    id: crypto.randomUUID(),
    eventId: input.eventId,
    name: validation.normalizedName,
    labelSv: input.labelSv.trim(),
    labelEn: input.labelEn?.trim() || null,
    labelFi: input.labelFi?.trim() || null,
    fieldType: input.fieldType,
    required: input.required,
    publicInfo: input.publicInfo,
    hideForAvec: input.hideForAvec ?? false,
    choiceList: validation.normalizedChoiceList,
    choiceNumber: input.choiceNumber,
  });
  await purgeEventPublicCache(env, [await getEventSlugById(env, input.eventId)], false);
  return { ok: true };
}

export async function updateEventRegistrationField(
  env: PlatformEnv,
  fieldId: string,
  input: {
    name: string;
    labelSv: string;
    labelEn?: string | null;
    labelFi?: string | null;
    fieldType: "text" | "choice" | "checkbox" | "number";
    required: boolean;
    publicInfo: boolean;
    hideForAvec?: boolean;
    choiceList: string;
    choiceNumber: number;
  },
): Promise<{ ok: true } | { ok: false; code: RegistrationFieldMutationErrorCode }> {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const currentField = await db
    .select({ eventId: eventRegistrationFields.eventId, name: eventRegistrationFields.name })
    .from(eventRegistrationFields)
    .where(eq(eventRegistrationFields.id, fieldId))
    .limit(1);
  if (!currentField[0]) return { ok: false, code: "not_found" };

  const siblingFields = await db
    .select({ name: eventRegistrationFields.name })
    .from(eventRegistrationFields)
    .where(
      and(
        eq(eventRegistrationFields.eventId, currentField[0].eventId),
        ne(eventRegistrationFields.id, fieldId),
      ),
    );
  const validation = validateRegistrationFieldDefinition(
    { name: input.name, fieldType: input.fieldType, choiceList: input.choiceList },
    siblingFields.map((row) => row.name),
  );
  if (!validation.ok) {
    return { ok: false, code: validation.code };
  }

  if (currentField[0].name !== validation.normalizedName) {
    const registrations = await db
      .select({ id: eventAttendees.id })
      .from(eventAttendees)
      .where(
        or(
          eq(eventAttendees.eventId, currentField[0].eventId),
          eq(eventAttendees.originalEventId, currentField[0].eventId),
        ),
      )
      .limit(1);
    if (registrations.length > 0) return { ok: false, code: "name_locked_by_attendees" };
  }
  const updated = await db
    .update(eventRegistrationFields)
    .set({
      name: validation.normalizedName,
      labelSv: input.labelSv.trim(),
      labelEn: input.labelEn?.trim() || null,
      labelFi: input.labelFi?.trim() || null,
      fieldType: input.fieldType,
      required: input.required,
      publicInfo: input.publicInfo,
      hideForAvec: input.hideForAvec ?? false,
      choiceList: validation.normalizedChoiceList,
      choiceNumber: input.choiceNumber,
    })
    .where(eq(eventRegistrationFields.id, fieldId))
    .returning({ id: eventRegistrationFields.id });
  if (updated.length > 0) {
    await purgeEventPublicCache(env, [await getEventSlugById(env, currentField[0].eventId)], false);
    return { ok: true };
  }
  return { ok: false, code: "not_found" };
}

export async function deleteEventRegistrationField(env: PlatformEnv, fieldId: string) {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const currentField = await db
    .select({ eventId: eventRegistrationFields.eventId })
    .from(eventRegistrationFields)
    .where(eq(eventRegistrationFields.id, fieldId))
    .limit(1);
  const deleted = await db
    .delete(eventRegistrationFields)
    .where(eq(eventRegistrationFields.id, fieldId))
    .returning({ id: eventRegistrationFields.id });
  if (deleted.length > 0) {
    await purgeEventPublicCache(
      env,
      [currentField[0] ? await getEventSlugById(env, currentField[0].eventId) : null],
      false,
    );
  }
  return deleted.length > 0;
}

export async function reorderEventRegistrationFields(
  env: PlatformEnv,
  eventId: string,
  orderedFieldIds: string[],
) {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const existing = await db
    .select({ id: eventRegistrationFields.id })
    .from(eventRegistrationFields)
    .where(eq(eventRegistrationFields.eventId, eventId))
    .orderBy(asc(eventRegistrationFields.choiceNumber));
  const existingIds = new Set(existing.map((row) => row.id));
  const seenOrdered = new Set<string>();
  const validOrdered: string[] = [];
  for (const id of orderedFieldIds) {
    if (existingIds.has(id) && !seenOrdered.has(id)) {
      seenOrdered.add(id);
      validOrdered.push(id);
    }
  }
  const remaining = existing.map((row) => row.id).filter((id) => !seenOrdered.has(id));
  const finalOrder = [...validOrdered, ...remaining];
  if (finalOrder.length === 0) return { ok: true as const, count: 0 };

  const chunkSize = 40;
  for (let offset = 0; offset < finalOrder.length; offset += chunkSize) {
    const chunk = finalOrder.slice(offset, offset + chunkSize);
    const statements = chunk.map((fieldId, idx) =>
      db
        .update(eventRegistrationFields)
        .set({ choiceNumber: (offset + idx + 1) * 10 })
        .where(
          and(
            eq(eventRegistrationFields.id, fieldId),
            eq(eventRegistrationFields.eventId, eventId),
          ),
        ),
    );
    const [first, ...rest] = statements;
    if (first) {
      await db.batch([first, ...rest]);
    }
  }
  await purgeEventPublicCache(env, [await getEventSlugById(env, eventId)], false);
  return { ok: true as const, count: finalOrder.length };
}

export async function bulkSetEventsPublished(
  env: PlatformEnv,
  eventIds: string[],
  published: boolean,
) {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const ids = Array.from(new Set(eventIds)).slice(0, 50);
  if (ids.length === 0) return { updated: 0 };
  const slugs = await getEventSlugsByIds(env, ids);
  const now = new Date();
  await db
    .update(events)
    .set({ publishedAt: published ? now : null, updatedAt: now })
    .where(inArray(events.id, ids));
  await purgeEventPublicCache(env, slugs);
  return { updated: ids.length };
}

export async function deleteAdminEvent(
  env: PlatformEnv,
  eventId: string,
  actorUserId?: string,
  options?: { allowDeleteInvoices?: boolean },
): Promise<{ ok: true } | { ok: false; code: "not_found" | "has_invoice" }> {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const existing = await db
    .select({
      id: events.id,
      slug: events.slug,
      titleSv: events.titleSv,
      parentEventId: events.parentEventId,
      backgroundImageKey: events.backgroundImageKey,
    })
    .from(events)
    .where(eq(events.id, eventId))
    .limit(1);
  if (!existing[0]) {
    return { ok: false, code: "not_found" };
  }

  if (options?.allowDeleteInvoices === false) {
    const invoiceRows = await db
      .select({ id: eventInvoices.id })
      .from(eventInvoices)
      .where(
        or(
          eq(eventInvoices.eventId, eventId),
          sql`${eventInvoices.attendeeId} IN (SELECT id FROM event_attendees WHERE event_id = ${eventId})`,
        ),
      )
      .limit(1);
    if (invoiceRows.length > 0) {
      return { ok: false, code: "has_invoice" };
    }
  }

  const parentSlug = existing[0].parentEventId
    ? await getEventSlugById(env, existing[0].parentEventId)
    : null;
  const now = new Date();
  const auditStatement = actorUserId
    ? [
        db.insert(adminAuditLog).values({
          id: crypto.randomUUID(),
          actorUserId,
          action: "event.delete",
          targetType: "event",
          targetId: eventId,
          summary: `Deleted event ${existing[0].titleSv} (${existing[0].slug})`,
          detailsJson: JSON.stringify({ slug: existing[0].slug }),
          createdAt: now,
        }),
      ]
    : [];

  if (options?.allowDeleteInvoices === false) {
    const noInvoicesGuard = sql`NOT EXISTS (SELECT 1 FROM ${eventInvoices} WHERE ${eventInvoices.eventId} = ${eventId} OR ${eventInvoices.attendeeId} IN (SELECT id FROM ${eventAttendees} WHERE event_id = ${eventId}))`;
    const [, deletedEvents] = await db.batch([
      db
        .update(events)
        .set({ parentEventId: null, updatedAt: now })
        .where(and(eq(events.parentEventId, eventId), noInvoicesGuard)),
      db
        .delete(events)
        .where(and(eq(events.id, eventId), noInvoicesGuard))
        .returning({ id: events.id }),
    ]);
    if (deletedEvents.length === 0) {
      return { ok: false, code: "has_invoice" };
    }
    if (auditStatement[0]) {
      await auditStatement[0];
    }
  } else {
    await db.batch([
      db
        .delete(eventInvoices)
        .where(
          or(
            eq(eventInvoices.eventId, eventId),
            sql`${eventInvoices.attendeeId} IN (SELECT id FROM event_attendees WHERE event_id = ${eventId})`,
          ),
        ),
      db
        .update(events)
        .set({ parentEventId: null, updatedAt: now })
        .where(eq(events.parentEventId, eventId)),
      db.delete(events).where(eq(events.id, eventId)),
      ...auditStatement,
    ]);
  }

  if (existing[0].parentEventId) {
    await notifyEventRoomInvalidated(env, existing[0].parentEventId, [parentSlug]);
  }
  await deleteEventBackgroundBestEffort(env, existing[0].backgroundImageKey);
  await purgeEventPublicCache(env, [existing[0].slug, parentSlug]);
  return { ok: true };
}
