import { resolveAssociationConfig } from "@associations/index";
import { and, asc, count, eq, inArray, ne, notInArray, sql } from "drizzle-orm";
import { memberProfiles, membershipTypes } from "@/features/members/schema";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import type { PlatformEnv } from "@/platform/env";
import { isPermissionKey, type PermissionKey } from "../catalogue";
import { type AuthActor, getRestrictedMembershipTypeName } from "../index";
import { staffGroupMembers, staffGroupPermissions, staffGroups } from "../schema";
import {
  assertActorCanAssignGroupIds,
  assertActorCanGrantKeys,
  assertActorKeepsGroupManage,
  buildAuditLogInsert,
  chunkArray,
  normalizePermissionKeys,
  PermissionGuardError,
} from "./guards";

function toCountMap(rows: readonly { groupId: string; total: number }[]): Map<string, number> {
  return new Map(rows.map((r) => [r.groupId, Number(r.total)]));
}

function withGroupCounts<T extends { id: string }>(
  groups: readonly T[],
  memberCounts: Map<string, number>,
  permCounts: Map<string, number>,
) {
  return groups.map((group) => ({
    ...group,
    memberCount: memberCounts.get(group.id) ?? 0,
    permissionCount: permCounts.get(group.id) ?? 0,
  }));
}

async function attachStaffGroupCounts<T extends { id: string }>(
  db: ReturnType<typeof createDb>,
  groups: readonly T[],
) {
  if (groups.length === 0) return [];
  const chunks = chunkArray(
    groups.map((g) => g.id),
    50,
  );
  const memberQueries = chunks.map((chunk) =>
    db
      .select({ groupId: staffGroupMembers.groupId, total: count() })
      .from(staffGroupMembers)
      .where(inArray(staffGroupMembers.groupId, chunk))
      .groupBy(staffGroupMembers.groupId),
  );
  const permissionQueries = chunks.map((chunk) =>
    db
      .select({ groupId: staffGroupPermissions.groupId, total: count() })
      .from(staffGroupPermissions)
      .where(inArray(staffGroupPermissions.groupId, chunk))
      .groupBy(staffGroupPermissions.groupId),
  );
  const allQueries = [...memberQueries, ...permissionQueries];
  const [firstQuery, ...restQueries] = allQueries;
  if (!firstQuery) return [];
  const results = await db.batch([firstQuery, ...restQueries]);
  return withGroupCounts(
    groups,
    toCountMap(results.slice(0, memberQueries.length).flat()),
    toCountMap(results.slice(memberQueries.length).flat()),
  );
}

export async function listStaffGroups(env: PlatformEnv) {
  const db = createDb(env.DB);
  const [groups, memberRows, permRows] = await db.batch([
    db.select().from(staffGroups).orderBy(asc(staffGroups.name)),
    db
      .select({ groupId: staffGroupMembers.groupId, total: count() })
      .from(staffGroupMembers)
      .groupBy(staffGroupMembers.groupId),
    db
      .select({ groupId: staffGroupPermissions.groupId, total: count() })
      .from(staffGroupPermissions)
      .groupBy(staffGroupPermissions.groupId),
  ]);
  return withGroupCounts(groups, toCountMap(memberRows), toCountMap(permRows));
}

export type StaffGroupAdminListParams = {
  query?: string;
  kind?: "all" | "system" | "custom";
  page?: number;
  pageSize?: number;
};

