import {
  type AssociationConfig,
  type AssociationId,
  isRegisteredAssociationId,
  resolveAssociationConfig,
} from "@associations/index";
import type { SeedStaffGroupPreset } from "@associations/schema";
import { and, eq, inArray } from "drizzle-orm";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import {
  ALL_PERMISSION_KEYS,
  getAllExceptMembersPermissionKeys,
  getAllStandardPermissionKeys,
  getGallerySeedPermissionKeys,
  getVoteCounterSeedPermissionKeys,
  PERMISSION_CATALOGUE,
  type PermissionKey,
} from "./catalogue";
import {
  memberPermissions,
  permissionSeedState,
  permissions,
  staffGroupPermissions,
  staffGroups,
} from "./schema";
import { syncPermissionCatalogue } from "./service";

export const PERMISSION_SEED_VERSION = 1;

export interface SeedGroupDefinition {
  name: string;
  description: string;
  isSystem: boolean;
  permissionKeys: readonly PermissionKey[];
}

function resolvePresetPermissionKeys(preset: SeedStaffGroupPreset): readonly PermissionKey[] {
  switch (preset) {
    case "all":
      return getAllStandardPermissionKeys();
    case "all-except-members":
      return getAllExceptMembersPermissionKeys();
    case "gallery":
      return getGallerySeedPermissionKeys();
    case "vote-counter":
      return getVoteCounterSeedPermissionKeys();
    case "lifetime-members":
      return [
        ...getAllExceptMembersPermissionKeys(),
        "members.member.view",
        "members.member.change",
        "members.member.manage_lifetime",
      ];
  }
}

export function getSeedGroupsForAssociation(
  associationOrId: AssociationId | AssociationConfig,
): SeedGroupDefinition[] {
  const config =
    typeof associationOrId === "string"
      ? isRegisteredAssociationId(associationOrId)
        ? resolveAssociationConfig(associationOrId)
        : null
      : associationOrId;

  if (config?.seedStaffGroups && config.seedStaffGroups.length > 0) {
    return config.seedStaffGroups.map((group) => ({
      name: group.name,
      description: group.description,
      isSystem: group.isSystem,
      permissionKeys: resolvePresetPermissionKeys(group.permissionPreset),
    }));
  }

  const all = getAllStandardPermissionKeys();
  const gallery = getGallerySeedPermissionKeys();
  const voteCounter = getVoteCounterSeedPermissionKeys();

  return [
    {
      name: "admin",
      description: "Association administrators with full operational permissions.",
      isSystem: true,
      permissionKeys: all,
    },
    {
      name: "styrelse",
      description: "Board members with full operational permissions.",
      isSystem: true,
      permissionKeys: all,
    },
    {
      name: "fotograf",
      description: "Photographers with gallery administration access.",
      isSystem: true,
      permissionKeys: gallery,
    },
    {
      name: "rösträknare",
      description: "Vote counters with poll and attendance administration access.",
      isSystem: true,
      permissionKeys: voteCounter,
    },
  ];
}

function sqlLiteral(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "boolean") return value ? "1" : "0";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "NULL";
  return `'${value.replace(/'/g, "''")}'`;
}

export function deterministicSeedGroupId(associationId: AssociationId, groupName: string): string {
  const normalized = groupName
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
  return `seed_group_${associationId}_${normalized || "group"}`;
}

/**
 * Generates idempotent SQL statements to upsert the permission catalogue and seed
 * initial association groups (without overwriting edited groups unless `resetGroups` is true).
 */
