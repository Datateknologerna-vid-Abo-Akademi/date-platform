import { and, eq, gte, sql } from "drizzle-orm";
import { memberProfiles, membershipTypes } from "@/features/members/schema";
import { createDb } from "@/platform/database";
import {
  getAssociationConfig,
  getRequestMemo,
  getRequestWaitUntil,
  type PlatformEnv,
} from "@/platform/env";
import { FeatureDisabledError, getFeatureForPermissionKey } from "@/platform/features";
import {
  type AuthActor,
  canAccessAdmin,
  hasAdminAccess,
  hasAnyActionPermission,
  hasAnyPermission,
  hasPermission,
  isPermissionKey,
  type PermissionKey,
} from "@/platform/permissions";
import {
  memberPermissions,
  staffGroupMembers,
  staffGroupPermissions,
  staffGroups,
} from "@/platform/permissions/schema";
import { passkey, session, twoFactor, user, verification } from "./schema";
import {
  buildActiveSessionUserIdSubquery,
  buildActiveSessionUserWhere,
  buildActiveSubscriptionExistsExpr,
  hasBetterAuthDontRememberCookie,
  normalizePermissionProfile,
  verifyBetterAuthSessionCookieToken,
} from "./session-preload";

export * from "./session-preload";

export class UnauthorizedError extends Error {
  readonly status = 401;
  constructor(message = "Authentication required.") {
    super(message);
    this.name = "UnauthorizedError";
  }
}

export class ForbiddenError extends Error {
  readonly status = 403;
  constructor(message = "Insufficient permissions for this resource.") {
    super(message);
    this.name = "ForbiddenError";
  }
}

export interface SessionActorSummary {
  id: string;
  name: string;
  email: string;
  username: string | null;
  isStaff: boolean;
  staffGroups: string[];
  membershipTypeName: string | null;
  hasActiveSubscription: boolean;
  twoFactorEnabled: boolean;
  adminHelpSeen: boolean;
}

const BETTER_AUTH_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const BETTER_AUTH_SESSION_UPDATE_AGE_MS = 24 * 60 * 60 * 1000;
const SESSION_REFRESH_THRESHOLD_MS = BETTER_AUTH_SESSION_TTL_MS - BETTER_AUTH_SESSION_UPDATE_AGE_MS;

interface StoredSessionAmr {
  authMethod?: string;
  mfaVerified?: boolean;
}

function parseSessionAmr(raw: string | null | undefined): StoredSessionAmr | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StoredSessionAmr;
  } catch {
    return null;
  }
}

interface RawActorRecord {
  id: string;
  name: string;
  email: string;
  username: string | null;
  isActive: boolean | number;
  isSuperuser: boolean | number;
  twoFactorEnabled: boolean | number;
  adminHelpSeenAt: Date | number | null;
  archiveAccessEligible: boolean | number | null;
  membershipTypeName: string | null;
  permissionProfile: string | null;
  hasActiveSubscription: boolean | number;
  hasSecondaryMfaFactor?: boolean | number;
  sessionAmrValue?: string | null;
}

