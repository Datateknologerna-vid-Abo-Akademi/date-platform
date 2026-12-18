import { and, asc, count, desc, eq, gte, inArray, lte, ne, notInArray, sql } from "drizzle-orm";
import { memberProfiles, membershipTypes } from "@/features/members/schema";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import type { PlatformEnv } from "@/platform/env";
import { isPermissionKey, PERMISSION_CATALOGUE, type PermissionKey } from "./catalogue";
import { type AuthActor, isLifetimeScopedActor, LIFETIME_MEMBERSHIP_TYPE_NAME } from "./index";
import {
  adminAuditLog,
  memberPermissions,
  permissions,
  staffGroupMembers,
  staffGroupPermissions,
  staffGroups,
} from "./schema";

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

function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

function normalizePermissionKeys(keys: readonly string[]): PermissionKey[] {
  const unique = new Set<PermissionKey>();
  for (const key of keys) {
    if (!isPermissionKey(key)) {
      throw new PermissionGuardError("invalid_permission", `Unknown permission key: ${key}`);
    }
    unique.add(key);
  }
  return [...unique];
}

function actorHoldsKey(actor: AuthActor, key: PermissionKey): boolean {
  if (!actor.isActive) return false;
  if (actor.isSuperuser) return true;
  return actor.permissions?.has(key) ?? false;
}

