import { and, count, desc, eq, isNotNull, lt, lte, sql } from "drizzle-orm";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { isForeignKeyConstraintError } from "@/platform/database/errors";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { ctfEvents, ctfFlags, ctfGuesses, ctfPostMortems } from "../schema";
import { isPostMortemVisible } from "../validation";
import { CTF_FLAG_CREATION_ORDER } from "./shared";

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