export async function listStaffGroupsPage(
  env: PlatformEnv,
  params: StaffGroupAdminListParams = {},
) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${staffGroups.name}) LIKE ${pattern} OR LOWER(${staffGroups.description}) LIKE ${pattern})`,
    );
  }
  if (params.kind === "system") conditions.push(eq(staffGroups.isSystem, true));
  else if (params.kind === "custom") conditions.push(eq(staffGroups.isSystem, false));

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const selectPage = (offset: number) =>
    db
      .select()
      .from(staffGroups)
      .where(whereClause)
      .orderBy(asc(staffGroups.name))
      .limit(pageSize)
      .offset(offset);

  const [countRows, requestedGroups] = await db.batch([
    db.select({ total: count() }).from(staffGroups).where(whereClause),
    selectPage((requestedPage - 1) * pageSize),
  ]);
  const totalCount = Number(countRows[0]?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const groups = page === requestedPage ? requestedGroups : await selectPage((page - 1) * pageSize);

  return {
    items: await attachStaffGroupCounts(db, groups),
    totalCount,
    page,
    pageSize,
    totalPages,
  };
}

export async function searchGroupCandidateMembers(
  env: PlatformEnv,
  groupId: string,
  query: string,
  limit = 8,
  options?: { lifetimeOnly?: boolean },
) {
  const db = createDb(env.DB);
  const existingMembers = db
    .select({ userId: staffGroupMembers.userId })
    .from(staffGroupMembers)
    .where(eq(staffGroupMembers.groupId, groupId));
  const conditions = [notInArray(user.id, existingMembers)];
  if (options?.lifetimeOnly) {
    const restrictedType = getRestrictedMembershipTypeName(
      resolveAssociationConfig(env.ASSOCIATION_ID, env.ASSOCIATION_CONFIG),
    );
    conditions.push(eq(membershipTypes.name, restrictedType));
  }
  const needle = query.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${user.name}) LIKE ${pattern} OR LOWER(${user.email}) LIKE ${pattern} OR LOWER(COALESCE(${user.username}, '')) LIKE ${pattern})`,
    );
  }
  const baseQuery = db
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      username: user.username,
      isActive: user.isActive,
    })
    .from(user);
  const scopedQuery = options?.lifetimeOnly
    ? baseQuery
        .leftJoin(memberProfiles, eq(memberProfiles.userId, user.id))
        .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
    : baseQuery;
  return scopedQuery
    .where(and(...conditions))
    .orderBy(asc(user.name))
    .limit(Math.min(Math.max(limit, 1), 25));
}

export async function getStaffGroupDetail(env: PlatformEnv, groupId: string) {
  const db = createDb(env.DB);
  const [groupRows, permRows, memberRows] = await db.batch([
    db.select().from(staffGroups).where(eq(staffGroups.id, groupId)).limit(1),
    db
      .select({ permissionKey: staffGroupPermissions.permissionKey })
      .from(staffGroupPermissions)
      .where(eq(staffGroupPermissions.groupId, groupId))
      .orderBy(asc(staffGroupPermissions.permissionKey)),
    db
      .select({
        userId: user.id,
        name: user.name,
        email: user.email,
        username: user.username,
        isActive: user.isActive,
        assignedAt: staffGroupMembers.assignedAt,
      })
      .from(staffGroupMembers)
      .innerJoin(user, eq(user.id, staffGroupMembers.userId))
      .where(eq(staffGroupMembers.groupId, groupId))
      .orderBy(asc(user.name)),
  ]);

  const group = groupRows[0];
  if (!group) return null;

  return {
    group,
    permissionKeys: permRows
      .map((row) => row.permissionKey)
      .filter((key): key is PermissionKey => isPermissionKey(key)),
    members: memberRows,
  };
}