function assertActorCanGrantKeys(actor: AuthActor, addedKeys: readonly PermissionKey[]): void {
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

async function actorKeepsGroupManageAfterChange(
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

/**
 * Idempotently syncs the code-defined permission catalogue into D1 `permissions`.
 * Keeps D1 parameter count bounded by chunking upserts in batches of 10 rows.
 */
export async function syncPermissionCatalogue(
  env: PlatformEnv,
  now = new Date(),
): Promise<{ upserted: number }> {
  const db = createDb(env.DB);
  const chunks = chunkArray(PERMISSION_CATALOGUE, 10);

  for (const batchRows of chunks) {
    const queries = batchRows.map((entry) =>
      db
        .insert(permissions)
        .values({
          key: entry.key,
          area: entry.area,
          resource: entry.resource,
          action: entry.action,
          label: entry.label,
          description: entry.description,
          kind: entry.kind,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: permissions.key,
          set: {
            area: entry.area,
            resource: entry.resource,
            action: entry.action,
            label: entry.label,
            description: entry.description,
            kind: entry.kind,
            updatedAt: now,
          },
        }),
    );
    if (queries.length > 0) {
      await db.batch(queries as [(typeof queries)[0], ...typeof queries]);
    }
  }

  return { upserted: PERMISSION_CATALOGUE.length };
}

export async function listStaffGroups(env: PlatformEnv) {
  const db = createDb(env.DB);
  const [groups, memberCounts, permCounts] = await db.batch([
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

  const memberCountMap = new Map(memberCounts.map((r) => [r.groupId, Number(r.total)]));
  const permCountMap = new Map(permCounts.map((r) => [r.groupId, Number(r.total)]));

  return groups.map((group) => ({
    ...group,
    memberCount: memberCountMap.get(group.id) ?? 0,
    permissionCount: permCountMap.get(group.id) ?? 0,
  }));
}

export type StaffGroupAdminListParams = {
  query?: string;
  kind?: "all" | "system" | "custom";
  page?: number;
  pageSize?: number;
};

async function loadStaffGroupCounts(
  db: ReturnType<typeof createDb>,
  groupIds: readonly string[],
): Promise<{
  memberCountMap: Map<string, number>;
  permissionCountMap: Map<string, number>;
}> {
  const memberCountMap = new Map<string, number>();
  const permissionCountMap = new Map<string, number>();
  if (groupIds.length === 0) {
    return { memberCountMap, permissionCountMap };
  }
  const chunks = chunkArray(groupIds, 50);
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
  if (!firstQuery) {
    return { memberCountMap, permissionCountMap };
  }
  const results = await db.batch([firstQuery, ...restQueries]);
  const memberResults = results.slice(0, memberQueries.length);
  const permissionResults = results.slice(memberQueries.length);
  for (const rows of memberResults) {
    for (const row of rows) {
      memberCountMap.set(row.groupId, Number(row.total));
    }
  }
  for (const rows of permissionResults) {
    for (const row of rows) {
      permissionCountMap.set(row.groupId, Number(row.total));
    }
  }
  return { memberCountMap, permissionCountMap };
}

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
  if (params.kind === "system") {
    conditions.push(eq(staffGroups.isSystem, true));
  } else if (params.kind === "custom") {
    conditions.push(eq(staffGroups.isSystem, false));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const requestedOffset = (requestedPage - 1) * pageSize;
  const [countRows, requestedGroups] = await db.batch([
    db.select({ total: count() }).from(staffGroups).where(whereClause),
    db
      .select()
      .from(staffGroups)
      .where(whereClause)
      .orderBy(asc(staffGroups.name))
      .limit(pageSize)
      .offset(requestedOffset),
  ]);
  const countRow = countRows[0];
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const groups =
    page === requestedPage
      ? requestedGroups
      : await db
          .select()
          .from(staffGroups)
          .where(whereClause)
          .orderBy(asc(staffGroups.name))
          .limit(pageSize)
          .offset((page - 1) * pageSize);
  const { memberCountMap, permissionCountMap } = await loadStaffGroupCounts(
    db,
    groups.map((group) => group.id),
  );
  return {
    items: groups.map((group) => ({
      ...group,
      memberCount: memberCountMap.get(group.id) ?? 0,
      permissionCount: permissionCountMap.get(group.id) ?? 0,
    })),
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
    conditions.push(eq(membershipTypes.name, LIFETIME_MEMBERSHIP_TYPE_NAME));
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
  if (!group) {
    return null;
  }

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
  const insertGroup = db.insert(staffGroups).values({
    id,
    name,
    description,
    isSystem: Boolean(input.isSystem),
    createdAt: now,
    updatedAt: now,
  });

  const permChunks = chunkArray(validKeys, 25).map((keys) =>
    db
      .insert(staffGroupPermissions)
      .values(keys.map((permissionKey) => ({ groupId: id, permissionKey }))),
  );

  const auditInsert = db.insert(adminAuditLog).values({
    id: crypto.randomUUID(),
    actorUserId: actor.id,
    action: "group.create",
    targetType: "staff_group",
    targetId: id,
    summary: `Created group ${name} with ${validKeys.length} permission(s)`,
    detailsJson: JSON.stringify({
      name,
      description,
      permissionKeys: validKeys,
    }),
    createdAt: now,
  });

  try {
    await db.batch([insertGroup, ...permChunks, auditInsert]);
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
  input: {
    name?: string;
    description?: string;
    permissionKeys?: readonly string[];
  },
) {
  const detail = await getStaffGroupDetail(env, groupId);
  if (!detail) {
    throw new PermissionGuardError("not_found", "Staff group not found.");
  }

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

  if (removedKeys.includes("system.group.manage") && !actor.isSuperuser) {
    const actorInGroup = detail.members.some((member) => member.userId === actor.id);
    if (actorInGroup) {
      const stillHasManage = await actorKeepsGroupManageAfterChange(env, actor, groupId, true);
      if (!stillHasManage) {
        throw new PermissionGuardError(
          "last_group_manager",
          "Cannot remove your own last system.group.manage permission.",
        );
      }
    }
  }

  if (!actor.isSuperuser && removedKeys.length > 0) {
    assertActorCanGrantKeys(actor, removedKeys);
  }

  const now = new Date();
  const statements = [];

  if (nextName !== detail.group.name || nextDescription !== detail.group.description) {
    statements.push(
      db
        .update(staffGroups)
        .set({
          name: nextName,
          description: nextDescription,
          updatedAt: now,
        })
        .where(eq(staffGroups.id, groupId)),
    );
    statements.push(
      db.insert(adminAuditLog).values({
        id: crypto.randomUUID(),
        actorUserId: actor.id,
        action: "group.update",
        targetType: "staff_group",
        targetId: groupId,
        summary: `Updated group ${nextName}`,
        detailsJson: JSON.stringify({
          oldName: detail.group.name,
          newName: nextName,
          oldDescription: detail.group.description,
          newDescription: nextDescription,
        }),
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
      db.insert(adminAuditLog).values({
        id: crypto.randomUUID(),
        actorUserId: actor.id,
        action: "group.permission.remove",
        targetType: "staff_group",
        targetId: groupId,
        summary: `Removed ${removedKeys.length} permission(s) from ${nextName}`,
        detailsJson: JSON.stringify({ permissionKeys: removedKeys }),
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
      db.insert(adminAuditLog).values({
        id: crypto.randomUUID(),
        actorUserId: actor.id,
        action: "group.permission.add",
        targetType: "staff_group",
        targetId: groupId,
        summary: `Granted ${addedKeys.length} permission(s) to ${nextName}`,
        detailsJson: JSON.stringify({ permissionKeys: addedKeys }),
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

  return {
    id: groupId,
    name: nextName,
    addedKeys,
    removedKeys,
  };
}

async function assertActorCanAssignGroupIds(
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

export async function deleteStaffGroup(
  env: PlatformEnv,
  actor: AuthActor,
  groupId: string,
  options?: { moveMembersToGroupId?: string | null },
) {
  const detail = await getStaffGroupDetail(env, groupId);
  if (!detail) {
    throw new PermissionGuardError("not_found", "Staff group not found.");
  }
  if (detail.group.isSystem) {
    throw new PermissionGuardError("system_group", "System groups cannot be deleted.");
  }

  if (
    detail.permissionKeys.includes("system.group.manage") &&
    !actor.isSuperuser &&
    detail.members.some((member) => member.userId === actor.id)
  ) {
    const stillHasManage = await actorKeepsGroupManageAfterChange(env, actor, groupId, true);
    if (!stillHasManage) {
      throw new PermissionGuardError(
        "last_group_manager",
        "Cannot delete the group that grants your last system.group.manage permission.",
      );
    }
  }

  if (!actor.isSuperuser && detail.permissionKeys.length > 0) {
    assertActorCanGrantKeys(actor, detail.permissionKeys);
  }

  const db = createDb(env.DB);
  const now = new Date();
  const statements = [];

  if (options?.moveMembersToGroupId && options.moveMembersToGroupId !== groupId) {
    const targetGroup = await db
      .select({ id: staffGroups.id })
      .from(staffGroups)
      .where(eq(staffGroups.id, options.moveMembersToGroupId))
      .limit(1);
    if (targetGroup.length === 0) {
      throw new PermissionGuardError("not_found", "Destination group not found.");
    }
    await assertActorCanAssignGroupIds(env, actor, [options.moveMembersToGroupId]);
    for (const chunk of chunkArray(detail.members, 20)) {
      statements.push(
        db
          .insert(staffGroupMembers)
          .values(
            chunk.map((member) => ({
              userId: member.userId,
              groupId: options.moveMembersToGroupId as string,
              assignedBy: actor.id,
              assignedAt: now,
            })),
          )
          .onConflictDoNothing(),
      );
    }
  }

  statements.push(db.delete(staffGroups).where(eq(staffGroups.id, groupId)));
  statements.push(
    db.insert(adminAuditLog).values({
      id: crypto.randomUUID(),
      actorUserId: actor.id,
      action: "group.delete",
      targetType: "staff_group",
      targetId: groupId,
      summary: `Deleted group ${detail.group.name}`,
      detailsJson: JSON.stringify({
        name: detail.group.name,
        memberCount: detail.members.length,
        movedToGroupId: options?.moveMembersToGroupId ?? null,
      }),
      createdAt: now,
    }),
  );

  await db.batch(statements as [(typeof statements)[0], ...typeof statements]);
  return { ok: true as const };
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

export async function grantDirectPermission(
  env: PlatformEnv,
  actor: AuthActor,
  targetUserId: string,
  permissionKey: PermissionKey,
) {
  if (!actor.isSuperuser) {
    throw new PermissionGuardError(
      "forbidden",
      "Only a superuser can manage direct member permissions.",
    );
  }
  if (!isPermissionKey(permissionKey)) {
    throw new PermissionGuardError(
      "invalid_permission",
      `Unknown permission key: ${permissionKey}`,
    );
  }

  const db = createDb(env.DB);
  const now = new Date();
  await db.batch([
    db
      .insert(memberPermissions)
      .values({
        userId: targetUserId,
        permissionKey,
        grantedBy: actor.id,
        grantedAt: now,
      })
      .onConflictDoNothing(),
    db.insert(adminAuditLog).values({
      id: crypto.randomUUID(),
      actorUserId: actor.id,
      action: "member.permission.grant",
      targetType: "member",
      targetId: targetUserId,
      summary: `Granted direct permission ${permissionKey}`,
      detailsJson: JSON.stringify({ permissionKey }),
      createdAt: now,
    }),
  ]);
  return { ok: true as const };
}

export async function revokeDirectPermission(
  env: PlatformEnv,
  actor: AuthActor,
  targetUserId: string,
  permissionKey: PermissionKey,
) {
  if (!actor.isSuperuser) {
    throw new PermissionGuardError(
      "forbidden",
      "Only a superuser can manage direct member permissions.",
    );
  }

  const db = createDb(env.DB);
  const now = new Date();
  await db.batch([
    db
      .delete(memberPermissions)
      .where(
        and(
          eq(memberPermissions.userId, targetUserId),
          eq(memberPermissions.permissionKey, permissionKey),
        ),
      ),
    db.insert(adminAuditLog).values({
      id: crypto.randomUUID(),
      actorUserId: actor.id,
      action: "member.permission.revoke",
      targetType: "member",
      targetId: targetUserId,
      summary: `Revoked direct permission ${permissionKey}`,
      detailsJson: JSON.stringify({ permissionKey }),
      createdAt: now,
    }),
  ]);
  return { ok: true as const };
}

export async function getMemberEffectivePermissions(env: PlatformEnv, targetUserId: string) {
  const db = createDb(env.DB);
  const [groupRows, groupPermRows, directRows] = await db.batch([
    db
      .select({
        id: staffGroups.id,
        name: staffGroups.name,
        description: staffGroups.description,
      })
      .from(staffGroupMembers)
      .innerJoin(staffGroups, eq(staffGroups.id, staffGroupMembers.groupId))
      .where(eq(staffGroupMembers.userId, targetUserId))
      .orderBy(asc(staffGroups.name)),
    db
      .select({
        groupId: staffGroups.id,
        groupName: staffGroups.name,
        permissionKey: staffGroupPermissions.permissionKey,
      })
      .from(staffGroupMembers)
      .innerJoin(staffGroups, eq(staffGroups.id, staffGroupMembers.groupId))
      .innerJoin(staffGroupPermissions, eq(staffGroupPermissions.groupId, staffGroups.id))
      .where(eq(staffGroupMembers.userId, targetUserId)),
    db
      .select({
        permissionKey: memberPermissions.permissionKey,
        grantedAt: memberPermissions.grantedAt,
      })
      .from(memberPermissions)
      .where(eq(memberPermissions.userId, targetUserId))
      .orderBy(asc(memberPermissions.permissionKey)),
  ]);

  const sourcesByKey = new Map<PermissionKey, Set<string>>();
  for (const row of groupPermRows) {
    if (!isPermissionKey(row.permissionKey)) continue;
    const sources = sourcesByKey.get(row.permissionKey) ?? new Set<string>();
    sources.add(row.groupName);
    sourcesByKey.set(row.permissionKey, sources);
  }
  const directPermissionKeys: PermissionKey[] = [];
  for (const row of directRows) {
    if (!isPermissionKey(row.permissionKey)) continue;
    directPermissionKeys.push(row.permissionKey);
    const sources = sourcesByKey.get(row.permissionKey) ?? new Set<string>();
    sources.add("Direct");
    sourcesByKey.set(row.permissionKey, sources);
  }

  const effective = [...sourcesByKey.entries()]
    .map(([key, sources]) => ({
      key,
      sources: [...sources].sort(),
    }))
    .sort((a, b) => a.key.localeCompare(b.key));

  return {
    groups: groupRows,
    directPermissionKeys,
    effective,
  };
}

export async function listPermissionCatalogueWithGroups(env: PlatformEnv) {
  const db = createDb(env.DB);
  const rows = await db
    .select({
      permissionKey: staffGroupPermissions.permissionKey,
      groupId: staffGroups.id,
      groupName: staffGroups.name,
    })
    .from(staffGroupPermissions)
    .innerJoin(staffGroups, eq(staffGroups.id, staffGroupPermissions.groupId))
    .orderBy(asc(staffGroups.name));

  const groupsByKey = new Map<string, Array<{ id: string; name: string }>>();
  for (const row of rows) {
    const list = groupsByKey.get(row.permissionKey) ?? [];
    list.push({ id: row.groupId, name: row.groupName });
    groupsByKey.set(row.permissionKey, list);
  }

  return PERMISSION_CATALOGUE.map((entry) => ({
    ...entry,
    groups: groupsByKey.get(entry.key) ?? [],
  }));
}

export type PermissionCatalogueAdminListParams = {
  query?: string;
  area?: string;
  kind?: "all" | "action" | "scope";
  page?: number;
  pageSize?: number;
};

export async function listPermissionCataloguePage(
  env: PlatformEnv,
  params: PermissionCatalogueAdminListParams = {},
) {
  const areas = [...new Set(PERMISSION_CATALOGUE.map((entry) => entry.area))].sort();
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const needle = params.query?.trim().toLowerCase();
  const filtered = PERMISSION_CATALOGUE.filter((entry) => {
    if (params.area && params.area !== "all" && entry.area !== params.area) return false;
    if (params.kind && params.kind !== "all" && entry.kind !== params.kind) return false;
    if (!needle) return true;
    return (
      entry.key.toLowerCase().includes(needle) ||
      entry.label.toLowerCase().includes(needle) ||
      entry.description.toLowerCase().includes(needle) ||
      entry.area.toLowerCase().includes(needle)
    );
  });
  const totalCount = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;
  const pageEntries = filtered.slice(offset, offset + pageSize);

  const groupsByKey = new Map<string, Array<{ id: string; name: string }>>();
  if (pageEntries.length > 0) {
    const db = createDb(env.DB);
    const queries = chunkArray(
      pageEntries.map((entry) => entry.key),
      50,
    ).map((chunk) =>
      db
        .select({
          permissionKey: staffGroupPermissions.permissionKey,
          groupId: staffGroups.id,
          groupName: staffGroups.name,
        })
        .from(staffGroupPermissions)
        .innerJoin(staffGroups, eq(staffGroups.id, staffGroupPermissions.groupId))
        .where(inArray(staffGroupPermissions.permissionKey, chunk))
        .orderBy(asc(staffGroups.name)),
    );
    const [firstQuery, ...restQueries] = queries;
    if (firstQuery) {
      const chunkResults = await db.batch([firstQuery, ...restQueries]);
      for (const rows of chunkResults) {
        for (const row of rows) {
          const list = groupsByKey.get(row.permissionKey) ?? [];
          list.push({ id: row.groupId, name: row.groupName });
          groupsByKey.set(row.permissionKey, list);
        }
      }
    }
  }

  return {
    items: pageEntries.map((entry) => ({
      ...entry,
      groups: groupsByKey.get(entry.key) ?? [],
    })),
    totalCount,
    page,
    pageSize,
    totalPages,
    areas,
  };
}

export type AdminAuditLogPageParams = {
  query?: string;
  action?: string;
  targetType?: string;
  page?: number;
  pageSize?: number;
};

export async function listAdminAuditLogPage(
  env: PlatformEnv,
  params: AdminAuditLogPageParams = {},
) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 50, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${adminAuditLog.action}) LIKE ${pattern} OR LOWER(${adminAuditLog.summary}) LIKE ${pattern} OR LOWER(${adminAuditLog.targetType}) LIKE ${pattern} OR LOWER(${adminAuditLog.targetId}) LIKE ${pattern} OR LOWER(COALESCE(${user.name}, '')) LIKE ${pattern} OR LOWER(COALESCE(${user.email}, '')) LIKE ${pattern})`,
    );
  }
  if (params.action) {
    conditions.push(eq(adminAuditLog.action, params.action));
  }
  if (params.targetType) {
    conditions.push(eq(adminAuditLog.targetType, params.targetType));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const join = eq(user.id, adminAuditLog.actorUserId);
  const requestedOffset = (requestedPage - 1) * pageSize;
  const countQuery = needle
    ? db.select({ total: count() }).from(adminAuditLog).leftJoin(user, join).where(whereClause)
    : db.select({ total: count() }).from(adminAuditLog).where(whereClause);
  const selectItemsPage = (offset: number) =>
    db
      .select({
        id: adminAuditLog.id,
        actorUserId: adminAuditLog.actorUserId,
        actorName: user.name,
        actorEmail: user.email,
        action: adminAuditLog.action,
        targetType: adminAuditLog.targetType,
        targetId: adminAuditLog.targetId,
        summary: adminAuditLog.summary,
        detailsJson: adminAuditLog.detailsJson,
        createdAt: adminAuditLog.createdAt,
      })
      .from(adminAuditLog)
      .leftJoin(user, join)
      .where(whereClause)
      .orderBy(desc(adminAuditLog.createdAt), desc(adminAuditLog.id))
      .limit(pageSize)
      .offset(offset);

  const [countRows, requestedItems, actionRows, targetTypeRows] = await db.batch([
    countQuery,
    selectItemsPage(requestedOffset),
    db
      .selectDistinct({ action: adminAuditLog.action })
      .from(adminAuditLog)
      .orderBy(asc(adminAuditLog.action)),
    db
      .selectDistinct({ targetType: adminAuditLog.targetType })
      .from(adminAuditLog)
      .orderBy(asc(adminAuditLog.targetType)),
  ]);
  const totalCount = Number(countRows[0]?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const items =
    page === requestedPage ? requestedItems : await selectItemsPage((page - 1) * pageSize);
  return {
    items,
    totalCount,
    page,
    pageSize,
    totalPages,
    actions: actionRows.map((row) => row.action),
    targetTypes: targetTypeRows.map((row) => row.targetType),
  };
}

export async function listAdminAuditLog(
  env: PlatformEnv,
  filters?: {
    actorUserId?: string;
    action?: string;
    targetType?: string;
    fromMs?: number;
    toMs?: number;
    limit?: number;
    offset?: number;
  },
) {
  const db = createDb(env.DB);
  const limit = Math.min(Math.max(filters?.limit ?? 50, 1), 200);
  const offset = Math.max(filters?.offset ?? 0, 0);

  const conditions = [];
  if (filters?.actorUserId) {
    conditions.push(eq(adminAuditLog.actorUserId, filters.actorUserId));
  }
  if (filters?.action) {
    conditions.push(eq(adminAuditLog.action, filters.action));
  }
  if (filters?.targetType) {
    conditions.push(eq(adminAuditLog.targetType, filters.targetType));
  }
  if (filters?.fromMs !== undefined) {
    conditions.push(gte(adminAuditLog.createdAt, new Date(filters.fromMs)));
  }
  if (filters?.toMs !== undefined) {
    conditions.push(lte(adminAuditLog.createdAt, new Date(filters.toMs)));
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [entries, totalRows] = await db.batch([
    db
      .select({
        id: adminAuditLog.id,
        actorUserId: adminAuditLog.actorUserId,
        actorName: user.name,
        actorEmail: user.email,
        action: adminAuditLog.action,
        targetType: adminAuditLog.targetType,
        targetId: adminAuditLog.targetId,
        summary: adminAuditLog.summary,
        detailsJson: adminAuditLog.detailsJson,
        createdAt: adminAuditLog.createdAt,
      })
      .from(adminAuditLog)
      .leftJoin(user, eq(user.id, adminAuditLog.actorUserId))
      .where(whereClause)
      .orderBy(desc(adminAuditLog.createdAt))
      .limit(limit)
      .offset(offset),
    db.select({ total: sql<number>`count(*)` }).from(adminAuditLog).where(whereClause),
  ]);

  return {
    entries,
    total: Number(totalRows[0]?.total ?? 0),
    limit,
    offset,
  };
}
