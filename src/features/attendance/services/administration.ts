import { and, asc, count, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { pollQuestions } from "@/features/polls/schema";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import type { PlatformEnv } from "@/platform/env";
import {
  attendanceChanges,
  attendanceEvents,
  attendanceNonMembers,
  attendancePolls,
} from "../schema";
import { validateAttendanceEventTimes } from "../validation";
import {
  notifyAttendanceRoomInvalidate,
  type PublicAttendanceEvent,
  projectPublicAttendanceEvent,
} from "./shared";

function generateBase32Secret(length = 32): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let secret = "";
  for (let i = 0; i < length; i++) {
    secret += alphabet[(bytes[i] ?? 0) % alphabet.length];
  }
  return secret;
}

export type AttendanceEventAdminListParams = {
  query?: string;
  guests?: "all" | "allowed" | "members_only";
  page?: number;
  pageSize?: number;
};

export async function listAttendanceEventsAdminPage(
  env: PlatformEnv,
  params: AttendanceEventAdminListParams = {},
) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${attendanceEvents.title}) LIKE ${pattern} OR LOWER(${attendanceEvents.slug}) LIKE ${pattern} OR LOWER(${attendanceEvents.description}) LIKE ${pattern})`,
    );
  }
  if (params.guests === "allowed") {
    conditions.push(eq(attendanceEvents.allowNonMembers, true));
  } else if (params.guests === "members_only") {
    conditions.push(eq(attendanceEvents.allowNonMembers, false));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const [countRow] = await db.select({ total: count() }).from(attendanceEvents).where(whereClause);
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;
  const rows = await db
    .select()
    .from(attendanceEvents)
    .where(whereClause)
    .orderBy(desc(attendanceEvents.startAt), asc(attendanceEvents.id))
    .limit(pageSize)
    .offset(offset);

  const participantCounts = new Map<string, number>();
  const eventIds = rows.map((row) => row.id);
  for (let i = 0; i < eventIds.length; i += 50) {
    const chunk = eventIds.slice(i, i + 50);
    const counts = await db
      .select({
        eventId: attendanceChanges.eventId,
        total: sql<number>`COUNT(DISTINCT COALESCE('u:' || ${attendanceChanges.userId}, 'n:' || ${attendanceChanges.nonMemberId}))`,
      })
      .from(attendanceChanges)
      .where(inArray(attendanceChanges.eventId, chunk))
      .groupBy(attendanceChanges.eventId);
    for (const row of counts) {
      participantCounts.set(row.eventId, Number(row.total ?? 0));
    }
  }

  return {
    items: rows.map((row) => ({
      ...projectPublicAttendanceEvent(row),
      participantCount: participantCounts.get(row.id) ?? 0,
    })),
    totalCount,
    page,
    pageSize,
    totalPages,
  };
}

export async function getAttendanceEventAdmin(env: PlatformEnv, id: string) {
  const db = createDb(env.DB);
  const row = await db.query.attendanceEvents.findFirst({
    where: eq(attendanceEvents.id, id),
  });
  return row ? projectPublicAttendanceEvent(row) : null;
}

export type AttendanceNonMemberAdminListParams = {
  query?: string;
  page?: number;
  pageSize?: number;
};

export async function listAttendanceNonMembersAdminPage(
  env: PlatformEnv,
  params: AttendanceNonMemberAdminListParams = {},
) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${attendanceNonMembers.name}) LIKE ${pattern} OR LOWER(${attendanceNonMembers.normalizedName}) LIKE ${pattern})`,
    );
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const [countRow] = await db
    .select({ total: count() })
    .from(attendanceNonMembers)
    .where(whereClause);
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;
  const items = await db
    .select()
    .from(attendanceNonMembers)
    .where(whereClause)
    .orderBy(asc(attendanceNonMembers.name), asc(attendanceNonMembers.id))
    .limit(pageSize)
    .offset(offset);
  return { items, totalCount, page, pageSize, totalPages };
}

export async function listAttendanceEventsAdmin(
  env: PlatformEnv,
): Promise<PublicAttendanceEvent[]> {
  const db = createDb(env.DB);
  const rows = await db
    .select()
    .from(attendanceEvents)
    .orderBy(desc(attendanceEvents.startAt))
    .limit(200);
  return rows.map(projectPublicAttendanceEvent);
}