export async function createStaffGroup(
  env: PlatformEnv,
  actor: AuthActor,
  input: {
    name: string;
    description?: string;
    isSystem?: boolean;
    permissionKeys: readonly string[];
  },
) {
  const name = input.name.trim();
  const description = (input.description ?? "").trim();
  const validKeys = normalizePermissionKeys(input.permissionKeys);
  assertActorCanGrantKeys(actor, validKeys);

  const db = createDb(env.DB);
  const existing = await db
    .select({ id: staffGroups.id })
    .from(staffGroups)
    .where(eq(staffGroups.name, name))
    .limit(1);
  if (existing.length > 0) {
    throw new PermissionGuardError("duplicate_name", `A group named "${name}" already exists.`);
  }

  const id = crypto.randomUUID();
  const now = new Date();
  const permChunks = chunkArray(validKeys, 25).map((keys) =>
    db
      .insert(staffGroupPermissions)
      .values(keys.map((permissionKey) => ({ groupId: id, permissionKey }))),
  );

  try {
    await db.batch([
      db.insert(staffGroups).values({
        id,
        name,
        description,
        isSystem: Boolean(input.isSystem),
        createdAt: now,
        updatedAt: now,
      }),
      ...permChunks,
      buildAuditLogInsert(db, {
        actorUserId: actor.id,
        action: "group.create",
        targetType: "staff_group",
        targetId: id,
        summary: `Created group ${name} with ${validKeys.length} permission(s)`,
        details: { name, description, permissionKeys: validKeys },
        createdAt: now,
      }),
    ]);
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new PermissionGuardError("duplicate_name", `A group named "${name}" already exists.`);
    }
    throw error;
  }
  return { id, name };
}

export async function updateStaffGroup(
  env: PlatformEnv,
  actor: AuthActor,
  groupId: string,
  input: { name?: string; description?: string; permissionKeys?: readonly string[] },
) {
  const detail = await getStaffGroupDetail(env, groupId);
  if (!detail) throw new PermissionGuardError("not_found", "Staff group not found.");

  const nextName = input.name !== undefined ? input.name.trim() : detail.group.name;
  const nextDescription =
    input.description !== undefined ? input.description.trim() : detail.group.description;

  if (detail.group.isSystem && !actor.isSuperuser && nextName !== detail.group.name) {
    throw new PermissionGuardError("system_group", "Only a superuser can rename a system group.");
  }

  const db = createDb(env.DB);
  if (nextName !== detail.group.name) {
    const duplicate = await db
      .select({ id: staffGroups.id })
      .from(staffGroups)
      .where(and(eq(staffGroups.name, nextName), ne(staffGroups.id, groupId)))
      .limit(1);
    if (duplicate.length > 0) {
      throw new PermissionGuardError(
        "duplicate_name",
        `A group named "${nextName}" already exists.`,
      );
    }
  }

  const currentKeys = new Set(detail.permissionKeys);
  const nextKeys =
    input.permissionKeys !== undefined
      ? normalizePermissionKeys(input.permissionKeys)
      : detail.permissionKeys;
  const nextKeySet = new Set(nextKeys);
  const addedKeys = nextKeys.filter((key) => !currentKeys.has(key));
  const removedKeys = detail.permissionKeys.filter((key) => !nextKeySet.has(key));

  assertActorCanGrantKeys(actor, addedKeys);

  if (
    removedKeys.includes("system.group.manage") &&
    detail.members.some((member) => member.userId === actor.id)
  ) {
    await assertActorKeepsGroupManage(
      env,
      actor,
      { excludeGroupId: groupId },
      "Cannot remove your own last system.group.manage permission.",
    );
  }
  if (removedKeys.length > 0) {
    assertActorCanGrantKeys(actor, removedKeys);
  }

  const now = new Date();
  const statements = [];

  if (nextName !== detail.group.name || nextDescription !== detail.group.description) {
    statements.push(
      db
        .update(staffGroups)
        .set({ name: nextName, description: nextDescription, updatedAt: now })
        .where(eq(staffGroups.id, groupId)),
      buildAuditLogInsert(db, {
        actorUserId: actor.id,
        action: "group.update",
        targetType: "staff_group",
        targetId: groupId,
        summary: `Updated group ${nextName}`,
        details: {
          oldName: detail.group.name,
          newName: nextName,
          oldDescription: detail.group.description,
          newDescription: nextDescription,
        },
        createdAt: now,
      }),
    );
  }

  if (removedKeys.length > 0) {
    for (const chunk of chunkArray(removedKeys, 40)) {
      statements.push(
        db
          .delete(staffGroupPermissions)
          .where(
            and(
              eq(staffGroupPermissions.groupId, groupId),
              inArray(staffGroupPermissions.permissionKey, chunk),
            ),
          ),
      );
    }
    statements.push(
      buildAuditLogInsert(db, {
        actorUserId: actor.id,
        action: "group.permission.remove",
        targetType: "staff_group",
        targetId: groupId,
        summary: `Removed ${removedKeys.length} permission(s) from ${nextName}`,
        details: { permissionKeys: removedKeys },
        createdAt: now,
      }),
    );
  }

  if (addedKeys.length > 0) {
    for (const chunk of chunkArray(addedKeys, 25)) {
      statements.push(
        db
          .insert(staffGroupPermissions)
          .values(chunk.map((permissionKey) => ({ groupId, permissionKey }))),
      );
    }
    statements.push(
      buildAuditLogInsert(db, {
        actorUserId: actor.id,
        action: "group.permission.add",
        targetType: "staff_group",
        targetId: groupId,
        summary: `Granted ${addedKeys.length} permission(s) to ${nextName}`,
        details: { permissionKeys: addedKeys },
        createdAt: now,
      }),
    );
  }

  if (statements.length > 0) {
    try {
      await db.batch(statements as [(typeof statements)[0], ...typeof statements]);
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new PermissionGuardError(
          "duplicate_name",
          `A group named "${nextName}" already exists.`,
        );
      }
      throw error;
    }
  }

  return { id: groupId, name: nextName, addedKeys, removedKeys };
}

