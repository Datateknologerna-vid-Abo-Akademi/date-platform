import { and, asc, eq, inArray } from "drizzle-orm";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { isPermissionKey, PERMISSION_CATALOGUE, type PermissionKey } from "../catalogue";
import type { AuthActor } from "../index";
import {
  adminAuditLog,
  memberPermissions,
  permissions,
  staffGroupMembers,
  staffGroupPermissions,
  staffGroups,
} from "../schema";
import { chunkArray, PermissionGuardError } from "./guards";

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
