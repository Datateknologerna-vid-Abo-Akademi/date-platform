import {
  type AssociationConfig,
  type AssociationId,
  isRegisteredAssociationId,
  resolveAssociationConfig,
} from "@associations/index";
import type { SeedStaffGroupPreset } from "@associations/schema";
import { eq } from "drizzle-orm";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import {
  getAllExceptMembersPermissionKeys,
  getAllStandardPermissionKeys,
  getGallerySeedPermissionKeys,
  getVoteCounterSeedPermissionKeys,
  PERMISSION_CATALOGUE,
  type PermissionKey,
} from "./catalogue";
import { permissionSeedState, staffGroupPermissions, staffGroups } from "./schema";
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
      permissionKeys: getGallerySeedPermissionKeys(),
    },
    {
      name: "rösträknare",
      description: "Vote counters with poll and attendance administration access.",
      isSystem: true,
      permissionKeys: getVoteCounterSeedPermissionKeys(),
    },
  ];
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

export interface SyncPermissionsReport {
  associationId: AssociationId;
  catalogueUpserted: number;
  alreadySeeded: boolean;
  groupsCreated: string[];
}

/**
 * Runtime D1 sync for the permission catalogue and one-time association seed groups.
 */
export async function syncAssociationPermissions(
  env: PlatformEnv,
  associationId: AssociationId,
): Promise<SyncPermissionsReport> {
  const db = createDb(env.DB);
  const now = new Date();

  await syncPermissionCatalogue(env, now);

  const seedStateRows = await db
    .select()
    .from(permissionSeedState)
    .where(eq(permissionSeedState.associationId, associationId))
    .limit(1);

  const alreadySeeded = seedStateRows.length > 0;
  const groupsCreated: string[] = [];

  if (!alreadySeeded) {
    const existingNames = new Set(
      (await db.select({ name: staffGroups.name }).from(staffGroups)).map((g) => g.name),
    );
    for (const def of getSeedGroupsForAssociation(associationId)) {
      if (existingNames.has(def.name)) continue;
      groupsCreated.push(def.name);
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

    await db
      .insert(permissionSeedState)
      .values({ associationId, seededAt: now, version: PERMISSION_SEED_VERSION })
      .onConflictDoUpdate({
        target: permissionSeedState.associationId,
        set: { seededAt: now, version: PERMISSION_SEED_VERSION },
      });
  }

  return {
    associationId,
    catalogueUpserted: PERMISSION_CATALOGUE.length,
    alreadySeeded,
    groupsCreated,
  };
}
