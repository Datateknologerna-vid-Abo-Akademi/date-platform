import { and, eq, gte, sql } from "drizzle-orm";
import type { D1RateLimitConsumeOptions } from "@/platform/auth/rate-limit";
import { authRateLimit, session, user } from "@/platform/auth/schema";
import {
  buildActiveSessionUserIdSubquery,
  UnauthorizedError,
  verifyBetterAuthSessionCookieToken,
} from "@/platform/auth/session";
import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { ctfEvents, ctfFlags, ctfPostMortems } from "../schema";
import { isCtfEnded, isCtfOpen, isCtfPublished, isPostMortemVisible } from "../validation";
import { CTF_FLAG_CREATION_ORDER } from "./shared";

export const CTF_GUESS_RATE_LIMIT = 20;
export const CTF_GUESS_RATE_WINDOW_SECONDS = 300;

export function ctfGuessRateLimitKey(userId: string, ctfSlug: string): string {
  return `ctf-guess:${userId}:${ctfSlug}`;
}

export interface PrefetchedCtfGuessContext {
  ctf: typeof ctfEvents.$inferSelect | null;
  flag: typeof ctfFlags.$inferSelect | null;
}

export interface PreloadedCtfGuessRequest {
  userId: string;
  prefetched: PrefetchedCtfGuessContext;
  rateLimitBucket: { count: number; resetAtMs: number } | null;
  evaluatedAtMs: number;
}

export type PreloadedCtfGuessResult =
  { disabled: true } | ({ disabled: false } & PreloadedCtfGuessRequest);

export interface ResolvedCtfGuessRateLimit {
  rule: D1RateLimitConsumeOptions;
  alreadyRateLimited: boolean;
}

function buildActiveCtfSessionUserQuery(
  db: ReturnType<typeof createDb>,
  sessionToken: string,
  now: Date,
) {
  return db
    .select({
      userId: sql<string>`${user.id}`.as("ctf_actor_id"),
    })
    .from(session)
    .innerJoin(user, eq(user.id, session.userId))
    .where(
      and(eq(session.token, sessionToken), gte(session.expiresAt, now), eq(user.isActive, true)),
    )
    .limit(1);
}

export function buildCtfIdBySlugSubquery(slug: string) {
  return sql`(SELECT ${ctfEvents.id} FROM ${ctfEvents} WHERE ${ctfEvents.slug} = ${slug} LIMIT 1)`;
}

export function resolvePreloadedCtfGuessRateLimit(
  preloaded: PreloadedCtfGuessRequest,
  ctfSlug: string,
): ResolvedCtfGuessRateLimit {
  const rule: D1RateLimitConsumeOptions = {
    key: ctfGuessRateLimitKey(preloaded.userId, ctfSlug),
    limit: CTF_GUESS_RATE_LIMIT,
    windowSeconds: CTF_GUESS_RATE_WINDOW_SECONDS,
    now: preloaded.evaluatedAtMs,
  };
  const bucket = preloaded.rateLimitBucket;
  const alreadyRateLimited = Boolean(
    bucket && bucket.resetAtMs > preloaded.evaluatedAtMs && bucket.count >= rule.limit,
  );
  return { rule, alreadyRateLimited };
}

/**
 * Verifies the Better Auth session cookie locally via Web Crypto and preloads
 * the active user id, CTF event, target flag, and per-user rate-limit bucket
 * in ONE single D1 `db.batch([...])` round trip. Throws `UnauthorizedError`
 * when the caller is not authenticated.
 */
export async function preloadCtfGuessContext(
  env: PlatformEnv,
  headers: Headers,
  input: { ctfSlug: string; flagSlug: string },
  options?: { now?: Date },
): Promise<PreloadedCtfGuessResult> {
  const now = options?.now ?? new Date();
  const nowMs = now.getTime();
  const sessionToken = await verifyBetterAuthSessionCookieToken(env, headers);
  if (!sessionToken) {
    throw new UnauthorizedError();
  }

  const db = createDb(env.DB);
  if (!getAssociationConfig(env).features.ctf) {
    const actorRows = await buildActiveCtfSessionUserQuery(db, sessionToken, now);
    if (!actorRows[0]?.userId) {
      throw new UnauthorizedError();
    }
    return { disabled: true };
  }

  const ctfIdSubquery = buildCtfIdBySlugSubquery(input.ctfSlug);
  const activeUserSubquery = buildActiveSessionUserIdSubquery(sessionToken, now);
  const rateLimitKeyExpr = sql`${"ctf-guess:"} || ${activeUserSubquery} || ${`:${input.ctfSlug}`}`;

  const [actorRows, ctfRows, flagRows, rlRows] = await db.batch([
    buildActiveCtfSessionUserQuery(db, sessionToken, now),
    db.select().from(ctfEvents).where(eq(ctfEvents.slug, input.ctfSlug)).limit(1),
    db
      .select()
      .from(ctfFlags)
      .where(and(sql`${ctfFlags.ctfId} = ${ctfIdSubquery}`, eq(ctfFlags.slug, input.flagSlug)))
      .limit(1),
    db
      .select({
        count: authRateLimit.count,
        resetAt: authRateLimit.resetAt,
      })
      .from(authRateLimit)
      .where(eq(authRateLimit.key, rateLimitKeyExpr))
      .limit(1),
  ]);

  const userId = actorRows[0]?.userId;
  if (!userId) {
    throw new UnauthorizedError();
  }

  const rlRow = rlRows[0];
  return {
    disabled: false,
    userId,
    prefetched: {
      ctf: ctfRows[0] ?? null,
      flag: flagRows[0] ?? null,
    },
    rateLimitBucket: rlRow
      ? { count: Number(rlRow.count), resetAtMs: Number(rlRow.resetAt) }
      : null,
    evaluatedAtMs: nowMs,
  };
}

