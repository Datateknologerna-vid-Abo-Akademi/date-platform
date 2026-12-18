import type { PermissionProfile } from "@associations/schema";
import { and, desc, eq, gte, isNull, or, sql } from "drizzle-orm";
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
import { getCookieNames } from "@/platform/security/cookies";
import { createAuth } from "./index";
import { passkey, passkeyCredentials, twoFactor, user, verification } from "./schema";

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

function normalizePermissionProfile(raw: string | null | undefined): PermissionProfile | null {
  if (
    raw === "freshman" ||
    raw === "ordinary" ||
    raw === "supporting" ||
    raw === "senior" ||
    raw === "non_voting"
  ) {
    return raw;
  }
  return null;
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
    const auth = createAuth(env);
    const session = await auth.api.getSession({ headers });
    if (!session?.user?.id) {
      return null;
    }

    const sessionId = session.session?.id ?? null;
    const loaded = await loadActorByUserId(env, session.user.id, { sessionId });
    if (!loaded) {
      return null;
    }
    return { ...loaded, sessionId };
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
 * direct permissions, subscription status, and staff-group membership. Used by
 * the request session path and by bearer-token surfaces that must re-check
 * fresh staff and permission state on every call.
 */
interface StoredSessionAmr {
  authMethod?: string;
  mfaVerified?: boolean;
}

export async function loadActorByUserId(
  env: PlatformEnv,
  userId: string,
  options?: { sessionId?: string | null },
): Promise<{ actor: AuthActor; summary: SessionActorSummary } | null> {
  const db = createDb(env.DB);
  const now = new Date();
  const association = getAssociationConfig(env);

  const userQuery = db
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      username: user.username,
      isActive: user.isActive,
      isSuperuser: user.isSuperuser,
      twoFactorEnabled: user.twoFactorEnabled,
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

  let rows: Awaited<typeof userQuery>;
  let activePayments: Awaited<typeof paymentQuery>;
  let groupNameRows: Awaited<typeof groupNameQuery>;
  let groupPermRows: Awaited<typeof groupPermQuery>;
  let directPermRows: Awaited<typeof directPermQuery>;
  let hasSecondaryMfaFactor = false;
  let sessionAmr: StoredSessionAmr | null = null;

  const sessionId = options?.sessionId ?? null;
  const sessionAmrQuery = sessionId
    ? db
        .select({ value: verification.value })
        .from(verification)
        .where(eq(verification.id, `session_amr:${sessionId}`))
        .limit(1)
    : null;

  if (association.requireStaffMfa) {
    const batchQueries = [
      userQuery,
      paymentQuery,
      groupNameQuery,
      groupPermQuery,
      directPermQuery,
      db
        .select({ id: twoFactor.id })
        .from(twoFactor)
        .where(and(eq(twoFactor.userId, userId), eq(twoFactor.verified, true)))
        .limit(1),
      db
        .select({ id: passkeyCredentials.id })
        .from(passkeyCredentials)
        .where(eq(passkeyCredentials.userId, userId))
        .limit(1),
      db.select({ id: passkey.id }).from(passkey).where(eq(passkey.userId, userId)).limit(1),
    ] as const;
    if (sessionAmrQuery) {
      const [
        userRows,
        paymentRows,
        nameRows,
        groupRows,
        directRows,
        totpRows,
        passkeyCredRows,
        pluginPasskeyRows,
        amrRows,
      ] = await db.batch([...batchQueries, sessionAmrQuery]);
      rows = userRows;
      activePayments = paymentRows;
      groupNameRows = nameRows;
      groupPermRows = groupRows;
      directPermRows = directRows;
      hasSecondaryMfaFactor =
        totpRows.length > 0 || passkeyCredRows.length > 0 || pluginPasskeyRows.length > 0;
      if (amrRows[0]?.value) {
        try {
          sessionAmr = JSON.parse(amrRows[0].value) as StoredSessionAmr;
        } catch {
          sessionAmr = null;
        }
      }
    } else {
      const [
        userRows,
        paymentRows,
        nameRows,
        groupRows,
        directRows,
        totpRows,
        passkeyCredRows,
        pluginPasskeyRows,
      ] = await db.batch([...batchQueries]);
      rows = userRows;
      activePayments = paymentRows;
      groupNameRows = nameRows;
      groupPermRows = groupRows;
      directPermRows = directRows;
      hasSecondaryMfaFactor =
        totpRows.length > 0 || passkeyCredRows.length > 0 || pluginPasskeyRows.length > 0;
    }
  } else if (sessionAmrQuery) {
    const [userRows, paymentRows, nameRows, groupRows, directRows, amrRows] = await db.batch([
      userQuery,
      paymentQuery,
      groupNameQuery,
      groupPermQuery,
      directPermQuery,
      sessionAmrQuery,
    ]);
    rows = userRows;
    activePayments = paymentRows;
    groupNameRows = nameRows;
    groupPermRows = groupRows;
    directPermRows = directRows;
    if (amrRows[0]?.value) {
      try {
        sessionAmr = JSON.parse(amrRows[0].value) as StoredSessionAmr;
      } catch {
        sessionAmr = null;
      }
    }
  } else {
    [rows, activePayments, groupNameRows, groupPermRows, directPermRows] = await db.batch([
      userQuery,
      paymentQuery,
      groupNameQuery,
      groupPermQuery,
      directPermQuery,
    ]);
  }

  const record = rows[0];
  if (!record?.isActive) {
    return null;
  }

  const hasActiveSubscription = activePayments.length > 0;
  const staffGroupNames = groupNameRows.map((row) => row.name).sort();
  const effectivePermissions = new Set<PermissionKey>();
  for (const row of groupPermRows) {
    if (isPermissionKey(row.permissionKey)) {
      effectivePermissions.add(row.permissionKey);
    }
  }
  for (const row of directPermRows) {
    if (isPermissionKey(row.permissionKey)) {
      effectivePermissions.add(row.permissionKey);
    }
  }

  const hasEnrolledMfa = record.twoFactorEnabled || hasSecondaryMfaFactor;
  // When session AMR metadata is recorded, reflect whether this specific session verified
  // a second factor (preventing unchallenged social OAuth or password-only logins from
  // falsely claiming MFA verification). Legacy sessions without AMR metadata fall back to
  // account enrollment state.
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

  const summary: SessionActorSummary = {
    id: record.id,
    name: record.name,
    email: record.email,
    username: record.username ?? null,
    isStaff: canAccessAdmin(actor),
    staffGroups: staffGroupNames,
    membershipTypeName: record.membershipTypeName ?? null,
    hasActiveSubscription,
    twoFactorEnabled: record.twoFactorEnabled,
  };

  return { actor, summary };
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
  const current = await getCurrentActor(env, headers);
  if (!current) {
    throw new UnauthorizedError();
  }
  if (!hasAdminAccess(current.actor)) {
    throw new ForbiddenError("Admin access requires at least one staff permission.");
  }
  if (!canAccessAdmin(current.actor)) {
    throw new ForbiddenError("Staff MFA enrollment is required.");
  }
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
  const current = await getCurrentActor(env, headers);
  if (!current) {
    throw new UnauthorizedError();
  }
  if (!hasAdminAccess(current.actor)) {
    throw new ForbiddenError("Admin access requires at least one staff permission.");
  }
  if (!canAccessAdmin(current.actor)) {
    throw new ForbiddenError("Staff MFA enrollment is required.");
  }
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