export function buildPermissionSyncSql(
  associationOrId: AssociationId | AssociationConfig,
  options?: { resetGroups?: boolean; nowMs?: number },
): { statements: string[]; groupNames: string[]; permissionCount: number } {
  const associationId = typeof associationOrId === "string" ? associationOrId : associationOrId.id;
  const nowMs = options?.nowMs ?? Date.now();
  const resetGroups = Boolean(options?.resetGroups);
  const statements: string[] = [];

  for (const entry of PERMISSION_CATALOGUE) {
    statements.push(
      `INSERT INTO permissions (key, area, resource, action, label, description, kind, created_at, updated_at) VALUES (${sqlLiteral(entry.key)}, ${sqlLiteral(entry.area)}, ${sqlLiteral(entry.resource)}, ${sqlLiteral(entry.action)}, ${sqlLiteral(entry.label)}, ${sqlLiteral(entry.description)}, ${sqlLiteral(entry.kind)}, ${sqlLiteral(nowMs)}, ${sqlLiteral(nowMs)}) ON CONFLICT(key) DO UPDATE SET area = excluded.area, resource = excluded.resource, action = excluded.action, label = excluded.label, description = excluded.description, kind = excluded.kind, updated_at = excluded.updated_at;`,
    );
  }

  const seedGroups = getSeedGroupsForAssociation(associationOrId);
  for (const group of seedGroups) {
    const groupId = deterministicSeedGroupId(associationId, group.name);
    if (resetGroups) {
      statements.push(
        `INSERT INTO staff_groups (id, name, description, is_system, created_at, updated_at) VALUES (${sqlLiteral(groupId)}, ${sqlLiteral(group.name)}, ${sqlLiteral(group.description)}, ${sqlLiteral(group.isSystem)}, ${sqlLiteral(nowMs)}, ${sqlLiteral(nowMs)}) ON CONFLICT(name) DO UPDATE SET description = excluded.description, is_system = excluded.is_system, updated_at = excluded.updated_at;`,
      );
      statements.push(
        `DELETE FROM staff_group_permissions WHERE group_id = (SELECT id FROM staff_groups WHERE name = ${sqlLiteral(group.name)});`,
      );
      for (const permKey of group.permissionKeys) {
        statements.push(
          `INSERT INTO staff_group_permissions (group_id, permission_key) SELECT id, ${sqlLiteral(permKey)} FROM staff_groups WHERE name = ${sqlLiteral(group.name)} ON CONFLICT DO NOTHING;`,
        );
      }
    } else {
      statements.push(
        `INSERT INTO staff_groups (id, name, description, is_system, created_at, updated_at) SELECT ${sqlLiteral(groupId)}, ${sqlLiteral(group.name)}, ${sqlLiteral(group.description)}, ${sqlLiteral(group.isSystem)}, ${sqlLiteral(nowMs)}, ${sqlLiteral(nowMs)} WHERE NOT EXISTS (SELECT 1 FROM permission_seed_state WHERE association_id = ${sqlLiteral(associationId)}) ON CONFLICT(name) DO NOTHING;`,
      );
      for (const permKey of group.permissionKeys) {
        statements.push(
          `INSERT INTO staff_group_permissions (group_id, permission_key) SELECT id, ${sqlLiteral(permKey)} FROM staff_groups WHERE name = ${sqlLiteral(group.name)} AND NOT EXISTS (SELECT 1 FROM permission_seed_state WHERE association_id = ${sqlLiteral(associationId)}) ON CONFLICT DO NOTHING;`,
        );
      }
    }
  }

  statements.push(
    `INSERT INTO permission_seed_state (association_id, seeded_at, version) VALUES (${sqlLiteral(associationId)}, ${sqlLiteral(nowMs)}, ${sqlLiteral(PERMISSION_SEED_VERSION)}) ON CONFLICT(association_id) DO UPDATE SET seeded_at = excluded.seeded_at, version = excluded.version;`,
  );

  return {
    statements,
    groupNames: seedGroups.map((g) => g.name),
    permissionCount: PERMISSION_CATALOGUE.length,
  };
}

export interface SyncPermissionsReport {
  associationId: AssociationId;
  dryRun: boolean;
  catalogueUpserted: number;
  alreadySeeded: boolean;
  groupsCreated: string[];
  groupsReset: string[];
  staleKeysReferenced: Array<{ permissionKey: string; groupNames: string[] }>;
  staleKeysPruned: string[];
  warnings: string[];
}

/**
 * Runtime D1 sync for the permission catalogue and one-time association seed groups.
 */
