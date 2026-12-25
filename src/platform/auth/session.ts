import type { PermissionProfile } from "@associations/schema";
import { and, desc, eq, gte, inArray, isNull, or, sql } from "drizzle-orm";
import { memberProfiles, membershipTypes, subscriptionPayments } from "@/features/members/schema";
import { createDb } from "@/platform/database";
import { getAssociationConfig, getRequestMemo, type PlatformEnv } from "@/platform/env";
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
import { getCookieNames, readCookieValue } from "@/platform/security/cookies";
import { authRateLimit, passkey, session, twoFactor, user, verification } from "./schema";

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

const VALID_PROFILES = new Set<PermissionProfile>([
  "freshman",
  "ordinary",
  "supporting",
  "senior",
  "non_voting",
]);

function normalizePermissionProfile(raw: string | null | undefined): PermissionProfile | null {
  return raw && VALID_PROFILES.has(raw as PermissionProfile) ? (raw as PermissionProfile) : null;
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

export interface RegistrationActor {
  id: string;
  email: string;
  hasActiveSubscription: boolean;
  staffGroups: string[];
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

  const nowMs = now.getTime();
  const userEventPrefix = `events:register:${eventSlug}:user:`;
  const userGlobalPrefix = "events:register:global:user:";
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
        eq(
          authRateLimit.key,
          sql`${userEventPrefix} || (
            SELECT ${user.id}
            FROM ${session}
            INNER JOIN ${user} ON ${user.id} = ${session.userId}
            WHERE ${session.token} = ${sessionToken}
              AND ${session.expiresAt} >= ${nowMs}
              AND ${user.isActive} = 1
            LIMIT 1
          )`,
        ),
        eq(
          authRateLimit.key,
          sql`${userGlobalPrefix} || (
            SELECT ${user.id}
            FROM ${session}
            INNER JOIN ${user} ON ${user.id} = ${session.userId}
            WHERE ${session.token} = ${sessionToken}
              AND ${session.expiresAt} >= ${nowMs}
              AND ${user.isActive} = 1
            LIMIT 1
          )`,
        ),
      ),
    );
}

function hasBetterAuthSessionCookie(headers: Headers): boolean {
  const cookieHeader = headers.get("cookie");
  if (!cookieHeader) return false;
  for (const rawName of getCookieNames(cookieHeader)) {
    const name = rawName.startsWith("__Secure-") ? rawName.slice("__Secure-".length) : rawName;
    if (name === "better-auth.session_token" || name === "better-auth-session_token") {
      return true;
    }
  }
  return false;
}

/**
 * Resolves the authenticated Better Auth session from request headers into a full
 * domain `AuthActor` enriched with member profile, staff groups, and subscription status.
 */
export async function getCurrentActor(
  env: PlatformEnv,
  headers: Headers,
): Promise<{ actor: AuthActor; summary: SessionActorSummary; sessionId?: string | null } | null> {
  if (!env.BETTER_AUTH_SECRET || !hasBetterAuthSessionCookie(headers)) {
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
    const { createAuth } = await import("./index");
    const auth = createAuth(env);
    const session = await auth.api.getSession({ headers });
    if (!session?.user?.id) return null;

    const sessionId = session.session?.id ?? null;
    const loaded = await loadActorByUserId(env, session.user.id, { sessionId });
    return loaded ? { ...loaded, sessionId } : null;
  })();

  if (memo) {
    memo.set(cacheKey, loader);
    loader.catch(() => {
      memo.delete(cacheKey);
    });
  }
  return loader;
}

interface StoredSessionAmr {
  authMethod?: string;
  mfaVerified?: boolean;
}