export async function deleteStaffGroup(
  env: PlatformEnv,
  actor: AuthActor,
  groupId: string,
  options?: { moveMembersToGroupId?: string | null },
) {
  const detail = await getStaffGroupDetail(env, groupId);
  if (!detail) throw new PermissionGuardError("not_found", "Staff group not found.");
  if (detail.group.isSystem) {
    throw new PermissionGuardError("system_group", "System groups cannot be deleted.");
  }

  if (
    detail.permissionKeys.includes("system.group.manage") &&
    detail.members.some((member) => member.userId === actor.id)
  ) {
    await assertActorKeepsGroupManage(
      env,
      actor,
      { excludeGroupId: groupId },
      "Cannot delete the group that grants your last system.group.manage permission.",
    );
  }
  if (detail.permissionKeys.length > 0) {
    assertActorCanGrantKeys(actor, detail.permissionKeys);
  }

  const db = createDb(env.DB);
  const now = new Date();
  const statements = [];

  if (options?.moveMembersToGroupId && options.moveMembersToGroupId !== groupId) {
    const destId = options.moveMembersToGroupId;
    const targetGroup = await db
      .select({ id: staffGroups.id })
      .from(staffGroups)
      .where(eq(staffGroups.id, destId))
      .limit(1);
    if (targetGroup.length === 0) {
      throw new PermissionGuardError("not_found", "Destination group not found.");
    }
    await assertActorCanAssignGroupIds(env, actor, [destId]);
    for (const chunk of chunkArray(detail.members, 20)) {
      statements.push(
        db
          .insert(staffGroupMembers)
          .values(
            chunk.map((member) => ({
              userId: member.userId,
              groupId: destId,
              assignedBy: actor.id,
              assignedAt: now,
            })),
          )
          .onConflictDoNothing(),
      );
    }
  }

  statements.push(
    db.delete(staffGroups).where(eq(staffGroups.id, groupId)),
    buildAuditLogInsert(db, {
      actorUserId: actor.id,
      action: "group.delete",
      targetType: "staff_group",
      targetId: groupId,
      summary: `Deleted group ${detail.group.name}`,
      details: {
        name: detail.group.name,
        memberCount: detail.members.length,
        movedToGroupId: options?.moveMembersToGroupId ?? null,
      },
      createdAt: now,
    }),
  );

  await db.batch(statements as [(typeof statements)[0], ...typeof statements]);
  return { ok: true as const };
}
