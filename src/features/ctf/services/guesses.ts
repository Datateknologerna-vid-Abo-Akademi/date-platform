import { and, count, desc, eq, sql } from "drizzle-orm";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { constantTimeEqualHashedStrings } from "@/platform/security/encoding";
import { ctfEvents, ctfFlags, ctfGuesses } from "../schema";
import { isCtfEnded, isCtfOpen } from "../validation";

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
