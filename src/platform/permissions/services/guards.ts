import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { memberProfiles, membershipTypes } from "@/features/members/schema";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { isPermissionKey, type PermissionKey } from "../catalogue";
import { type AuthActor, isLifetimeScopedActor } from "../index";
import { memberPermissions, staffGroupMembers, staffGroupPermissions } from "../schema";

export class PermissionGuardError extends Error {
  readonly code:
    | "forbidden"
    | "not_found"
    | "system_group"
    | "duplicate_name"
    | "last_superuser"
    | "last_group_manager"
    | "invalid_permission";

  constructor(
    code:
      | "forbidden"
      | "not_found"
      | "system_group"
      | "duplicate_name"
      | "last_superuser"
      | "last_group_manager"
      | "invalid_permission",
    message: string,
  ) {
    super(message);
    this.name = "PermissionGuardError";
    this.code = code;
  }
}

export const EFFECTIVE_PERMISSIONS_SQL = `
SELECT permission_key
FROM staff_group_members gm
JOIN staff_group_permissions gp ON gp.group_id = gm.group_id
WHERE gm.user_id = ?
UNION
SELECT permission_key
FROM member_permissions
WHERE user_id = ?
`;

/**
 * Loads a member's effective permission set in one indexed UNION query.
 */
export async function loadEffectivePermissions(
  dbBinding: D1Database,
  userId: string,
): Promise<Set<PermissionKey>> {
  const result = await dbBinding
    .prepare(EFFECTIVE_PERMISSIONS_SQL)
    .bind(userId, userId)
    .all<{ permission_key: string }>();

  const set = new Set<PermissionKey>();
  for (const row of result.results ?? []) {
    if (isPermissionKey(row.permission_key)) {
      set.add(row.permission_key);
    }
  }
  return set;
}

export function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export function normalizePermissionKeys(keys: readonly string[]): PermissionKey[] {
  const unique = new Set<PermissionKey>();
  for (const key of keys) {
    if (!isPermissionKey(key)) {
      throw new PermissionGuardError("invalid_permission", `Unknown permission key: ${key}`);
    }
    unique.add(key);
  }
  return [...unique];
}

export function actorHoldsKey(actor: AuthActor, key: PermissionKey): boolean {
  if (!actor.isActive) return false;
  if (actor.isSuperuser) return true;
  return actor.permissions?.has(key) ?? false;
}

export function assertActorCanGrantKeys(
  actor: AuthActor,
  addedKeys: readonly PermissionKey[],
): void {
  if (actor.isSuperuser) {
    return;
  }
  for (const key of addedKeys) {
    if (key === "system.group.manage") {
      throw new PermissionGuardError(
        "forbidden",
        "Only a superuser can grant system.group.manage.",
      );
    }
    if (!actorHoldsKey(actor, key)) {
      throw new PermissionGuardError(
        "forbidden",
        `Cannot grant permission ${key} that you do not hold.`,
      );
    }
  }
}

export async function assertActorCanAssignGroupIds(
  env: PlatformEnv,
  actor: AuthActor,
  groupIds: readonly string[],
  options?: { mode?: "add" | "remove" },
): Promise<void> {
  if (actor.isSuperuser || groupIds.length === 0) {
    return;
  }
  const db = createDb(env.DB);
  const chunkQueries = chunkArray(groupIds, 50).map((chunk) =>
    db
      .select({ permissionKey: staffGroupPermissions.permissionKey })
      .from(staffGroupPermissions)
      .where(inArray(staffGroupPermissions.groupId, chunk)),
  );
  const [firstQuery, ...restQueries] = chunkQueries;
  if (!firstQuery) {
    return;
  }
  const chunkResults = await db.batch([firstQuery, ...restQueries]);
  const permKeys: PermissionKey[] = [];
  for (const rows of chunkResults) {
    for (const row of rows) {
      if (isPermissionKey(row.permissionKey)) {
        permKeys.push(row.permissionKey);
      }
    }
  }
  if (
    options?.mode === "remove" &&
    isLifetimeScopedActor(actor) &&
    permKeys.includes("members.member.manage_lifetime")
  ) {
    throw new PermissionGuardError(
      "forbidden",
      "Cannot remove a group that enforces your members.member.manage_lifetime scope.",
    );
  }
  assertActorCanGrantKeys(actor, permKeys);
}

/**
 * Ensures a non-superuser actor dominates the effective permissions of every
 * targeted member before performing sensitive account mutations (password reset,
 * email/status changes, 2FA disable, GDPR erasure). Prevents lower-privileged
 * member administrators from taking over or disrupting higher-privileged staff.
 */
