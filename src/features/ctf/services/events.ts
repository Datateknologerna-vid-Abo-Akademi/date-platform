import { and, count, desc, eq, isNotNull, lte, sql } from "drizzle-orm";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { ctfEvents, ctfFlags, ctfPostMortems } from "../schema";
import { isCtfEnded, isCtfOpen, isCtfPublished, isPostMortemVisible } from "../validation";
import { CTF_FLAG_CREATION_ORDER, CtfDuplicateSlugError, selectCtfFlagsAdmin } from "./shared";

export async function listPublishedCtfEvents(env: PlatformEnv, limit = 50, now = new Date()) {
  const association = getAssociationConfig(env);
  if (!association.features.ctf) return [];
  const db = createDb(env.DB);
  return db
    .select()
    .from(ctfEvents)
    .where(and(isNotNull(ctfEvents.publishedAt), lte(ctfEvents.publishedAt, now)))
    .orderBy(desc(ctfEvents.startDate))
    .limit(limit);
}

export async function getPublishedCtfBySlug(env: PlatformEnv, slug: string, now = new Date()) {
  const association = getAssociationConfig(env);
  if (!association.features.ctf) return null;
  const db = createDb(env.DB);
  const ctf = await db.query.ctfEvents.findFirst({ where: eq(ctfEvents.slug, slug) });
  if (!ctf || !isCtfPublished(ctf, now)) return null;

  const isOpen = isCtfOpen(ctf, now);
  const isEnded = isCtfEnded(ctf, now);
  if (!isOpen) {
    return {
      ctf,
      flags: [],
      isOpen: false,
      isEnded: false,
      hasVisiblePostMortem: false,
    };
  }

  const [flags, pm] = await Promise.all([
    db
      .select({
        id: ctfFlags.id,
        slug: ctfFlags.slug,
        title: ctfFlags.title,
        clues: ctfFlags.clues,
        solverId: ctfFlags.solverId,
        solvedAt: ctfFlags.solvedAt,
      })
      .from(ctfFlags)
      .where(eq(ctfFlags.ctfId, ctf.id))
      .orderBy(...CTF_FLAG_CREATION_ORDER),
    db.query.ctfPostMortems.findFirst({ where: eq(ctfPostMortems.ctfId, ctf.id) }),
  ]);

  const hasVisiblePostMortem = Boolean(
    pm && isPostMortemVisible({ isAuthenticated: true, ctf, postMortem: pm, now }),
  );

  return { ctf, flags, isOpen, isEnded, hasVisiblePostMortem };
}

export async function listCtfEventsAdmin(
  env: PlatformEnv,
  options: { includeEvents?: boolean; includePostMortems?: boolean } = {},
) {
  const includeEvents = options.includeEvents ?? true;
  const includePostMortems = options.includePostMortems ?? true;
  const db = createDb(env.DB);
  const [events, flags, postMortems] = await Promise.all([
    db.select().from(ctfEvents).orderBy(desc(ctfEvents.startDate)),
    includeEvents ? db.select().from(ctfFlags) : Promise.resolve([]),
    includePostMortems ? db.select().from(ctfPostMortems) : Promise.resolve([]),
  ]);
  const flagCount = new Map<string, number>();
  for (const flag of flags) flagCount.set(flag.ctfId, (flagCount.get(flag.ctfId) ?? 0) + 1);
  const postMortemByCtf = new Map(postMortems.map((row) => [row.ctfId, row]));
  return events.map((event) => ({
    event: includeEvents ? event : { ...event, contentSv: "", contentEn: null, contentFi: null },
    flagCount: includeEvents ? (flagCount.get(event.id) ?? 0) : 0,
    postMortem: includePostMortems ? (postMortemByCtf.get(event.id) ?? null) : null,
  }));
}

export type CtfAdminListParams = {
  query?: string;
  status?: "all" | "published" | "scheduled" | "draft";
  page?: number;
  pageSize?: number;
};