export type CreateAttendanceEventAdminResult =
  | { ok: true; id: string; slug: string }
  | {
      ok: false;
      code: "duplicate_slug" | "end_not_after_start" | "invalid_code_validity";
      id: "";
      slug: "";
    };

export async function createAttendanceEventAdmin(
  env: PlatformEnv,
  input: {
    slug: string;
    title: string;
    description?: string;
    startAt: Date;
    endAt?: Date | null;
    allowNonMembers: boolean;
    codeValiditySeconds?: number;
  },
): Promise<CreateAttendanceEventAdminResult> {
  const codeValiditySeconds = input.codeValiditySeconds ?? 30;
  const timeCheck = validateAttendanceEventTimes(
    input.startAt,
    input.endAt ?? null,
    codeValiditySeconds,
  );
  if (!timeCheck.ok) {
    return { ok: false, code: timeCheck.code, id: "", slug: "" };
  }
  const db = createDb(env.DB);
  const id = crypto.randomUUID();
  const slug = input.slug.trim();
  try {
    await db.insert(attendanceEvents).values({
      id,
      slug,
      title: input.title.trim(),
      description: (input.description ?? "").trim(),
      startAt: input.startAt,
      endAt: input.endAt ?? null,
      allowNonMembers: input.allowNonMembers,
      codeSecret: generateBase32Secret(32),
      codeValiditySeconds,
      createdAt: new Date(),
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "duplicate_slug", id: "", slug: "" };
    }
    throw error;
  }
  return { ok: true, id, slug };
}

export async function updateAttendanceEventAdmin(
  env: PlatformEnv,
  id: string,
  patch: {
    title?: string;
    description?: string;
    startAt?: Date;
    allowNonMembers?: boolean;
    endAt?: Date | null;
    codeValiditySeconds?: number;
  },
): Promise<
  { ok: true } | { ok: false; code: "not_found" | "end_not_after_start" | "invalid_code_validity" }
> {
  const db = createDb(env.DB);
  const existing = await db.query.attendanceEvents.findFirst({
    where: eq(attendanceEvents.id, id),
    columns: {
      id: true,
      startAt: true,
      endAt: true,
      codeValiditySeconds: true,
    },
  });
  if (!existing) {
    return { ok: false, code: "not_found" };
  }
  const nextStartAt = patch.startAt ?? existing.startAt;
  const nextEndAt = patch.endAt !== undefined ? patch.endAt : existing.endAt;
  const nextCodeValiditySeconds = patch.codeValiditySeconds ?? existing.codeValiditySeconds;
  const timeCheck = validateAttendanceEventTimes(nextStartAt, nextEndAt, nextCodeValiditySeconds);
  if (!timeCheck.ok) {
    return { ok: false, code: timeCheck.code };
  }
  const updated = await db
    .update(attendanceEvents)
    .set({
      ...(patch.title !== undefined ? { title: patch.title.trim() } : {}),
      ...(patch.description !== undefined ? { description: patch.description.trim() } : {}),
      ...(patch.startAt !== undefined ? { startAt: patch.startAt } : {}),
      ...(patch.allowNonMembers !== undefined ? { allowNonMembers: patch.allowNonMembers } : {}),
      ...(patch.endAt !== undefined ? { endAt: patch.endAt } : {}),
      ...(patch.codeValiditySeconds !== undefined
        ? { codeValiditySeconds: patch.codeValiditySeconds }
        : {}),
    })
    .where(eq(attendanceEvents.id, id))
    .returning({ id: attendanceEvents.id });
  return updated.length > 0 ? { ok: true } : { ok: false, code: "not_found" };
}

export async function rotateAttendanceCodeSecretAdmin(
  env: PlatformEnv,
  id: string,
): Promise<{ ok: true } | { ok: false; code: "not_found" }> {
  const db = createDb(env.DB);
  const updated = await db
    .update(attendanceEvents)
    .set({ codeSecret: generateBase32Secret(32) })
    .where(eq(attendanceEvents.id, id))
    .returning({ id: attendanceEvents.id, slug: attendanceEvents.slug });
  if (!updated[0]) {
    return { ok: false, code: "not_found" };
  }
  await notifyAttendanceRoomInvalidate(env, updated[0].slug);
  return { ok: true };
}