function assembleLoadedActor(
  record: RawActorRecord | undefined,
  groupNameRows: ReadonlyArray<{ name: string }>,
  groupPermRows: ReadonlyArray<{ permissionKey: string }>,
  directPermRows: ReadonlyArray<{ permissionKey: string }>,
  association: ReturnType<typeof getAssociationConfig>,
  sessionId: string | null,
): { actor: AuthActor; summary: SessionActorSummary } | null {
  if (!record?.isActive) return null;

  const isSuperuser = Boolean(record.isSuperuser);
  const twoFactorEnabled = Boolean(record.twoFactorEnabled);
  const hasActiveSubscription = Boolean(record.hasActiveSubscription);
  const hasSecondaryMfaFactor = Boolean(record.hasSecondaryMfaFactor);
  const sessionAmr = sessionId ? parseSessionAmr(record.sessionAmrValue) : null;

  const staffGroupNames = groupNameRows.map((row) => row.name).sort();
  const effectivePermissions = new Set<PermissionKey>();
  for (const row of [...groupPermRows, ...directPermRows]) {
    if (isPermissionKey(row.permissionKey)) {
      effectivePermissions.add(row.permissionKey);
    }
  }

  const hasEnrolledMfa = twoFactorEnabled || hasSecondaryMfaFactor;
  // When session AMR metadata is recorded, reflect whether this specific session verified
  // a second factor. Legacy sessions without AMR metadata fall back to account enrollment state.
  const sessionMfaVerified = sessionAmr ? sessionAmr.mfaVerified === true : hasEnrolledMfa;
  const twoFactorVerified = sessionAmr
    ? sessionAmr.mfaVerified === true &&
      (twoFactorEnabled || sessionAmr.authMethod === "totp" || sessionAmr.authMethod === "passkey")
    : twoFactorEnabled;

  const needsStaffMfaCheck =
    association.requireStaffMfa && (isSuperuser || hasAnyActionPermission(effectivePermissions));
  const staffMfaSatisfied =
    !needsStaffMfaCheck ||
    (hasEnrolledMfa &&
      (!association.requireStaffMfaVerifiedSession || !sessionId || sessionMfaVerified));

  const actor: AuthActor = {
    id: record.id,
    isActive: true,
    isSuperuser,
    staffGroups: staffGroupNames,
    permissions: effectivePermissions,
    membershipTypeName: record.membershipTypeName ?? null,
    permissionProfile: normalizePermissionProfile(record.permissionProfile),
    hasActiveSubscription,
    archiveAccessEligible: Boolean(record.archiveAccessEligible),
    twoFactorEnabled,
    twoFactorVerified,
    staffMfaSatisfied,
  };

  return {
    actor,
    summary: {
      id: record.id,
      name: record.name,
      email: record.email,
      username: record.username ?? null,
      isStaff: canAccessAdmin(actor),
      staffGroups: staffGroupNames,
      membershipTypeName: record.membershipTypeName ?? null,
      hasActiveSubscription,
      twoFactorEnabled,
      adminHelpSeen: Boolean(record.adminHelpSeenAt),
    },
  };
}

function buildActorUserSelectColumns(
  nowMs: number,
  requireStaffMfa: boolean,
  sessionAmrExpr: ReturnType<typeof sql<string | null>>,
) {
  return {
    id: sql<string>`${user.id}`.as("actor_user_id"),
    name: sql<string>`${user.name}`.as("actor_user_name"),
    email: sql<string>`${user.email}`.as("actor_user_email"),
    username: sql<string | null>`${user.username}`.as("actor_user_username"),
    isActive: sql<number>`${user.isActive}`.as("actor_user_is_active"),
    isSuperuser: sql<number>`${user.isSuperuser}`.as("actor_user_is_superuser"),
    twoFactorEnabled: sql<number>`${user.twoFactorEnabled}`.as("actor_user_two_factor"),
    adminHelpSeenAt: sql<number | null>`${user.adminHelpSeenAt}`.as("actor_admin_help_seen_at"),
    archiveAccessEligible: sql<number | null>`${memberProfiles.archiveAccessEligible}`.as(
      "actor_archive_access",
    ),
    membershipTypeName: sql<string | null>`${membershipTypes.name}`.as(
      "actor_membership_type_name",
    ),
    permissionProfile: sql<string | null>`${membershipTypes.permissionProfile}`.as(
      "actor_permission_profile",
    ),
    hasActiveSubscription: buildActiveSubscriptionExistsExpr(nowMs).as(
      "actor_has_active_subscription",
    ),
    hasSecondaryMfaFactor: requireStaffMfa
      ? sql<number>`(
          EXISTS (SELECT 1 FROM ${twoFactor} WHERE ${twoFactor.userId} = ${user.id} AND ${twoFactor.verified} = 1)
          OR EXISTS (SELECT 1 FROM ${passkey} WHERE ${passkey.userId} = ${user.id})
        )`.as("actor_has_secondary_mfa")
      : sql<number>`0`.as("actor_has_secondary_mfa"),
    sessionAmrValue: sessionAmrExpr.as("actor_session_amr_value"),
  };
}

function buildActorPermissionQueries(
  db: ReturnType<typeof createDb>,
  userIdRef: string | ReturnType<typeof sql>,
) {
  const groupNameQuery = db
    .select({ name: sql<string>`${staffGroups.name}`.as("actor_group_name") })
    .from(staffGroupMembers)
    .innerJoin(staffGroups, eq(staffGroups.id, staffGroupMembers.groupId))
    .where(eq(staffGroupMembers.userId, userIdRef));

  const groupPermQuery = db
    .select({
      permissionKey: sql<string>`${staffGroupPermissions.permissionKey}`.as("actor_group_perm"),
    })
    .from(staffGroupMembers)
    .innerJoin(staffGroupPermissions, eq(staffGroupPermissions.groupId, staffGroupMembers.groupId))
    .where(eq(staffGroupMembers.userId, userIdRef));

  const directPermQuery = db
    .select({ permissionKey: memberPermissions.permissionKey })
    .from(memberPermissions)
    .where(eq(memberPermissions.userId, userIdRef));

  return [groupNameQuery, groupPermQuery, directPermQuery] as const;
}

