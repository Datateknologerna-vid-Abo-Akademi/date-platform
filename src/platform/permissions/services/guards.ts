import { and, eq, inArray, ne } from "drizzle-orm";
import { memberProfiles, membershipTypes } from "@/features/members/schema";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { isPermissionKey, type PermissionKey } from "../catalogue";
import { type AuthActor, isLifetimeScopedActor } from "../index";
import {
  adminAuditLog,
  memberPermissions,
  staffGroupMembers,
  staffGroupPermissions,
} from "../schema";

export type PermissionGuardCode =
  | "forbidden"
  | "not_found"
  | "system_group"
  | "duplicate_name"
  | "last_superuser"
  | "last_group_manager"
  | "invalid_permission";

export class PermissionGuardError extends Error {
  readonly code: PermissionGuardCode;

  constructor(code: PermissionGuardCode, message: string) {
    super(message);
    this.name = "PermissionGuardError";
    this.code = code;
  }
}

export function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export function buildAuditLogInsert(
  db: ReturnType<typeof createDb>,
  entry: {
    actorUserId: string;
    action: string;
    targetType: "member" | "staff_group";
    targetId: string;
    summary: string;
    details: Record<string, unknown>;
    createdAt: Date;
  },
) {
  return db.insert(adminAuditLog).values({
    id: crypto.randomUUID(),
    actorUserId: entry.actorUserId,
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId,
    summary: entry.summary,
    detailsJson: JSON.stringify(entry.details),
    createdAt: entry.createdAt,
  });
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

export function assertTargetNotSuperuser(
  actor: AuthActor,
  targetIsSuperuser: boolean | undefined,
  message = "Only a superuser can modify a superuser's staff groups.",
): void {
  if (!actor.isSuperuser && targetIsSuperuser) {
    throw new PermissionGuardError("forbidden", message);
  }
}

export function assertActorCanGrantKeys(
  actor: AuthActor,
  addedKeys: readonly PermissionKey[],
): void {
  if (actor.isSuperuser) return;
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
  if (actor.isSuperuser || groupIds.length === 0) return;
  const db = createDb(env.DB);
  const chunkQueries = chunkArray(groupIds, 50).map((chunk) =>
    db
      .select({ permissionKey: staffGroupPermissions.permissionKey })
      .from(staffGroupPermissions)
      .where(inArray(staffGroupPermissions.groupId, chunk)),
  );
  const [firstQuery, ...restQueries] = chunkQueries;
  if (!firstQuery) return;

  const permKeys = (await db.batch([firstQuery, ...restQueries]))
    .flat()
    .map((row) => row.permissionKey)
    .filter((key): key is PermissionKey => isPermissionKey(key));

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
 * targeted member before performing sensitive account mutations.
 */
export async function assertActorDominatesTargetMembers(
  env: PlatformEnv,
  actor: AuthActor,
  targetUserIds: readonly string[],
): Promise<void> {
  if (actor.isSuperuser) return;
  const uniqueIds = Array.from(new Set(targetUserIds.filter((id) => id && id !== actor.id)));
  if (uniqueIds.length === 0) return;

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
      assertTargetNotSuperuser(
        actor,
        target.isSuperuser,
        "Only a superuser can modify a superuser account.",
      );
    }

    const permsByUser = new Map<string, Set<PermissionKey>>();
    for (const row of [...groupPermRows, ...directPermRows]) {
      if (!isPermissionKey(row.permissionKey)) continue;
      const set = permsByUser.get(row.userId) ?? new Set<PermissionKey>();
      set.add(row.permissionKey);
      permsByUser.set(row.userId, set);
    }

    for (const target of targetUsers) {
      const targetPerms = permsByUser.get(target.id);
      if (!targetPerms || targetPerms.size === 0) continue;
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

/**
 * Guards against a non-superuser removing their own last `system.group.manage` grant
 * (via group edit, group deletion, or removing themselves from a group).
 */
export async function assertActorKeepsGroupManage(
  env: PlatformEnv,
  actor: AuthActor,
  scope: { excludeGroupId: string } | { remainingGroupIds: readonly string[] },
  message: string,
): Promise<void> {
  if (actor.isSuperuser) return;
  const db = createDb(env.DB);
  const directGrantQuery = db
    .select({ key: memberPermissions.permissionKey })
    .from(memberPermissions)
    .where(
      and(
        eq(memberPermissions.userId, actor.id),
        eq(memberPermissions.permissionKey, "system.group.manage"),
      ),
    )
    .limit(1);

  const groupGrantQueries =
    "excludeGroupId" in scope
      ? [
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
                ne(staffGroupMembers.groupId, scope.excludeGroupId),
              ),
            )
            .limit(1),
        ]
      : chunkArray(scope.remainingGroupIds, 50).map((chunk) =>
          db
            .select({ groupId: staffGroupPermissions.groupId })
            .from(staffGroupPermissions)
            .where(
              and(
                inArray(staffGroupPermissions.groupId, chunk),
                eq(staffGroupPermissions.permissionKey, "system.group.manage"),
              ),
            )
            .limit(1),
        );

  const [directGrant, ...groupResults] = await db.batch([directGrantQuery, ...groupGrantQueries]);
  if (directGrant.length === 0 && !groupResults.some((rows) => rows.length > 0)) {
    throw new PermissionGuardError("last_group_manager", message);
  }
}

export async function getMemberMembershipTypeName(
  env: PlatformEnv,
  userId: string,
): Promise<{ exists: boolean; membershipTypeName: string | null }> {
  const db = createDb(env.DB);
  const rows = await db
    .select({ id: user.id, membershipTypeName: membershipTypes.name })
    .from(user)
    .leftJoin(memberProfiles, eq(memberProfiles.userId, user.id))
    .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
    .where(eq(user.id, userId))
    .limit(1);
  return rows[0]
    ? { exists: true, membershipTypeName: rows[0].membershipTypeName ?? null }
    : { exists: false, membershipTypeName: null };
}