export async function deleteAttendanceEventAdmin(
  env: PlatformEnv,
  id: string,
): Promise<{ ok: true } | { ok: false; code: "has_linked_polls" | "not_found" }> {
  const db = createDb(env.DB);
  const linkedPoll = await db
    .select({ id: attendancePolls.id })
    .from(attendancePolls)
    .where(eq(attendancePolls.eventId, id))
    .limit(1);
  if (linkedPoll.length > 0) {
    return { ok: false, code: "has_linked_polls" };
  }
  try {
    const deleted = await db.delete(attendanceEvents).where(eq(attendanceEvents.id, id)).returning({
      id: attendanceEvents.id,
    });
    return deleted.length > 0 ? { ok: true } : { ok: false, code: "not_found" };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.toLowerCase().includes("foreign key")) {
      return { ok: false, code: "has_linked_polls" };
    }
    throw error;
  }
}

export async function listAttendanceNonMembersAdmin(env: PlatformEnv) {
  const db = createDb(env.DB);
  return db.select().from(attendanceNonMembers).orderBy(asc(attendanceNonMembers.name)).limit(300);
}

export async function deleteAttendanceNonMemberAdmin(env: PlatformEnv, id: string) {
  const db = createDb(env.DB);
  const affectedEvents = await db
    .selectDistinct({ slug: attendanceEvents.slug })
    .from(attendanceChanges)
    .innerJoin(attendanceEvents, eq(attendanceChanges.eventId, attendanceEvents.id))
    .where(eq(attendanceChanges.nonMemberId, id));
  const deleted = await db
    .delete(attendanceNonMembers)
    .where(eq(attendanceNonMembers.id, id))
    .returning({ id: attendanceNonMembers.id });
  if (deleted.length === 0) {
    return { ok: false as const };
  }
  await Promise.all(affectedEvents.map((row) => notifyAttendanceRoomInvalidate(env, row.slug)));
  return { ok: true as const };
}

export type AttendancePollLinksAdminListParams = {
  query?: string;
  page?: number;
  pageSize?: number;
};