export async function assertActorDominatesTargetMembers(
  env: PlatformEnv,
  actor: AuthActor,
  targetUserIds: readonly string[],
): Promise<void> {
  if (actor.isSuperuser) {
    return;
  }
  const uniqueIds = Array.from(new Set(targetUserIds.filter((id) => id && id !== actor.id)));
  if (uniqueIds.length === 0) {
    return;
  }

  const db = createDb(env.DB);
  const actorIsLifetimeScoped = isLifetimeScopedActor(actor);

  for (const chunk of chunkArray(uniqueIds, 50)) {
    const [targetUsers, groupPermRows, directPermRows] = await db.batch([
      db
        .select({ id: user.id, isSuperuser: user.isSuperuser })
        .from(user)
        .where(inArray(user.id, chunk)),
      db
        .select({
          userId: staffGroupMembers.userId,
          permissionKey: staffGroupPermissions.permissionKey,
        })
        .from(staffGroupMembers)
        .innerJoin(
          staffGroupPermissions,
          eq(staffGroupPermissions.groupId, staffGroupMembers.groupId),
        )
        .where(inArray(staffGroupMembers.userId, chunk)),
      db
        .select({
          userId: memberPermissions.userId,
          permissionKey: memberPermissions.permissionKey,
        })
        .from(memberPermissions)
        .where(inArray(memberPermissions.userId, chunk)),
    ]);

    for (const target of targetUsers) {
      if (target.isSuperuser) {
        throw new PermissionGuardError(
          "forbidden",
          "Only a superuser can modify a superuser account.",
        );
      }
    }

    const permsByUser = new Map<string, Set<PermissionKey>>();
    for (const row of groupPermRows) {
      if (!isPermissionKey(row.permissionKey)) continue;
      const set = permsByUser.get(row.userId) ?? new Set<PermissionKey>();
      set.add(row.permissionKey);
      permsByUser.set(row.userId, set);
    }
    for (const row of directPermRows) {
      if (!isPermissionKey(row.permissionKey)) continue;
      const set = permsByUser.get(row.userId) ?? new Set<PermissionKey>();
      set.add(row.permissionKey);
      permsByUser.set(row.userId, set);
    }

    for (const target of targetUsers) {
      const targetPerms = permsByUser.get(target.id);
      if (!targetPerms || targetPerms.size === 0) {
        continue;
      }
      if (targetPerms.has("system.group.manage")) {
        throw new PermissionGuardError(
          "forbidden",
          "Only a superuser can modify an account holding system.group.manage.",
        );
      }
      for (const key of targetPerms) {
        // Pure narrowing scopes restrict rather than expand authority.
        if (key === "members.member.manage_lifetime") continue;
        if (!actorHoldsKey(actor, key)) {
          throw new PermissionGuardError(
            "forbidden",
            "Cannot modify an account holding permissions that you do not hold.",
          );
        }
      }
      if (
        actorIsLifetimeScoped &&
        !targetPerms.has("members.member.manage_lifetime") &&
        Array.from(targetPerms).some((key) => key.startsWith("members."))
      ) {
        throw new PermissionGuardError(
          "forbidden",
          "Cannot modify an account with broader member scope than your own.",
        );
      }
    }
  }
}

export async function assertActorDominatesTargetMember(
  env: PlatformEnv,
  actor: AuthActor,
  targetUserId: string,
): Promise<void> {
  await assertActorDominatesTargetMembers(env, actor, [targetUserId]);
}

export async function actorKeepsGroupManageAfterChange(
  env: PlatformEnv,
  actor: AuthActor,
  removedGroupId: string,
  userRemovedFromGroup: boolean,
): Promise<boolean> {
  if (actor.isSuperuser) {
    return true;
  }
  const db = createDb(env.DB);
  const [directGrant, otherGroupGrants] = await db.batch([
    db
      .select({ key: memberPermissions.permissionKey })
      .from(memberPermissions)
      .where(
        and(
          eq(memberPermissions.userId, actor.id),
          eq(memberPermissions.permissionKey, "system.group.manage"),
        ),
      )
      .limit(1),
    db
      .select({ groupId: staffGroupMembers.groupId })
      .from(staffGroupMembers)
      .innerJoin(
        staffGroupPermissions,
        eq(staffGroupPermissions.groupId, staffGroupMembers.groupId),
      )
      .where(
        and(
          eq(staffGroupMembers.userId, actor.id),
          eq(staffGroupPermissions.permissionKey, "system.group.manage"),
          ne(staffGroupMembers.groupId, removedGroupId),
        ),
      )
      .limit(1),
  ]);

  if (directGrant.length > 0 || otherGroupGrants.length > 0) {
    return true;
  }
  return !userRemovedFromGroup;
}

/**
 * Ensures at least one active superuser outside `targetUserIds` remains before
 * demoting or deactivating the entire target set.
 */
export async function assertNotLastSuperusers(
  env: PlatformEnv,
  targetUserIds: readonly string[],
): Promise<void> {
  const targetSet = new Set(targetUserIds);
  if (targetSet.size === 0) return;

  const db = createDb(env.DB);
  const activeSuperusers = await db
    .select({ id: user.id })
    .from(user)
    .where(sql`${user.isSuperuser} = 1 AND ${user.isActive} = 1`);

  const targetedCount = activeSuperusers.filter((row) => targetSet.has(row.id)).length;
  if (targetedCount === 0) {
    return;
  }

  if (targetedCount >= activeSuperusers.length) {
    throw new PermissionGuardError(
      "last_superuser",
      "The last active superuser cannot be demoted or deactivated.",
    );
  }
}

export async function getMemberMembershipTypeName(
  env: PlatformEnv,
  userId: string,
): Promise<{ exists: boolean; membershipTypeName: string | null }> {
  const db = createDb(env.DB);
  const rows = await db
    .select({
      id: user.id,
      membershipTypeName: membershipTypes.name,
    })
    .from(user)
    .leftJoin(memberProfiles, eq(memberProfiles.userId, user.id))
    .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
    .where(eq(user.id, userId))
    .limit(1);
  if (!rows[0]) {
    return { exists: false, membershipTypeName: null };
  }
  return { exists: true, membershipTypeName: rows[0].membershipTypeName ?? null };
}

/**
 * Ensures at least one other active superuser remains before demoting or deactivating `targetUserId`.
 */
export async function assertNotLastSuperuser(
  env: PlatformEnv,
  targetUserId: string,
): Promise<void> {
  await assertNotLastSuperusers(env, [targetUserId]);
}