export async function listCtfEventsAdminPage(env: PlatformEnv, params: CtfAdminListParams = {}) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const nowMs = Date.now();
  const conditions = [];

  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${ctfEvents.titleSv}) LIKE ${pattern} OR LOWER(COALESCE(${ctfEvents.titleEn}, '')) LIKE ${pattern} OR LOWER(COALESCE(${ctfEvents.titleFi}, '')) LIKE ${pattern} OR LOWER(${ctfEvents.slug}) LIKE ${pattern})`,
    );
  }
  if (params.status === "published") {
    conditions.push(
      sql`${ctfEvents.publishedAt} IS NOT NULL AND ${ctfEvents.publishedAt} <= ${nowMs}`,
    );
  } else if (params.status === "scheduled") {
    conditions.push(
      sql`${ctfEvents.publishedAt} IS NOT NULL AND ${ctfEvents.publishedAt} > ${nowMs}`,
    );
  } else if (params.status === "draft") {
    conditions.push(sql`${ctfEvents.publishedAt} IS NULL`);
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const buildRowsQuery = (offset: number) =>
    db
      .select({
        id: ctfEvents.id,
        slug: ctfEvents.slug,
        titleSv: ctfEvents.titleSv,
        startDate: ctfEvents.startDate,
        endDate: ctfEvents.endDate,
        publishedAt: ctfEvents.publishedAt,
        createdAt: ctfEvents.createdAt,
        flagCount: count(ctfFlags.id),
      })
      .from(ctfEvents)
      .leftJoin(ctfFlags, eq(ctfFlags.ctfId, ctfEvents.id))
      .where(whereClause)
      .groupBy(ctfEvents.id)
      .orderBy(desc(ctfEvents.startDate), desc(ctfEvents.createdAt))
      .limit(pageSize)
      .offset(offset);

  const [countRows, initialRows] = await db.batch([
    db.select({ total: count() }).from(ctfEvents).where(whereClause),
    buildRowsQuery((requestedPage - 1) * pageSize),
  ]);
  const totalCount = Number(countRows[0]?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const rows =
    page === requestedPage || totalCount === 0
      ? initialRows
      : await buildRowsQuery((page - 1) * pageSize);

  return {
    items: rows.map((row) => ({ ...row, flagCount: Number(row.flagCount) })),
    totalCount,
    page,
    pageSize,
    totalPages,
  };
}

export async function getCtfEventAdmin(
  env: PlatformEnv,
  eventId: string,
  options: { includeEvent?: boolean; includeFlags?: boolean; includePostMortem?: boolean } = {},
) {
  const includeEvent = options.includeEvent ?? true;
  const includeFlags = options.includeFlags ?? false;
  const includePostMortem = options.includePostMortem ?? false;
  const db = createDb(env.DB);
  const [event] = await db.select().from(ctfEvents).where(eq(ctfEvents.id, eventId)).limit(1);
  if (!event) return null;

  const [flags, postMortem] = await Promise.all([
    includeFlags ? selectCtfFlagsAdmin(db, eventId) : Promise.resolve([]),
    includePostMortem
      ? db.query.ctfPostMortems.findFirst({ where: eq(ctfPostMortems.ctfId, eventId) })
      : Promise.resolve(null),
  ]);

  return {
    event: includeEvent ? event : { ...event, contentSv: "", contentEn: null, contentFi: null },
    flags,
    postMortem: postMortem ?? null,
  };
}

export async function createCtfEvent(
  env: PlatformEnv,
  input: {
    slug: string;
    titleSv: string;
    titleEn?: string | null;
    titleFi?: string | null;
    contentSv: string;
    contentEn?: string | null;
    contentFi?: string | null;
    startDate: Date;
    endDate: Date;
    publishImmediately: boolean;
    publishedAt?: Date | null;
  },
) {
  const db = createDb(env.DB);
  const now = new Date();
  const id = crypto.randomUUID();
  const resolvedPublishedAt =
    input.publishedAt !== undefined ? input.publishedAt : input.publishImmediately ? now : null;
  try {
    await db.insert(ctfEvents).values({
      id,
      slug: input.slug,
      titleSv: input.titleSv,
      titleEn: input.titleEn?.trim() || null,
      titleFi: input.titleFi?.trim() || null,
      contentSv: input.contentSv,
      contentEn: input.contentEn || null,
      contentFi: input.contentFi || null,
      startDate: input.startDate,
      endDate: input.endDate,
      publishedAt: resolvedPublishedAt,
      createdAt: now,
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new CtfDuplicateSlugError(input.slug);
    }
    throw error;
  }
  return { id, slug: input.slug };
}

export async function updateCtfEvent(
  env: PlatformEnv,
  eventId: string,
  patch: {
    titleSv?: string;
    titleEn?: string | null;
    titleFi?: string | null;
    contentSv?: string;
    contentEn?: string | null;
    contentFi?: string | null;
    startDate?: Date;
    endDate?: Date;
    published?: boolean;
    publishedAt?: Date | null;
  },
) {
  const db = createDb(env.DB);
  if (patch.startDate !== undefined || patch.endDate !== undefined) {
    if (patch.startDate !== undefined && patch.endDate !== undefined) {
      if (patch.endDate.getTime() <= patch.startDate.getTime()) return false;
    } else {
      const existing = await db
        .select({ startDate: ctfEvents.startDate, endDate: ctfEvents.endDate })
        .from(ctfEvents)
        .where(eq(ctfEvents.id, eventId))
        .limit(1);
      if (!existing[0]) return false;
      const effectiveStart = patch.startDate ?? existing[0].startDate;
      const effectiveEnd = patch.endDate ?? existing[0].endDate;
      if (effectiveEnd.getTime() <= effectiveStart.getTime()) return false;
    }
  }
  const nowMs = Date.now();
  const updated = await db
    .update(ctfEvents)
    .set({
      ...(patch.titleSv !== undefined ? { titleSv: patch.titleSv } : {}),
      ...(patch.titleEn !== undefined ? { titleEn: patch.titleEn?.trim() || null } : {}),
      ...(patch.titleFi !== undefined ? { titleFi: patch.titleFi?.trim() || null } : {}),
      ...(patch.contentSv !== undefined ? { contentSv: patch.contentSv } : {}),
      ...(patch.contentEn !== undefined ? { contentEn: patch.contentEn || null } : {}),
      ...(patch.contentFi !== undefined ? { contentFi: patch.contentFi || null } : {}),
      ...(patch.startDate !== undefined ? { startDate: patch.startDate } : {}),
      ...(patch.endDate !== undefined ? { endDate: patch.endDate } : {}),
      ...(patch.publishedAt !== undefined
        ? { publishedAt: patch.publishedAt }
        : patch.published !== undefined
          ? {
              publishedAt: patch.published
                ? sql`COALESCE(${ctfEvents.publishedAt}, ${nowMs})`
                : null,
            }
          : {}),
    })
    .where(eq(ctfEvents.id, eventId))
    .returning({ id: ctfEvents.id });
  return updated.length > 0;
}

export async function deleteCtfEvent(env: PlatformEnv, eventId: string) {
  const db = createDb(env.DB);
  const deleted = await db
    .delete(ctfEvents)
    .where(eq(ctfEvents.id, eventId))
    .returning({ id: ctfEvents.id });
  return deleted.length > 0;
}