export async function listAttendancePollLinksAdminPage(
  env: PlatformEnv,
  params: AttendancePollLinksAdminListParams = {},
) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${pollQuestions.questionSv}) LIKE ${pattern} OR LOWER(${attendanceEvents.title}) LIKE ${pattern} OR LOWER(${attendanceEvents.slug}) LIKE ${pattern})`,
    );
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const eventJoin = eq(attendancePolls.eventId, attendanceEvents.id);
  const pollJoin = eq(attendancePolls.questionId, pollQuestions.id);
  const [countRow] = await db
    .select({ total: count() })
    .from(attendancePolls)
    .innerJoin(attendanceEvents, eventJoin)
    .innerJoin(pollQuestions, pollJoin)
    .where(whereClause);
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const items = await db
    .select({
      id: attendancePolls.id,
      eventId: attendancePolls.eventId,
      eventTitle: attendanceEvents.title,
      eventSlug: attendanceEvents.slug,
      questionId: attendancePolls.questionId,
      questionText: pollQuestions.questionSv,
      publishedAt: pollQuestions.publishedAt,
      closedAt: pollQuestions.closesAt,
    })
    .from(attendancePolls)
    .innerJoin(attendanceEvents, eventJoin)
    .innerJoin(pollQuestions, pollJoin)
    .where(whereClause)
    .orderBy(desc(attendanceEvents.startAt), desc(pollQuestions.createdAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return { items, totalCount, page, pageSize, totalPages };
}

export async function listAvailableAttendancePollsAdmin(env: PlatformEnv, limit = 200) {
  const db = createDb(env.DB);
  const linked = db.select({ questionId: attendancePolls.questionId }).from(attendancePolls);
  return db
    .select({
      id: pollQuestions.id,
      questionText: pollQuestions.questionSv,
      publishedAt: pollQuestions.publishedAt,
      closedAt: pollQuestions.closesAt,
    })
    .from(pollQuestions)
    .where(notInArray(pollQuestions.id, linked))
    .orderBy(desc(pollQuestions.createdAt))
    .limit(Math.min(Math.max(limit, 1), 200));
}

export async function listAttendancePollsAdmin(env: PlatformEnv) {
  const db = createDb(env.DB);
  const [links, polls] = await Promise.all([
    db
      .select({
        id: attendancePolls.id,
        eventId: attendancePolls.eventId,
        eventTitle: attendanceEvents.title,
        eventSlug: attendanceEvents.slug,
        questionId: attendancePolls.questionId,
        questionText: pollQuestions.questionSv,
        publishedAt: pollQuestions.publishedAt,
        closedAt: pollQuestions.closesAt,
      })
      .from(attendancePolls)
      .innerJoin(attendanceEvents, eq(attendancePolls.eventId, attendanceEvents.id))
      .innerJoin(pollQuestions, eq(attendancePolls.questionId, pollQuestions.id))
      .orderBy(desc(attendanceEvents.startAt), desc(pollQuestions.createdAt)),
    db
      .select({
        id: pollQuestions.id,
        questionText: pollQuestions.questionSv,
        publishedAt: pollQuestions.publishedAt,
        closedAt: pollQuestions.closesAt,
      })
      .from(pollQuestions)
      .orderBy(desc(pollQuestions.createdAt))
      .limit(200),
  ]);
  const linkedQuestionIds = new Set(links.map((link) => link.questionId));
  return {
    links,
    availablePolls: polls.filter((poll) => !linkedQuestionIds.has(poll.id)),
  };
}

export async function hasAttendancePollLink(
  env: PlatformEnv,
  questionId: string,
): Promise<boolean> {
  const db = createDb(env.DB);
  const existing = await db
    .select({ id: attendancePolls.id })
    .from(attendancePolls)
    .where(eq(attendancePolls.questionId, questionId))
    .limit(1);
  return existing.length > 0;
}

export async function linkAttendancePollAdmin(
  env: PlatformEnv,
  input: { eventId: string; questionId: string },
  options?: { mode?: "create" | "update" | "upsert" },
): Promise<
  | { ok: true; id: string }
  | {
      ok: false;
      code: "event_not_found" | "poll_not_found" | "already_linked" | "link_not_found";
    }
> {
  const db = createDb(env.DB);
  const mode = options?.mode ?? "upsert";
  const [eventRow, pollRow] = await Promise.all([
    db
      .select({ id: attendanceEvents.id })
      .from(attendanceEvents)
      .where(eq(attendanceEvents.id, input.eventId))
      .limit(1),
    db
      .select({ id: pollQuestions.id })
      .from(pollQuestions)
      .where(eq(pollQuestions.id, input.questionId))
      .limit(1),
  ]);
  if (!eventRow[0]) return { ok: false, code: "event_not_found" };
  if (!pollRow[0]) return { ok: false, code: "poll_not_found" };

  if (mode === "update") {
    const updated = await db
      .update(attendancePolls)
      .set({ eventId: input.eventId })
      .where(eq(attendancePolls.questionId, input.questionId))
      .returning({ id: attendancePolls.id });
    if (!updated[0]) return { ok: false, code: "link_not_found" };
    return { ok: true, id: updated[0].id };
  }

  if (mode === "create") {
    const id = crypto.randomUUID();
    try {
      await db.insert(attendancePolls).values({
        id,
        eventId: input.eventId,
        questionId: input.questionId,
      });
      return { ok: true, id };
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        return { ok: false, code: "already_linked" };
      }
      throw error;
    }
  }

  const existing = await db
    .select({ id: attendancePolls.id })
    .from(attendancePolls)
    .where(eq(attendancePolls.questionId, input.questionId))
    .limit(1);
  if (existing[0]) {
    await db
      .update(attendancePolls)
      .set({ eventId: input.eventId })
      .where(eq(attendancePolls.id, existing[0].id));
    return { ok: true, id: existing[0].id };
  }
  const id = crypto.randomUUID();
  try {
    await db.insert(attendancePolls).values({
      id,
      eventId: input.eventId,
      questionId: input.questionId,
    });
    return { ok: true, id };
  } catch (error) {
    if (!isUniqueConstraintError(error)) {
      throw error;
    }
    const updated = await db
      .update(attendancePolls)
      .set({ eventId: input.eventId })
      .where(eq(attendancePolls.questionId, input.questionId))
      .returning({ id: attendancePolls.id });
    if (!updated[0]) {
      return { ok: false, code: "already_linked" };
    }
    return { ok: true, id: updated[0].id };
  }
}

export async function unlinkAttendancePollAdmin(env: PlatformEnv, id: string) {
  const db = createDb(env.DB);
  const deleted = await db
    .delete(attendancePolls)
    .where(eq(attendancePolls.id, id))
    .returning({ id: attendancePolls.id });
  return deleted.length > 0 ? { ok: true as const } : { ok: false as const };
}
