import { and, eq, inArray, sql } from "drizzle-orm";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import type { PlatformEnv } from "@/platform/env";
import { type AuthActor, isLifetimeScopedActor } from "../index";
import {
  adminAuditLog,
  memberPermissions,
  staffGroupMembers,
  staffGroupPermissions,
  staffGroups,
} from "../schema";
import {
  actorHoldsKey,
  actorKeepsGroupManageAfterChange,
  assertActorCanAssignGroupIds,
  chunkArray,
  PermissionGuardError,
} from "./guards";

export async function assertActorCanAssignGroupByName(
  env: PlatformEnv,
  actor: AuthActor,
  groupIdentifier: string,
  options?: { mode?: "add" | "remove" },
): Promise<void> {
  if (actor.isSuperuser) {
    return;
  }
  const needle = groupIdentifier.trim();
  if (!needle) {
    throw new PermissionGuardError("not_found", "Staff group not found.");
  }
  const db = createDb(env.DB);
  const rows = await db
    .select({ id: staffGroups.id })
    .from(staffGroups)
    .where(
      sql`${staffGroups.id} = ${needle} OR LOWER(${staffGroups.name}) = ${needle.toLowerCase()}`,
    )
    .limit(1);
  if (!rows[0]) {
    throw new PermissionGuardError("not_found", "Staff group not found.");
  }
  await assertActorCanAssignGroupIds(env, actor, [rows[0].id], options);
}

export async function addMemberToGroup(
  env: PlatformEnv,
  actor: AuthActor,
  targetUserId: string,
  groupId: string,
) {
  const db = createDb(env.DB);
  const [groupRows, existingRows, targetRows] = await db.batch([
    db.select().from(staffGroups).where(eq(staffGroups.id, groupId)).limit(1),
    db
      .select({ userId: staffGroupMembers.userId })
      .from(staffGroupMembers)
      .where(
        and(eq(staffGroupMembers.userId, targetUserId), eq(staffGroupMembers.groupId, groupId)),
      )
      .limit(1),
    db
      .select({ isSuperuser: user.isSuperuser })
      .from(user)
      .where(eq(user.id, targetUserId))
      .limit(1),
  ]);

  const group = groupRows[0];
  if (!group) {
    throw new PermissionGuardError("not_found", "Staff group not found.");
  }
  if (!actor.isSuperuser && targetRows[0]?.isSuperuser) {
    throw new PermissionGuardError(
      "forbidden",
      "Only a superuser can modify a superuser's staff groups.",
    );
  }
  await assertActorCanAssignGroupIds(env, actor, [groupId]);
  if (existingRows.length > 0) {
    return { added: false as const };
  }

  const now = new Date();
  try {
    await db.batch([
      db.insert(staffGroupMembers).values({
        userId: targetUserId,
        groupId,
        assignedBy: actor.id,
        assignedAt: now,
      }),
      db.insert(adminAuditLog).values({
        id: crypto.randomUUID(),
        actorUserId: actor.id,
        action: "member.group.add",
        targetType: "member",
        targetId: targetUserId,
        summary: `Added member to group ${group.name}`,
        detailsJson: JSON.stringify({ groupId, groupName: group.name }),
        createdAt: now,
      }),
    ]);
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { added: false as const };
    }
    throw error;
  }

  return { added: true as const };
}

export async function removeMemberFromGroup(
  env: PlatformEnv,
  actor: AuthActor,
  targetUserId: string,
  groupId: string,
) {
  const db = createDb(env.DB);
  const [groupRows, groupPermRows, targetRows] = await db.batch([
    db.select().from(staffGroups).where(eq(staffGroups.id, groupId)).limit(1),
    db
      .select({ permissionKey: staffGroupPermissions.permissionKey })
      .from(staffGroupPermissions)
      .where(
        and(
          eq(staffGroupPermissions.groupId, groupId),
          eq(staffGroupPermissions.permissionKey, "system.group.manage"),
        ),
      )
      .limit(1),
    db
      .select({ isSuperuser: user.isSuperuser })
      .from(user)
      .where(eq(user.id, targetUserId))
      .limit(1),
  ]);

  const group = groupRows[0];
  if (!group) {
    throw new PermissionGuardError("not_found", "Staff group not found.");
  }
  if (!actor.isSuperuser && targetRows[0]?.isSuperuser) {
    throw new PermissionGuardError(
      "forbidden",
      "Only a superuser can modify a superuser's staff groups.",
    );
  }
  if (!actor.isSuperuser && (targetUserId !== actor.id || isLifetimeScopedActor(actor))) {
    await assertActorCanAssignGroupIds(env, actor, [groupId], { mode: "remove" });
  }

  if (targetUserId === actor.id && !actor.isSuperuser && groupPermRows.length > 0) {
    const stillHasManage = await actorKeepsGroupManageAfterChange(env, actor, groupId, true);
    if (!stillHasManage) {
      throw new PermissionGuardError(
        "last_group_manager",
        "Cannot remove yourself from the group granting your last system.group.manage permission.",
      );
    }
  }

  const now = new Date();
  await db.batch([
    db
      .delete(staffGroupMembers)
      .where(
        and(eq(staffGroupMembers.userId, targetUserId), eq(staffGroupMembers.groupId, groupId)),
      ),
    db.insert(adminAuditLog).values({
      id: crypto.randomUUID(),
      actorUserId: actor.id,
      action: "member.group.remove",
      targetType: "member",
      targetId: targetUserId,
      summary: `Removed member from group ${group.name}`,
      detailsJson: JSON.stringify({ groupId, groupName: group.name }),
      createdAt: now,
    }),
  ]);

  return { removed: true as const };
}

