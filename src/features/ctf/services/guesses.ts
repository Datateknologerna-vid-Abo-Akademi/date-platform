import { and, count, desc, eq, sql } from "drizzle-orm";
import {
  buildD1RateLimitUpsertStatement,
  consumeD1RateLimit,
  type D1RateLimitConsumeOptions,
  parseD1RateLimitRow,
} from "@/platform/auth/rate-limit";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { runBatchedPaginatedQuery } from "@/platform/database/pagination";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { constantTimeEqualHashedStrings } from "@/platform/security/encoding";
import { ctfEvents, ctfFlags, ctfGuesses } from "../schema";
import { isCtfEnded, isCtfOpen } from "../validation";
import { buildCtfIdBySlugSubquery, type PrefetchedCtfGuessContext } from "./preload";

/**
 * Records a CTF flag guess. On correct guess, awards first-blood solver ONLY if
 * the flag is unsolved AND the user has not already solved another flag in this CTF.
 * Uses a single atomic `env.DB.batch([...])` for the optional folded rate-limit
 * upsert, gated guess insert, and gated first-blood claim.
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
  options?: {
    prefetchedContext?: PrefetchedCtfGuessContext;
    atomicRateLimitRule?: D1RateLimitConsumeOptions | null;
    alreadyRateLimited?: boolean;
  },
) {
  const association = getAssociationConfig(env);
  if (!association.features.ctf) {
    return { ok: false as const, code: "ctf_disabled" as const };
  }
  if (options?.alreadyRateLimited) {
    return { ok: false as const, code: "rate_limited" as const };
  }

  const now = input.now ?? new Date();
  const db = createDb(env.DB);
  const rejectWithRateLimit = async <T extends { ok: false }>(result: T) => {
    if (options?.atomicRateLimitRule) {
      const rate = await consumeD1RateLimit(env, options.atomicRateLimitRule);
      if (!rate.allowed) {
        return { ok: false as const, code: "rate_limited" as const };
      }
    }
    return result;
  };

  let ctf: typeof ctfEvents.$inferSelect | null;
  let flag: typeof ctfFlags.$inferSelect | null;
  if (options?.prefetchedContext !== undefined) {
    ({ ctf, flag } = options.prefetchedContext);
  } else if (typeof db.batch === "function") {
    const ctfIdSubquery = buildCtfIdBySlugSubquery(input.ctfSlug);
    const [ctfRows, flagRows] = await db.batch([
      db.select().from(ctfEvents).where(eq(ctfEvents.slug, input.ctfSlug)).limit(1),
      db
        .select()
        .from(ctfFlags)
        .where(and(sql`${ctfFlags.ctfId} = ${ctfIdSubquery}`, eq(ctfFlags.slug, input.flagSlug)))
        .limit(1),
    ]);
    ctf = ctfRows[0] ?? null;
    flag = flagRows[0] ?? null;
  } else {
    ctf =
      (await db.query.ctfEvents.findFirst({ where: eq(ctfEvents.slug, input.ctfSlug) })) ?? null;
    flag = ctf
      ? ((await db.query.ctfFlags.findFirst({
          where: and(eq(ctfFlags.ctfId, ctf.id), eq(ctfFlags.slug, input.flagSlug)),
        })) ?? null)
      : null;
  }

  if (!ctf || !isCtfOpen(ctf, now)) {
    return rejectWithRateLimit({ ok: false as const, code: "ctf_not_open" as const });
  }
  if (!flag) {
    return rejectWithRateLimit({ ok: false as const, code: "flag_not_found" as const });
  }

  const trimmedGuess = input.guess.trim();
  const correct = await constantTimeEqualHashedStrings(trimmedGuess, flag.flagValue);
  const nowMs = now.getTime();
  const canClaimFirstBlood = correct && !isCtfEnded(ctf, now);

  if (typeof env.DB.batch === "function") {
    const preparedRl = options?.atomicRateLimitRule
      ? buildD1RateLimitUpsertStatement(env, options.atomicRateLimitRule, nowMs)
      : null;
    const rateLimitPredicate = preparedRl
      ? "(SELECT count FROM auth_rate_limits WHERE key = ?) <= ?"
      : "1 = 1";
    const rateLimitBindings: Array<string | number> = preparedRl
      ? [preparedRl.rule.key, preparedRl.rule.limit]
      : [];

    const insertGuessStmt = env.DB.prepare(
      `INSERT INTO ctf_guesses (id, ctf_id, flag_id, user_id, guess, correct, created_at)
       SELECT ?, ?, ?, ?, ?, ?, ?
       WHERE (${rateLimitPredicate})`,
    ).bind(
      crypto.randomUUID(),
      ctf.id,
      flag.id,
      input.userId,
      trimmedGuess,
      correct ? 1 : 0,
      nowMs,
      ...rateLimitBindings,
    );

    const statements: D1PreparedStatement[] = [];
    if (preparedRl) statements.push(preparedRl.stmt);
    statements.push(insertGuessStmt);

    let firstBloodIdx: number | null = null;
    if (canClaimFirstBlood) {
      firstBloodIdx = statements.length;
      statements.push(
        env.DB.prepare(
          `UPDATE ctf_flags
           SET solver_id = ?, solved_at = ?
           WHERE id = ?
             AND ctf_id = ?
             AND solver_id IS NULL
             AND (${rateLimitPredicate})
             AND NOT EXISTS (
               SELECT 1
               FROM ctf_flags AS existing
               WHERE existing.ctf_id = ? AND existing.solver_id = ?
             )
           RETURNING id`,
        ).bind(input.userId, nowMs, flag.id, ctf.id, ...rateLimitBindings, ctf.id, input.userId),
      );
    }

    const batchResults = await env.DB.batch(statements);
    if (preparedRl) {
      const rlRow = (batchResults[0]?.results?.[0] ?? null) as {
        count: number;
        reset_at: number;
      } | null;
      if (
        !parseD1RateLimitRow(rlRow, preparedRl.rule, preparedRl.currentMs, preparedRl.resetAt)
          .allowed
      ) {
        return { ok: false as const, code: "rate_limited" as const };
      }
    }

    if (!correct) {
      return { ok: true as const, correct: false, awardedFirstBlood: false };
    }
    const awardedFirstBlood =
      firstBloodIdx !== null && (batchResults[firstBloodIdx]?.results?.length ?? 0) > 0;
    return { ok: true as const, correct: true, awardedFirstBlood };
  }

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
  if (canClaimFirstBlood) {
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
      .bind(input.userId, nowMs, flag.id, ctf.id, ctf.id, input.userId)
      .all<{ id: string }>();
    awardedFirstBlood = (updated.results?.length ?? 0) > 0;
  }

  return { ok: true as const, correct: true, awardedFirstBlood };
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

  const buildRowsQuery = (limit: number, offset: number) =>
    db
      .select({
        id: ctfGuesses.id,
        flagId: ctfGuesses.flagId,
        flagTitle: sql<string>`${ctfFlags.title}`.as("guess_flag_title"),
        flagSlug: sql<string>`${ctfFlags.slug}`.as("guess_flag_slug"),
        userId: ctfGuesses.userId,
        userName: sql<string | null>`${user.name}`.as("guess_user_name"),
        userUsername: sql<string | null>`${user.username}`.as("guess_user_username"),
        guess: ctfGuesses.guess,
        correct: ctfGuesses.correct,
        createdAt: ctfGuesses.createdAt,
      })
      .from(ctfGuesses)
      .innerJoin(ctfFlags, eq(ctfGuesses.flagId, ctfFlags.id))
      .leftJoin(user, eq(ctfGuesses.userId, user.id))
      .where(whereClause)
      .orderBy(desc(ctfGuesses.createdAt), desc(ctfGuesses.id))
      .limit(limit)
      .offset(offset);

  return runBatchedPaginatedQuery({
    ...params,
    fetchInitial: async ({ limit, offset }) => {
      const [countRows, items] = await db.batch([
        db
          .select({ total: count() })
          .from(ctfGuesses)
          .innerJoin(ctfFlags, eq(ctfGuesses.flagId, ctfFlags.id))
          .leftJoin(user, eq(ctfGuesses.userId, user.id))
          .where(whereClause),
        buildRowsQuery(limit, offset),
      ]);
      return { totalCount: Number(countRows[0]?.total ?? 0), items };
    },
    fetchPage: ({ limit, offset }) => buildRowsQuery(limit, offset),
  });
}