/**
 * Loads the full actor state for a verified Better Auth session token in one
 * D1 `db.batch([...])` round trip without importing or instantiating Better Auth.
 * Enforces live `session.expires_at >= now` and `user.is_active = 1`.
 */
async function loadActorBySessionToken(
  env: PlatformEnv,
  sessionToken: string,
  options?: { now?: Date; dontRememberMe?: boolean },
): Promise<{ actor: AuthActor; summary: SessionActorSummary; sessionId: string } | null> {
  const db = createDb(env.DB);
  const now = options?.now ?? new Date();
  const nowMs = now.getTime();
  const association = getAssociationConfig(env);
  const activeUserSubquery = buildActiveSessionUserIdSubquery(sessionToken, now);

  const sessionUserQuery = db
    .select({
      sessionId: sql<string>`${session.id}`.as("actor_session_id"),
      sessionCreatedAt: sql<number>`${session.createdAt}`.as("actor_session_created_at"),
      sessionExpiresAt: sql<number>`${session.expiresAt}`.as("actor_session_expires_at"),
      ...buildActorUserSelectColumns(
        nowMs,
        association.requireStaffMfa,
        sql<string | null>`(
          SELECT ${verification.value}
          FROM ${verification}
          WHERE ${verification.id} = ('session_amr:' || ${session.id})
          LIMIT 1
        )`,
      ),
    })
    .from(session)
    .innerJoin(user, eq(user.id, session.userId))
    .leftJoin(memberProfiles, eq(memberProfiles.userId, user.id))
    .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
    .where(buildActiveSessionUserWhere(sessionToken, now))
    .limit(1);

  const [groupNameQuery, groupPermQuery, directPermQuery] = buildActorPermissionQueries(
    db,
    sql`${activeUserSubquery}`,
  );

  const [rows, groupNameRows, groupPermRows, directPermRows] = await db.batch([
    sessionUserQuery,
    groupNameQuery,
    groupPermQuery,
    directPermQuery,
  ]);

  const record = rows[0];
  if (!record?.sessionId) return null;

  const loaded = assembleLoadedActor(
    record,
    groupNameRows,
    groupPermRows,
    directPermRows,
    association,
    record.sessionId,
  );
  if (!loaded) return null;

  // Preserve Better Auth's 24h sliding session extension off the critical path
  // for remembered (7-day) sessions only. Better Auth skips refresh whenever
  // `dont_remember` is set (`rememberMe: false`, 1-day TTL); checking the
  // session's lifetime (`expiresAt - createdAt >= 7d - 60s`) provides
  // defense-in-depth even if a client omits the `dont_remember` cookie.
  const createdAtMs = Number(record.sessionCreatedAt);
  const expiresAtMs = Number(record.sessionExpiresAt);
  const waitUntil = getRequestWaitUntil();
  const isRememberedLifetime =
    Number.isFinite(createdAtMs) &&
    Number.isFinite(expiresAtMs) &&
    expiresAtMs - createdAtMs >= BETTER_AUTH_SESSION_TTL_MS - 60_000;
  if (
    !options?.dontRememberMe &&
    waitUntil &&
    isRememberedLifetime &&
    expiresAtMs < nowMs + SESSION_REFRESH_THRESHOLD_MS
  ) {
    const nextExpiresAt = new Date(nowMs + BETTER_AUTH_SESSION_TTL_MS);
    waitUntil(
      db
        .update(session)
        .set({ expiresAt: nextExpiresAt, updatedAt: now })
        .where(and(eq(session.id, record.sessionId), gte(session.expiresAt, now)))
        .catch(() => undefined),
    );
  }

  return { ...loaded, sessionId: record.sessionId };
}

/**
 * Resolves the authenticated Better Auth session from request headers into a full
 * domain `AuthActor` enriched with member profile, staff groups, and subscription status.
 *
 * Verifies Better Auth's HMAC-SHA256 cookie locally via Web Crypto and resolves
 * the live session, active user, profile, subscription, MFA/AMR, and permissions
 * in a single D1 `db.batch([...])` round trip.
 */