function parseSessionAmr(raw: string | undefined): StoredSessionAmr | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StoredSessionAmr;
  } catch {
    return null;
  }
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
  const now = new Date();
  const association = getAssociationConfig(env);
  const sessionId = options?.sessionId ?? null;

  const userQuery = db
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      username: user.username,
      isActive: user.isActive,
      isSuperuser: user.isSuperuser,
      twoFactorEnabled: user.twoFactorEnabled,
      adminHelpSeenAt: user.adminHelpSeenAt,
      archiveAccessEligible: memberProfiles.archiveAccessEligible,
      membershipTypeName: sql<string | null>`${membershipTypes.name}`.as("membership_type_name"),
      permissionProfile: membershipTypes.permissionProfile,
    })
    .from(user)
    .leftJoin(memberProfiles, eq(memberProfiles.userId, user.id))
    .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
    .where(eq(user.id, userId))
    .limit(1);

  const paymentQuery = db
    .select({ id: subscriptionPayments.id })
    .from(subscriptionPayments)
    .where(
      and(
        eq(subscriptionPayments.userId, userId),
        or(isNull(subscriptionPayments.dateExpires), gte(subscriptionPayments.dateExpires, now)),
      ),
    )
    .orderBy(desc(subscriptionPayments.datePaid))
    .limit(1);

  const groupNameQuery = db
    .select({ name: staffGroups.name })
    .from(staffGroupMembers)
    .innerJoin(staffGroups, eq(staffGroups.id, staffGroupMembers.groupId))
    .where(eq(staffGroupMembers.userId, userId));

  const groupPermQuery = db
    .select({ permissionKey: staffGroupPermissions.permissionKey })
    .from(staffGroupMembers)
    .innerJoin(staffGroupPermissions, eq(staffGroupPermissions.groupId, staffGroupMembers.groupId))
    .where(eq(staffGroupMembers.userId, userId));

  const directPermQuery = db
    .select({ permissionKey: memberPermissions.permissionKey })
    .from(memberPermissions)
    .where(eq(memberPermissions.userId, userId));

  const mfaQueries = association.requireStaffMfa
    ? ([
        db
          .select({ id: twoFactor.id })
          .from(twoFactor)
          .where(and(eq(twoFactor.userId, userId), eq(twoFactor.verified, true)))
          .limit(1),
        db.select({ id: passkey.id }).from(passkey).where(eq(passkey.userId, userId)).limit(1),
      ] as const)
    : ([] as const);

  const amrQueries = sessionId
    ? ([
        db
          .select({ value: verification.value })
          .from(verification)
          .where(eq(verification.id, `session_amr:${sessionId}`))
          .limit(1),
      ] as const)
    : ([] as const);

  const batchResults = await db.batch([
    userQuery,
    paymentQuery,
    groupNameQuery,
    groupPermQuery,
    directPermQuery,
    ...mfaQueries,
    ...amrQueries,
  ]);

  const rows = batchResults[0] as Awaited<typeof userQuery>;
  const activePayments = batchResults[1] as Awaited<typeof paymentQuery>;
  const groupNameRows = batchResults[2] as Awaited<typeof groupNameQuery>;
  const groupPermRows = batchResults[3] as Awaited<typeof groupPermQuery>;
  const directPermRows = batchResults[4] as Awaited<typeof directPermQuery>;

  let nextIdx = 5;
  let hasSecondaryMfaFactor = false;
  if (association.requireStaffMfa) {
    const totpRows = batchResults[nextIdx++] as Array<{ id: string }>;
    const passkeyRows = batchResults[nextIdx++] as Array<{ id: string }>;
    hasSecondaryMfaFactor = totpRows.length > 0 || passkeyRows.length > 0;
  }
  const sessionAmr = sessionId
    ? parseSessionAmr((batchResults[nextIdx] as Array<{ value: string }>)[0]?.value)
    : null;

  const record = rows[0];
  if (!record?.isActive) return null;

  const hasActiveSubscription = activePayments.length > 0;
  const staffGroupNames = groupNameRows.map((row) => row.name).sort();
  const effectivePermissions = new Set<PermissionKey>();
  for (const row of [...groupPermRows, ...directPermRows]) {
    if (isPermissionKey(row.permissionKey)) {
      effectivePermissions.add(row.permissionKey);
    }
  }

  const hasEnrolledMfa = record.twoFactorEnabled || hasSecondaryMfaFactor;
  // When session AMR metadata is recorded, reflect whether this specific session verified
  // a second factor. Legacy sessions without AMR metadata fall back to account enrollment state.
  const sessionMfaVerified = sessionAmr ? sessionAmr.mfaVerified === true : hasEnrolledMfa;
  const twoFactorVerified = sessionAmr
    ? sessionAmr.mfaVerified === true &&
      (record.twoFactorEnabled ||
        sessionAmr.authMethod === "totp" ||
        sessionAmr.authMethod === "passkey")
    : record.twoFactorEnabled;

  const needsStaffMfaCheck =
    association.requireStaffMfa &&
    (record.isSuperuser || hasAnyActionPermission(effectivePermissions));
  const staffMfaSatisfied =
    !needsStaffMfaCheck ||
    (hasEnrolledMfa &&
      (!association.requireStaffMfaVerifiedSession || !sessionId || sessionMfaVerified));

  const actor: AuthActor = {
    id: record.id,
    isActive: record.isActive,
    isSuperuser: record.isSuperuser,
    staffGroups: staffGroupNames,
    permissions: effectivePermissions,
    membershipTypeName: record.membershipTypeName ?? null,
    permissionProfile: normalizePermissionProfile(record.permissionProfile),
    hasActiveSubscription,
    archiveAccessEligible: record.archiveAccessEligible ?? false,
    twoFactorEnabled: record.twoFactorEnabled,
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
      twoFactorEnabled: record.twoFactorEnabled,
      adminHelpSeen: Boolean(record.adminHelpSeenAt),
    },
  };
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
