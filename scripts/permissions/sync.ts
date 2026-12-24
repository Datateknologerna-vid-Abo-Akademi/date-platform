import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { AssociationId } from "@associations/index";
import { loadAssociationConfigFile } from "@associations/loader";
import { type AssociationConfig, AssociationIdSchema } from "@associations/schema";
import { PERMISSION_CATALOGUE } from "../../src/platform/permissions/catalogue";
import {
  deterministicSeedGroupId,
  getSeedGroupsForAssociation,
  PERMISSION_SEED_VERSION,
} from "../../src/platform/permissions/seed";
import { parseArgs } from "../lib/parse-args.mjs";

function sqlLiteral(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "boolean") return value ? "1" : "0";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "NULL";
  return `'${value.replace(/'/g, "''")}'`;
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

function main() {
  const args = parseArgs(process.argv.slice(2));
  const assocConfigPath =
    typeof args["association-config"] === "string" ? args["association-config"] : "";
  const assocRaw = typeof args.association === "string" ? args.association : "";
  const outputPath = typeof args.out === "string" ? args.out : "";
  const dryRun = Boolean(args["dry-run"]);
  const resetGroups = Boolean(args["reset-groups"]);

  const loadedConfig = assocConfigPath ? loadAssociationConfigFile(assocConfigPath).config : null;
  const association = AssociationIdSchema.parse(assocRaw || loadedConfig?.id || "default");
  const result = buildPermissionSyncSql(loadedConfig ?? association, { resetGroups });

  const summary = JSON.stringify(
    {
      association,
      dryRun,
      resetGroups,
      permissionCount: result.permissionCount,
      seedGroups: result.groupNames,
      statementCount: result.statements.length,
    },
    null,
    2,
  );
  if (!dryRun && !outputPath) {
    // Keep stdout pure SQL when no --out file is requested so output can be piped.
    console.error(summary);
  } else {
    console.info(summary);
  }

  if (dryRun) {
    return;
  }

  const sqlOutput = [
    `-- Generated by date-platform permissions:sync for association: ${association}`,
    "PRAGMA foreign_keys = ON;",
    ...result.statements,
    "",
  ].join("\n");

  if (outputPath) {
    fs.mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true });
    fs.writeFileSync(path.resolve(outputPath), sqlOutput, "utf8");
    console.info(`Wrote ${result.statements.length} SQL statements to ${outputPath}`);
  } else {
    process.stdout.write(sqlOutput);
  }
}

const isDirectExecution =
  typeof process !== "undefined" &&
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1] as string) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectExecution) {
  main();
}