export function buildPublishedCtfDetail(
  ctf: typeof ctfEvents.$inferSelect | null,
  flags: Array<{
    id: string;
    slug: string;
    title: string;
    clues: string;
    solverId: string | null;
    solvedAt: Date | null;
  }>,
  pm: typeof ctfPostMortems.$inferSelect | null,
  now: Date,
) {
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
  const hasVisiblePostMortem = Boolean(
    pm && isPostMortemVisible({ isAuthenticated: true, ctf, postMortem: pm, now }),
  );
  return { ctf, flags, isOpen, isEnded, hasVisiblePostMortem };
}

/**
 * Loads the authenticated session check, CTF event, flags, and post-mortem
 * visibility in ONE single D1 `db.batch([...])` round trip.
 */
export async function getPublishedCtfBySlugForRequest(
  env: PlatformEnv,
  headers: Headers,
  slug: string,
  now = new Date(),
) {
  if (!getAssociationConfig(env).features.ctf) {
    return { status: "not_found" as const };
  }
  const sessionToken = await verifyBetterAuthSessionCookieToken(env, headers);
  if (!sessionToken) {
    return { status: "login_required" as const };
  }

  const db = createDb(env.DB);
  const ctfIdSubquery = buildCtfIdBySlugSubquery(slug);
  const [actorRows, ctfRows, flags, pmRows] = await db.batch([
    buildActiveCtfSessionUserQuery(db, sessionToken, now),
    db.select().from(ctfEvents).where(eq(ctfEvents.slug, slug)).limit(1),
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
      .where(sql`${ctfFlags.ctfId} = ${ctfIdSubquery}`)
      .orderBy(...CTF_FLAG_CREATION_ORDER),
    db
      .select()
      .from(ctfPostMortems)
      .where(sql`${ctfPostMortems.ctfId} = ${ctfIdSubquery}`)
      .limit(1),
  ]);

  if (!actorRows[0]?.userId) {
    return { status: "login_required" as const };
  }
  const detail = buildPublishedCtfDetail(ctfRows[0] ?? null, flags, pmRows[0] ?? null, now);
  if (!detail) {
    return { status: "not_found" as const };
  }
  return { status: "ok" as const, ...detail };
}

export function buildPublishedCtfFlagDetail(
  ctf: typeof ctfEvents.$inferSelect | null,
  flagRow: {
    id: string;
    slug: string;
    title: string;
    clues: string;
    solverId: string | null;
    solvedAt: Date | null;
    solverName: string | null;
    solverUsername: string | null;
  } | null,
  now: Date,
) {
  if (!ctf || !isCtfPublished(ctf, now)) return null;
  const isOpen = isCtfOpen(ctf, now);
  const isEnded = isCtfEnded(ctf, now);
  if (!isOpen) {
    return { ctf, flag: null, isOpen: false, isEnded: false };
  }
  if (!flagRow) return null;
  const solverName = flagRow.solverId ? flagRow.solverUsername || flagRow.solverName || null : null;
  return {
    ctf,
    isOpen,
    isEnded,
    flag: {
      id: flagRow.id,
      slug: flagRow.slug,
      title: flagRow.title,
      clues: flagRow.clues,
      solverId: flagRow.solverId,
      solverName,
      solvedAt: flagRow.solvedAt,
    },
  };
}

/**
 * Loads the authenticated session check, CTF event, target flag, and solver
 * identity in ONE single D1 `db.batch([...])` round trip.
 */
export async function getPublishedCtfFlagForRequest(
  env: PlatformEnv,
  headers: Headers,
  ctfSlug: string,
  flagSlug: string,
  now = new Date(),
) {
  if (!getAssociationConfig(env).features.ctf) {
    return { status: "not_found" as const };
  }
  const sessionToken = await verifyBetterAuthSessionCookieToken(env, headers);
  if (!sessionToken) {
    return { status: "login_required" as const };
  }

  const db = createDb(env.DB);
  const ctfIdSubquery = buildCtfIdBySlugSubquery(ctfSlug);
  const [actorRows, ctfRows, flagRows] = await db.batch([
    buildActiveCtfSessionUserQuery(db, sessionToken, now),
    db.select().from(ctfEvents).where(eq(ctfEvents.slug, ctfSlug)).limit(1),
    db
      .select({
        id: ctfFlags.id,
        slug: ctfFlags.slug,
        title: ctfFlags.title,
        clues: ctfFlags.clues,
        solverId: ctfFlags.solverId,
        solvedAt: ctfFlags.solvedAt,
        solverName: sql<string | null>`${user.name}`.as("ctf_flag_solver_name"),
        solverUsername: sql<string | null>`${user.username}`.as("ctf_flag_solver_username"),
      })
      .from(ctfFlags)
      .leftJoin(user, eq(user.id, ctfFlags.solverId))
      .where(and(sql`${ctfFlags.ctfId} = ${ctfIdSubquery}`, eq(ctfFlags.slug, flagSlug)))
      .limit(1),
  ]);

  if (!actorRows[0]?.userId) {
    return { status: "login_required" as const };
  }
  const detail = buildPublishedCtfFlagDetail(ctfRows[0] ?? null, flagRows[0] ?? null, now);
  if (!detail) {
    return { status: "not_found" as const };
  }
  return { status: "ok" as const, ...detail };
}