export async function getCurrentActor(
  env: PlatformEnv,
  headers: Headers,
): Promise<{ actor: AuthActor; summary: SessionActorSummary; sessionId?: string | null } | null> {
  if (!env.BETTER_AUTH_SECRET || !headers.get("cookie")) {
    return null;
  }

  const memo = getRequestMemo();
  const cookieKey = headers.get("cookie") ?? "";
  const cacheKey = `actor:${env.ASSOCIATION_ID}:${cookieKey}`;
  if (memo?.has(cacheKey)) {
    return memo.get(cacheKey) as Promise<{
      actor: AuthActor;
      summary: SessionActorSummary;
      sessionId?: string | null;
    } | null>;
  }

  const loader = (async () => {
    const [sessionToken, dontRememberMe] = await Promise.all([
      verifyBetterAuthSessionCookieToken(env, headers),
      hasBetterAuthDontRememberCookie(env, headers),
    ]);
    if (!sessionToken) return null;
    return loadActorBySessionToken(env, sessionToken, { dontRememberMe });
  })();

  if (memo) {
    memo.set(cacheKey, loader);
    loader.catch(() => {
      memo.delete(cacheKey);
    });
  }
  return loader;
}

/**
 * Loads the full actor state for a user id from D1, including current group and
 * direct permissions, subscription status, and staff-group membership.
 */
export async function loadActorByUserId(
  env: PlatformEnv,
  userId: string,
  options?: { sessionId?: string | null },
): Promise<{ actor: AuthActor; summary: SessionActorSummary } | null> {
  const db = createDb(env.DB);
  const nowMs = Date.now();
  const association = getAssociationConfig(env);
  const sessionId = options?.sessionId ?? null;

  const userQuery = db
    .select(
      buildActorUserSelectColumns(
        nowMs,
        association.requireStaffMfa,
        sessionId
          ? sql<string | null>`(
              SELECT ${verification.value}
              FROM ${verification}
              WHERE ${verification.id} = ${`session_amr:${sessionId}`}
              LIMIT 1
            )`
          : sql<string | null>`NULL`,
      ),
    )
    .from(user)
    .leftJoin(memberProfiles, eq(memberProfiles.userId, user.id))
    .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
    .where(eq(user.id, userId))
    .limit(1);

  const [groupNameQuery, groupPermQuery, directPermQuery] = buildActorPermissionQueries(db, userId);

  const [rows, groupNameRows, groupPermRows, directPermRows] = await db.batch([
    userQuery,
    groupNameQuery,
    groupPermQuery,
    directPermQuery,
  ]);

  return assembleLoadedActor(
    rows[0],
    groupNameRows,
    groupPermRows,
    directPermRows,
    association,
    sessionId,
  );
}

async function requireAdminActor(
  env: PlatformEnv,
  headers: Headers,
): Promise<{ actor: AuthActor; summary: SessionActorSummary }> {
  const current = await getCurrentActor(env, headers);
  if (!current) throw new UnauthorizedError();
  if (!hasAdminAccess(current.actor)) {
    throw new ForbiddenError("Admin access requires at least one staff permission.");
  }
  if (!canAccessAdmin(current.actor)) {
    throw new ForbiddenError("Staff MFA enrollment is required.");
  }
  return current;
}

/**
 * Enforces authentication, admin access (derived from holding any action permission),
 * staff MFA policy, feature flag, and a specific database-backed permission key.
 * Superusers bypass permission checks.
 */
export async function requirePermission(
  env: PlatformEnv,
  headers: Headers,
  key: PermissionKey,
): Promise<{ actor: AuthActor; summary: SessionActorSummary }> {
  const current = await requireAdminActor(env, headers);
  const feature = getFeatureForPermissionKey(key);
  if (feature && !getAssociationConfig(env).features[feature]) {
    throw new FeatureDisabledError(feature);
  }
  if (!hasPermission(current.actor, key)) {
    throw new ForbiddenError(`Missing permission "${key}".`);
  }
  return current;
}

/**
 * Enforces authentication, admin access (derived from holding any action permission),
 * staff MFA policy, and at least one of the listed permission keys.
 * When `keys` is empty, any action permission (or superuser) satisfies the check.
 */
export async function requireAnyPermission(
  env: PlatformEnv,
  headers: Headers,
  keys: readonly PermissionKey[],
): Promise<{ actor: AuthActor; summary: SessionActorSummary }> {
  const current = await requireAdminActor(env, headers);
  if (keys.length > 0) {
    const association = getAssociationConfig(env);
    const enabledKeys = keys.filter((key) => {
      const feature = getFeatureForPermissionKey(key);
      return !feature || association.features[feature];
    });
    if (enabledKeys.length === 0) {
      const feature = keys[0] ? getFeatureForPermissionKey(keys[0]) : null;
      throw new FeatureDisabledError(feature ?? "news");
    }
    if (!hasAnyPermission(current.actor, enabledKeys)) {
      throw new ForbiddenError(`Missing required permission (${keys.join(", ")}).`);
    }
  }
  return current;
}