export async function setMemberGroups(
  env: PlatformEnv,
  actor: AuthActor,
  targetUserId: string,
  nextGroupIds: readonly string[],
) {
  const db = createDb(env.DB);
  const [currentRows, targetRows] = await db.batch([
    db
      .select({ groupId: staffGroupMembers.groupId })
      .from(staffGroupMembers)
      .where(eq(staffGroupMembers.userId, targetUserId)),
    db
      .select({ isSuperuser: user.isSuperuser })
      .from(user)
      .where(eq(user.id, targetUserId))
      .limit(1),
  ]);

  if (!actor.isSuperuser && targetRows[0]?.isSuperuser) {
    throw new PermissionGuardError(
      "forbidden",
      "Only a superuser can modify a superuser's staff groups.",
    );
  }

  const currentSet = new Set(currentRows.map((row) => row.groupId));
  const nextSet = new Set(nextGroupIds);

  const toAdd = [...nextSet].filter((id) => !currentSet.has(id));
  const toRemove = [...currentSet].filter((id) => !nextSet.has(id));

  if (toAdd.length === 0 && toRemove.length === 0) {
    return { addedGroupIds: [] as string[], removedGroupIds: [] as string[] };
  }

  if (toAdd.length > 0) {
    await assertActorCanAssignGroupIds(env, actor, toAdd, { mode: "add" });
  }
  if (
    !actor.isSuperuser &&
    toRemove.length > 0 &&
    (targetUserId !== actor.id || isLifetimeScopedActor(actor))
  ) {
    await assertActorCanAssignGroupIds(env, actor, toRemove, { mode: "remove" });
  }

  if (
    targetUserId === actor.id &&
    !actor.isSuperuser &&
    toRemove.length > 0 &&
    actorHoldsKey(actor, "system.group.manage")
  ) {
    const remainingGroupIds = [...nextSet];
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
    const remainingQueries = chunkArray(remainingGroupIds, 50).map((chunk) =>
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
    const [directGrant, ...remainingResults] = await db.batch([
      directGrantQuery,
      ...remainingQueries,
    ]);
    const hasRemainingGroupManage = remainingResults.some((rows) => rows.length > 0);
    if (directGrant.length === 0 && !hasRemainingGroupManage) {
      throw new PermissionGuardError(
        "last_group_manager",
        "Cannot remove your own last system.group.manage permission.",
      );
    }
  }

  const now = new Date();
  const statements = [];

  if (toRemove.length > 0) {
    for (const chunk of chunkArray(toRemove, 50)) {
      statements.push(
        db
          .delete(staffGroupMembers)
          .where(
            and(
              eq(staffGroupMembers.userId, targetUserId),
              inArray(staffGroupMembers.groupId, chunk),
            ),
          ),
      );
    }
    statements.push(
      db.insert(adminAuditLog).values({
        id: crypto.randomUUID(),
        actorUserId: actor.id,
        action: "member.group.remove",
        targetType: "member",
        targetId: targetUserId,
        summary: `Removed member from ${toRemove.length} group(s)`,
        detailsJson: JSON.stringify({ groupIds: toRemove }),
        createdAt: now,
      }),
    );
  }

  if (toAdd.length > 0) {
    for (const chunk of chunkArray(toAdd, 20)) {
      statements.push(
        db
          .insert(staffGroupMembers)
          .values(
            chunk.map((groupId) => ({
              userId: targetUserId,
              groupId,
              assignedBy: actor.id,
              assignedAt: now,
            })),
          )
          .onConflictDoNothing(),
      );
    }
    statements.push(
      db.insert(adminAuditLog).values({
        id: crypto.randomUUID(),
        actorUserId: actor.id,
        action: "member.group.add",
        targetType: "member",
        targetId: targetUserId,
        summary: `Added member to ${toAdd.length} group(s)`,
        detailsJson: JSON.stringify({ groupIds: toAdd }),
        createdAt: now,
      }),
    );
  }

  await db.batch(statements as [(typeof statements)[0], ...typeof statements]);
  return { addedGroupIds: toAdd, removedGroupIds: toRemove };
}
