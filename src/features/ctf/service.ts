import { and, asc, count, desc, eq, isNotNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { constantTimeEqualHashedStrings } from "@/platform/security/encoding";
import { ctfEvents, ctfFlags, ctfGuesses, ctfPostMortems } from "./schema";
import { isCtfEnded, isCtfOpen, isCtfPublished, isPostMortemVisible } from "./validation";

export { isCtfEnded, isCtfOpen, isCtfPublished, isPostMortemVisible };

// Sort CTF flags in creation order (legacy PK for migrated rows, SQLite rowid
// for newly created rows, with id as deterministic tie-breaker) so numbered
// flags ("Flag 2", "Flag 10") never sort lexicographically.
const CTF_FLAG_CREATION_ORDER = [
  sql`${ctfFlags.legacyId} IS NULL ASC`,
  asc(ctfFlags.legacyId),
  sql`ctf_flags.rowid ASC`,
  asc(ctfFlags.id),
] as const;

export class CtfDuplicateSlugError extends Error {
  readonly code = "duplicate_slug" as const;

  constructor(slug: string) {
    super(`CTF slug already exists: ${slug}`);
    this.name = "CtfDuplicateSlugError";
  }
}

function isForeignKeyConstraintError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && !seen.has(current)) {
    seen.add(current);
    const message =
      current instanceof Error
        ? current.message.toLowerCase()
        : typeof current === "string"
          ? current.toLowerCase()
          : "";
    if (
      message.includes("foreign key constraint") ||
      message.includes("constraint failed: foreign key")
    ) {
      return true;
    }
    if (typeof current !== "object" || current === null) break;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * Records a CTF flag guess. On correct guess, awards first-blood solver ONLY if
 * the flag is unsolved AND the user has not already solved another flag in this CTF.
 */
export async function submitCtfFlagGuess(
  env: PlatformEnv,
  input: {
    ctfSlug: string;
    flagSlug: string;
    userId: string;
    guess: string;
    now?: Date;
  },
) {
  const association = getAssociationConfig(env);
  if (!association.features.ctf) {
    return { ok: false as const, code: "ctf_disabled" as const };
  }

  const now = input.now ?? new Date();
  const db = createDb(env.DB);
  const ctf = await db.query.ctfEvents.findFirst({ where: eq(ctfEvents.slug, input.ctfSlug) });
  if (!ctf || !isCtfOpen(ctf, now)) {
    return { ok: false as const, code: "ctf_not_open" as const };
  }

  const flag = await db.query.ctfFlags.findFirst({
    where: and(eq(ctfFlags.ctfId, ctf.id), eq(ctfFlags.slug, input.flagSlug)),
  });
  if (!flag) {
    return { ok: false as const, code: "flag_not_found" as const };
  }

  const trimmedGuess = input.guess.trim();
  const correct = await constantTimeEqualHashedStrings(trimmedGuess, flag.flagValue);
  await db.insert(ctfGuesses).values({
    id: crypto.randomUUID(),
    ctfId: ctf.id,
    flagId: flag.id,
    userId: input.userId,
    guess: trimmedGuess,
    correct,
    createdAt: now,
  });

  if (!correct) {
    return { ok: true as const, correct: false, awardedFirstBlood: false };
  }

  let awardedFirstBlood = false;
  if (!isCtfEnded(ctf, now)) {
    const updated = await env.DB.prepare(
      `UPDATE ctf_flags
       SET solver_id = ?, solved_at = ?
       WHERE id = ?
         AND ctf_id = ?
         AND solver_id IS NULL
         AND NOT EXISTS (
           SELECT 1
           FROM ctf_flags AS existing
           WHERE existing.ctf_id = ? AND existing.solver_id = ?
         )
       RETURNING id`,
    )
      .bind(input.userId, now.getTime(), flag.id, ctf.id, ctf.id, input.userId)
      .all<{ id: string }>();
    awardedFirstBlood = (updated.results?.length ?? 0) > 0;
  }

  return { ok: true as const, correct: true, awardedFirstBlood };
}

export async function getVisiblePostMortem(
  env: PlatformEnv,
  ctfSlug: string,
  isAuthenticated: boolean,
) {
  const association = getAssociationConfig(env);
  if (!association.features.ctf || !isAuthenticated) {
    return null;
  }
  const db = createDb(env.DB);
  const [joined] = await db
    .select({ ctf: ctfEvents, postMortem: ctfPostMortems })
    .from(ctfEvents)
    .innerJoin(ctfPostMortems, eq(ctfPostMortems.ctfId, ctfEvents.id))
    .where(eq(ctfEvents.slug, ctfSlug))
    .limit(1);
  if (!joined) return null;
  const { ctf, postMortem: pm } = joined;
  if (!isPostMortemVisible({ isAuthenticated, ctf, postMortem: pm })) {
    return null;
  }

  const [flagRows, guessCounts] = await db.batch([
    db
      .select({
        flag: ctfFlags,
        solverName: user.name,
        solverUsername: user.username,
      })
      .from(ctfFlags)
      .leftJoin(user, eq(ctfFlags.solverId, user.id))
      .where(eq(ctfFlags.ctfId, ctf.id))
      .orderBy(...CTF_FLAG_CREATION_ORDER),
    db
      .select({ flagId: ctfGuesses.flagId, total: count() })
      .from(ctfGuesses)
      .where(eq(ctfGuesses.ctfId, ctf.id))
      .groupBy(ctfGuesses.flagId),
  ]);

  const guessMap = new Map(guessCounts.map((row) => [row.flagId, Number(row.total)]));
  const totalGuesses = guessCounts.reduce((sum, row) => sum + Number(row.total), 0);

  return {
    ctf,
    postMortem: pm,
    totalGuesses,
    flags: flagRows.map(({ flag, solverName, solverUsername }) => ({
      ...flag,
      solverName:
        flag.solverId && (solverUsername !== null || solverName !== null)
          ? solverUsername || solverName || flag.solverId
          : null,
      guessCount: guessMap.get(flag.id) ?? 0,
    })),
  };
}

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

export async function getPublishedCtfFlag(
  env: PlatformEnv,
  ctfSlug: string,
  flagSlug: string,
  now = new Date(),
) {
  const association = getAssociationConfig(env);
  if (!association.features.ctf) return null;
  const db = createDb(env.DB);
  const ctf = await db.query.ctfEvents.findFirst({ where: eq(ctfEvents.slug, ctfSlug) });
  if (!ctf || !isCtfPublished(ctf, now)) return null;

  const isOpen = isCtfOpen(ctf, now);
  const isEnded = isCtfEnded(ctf, now);
  if (!isOpen) {
    return { ctf, flag: null, isOpen: false, isEnded: false };
  }

  const flag = await db.query.ctfFlags.findFirst({
    where: and(eq(ctfFlags.ctfId, ctf.id), eq(ctfFlags.slug, flagSlug)),
  });
  if (!flag) return null;

  let solverName: string | null = null;
  if (flag.solverId) {
    const solverRows = await db
      .select({ name: user.name, username: user.username })
      .from(user)
      .where(eq(user.id, flag.solverId))
      .limit(1);
    solverName = solverRows[0]?.username || solverRows[0]?.name || null;
  }

  return {
    ctf,
    isOpen,
    isEnded,
    flag: {
      id: flag.id,
      slug: flag.slug,
      title: flag.title,
      clues: flag.clues,
      solverId: flag.solverId,
      solverName,
      solvedAt: flag.solvedAt,
    },
  };
}

export async function listVisiblePostMortems(env: PlatformEnv, now = new Date()) {
  const association = getAssociationConfig(env);
  if (!association.features.ctf) return [];
  const db = createDb(env.DB);
  return db
    .select({
      ctfId: ctfEvents.id,
      ctfSlug: ctfEvents.slug,
      ctfTitle: ctfEvents.titleSv,
      ctfTitleEn: ctfEvents.titleEn,
      ctfTitleFi: ctfEvents.titleFi,
      overview: ctfPostMortems.overview,
      publishedAt: ctfPostMortems.publishedAt,
      endDate: ctfEvents.endDate,
    })
    .from(ctfPostMortems)
    .innerJoin(ctfEvents, eq(ctfEvents.id, ctfPostMortems.ctfId))
    .where(
      and(
        isNotNull(ctfEvents.publishedAt),
        lte(ctfEvents.publishedAt, now),
        lt(ctfEvents.endDate, now),
        isNotNull(ctfPostMortems.publishedAt),
        lte(ctfPostMortems.publishedAt, now),
      ),
    )
    .orderBy(desc(ctfEvents.startDate))
    .limit(100);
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

function selectCtfFlagsAdmin(db: ReturnType<typeof createDb>, ctfId: string) {
  return db
    .select({
      id: ctfFlags.id,
      legacyId: ctfFlags.legacyId,
      ctfId: ctfFlags.ctfId,
      slug: ctfFlags.slug,
      title: ctfFlags.title,
      flagValue: ctfFlags.flagValue,
      clues: ctfFlags.clues,
      solution: ctfFlags.solution,
      solverId: ctfFlags.solverId,
      solvedAt: ctfFlags.solvedAt,
      solverName: user.name,
      solverUsername: user.username,
    })
    .from(ctfFlags)
    .leftJoin(user, eq(ctfFlags.solverId, user.id))
    .where(eq(ctfFlags.ctfId, ctfId))
    .orderBy(...CTF_FLAG_CREATION_ORDER);
}

export type CtfGuessAdminListParams = {
  query?: string;
  correct?: "all" | "yes" | "no";
  page?: number;
  pageSize?: number;
  includeCorrectGuesses?: boolean;
};

export async function listCtfGuessesAdminPage(
  env: PlatformEnv,
  ctfId: string,
  params: CtfGuessAdminListParams = {},
) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const includeCorrectGuesses = params.includeCorrectGuesses ?? true;
  const conditions = [eq(ctfGuesses.ctfId, ctfId)];

  if (params.correct === "yes") {
    conditions.push(eq(ctfGuesses.correct, true));
  } else if (params.correct === "no") {
    conditions.push(eq(ctfGuesses.correct, false));
  }

  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    const guessPredicate = includeCorrectGuesses
      ? sql`LOWER(${ctfGuesses.guess}) LIKE ${pattern}`
      : sql`(${ctfGuesses.correct} = 0 AND LOWER(${ctfGuesses.guess}) LIKE ${pattern})`;
    conditions.push(
      sql`(${guessPredicate} OR LOWER(${ctfFlags.title}) LIKE ${pattern} OR LOWER(${ctfFlags.slug}) LIKE ${pattern} OR LOWER(COALESCE(${user.name}, '')) LIKE ${pattern} OR LOWER(COALESCE(${user.username}, '')) LIKE ${pattern})`,
    );
  }

  const whereClause = and(...conditions);

  const buildRowsQuery = (offset: number) =>
    db
      .select({
        id: ctfGuesses.id,
        flagId: ctfGuesses.flagId,
        flagTitle: ctfFlags.title,
        flagSlug: ctfFlags.slug,
        userId: ctfGuesses.userId,
        userName: user.name,
        userUsername: user.username,
        guess: ctfGuesses.guess,
        correct: ctfGuesses.correct,
        createdAt: ctfGuesses.createdAt,
      })
      .from(ctfGuesses)
      .innerJoin(ctfFlags, eq(ctfGuesses.flagId, ctfFlags.id))
      .leftJoin(user, eq(ctfGuesses.userId, user.id))
      .where(whereClause)
      .orderBy(desc(ctfGuesses.createdAt), desc(ctfGuesses.id))
      .limit(pageSize)
      .offset(offset);

  const [countRows, initialRows] = await Promise.all([
    db
      .select({ total: count() })
      .from(ctfGuesses)
      .innerJoin(ctfFlags, eq(ctfGuesses.flagId, ctfFlags.id))
      .leftJoin(user, eq(ctfGuesses.userId, user.id))
      .where(whereClause),
    buildRowsQuery((requestedPage - 1) * pageSize),
  ]);

  const totalCount = Number(countRows[0]?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const items =
    page === requestedPage || totalCount === 0
      ? initialRows
      : await buildRowsQuery((page - 1) * pageSize);

  return { items, totalCount, page, pageSize, totalPages };
}

export async function listCtfFlagsAdmin(env: PlatformEnv, ctfId: string) {
  const db = createDb(env.DB);
  return selectCtfFlagsAdmin(db, ctfId);
}

export type CtfFlagWriteResult =
  | { ok: true }
  | {
      ok: false;
      code: "duplicate_flag_slug" | "flag_not_found" | "solver_not_found" | "ctf_not_found";
    };

/**
 * Flag slugs are unique per CTF because `/ctf/<ctf>/<flag>` is the public route.
 * There is no database uniqueness constraint on `(ctf_id, slug)`, so this check runs
 * in the service before the insert/update.
 */
async function flagSlugTaken(
  db: ReturnType<typeof createDb>,
  ctfId: string,
  slug: string,
  exceptFlagId?: string,
): Promise<boolean> {
  const rows = await db
    .select({ id: ctfFlags.id })
    .from(ctfFlags)
    .where(
      and(
        eq(ctfFlags.ctfId, ctfId),
        eq(ctfFlags.slug, slug),
        ...(exceptFlagId ? [ne(ctfFlags.id, exceptFlagId)] : []),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

export async function addCtfFlag(
  env: PlatformEnv,
  input: {
    ctfId: string;
    slug: string;
    title: string;
    flagValue: string;
    clues: string;
    solution: string;
  },
): Promise<CtfFlagWriteResult> {
  const db = createDb(env.DB);
  if (await flagSlugTaken(db, input.ctfId, input.slug)) {
    return { ok: false, code: "duplicate_flag_slug" };
  }
  try {
    await db.insert(ctfFlags).values({
      id: crypto.randomUUID(),
      ctfId: input.ctfId,
      slug: input.slug,
      title: input.title,
      flagValue: input.flagValue,
      clues: input.clues,
      solution: input.solution,
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "duplicate_flag_slug" };
    }
    if (isForeignKeyConstraintError(error)) {
      return { ok: false, code: "ctf_not_found" };
    }
    throw error;
  }
  return { ok: true };
}

export async function updateCtfFlag(
  env: PlatformEnv,
  flagId: string,
  input: {
    slug: string;
    title: string;
    flagValue: string;
    clues: string;
    solution: string;
    solverIdentifier?: string | null;
    solvedAt?: Date | null;
    allowEmailLookup?: boolean;
  },
): Promise<CtfFlagWriteResult> {
  const db = createDb(env.DB);
  const existing = await db
    .select({ ctfId: ctfFlags.ctfId })
    .from(ctfFlags)
    .where(eq(ctfFlags.id, flagId))
    .limit(1);
  if (!existing[0]) {
    return { ok: false, code: "flag_not_found" };
  }
  if (await flagSlugTaken(db, existing[0].ctfId, input.slug, flagId)) {
    return { ok: false, code: "duplicate_flag_slug" };
  }

  const allowEmailLookup = input.allowEmailLookup ?? true;
  let resolvedSolverId: string | null | undefined;
  if (input.solverIdentifier !== undefined) {
    const trimmed = input.solverIdentifier?.trim() ?? "";
    if (!trimmed) {
      resolvedSolverId = null;
    } else {
      const lookupPredicate = allowEmailLookup
        ? or(eq(user.id, trimmed), eq(user.username, trimmed), eq(user.email, trimmed))
        : or(eq(user.id, trimmed), eq(user.username, trimmed));
      const found = await db.select({ id: user.id }).from(user).where(lookupPredicate).limit(1);
      if (!found[0]) {
        return { ok: false, code: "solver_not_found" };
      }
      resolvedSolverId = found[0].id;
    }
  }

  try {
    const updated = await db
      .update(ctfFlags)
      .set({
        slug: input.slug,
        title: input.title,
        flagValue: input.flagValue,
        clues: input.clues,
        solution: input.solution,
        ...(resolvedSolverId !== undefined ? { solverId: resolvedSolverId } : {}),
        ...(input.solvedAt !== undefined ? { solvedAt: input.solvedAt } : {}),
      })
      .where(eq(ctfFlags.id, flagId))
      .returning({ id: ctfFlags.id });
    return updated.length > 0 ? { ok: true } : { ok: false, code: "flag_not_found" };
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "duplicate_flag_slug" };
    }
    if (isForeignKeyConstraintError(error)) {
      return { ok: false, code: "solver_not_found" };
    }
    throw error;
  }
}

export async function deleteCtfFlag(env: PlatformEnv, flagId: string) {
  const db = createDb(env.DB);
  const deleted = await db.delete(ctfFlags).where(eq(ctfFlags.id, flagId)).returning({
    id: ctfFlags.id,
  });
  return deleted.length > 0;
}

export async function upsertCtfPostMortem(
  env: PlatformEnv,
  ctfId: string,
  input: { overview: string; published?: boolean; publishedAt?: Date | null },
) {
  const db = createDb(env.DB);
  const now = new Date();
  const hasExplicitPublishedAt = input.publishedAt !== undefined;
  const insertPublishedAt = hasExplicitPublishedAt
    ? input.publishedAt
    : input.published
      ? now
      : null;
  try {
    await db
      .insert(ctfPostMortems)
      .values({
        id: crypto.randomUUID(),
        ctfId,
        overview: input.overview,
        publishedAt: insertPublishedAt,
      })
      .onConflictDoUpdate({
        target: ctfPostMortems.ctfId,
        set: {
          overview: input.overview,
          publishedAt: hasExplicitPublishedAt
            ? input.publishedAt
            : input.published
              ? sql`COALESCE(${ctfPostMortems.publishedAt}, ${now.getTime()})`
              : null,
        },
      });
  } catch (error) {
    if (isForeignKeyConstraintError(error)) {
      return { ok: false as const, code: "ctf_not_found" as const };
    }
    throw error;
  }
  return { ok: true as const };
}

export async function deleteCtfPostMortem(env: PlatformEnv, ctfId: string): Promise<boolean> {
  const db = createDb(env.DB);
  const deleted = await db
    .delete(ctfPostMortems)
    .where(eq(ctfPostMortems.ctfId, ctfId))
    .returning({ id: ctfPostMortems.id });
  return deleted.length > 0;
}