export async function syncAssociationPermissions(
  env: PlatformEnv,
  associationId: AssociationId,
  options?: { dryRun?: boolean; resetGroups?: boolean; prune?: boolean },
): Promise<SyncPermissionsReport> {
  const dryRun = Boolean(options?.dryRun);
  const resetGroups = Boolean(options?.resetGroups);
  const prune = Boolean(options?.prune);
  const db = createDb(env.DB);
  const now = new Date();

  const report: SyncPermissionsReport = {
    associationId,
    dryRun,
    catalogueUpserted: PERMISSION_CATALOGUE.length,
    alreadySeeded: false,
    groupsCreated: [],
    groupsReset: [],
    staleKeysReferenced: [],
    staleKeysPruned: [],
    warnings: [],
  };

  // Detect stale permission keys no longer in the code catalogue (avoid >100 D1 SQL params)
  const catalogueKeySet = new Set<string>(ALL_PERMISSION_KEYS);
  const allDbPermissions = await db.select({ key: permissions.key }).from(permissions);
  const staleRows = allDbPermissions.filter((row) => !catalogueKeySet.has(row.key));

  if (staleRows.length > 0) {
    const staleKeys = staleRows.map((row) => row.key);
    const groupRefs: Array<{ permissionKey: string; groupName: string }> = [];
    const directRefs: Array<{ permissionKey: string }> = [];
    for (let i = 0; i < staleKeys.length; i += 50) {
      const chunk = staleKeys.slice(i, i + 50);
      const [chunkGroupRefs, chunkDirectRefs] = await db.batch([
        db
          .select({
            permissionKey: staffGroupPermissions.permissionKey,
            groupName: staffGroups.name,
          })
          .from(staffGroupPermissions)
          .innerJoin(staffGroups, eq(staffGroups.id, staffGroupPermissions.groupId))
          .where(inArray(staffGroupPermissions.permissionKey, chunk)),
        db
          .select({ permissionKey: memberPermissions.permissionKey })
          .from(memberPermissions)
          .where(inArray(memberPermissions.permissionKey, chunk)),
      ]);
      groupRefs.push(...chunkGroupRefs);
      directRefs.push(...chunkDirectRefs);
    }

    const referencedByGroup = new Map<string, Set<string>>();
    for (const ref of groupRefs) {
      const set = referencedByGroup.get(ref.permissionKey) ?? new Set<string>();
      set.add(ref.groupName);
      referencedByGroup.set(ref.permissionKey, set);
    }
    const referencedDirect = new Set(directRefs.map((row) => row.permissionKey));

    const unreferencedStale: string[] = [];
    for (const key of staleKeys) {
      const groupSet = referencedByGroup.get(key);
      if ((groupSet && groupSet.size > 0) || referencedDirect.has(key)) {
        const names = [...(groupSet ?? [])].sort();
        report.staleKeysReferenced.push({ permissionKey: key, groupNames: names });
        report.warnings.push(
          `Permission key "${key}" left the catalogue but is still referenced (${names.join(", ") || "direct grants"}); refusing to delete.`,
        );
      } else {
        unreferencedStale.push(key);
      }
    }

    if (prune && unreferencedStale.length > 0) {
      report.staleKeysPruned = unreferencedStale;
      if (!dryRun) {
        for (let i = 0; i < unreferencedStale.length; i += 50) {
          const chunk = unreferencedStale.slice(i, i + 50);
          await db.delete(permissions).where(inArray(permissions.key, chunk));
        }
      }
    }
  }

  if (!dryRun) {
    await syncPermissionCatalogue(env, now);
  }

  const seedStateRows = await db
    .select()
    .from(permissionSeedState)
    .where(eq(permissionSeedState.associationId, associationId))
    .limit(1);

  report.alreadySeeded = seedStateRows.length > 0;
  const seedGroups = getSeedGroupsForAssociation(associationId);

  if (!report.alreadySeeded || resetGroups) {
    const existingGroups = await db.select().from(staffGroups);
    const existingByName = new Map(existingGroups.map((g) => [g.name, g]));

    for (const def of seedGroups) {
      const existing = existingByName.get(def.name);
      if (!existing) {
        report.groupsCreated.push(def.name);
        if (!dryRun) {
          const groupId = deterministicSeedGroupId(associationId, def.name);
          const permInserts = [];
          for (let i = 0; i < def.permissionKeys.length; i += 25) {
            const chunk = def.permissionKeys.slice(i, i + 25);
            permInserts.push(
              db
                .insert(staffGroupPermissions)
                .values(chunk.map((permissionKey) => ({ groupId, permissionKey }))),
            );
          }
          await db.batch([
            db.insert(staffGroups).values({
              id: groupId,
              name: def.name,
              description: def.description,
              isSystem: def.isSystem,
              createdAt: now,
              updatedAt: now,
            }),
            ...permInserts,
          ]);
        }
      } else if (resetGroups) {
        report.groupsReset.push(def.name);
        if (!dryRun) {
          const permInserts = [];
          for (let i = 0; i < def.permissionKeys.length; i += 25) {
            const chunk = def.permissionKeys.slice(i, i + 25);
            permInserts.push(
              db
                .insert(staffGroupPermissions)
                .values(chunk.map((permissionKey) => ({ groupId: existing.id, permissionKey }))),
            );
          }
          await db.batch([
            db
              .update(staffGroups)
              .set({
                description: def.description,
                isSystem: def.isSystem,
                updatedAt: now,
              })
              .where(eq(staffGroups.id, existing.id)),
            db.delete(staffGroupPermissions).where(eq(staffGroupPermissions.groupId, existing.id)),
            ...permInserts,
          ]);
        }
      }
    }

    if (!dryRun) {
      await db
        .insert(permissionSeedState)
        .values({
          associationId,
          seededAt: now,
          version: PERMISSION_SEED_VERSION,
        })
        .onConflictDoUpdate({
          target: permissionSeedState.associationId,
          set: { seededAt: now, version: PERMISSION_SEED_VERSION },
        });
    }
  }

  // Readiness check: warn if no group grants any action permission
  if (!dryRun) {
    const actionGrant = await db
      .select({ groupId: staffGroupPermissions.groupId })
      .from(staffGroupPermissions)
      .innerJoin(permissions, eq(permissions.key, staffGroupPermissions.permissionKey))
      .where(eq(permissions.kind, "action"))
      .limit(1);
    if (actionGrant.length === 0) {
      report.warnings.push("Readiness warning: no group currently holds any action permission.");
    }
  }

  return report;
}

export async function removeGroupPermissionReference(
  env: PlatformEnv,
  permissionKey: string,
): Promise<void> {
  const db = createDb(env.DB);
  await db.batch([
    db
      .delete(staffGroupPermissions)
      .where(and(eq(staffGroupPermissions.permissionKey, permissionKey))),
    db.delete(memberPermissions).where(and(eq(memberPermissions.permissionKey, permissionKey))),
  ]);
}
