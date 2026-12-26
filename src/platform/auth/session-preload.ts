import type { PermissionProfile } from "@associations/schema";
import { and, eq, gte, inArray, or, type SQL, sql } from "drizzle-orm";
import { memberProfiles, membershipTypes, subscriptionPayments } from "@/features/members/schema";
import type { createDb } from "@/platform/database";
import type { AuthActor, PermissionKey } from "@/platform/permissions";
import { staffGroupMembers, staffGroups } from "@/platform/permissions/schema";
import { authRateLimit, session, user } from "./schema";

export {
  hasBetterAuthDontRememberCookie,
  resolveBetterAuthCookieName,
  resolveBetterAuthSessionCookieName,
  verifyBetterAuthSessionCookieToken,
  verifyBetterAuthSignedCookie,
} from "./cookies";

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

export interface SessionUserActorRow {
  userId: string;
  name: string;
  email: string;
  isSuperuser: boolean | number;
}

export interface SessionMembershipActorRow {
  userId: string;
  isActive: boolean | number;
  isSuperuser: boolean | number;
  membershipTypeId: string | null;
  permissionProfile: string | null;
}

export interface RawSessionUserPermissionHintRow {
  session_actor_user_id: string;
  session_actor_is_superuser: number;
  session_actor_has_perm_hint: number;
}

/**
 * Single authoritative Drizzle predicate enforcing a live, unexpired Better Auth
 * session for an active user.
 */
export function buildActiveSessionUserWhere(sessionToken: string, now: Date) {
  return and(eq(session.token, sessionToken), gte(session.expiresAt, now), eq(user.isActive, true));
}

/**
 * Single authoritative SQL expression checking whether `user.id` has a live
 * (unexpired or lifetime) membership subscription payment at `nowMs`.
 */
export function buildActiveSubscriptionExistsExpr(nowMs: number) {
  return sql<number>`EXISTS (
    SELECT 1
    FROM ${subscriptionPayments}
    WHERE ${subscriptionPayments.userId} = ${user.id}
      AND (${subscriptionPayments.dateExpires} IS NULL OR ${subscriptionPayments.dateExpires} >= ${nowMs})
  )`;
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
 * Shared lightweight session-user batch query for feature preloaders (booking,
 * CTF, polls detail, attendance check-in). Enforces live `session.expires_at >= now`
 * and `user.is_active = 1` with explicit column aliases safe inside `db.batch`.
 */
export function buildSessionUserBatchQuery(
  db: ReturnType<typeof createDb>,
  sessionToken: string,
  now: Date,
) {
  return db
    .select({
      userId: sql<string>`${user.id}`.as("session_actor_user_id"),
      name: sql<string>`${user.name}`.as("session_actor_name"),
      email: sql<string>`${user.email}`.as("session_actor_email"),
      isSuperuser: sql<number | boolean>`${user.isSuperuser}`.as("session_actor_is_superuser"),
    })
    .from(session)
    .innerJoin(user, eq(user.id, session.userId))
    .where(buildActiveSessionUserWhere(sessionToken, now))
    .limit(1);
}

/**
 * Shared session + membership-type batch query for features that authorize
 * against membership type or permission profile (e.g., publications streaming).
 */
export function buildSessionMembershipActorBatchQuery(
  db: ReturnType<typeof createDb>,
  sessionToken: string,
  now: Date,
) {
  return db
    .select({
      userId: sql<string>`${user.id}`.as("session_actor_user_id"),
      isActive: sql<number | boolean>`${user.isActive}`.as("session_actor_is_active"),
      isSuperuser: sql<number | boolean>`${user.isSuperuser}`.as("session_actor_is_superuser"),
      membershipTypeId: sql<string | null>`${memberProfiles.membershipTypeId}`.as(
        "session_actor_membership_type_id",
      ),
      permissionProfile: sql<string | null>`${membershipTypes.permissionProfile}`.as(
        "session_actor_permission_profile",
      ),
    })
    .from(session)
    .innerJoin(user, eq(user.id, session.userId))
    .leftJoin(memberProfiles, eq(memberProfiles.userId, user.id))
    .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
    .where(buildActiveSessionUserWhere(sessionToken, now))
    .limit(1);
}

export function parseSessionMembershipActor(row: SessionMembershipActorRow | undefined): {
  actor: AuthActor | null;
  membershipTypeId: string | null;
} {
  if (!row?.userId) return { actor: null, membershipTypeId: null };
  return {
    actor: {
      id: row.userId,
      isActive: Boolean(row.isActive),
      isSuperuser: Boolean(row.isSuperuser),
      staffGroups: [],
      permissionProfile: normalizePermissionProfile(row.permissionProfile),
      hasActiveSubscription: false,
      archiveAccessEligible: false,
      twoFactorVerified: false,
    },
    membershipTypeId: row.membershipTypeId ?? null,
  };
}

/**
 * Builds a raw `D1PreparedStatement` resolving an active session user plus a
 * boolean hint indicating whether the user may hold `permissionKey` (directly
 * or via any staff group). Callers that need staff/MFA authorization MUST follow
 * up with canonical `getCurrentActor` whenever `is_superuser || has_perm_hint` is set.
 */
export function buildSessionUserPermissionHintStatement(
  d1: D1Database,
  sessionToken: string,
  permissionKey: PermissionKey,
  nowMs: number,
): D1PreparedStatement {
  return d1
    .prepare(
      `SELECT
         u.id AS session_actor_user_id,
         u.is_superuser AS session_actor_is_superuser,
         EXISTS (
           SELECT 1
           FROM member_permissions AS mp
           WHERE mp.user_id = u.id AND mp.permission_key = ?
           UNION ALL
           SELECT 1
           FROM staff_group_members AS sgm
           INNER JOIN staff_group_permissions AS sgp ON sgp.group_id = sgm.group_id
           WHERE sgm.user_id = u.id AND sgp.permission_key = ?
         ) AS session_actor_has_perm_hint
       FROM session AS s
       INNER JOIN user AS u ON u.id = s.user_id
       WHERE s.token = ? AND s.expires_at >= ? AND u.is_active = 1
       LIMIT 1`,
    )
    .bind(permissionKey, permissionKey, sessionToken, nowMs);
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
  const activeWhere = buildActiveSessionUserWhere(sessionToken, now);
  const sessionUserQuery = db
    .select({
      userId: user.id,
      email: user.email,
      hasActiveSubscription: buildActiveSubscriptionExistsExpr(nowMs).as("has_active_subscription"),
    })
    .from(session)
    .innerJoin(user, eq(user.id, session.userId))
    .where(activeWhere)
    .limit(1);

  const staffGroupsQuery = db
    .select({ name: staffGroups.name })
    .from(session)
    .innerJoin(user, eq(user.id, session.userId))
    .innerJoin(staffGroupMembers, eq(staffGroupMembers.userId, user.id))
    .innerJoin(staffGroups, eq(staffGroups.id, staffGroupMembers.groupId))
    .where(activeWhere);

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
      hasActiveSubscription: buildActiveSubscriptionExistsExpr(nowMs).as(
        "poll_actor_has_active_subscription",
      ),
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
    .where(buildActiveSessionUserWhere(sessionToken, now))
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
