import type { PermissionProfile } from "@associations/schema";
import { and, eq, gte, inArray, or, type SQL, sql } from "drizzle-orm";
import { memberProfiles, membershipTypes, subscriptionPayments } from "@/features/members/schema";
import type { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { staffGroupMembers, staffGroups } from "@/platform/permissions/schema";
import { readCookieValue } from "@/platform/security/cookies";
import { authRateLimit, session, user } from "./schema";

const VALID_PROFILES = new Set<PermissionProfile>([
  "freshman",
  "ordinary",
  "supporting",
  "senior",
  "non_voting",
]);

export function normalizePermissionProfile(
  raw: string | null | undefined,
): PermissionProfile | null {
  return raw && VALID_PROFILES.has(raw as PermissionProfile) ? (raw as PermissionProfile) : null;
}

export interface RegistrationActor {
  id: string;
  email: string;
  hasActiveSubscription: boolean;
  staffGroups: string[];
}

export interface PollVoteActor {
  id: string;
  isActive: boolean;
  permissionProfile: PermissionProfile | null;
  hasActiveSubscription: boolean;
}

const HMAC_SHA256_ALGORITHM = { name: "HMAC", hash: "SHA-256" } as const;
const TEXT_ENCODER = new TextEncoder();

/**
 * Resolves the exact session cookie name Better Auth uses for the current
 * environment (`__Secure-better-auth.session_token` for HTTPS origins,
 * `better-auth.session_token` for local HTTP origins).
 */
export function resolveBetterAuthSessionCookieName(env: PlatformEnv): string {
  const association = getAssociationConfig(env);
  const baseUrl = env.BETTER_AUTH_URL ?? association.siteUrl;
  const useSecureCookies = new URL(baseUrl).origin.startsWith("https://");
  return useSecureCookies ? "__Secure-better-auth.session_token" : "better-auth.session_token";
}

/**
 * Cryptographically verifies Better Auth's HMAC-SHA256 signed session cookie
 * locally via Web Crypto without incurring a D1 round trip. Callers MUST still
 * verify live `session.expires_at >= now` and `user.is_active = 1` in D1.
 */
export async function verifyBetterAuthSessionCookieToken(
  env: PlatformEnv,
  headers: Headers,
): Promise<string | null> {
  const secret = env.BETTER_AUTH_SECRET;
  if (!secret) return null;

  const cookieName = resolveBetterAuthSessionCookieName(env);
  const signedCookie = readCookieValue(headers.get("cookie"), cookieName);
  if (!signedCookie) return null;

  const signatureStartPos = signedCookie.lastIndexOf(".");
  if (signatureStartPos < 1) return null;

  const token = signedCookie.slice(0, signatureStartPos);
  const base64Signature = signedCookie.slice(signatureStartPos + 1);
  if (base64Signature.length !== 44 || !base64Signature.endsWith("=")) {
    return null;
  }

  let signatureBytes: Uint8Array<ArrayBuffer>;
  try {
    const binStr = atob(base64Signature);
    if (binStr.length !== 32) return null;
    signatureBytes = new Uint8Array(32);
    for (let i = 0; i < 32; i++) {
      signatureBytes[i] = binStr.charCodeAt(i);
    }
  } catch {
    return null;
  }

  try {
    const key = await crypto.subtle.importKey(
      "raw",
      TEXT_ENCODER.encode(secret),
      HMAC_SHA256_ALGORITHM,
      false,
      ["verify"],
    );
    const valid = await crypto.subtle.verify(
      HMAC_SHA256_ALGORITHM,
      key,
      signatureBytes,
      TEXT_ENCODER.encode(token),
    );
    return valid ? token : null;
  } catch {
    return null;
  }
}

/**
 * Builds the SQL scalar subquery resolving an active user ID for a verified
 * Better Auth session token, enforcing live `session.expires_at >= now` and
 * `user.is_active = 1`.
 */
export function buildActiveSessionUserIdSubquery(sessionToken: string, now: Date) {
  const nowMs = now.getTime();
  return sql`(
    SELECT ${user.id}
    FROM ${session}
    INNER JOIN ${user} ON ${user.id} = ${session.userId}
    WHERE ${session.token} = ${sessionToken}
      AND ${session.expiresAt} >= ${nowMs}
      AND ${user.isActive} = 1
    LIMIT 1
  )`;
}

/**
 * Builds the minimal indexed D1 read queries required to resolve a verified
 * Better Auth session token into a `RegistrationActor` inside a caller's
 * `db.batch([...])` round trip. Checks live session expiry and `user.is_active`.
 */
export function buildRegistrationActorBatchQueries(
  db: ReturnType<typeof createDb>,
  sessionToken: string,
  now: Date,
) {
  const nowMs = now.getTime();
  const sessionUserQuery = db
    .select({
      userId: user.id,
      email: user.email,
      hasActiveSubscription: sql<number>`EXISTS (
        SELECT 1
        FROM ${subscriptionPayments}
        WHERE ${subscriptionPayments.userId} = ${user.id}
          AND (${subscriptionPayments.dateExpires} IS NULL OR ${subscriptionPayments.dateExpires} >= ${nowMs})
      )`.as("has_active_subscription"),
    })
    .from(session)
    .innerJoin(user, eq(user.id, session.userId))
    .where(
      and(eq(session.token, sessionToken), gte(session.expiresAt, now), eq(user.isActive, true)),
    )
    .limit(1);

  const staffGroupsQuery = db
    .select({ name: staffGroups.name })
    .from(session)
    .innerJoin(user, eq(user.id, session.userId))
    .innerJoin(staffGroupMembers, eq(staffGroupMembers.userId, user.id))
    .innerJoin(staffGroups, eq(staffGroups.id, staffGroupMembers.groupId))
    .where(
      and(eq(session.token, sessionToken), gte(session.expiresAt, now), eq(user.isActive, true)),
    );

  return { sessionUserQuery, staffGroupsQuery };
}

export function parseRegistrationActorBatchResults(
  sessionUserRows: ReadonlyArray<{
    userId: string;
    email: string;
    hasActiveSubscription: number | boolean;
  }>,
  staffGroupRows: ReadonlyArray<{ name: string }>,
): RegistrationActor | null {
  const record = sessionUserRows[0];
  if (!record?.userId) return null;
  return {
    id: record.userId,
    email: record.email,
    hasActiveSubscription: Boolean(record.hasActiveSubscription),
    staffGroups: staffGroupRows.map((row) => row.name).sort(),
  };
}

/**
 * Builds a single indexed D1 query resolving a verified Better Auth session
 * token into a `PollVoteActor` (`id`, `permissionProfile`, and
 * `hasActiveSubscription`) inside a caller's `db.batch([...])` round trip.
 * Enforces live `session.expires_at >= now` and `user.is_active = 1`.
 *
 * Optional correlated SQL expressions (`extraSelect`) run against the same
 * matched `user.id` row so callers avoid repeating `session INNER JOIN user`
 * lookups for per-poll vote or attendance checks.
 */
export function buildPollActorBatchQuery(
  db: ReturnType<typeof createDb>,
  sessionToken: string,
  now: Date,
  options?: {
    hasVotedExpr?: (userIdCol: typeof user.id) => SQL.Aliased<number>;
    latestAttendanceChangeExpr?: (userIdCol: typeof user.id) => SQL.Aliased<number | null>;
  },
) {
  const nowMs = now.getTime();
  return db
    .select({
      userId: sql<string>`${user.id}`.as("poll_actor_user_id"),
      permissionProfile: sql<string | null>`${membershipTypes.permissionProfile}`.as(
        "poll_actor_permission_profile",
      ),
      hasActiveSubscription: sql<number>`EXISTS (
        SELECT 1
        FROM ${subscriptionPayments}
        WHERE ${subscriptionPayments.userId} = ${user.id}
          AND (${subscriptionPayments.dateExpires} IS NULL OR ${subscriptionPayments.dateExpires} >= ${nowMs})
      )`.as("poll_actor_has_active_subscription"),
      hasVoted: options?.hasVotedExpr
        ? options.hasVotedExpr(user.id)
        : sql<number>`0`.as("poll_actor_has_voted"),
      latestAttendanceChangeType: options?.latestAttendanceChangeExpr
        ? options.latestAttendanceChangeExpr(user.id)
        : sql<number | null>`NULL`.as("poll_actor_latest_att_change"),
    })
    .from(session)
    .innerJoin(user, eq(user.id, session.userId))
    .leftJoin(memberProfiles, eq(memberProfiles.userId, user.id))
    .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
    .where(
      and(eq(session.token, sessionToken), gte(session.expiresAt, now), eq(user.isActive, true)),
    )
    .limit(1);
}

export function parsePollActorBatchResult(
  rows: ReadonlyArray<{
    userId: string;
    permissionProfile: string | null;
    hasActiveSubscription: number | boolean;
  }>,
): PollVoteActor | null {
  const record = rows[0];
  if (!record?.userId) return null;
  return {
    id: record.userId,
    isActive: true,
    permissionProfile: normalizePermissionProfile(record.permissionProfile),
    hasActiveSubscription: Boolean(record.hasActiveSubscription),
  };
}

/**
 * Builds an indexed primary-key lookup on `auth_rate_limits` for event
 * registration buckets so already-exceeded callers can be rejected in Batch 1
 * with zero D1 writes.
 */
export function buildRegistrationRateLimitReadQuery(
  db: ReturnType<typeof createDb>,
  eventSlug: string,
  clientKey: string,
  sessionToken: string | null,
  now: Date,
) {
  const anonEventKey = `events:register:${eventSlug}:${clientKey}`;
  const anonGlobalKey = `events:register:global:${clientKey}`;
  if (!sessionToken) {
    return db
      .select({
        key: authRateLimit.key,
        count: authRateLimit.count,
        resetAt: authRateLimit.resetAt,
      })
      .from(authRateLimit)
      .where(inArray(authRateLimit.key, [anonEventKey, anonGlobalKey]));
  }

  const userEventPrefix = `events:register:${eventSlug}:user:`;
  const userGlobalPrefix = "events:register:global:user:";
  const activeUserSubquery = buildActiveSessionUserIdSubquery(sessionToken, now);
  return db
    .select({
      key: authRateLimit.key,
      count: authRateLimit.count,
      resetAt: authRateLimit.resetAt,
    })
    .from(authRateLimit)
    .where(
      or(
        eq(authRateLimit.key, anonEventKey),
        eq(authRateLimit.key, anonGlobalKey),
        eq(authRateLimit.key, sql`${userEventPrefix} || ${activeUserSubquery}`),
        eq(authRateLimit.key, sql`${userGlobalPrefix} || ${activeUserSubquery}`),
      ),
    );
}

/**
 * Builds an indexed primary-key lookup on `auth_rate_limits` for `anyone` poll
 * vote buckets (IP key + optional authenticated user key) so already-exceeded
 * callers can be rejected in Batch 1 with zero D1 writes.
 *
 * When `onlyWhen` is supplied (for example checking that the poll uses the
 * `anyone` restriction), SQLite short-circuits the rate-limit and session
 * subqueries completely for member-restricted polls.
 */
export function buildPollRateLimitReadQuery(
  db: ReturnType<typeof createDb>,
  questionId: string,
  clientKey: string,
  sessionToken: string | null,
  now: Date,
  onlyWhen?: SQL,
) {
  const normalizedClient = clientKey.trim().toLowerCase() || "unknown";
  const ipKey = `poll:anyone-vote:${questionId}:ip:${normalizedClient}`;
  const keyMatch = sessionToken
    ? or(
        eq(authRateLimit.key, ipKey),
        eq(
          authRateLimit.key,
          sql`${`poll:anyone-vote:${questionId}:user:`} || ${buildActiveSessionUserIdSubquery(sessionToken, now)}`,
        ),
      )
    : eq(authRateLimit.key, ipKey);

  return db
    .select({
      key: authRateLimit.key,
      count: authRateLimit.count,
      resetAt: authRateLimit.resetAt,
    })
    .from(authRateLimit)
    .where(onlyWhen ? and(onlyWhen, keyMatch) : keyMatch);
}
