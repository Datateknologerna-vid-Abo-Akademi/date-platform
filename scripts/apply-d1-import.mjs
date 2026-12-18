#!/usr/bin/env node
/**
 * One-command sharded Django -> Cloudflare D1 import, permission sync, and verification tool.
 *
 * Accepts either:
 *   - `--input <django-dump.json>` (maps Django dump -> SQL -> shards -> D1)
 *   - `--sql <import.sql>` (shards an already-generated SQL file -> D1)
 *
 * Safety & ergonomics:
 *   - Requires explicit `--remote` or `--local` so remote D1 is never targeted by accident.
 *   - Splits SQL at true statement boundaries into ~350 KB shards (configurable via `--shard-kb`).
 *   - Supports `--resume-from <n>` to resume idempotently after a transient network error.
 *   - Runs `permissions:sync` for the association unless `--skip-permissions-sync` is passed.
 *   - Verifies zero `PRAGMA foreign_key_check` violations and prints core table row counts.
 *
 * Usage:
 *   pnpm migrate:apply -- --input dump.json --association date --config dist/server/wrangler.deploy.json --remote
 *   pnpm migrate:apply -- --sql import.sql --association date --database DB --local
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "./lib/parse-args.mjs";
import { buildRowCountsSql, buildSqlShards } from "./lib/sql-shards.mjs";

const ASSOCIATION_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function printUsage() {
  console.error(
    [
      "Usage:",
      "  pnpm migrate:apply -- (--input <dump.json> | --sql <import.sql>) --association <assoc> (--remote | --local) [options]",
      "",
      "Options:",
      "  --input <path>             Django dumpdata JSON file (runs migrate:django automatically)",
      "  --sql <path>               Pre-generated SQL file from migrate:django",
      "  --association <id>         Association slug (e.g. default, date, kk)",
      "  --association-config <p>   Optional external association config.json path",
      "  --remote | --local         Target remote or local D1 (required; mutually exclusive)",
      "  --database <name>          D1 binding or database name (default: DB)",
      "  --config <path>            Wrangler config path (e.g. dist/server/wrangler.deploy.json)",
      "  --shard-kb <number>        Max shard size in KiB (default: 350)",
      "  --resume-from <number>     1-based shard index to resume from (default: 1)",
      "  --shards-dir <path>        Directory to keep generated shard files (default: temp dir)",
      "  --skip-permissions-sync    Skip running permissions:sync after data import",
      "  --skip-verify              Skip post-import foreign_key_check and row count report",
      "  --dry-run                  Build shards and print execution plan without running Wrangler",
      "",
      "Environment:",
      "  BETTER_AUTH_SECRET         Encrypts migrated TOTP/backup codes (--input mode; never pass via argv)",
    ].join("\n"),
  );
}

function runCommand(cmd, args, { captureJson = false, stdio = "inherit", env } = {}) {
  const output = execFileSync(cmd, args, {
    cwd: ROOT,
    stdio: captureJson ? ["ignore", "pipe", "pipe"] : stdio,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    ...(env ? { env } : {}),
  });
  if (!captureJson) return null;
  const trimmed = output.trim();
  if (!trimmed) return [];
  return JSON.parse(trimmed);
}

function buildWranglerD1Args({ database, mode, configPath, filePath, command, json = false }) {
  const args = [
    "exec",
    "wrangler",
    "d1",
    "execute",
    database,
    mode === "remote" ? "--remote" : "--local",
  ];
  if (configPath) {
    args.push("-c", path.resolve(configPath));
  }
  if (filePath) {
    args.push("--file", path.resolve(filePath));
  }
  if (command) {
    args.push("--command", command);
  }
  if (json) {
    args.push("--json");
  }
  if (mode === "remote") {
    args.push("--yes");
  }
  return args;
}

function formatDurationMs(ms) {
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatKb(bytes) {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function extractWranglerRows(parsedJson) {
  if (!Array.isArray(parsedJson)) return [];
  const rows = [];
  for (const entry of parsedJson) {
    if (entry && Array.isArray(entry.results)) {
      rows.push(...entry.results);
    }
  }
  return rows;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    process.exit(0);
  }

  const inputPath = typeof args.input === "string" ? args.input.trim() : "";
  const sqlPathArg = typeof args.sql === "string" ? args.sql.trim() : "";
  const association = typeof args.association === "string" ? args.association.trim() : "";
  const assocConfigPath =
    typeof args["association-config"] === "string" ? args["association-config"].trim() : "";
  const isRemote = Boolean(args.remote);
  const isLocal = Boolean(args.local);
  const database =
    typeof args.database === "string" && args.database.trim() ? args.database.trim() : "DB";
  const configPath =
    typeof args.config === "string" && args.config.trim() ? args.config.trim() : "";
  const shardKbRaw =
    typeof args["shard-kb"] === "string" ? Number.parseFloat(args["shard-kb"]) : 350;
  const resumeFromRaw =
    typeof args["resume-from"] === "string" ? Number.parseInt(args["resume-from"], 10) : 1;
  const shardsDirArg = typeof args["shards-dir"] === "string" ? args["shards-dir"].trim() : "";
  if (typeof args["auth-secret"] === "string" && args["auth-secret"].length > 0) {
    console.error(
      "Error: --auth-secret is disabled to avoid exposing BETTER_AUTH_SECRET in process listings. Set BETTER_AUTH_SECRET in the environment instead.",
    );
    process.exit(1);
  }
  const authSecret = process.env.BETTER_AUTH_SECRET ?? "";
  const skipPermissionsSync = Boolean(args["skip-permissions-sync"]);
  const skipVerify = Boolean(args["skip-verify"]);
  const dryRun = Boolean(args["dry-run"]);

  if ((!inputPath && !sqlPathArg) || (inputPath && sqlPathArg)) {
    console.error("Error: provide exactly one of --input <dump.json> or --sql <import.sql>.");
    printUsage();
    process.exit(1);
  }

  if (isRemote === isLocal) {
    console.error("Error: specify exactly one of --remote or --local.");
    printUsage();
    process.exit(1);
  }

  if (!association || !ASSOCIATION_ID_RE.test(association)) {
    console.error(
      `Error: --association must be a lowercase alphanumeric slug (got "${association}").`,
    );
    printUsage();
    process.exit(1);
  }

  if (!Number.isFinite(shardKbRaw) || shardKbRaw < 16 || shardKbRaw > 5000) {
    console.error(`Error: --shard-kb must be between 16 and 5000 (got ${args["shard-kb"]}).`);
    process.exit(1);
  }

  if (!Number.isInteger(resumeFromRaw) || resumeFromRaw < 1) {
    console.error(`Error: --resume-from must be a positive integer (got ${args["resume-from"]}).`);
    process.exit(1);
  }

  const mode = isRemote ? "remote" : "local";
  const maxBytes = Math.floor(shardKbRaw * 1024);

  const workDir = shardsDirArg
    ? path.resolve(shardsDirArg)
    : fs.mkdtempSync(path.join(os.tmpdir(), `date-platform-import-${association}-`));
  const cleanupWorkDir = !shardsDirArg;
  fs.mkdirSync(workDir, { recursive: true, mode: 0o700 });
  fs.chmodSync(workDir, 0o700);

  let exitCode = 0;
  try {
    const sqlFilePath = sqlPathArg ? path.resolve(sqlPathArg) : path.join(workDir, "import.sql");

    if (inputPath) {
      console.info(`Mapping Django dump ${inputPath} for association '${association}'...`);
      const migrateArgs = [
        "migrate:django",
        "--",
        "--input",
        path.resolve(inputPath),
        "--association",
        association,
        ...(assocConfigPath ? ["--association-config", path.resolve(assocConfigPath)] : []),
        "--out",
        sqlFilePath,
      ];
      runCommand("pnpm", migrateArgs, {
        env: authSecret ? { ...process.env, BETTER_AUTH_SECRET: authSecret } : process.env,
      });
    }

    if (!fs.existsSync(sqlFilePath)) {
      throw new Error(`SQL file not found: ${sqlFilePath}`);
    }

    const rawSql = fs.readFileSync(sqlFilePath, "utf8");
    const { totalStatements, shards, oversizedStatements } = buildSqlShards(rawSql, { maxBytes });

    if (oversizedStatements.length > 0) {
      console.warn(
        `Warning: ${oversizedStatements.length} statement(s) exceed --shard-kb (${shardKbRaw} KB); each will be sent in its own shard.`,
      );
    }

    if (resumeFromRaw > Math.max(1, shards.length)) {
      throw new Error(
        `--resume-from ${resumeFromRaw} exceeds total shard count (${shards.length}).`,
      );
    }

    const shardFiles = shards.map((shard) => {
      const fileName = `shard-${String(shard.index).padStart(4, "0")}.sql`;
      const filePath = path.join(workDir, fileName);
      fs.writeFileSync(filePath, shard.sql, { encoding: "utf8", mode: 0o600 });
      return { ...shard, fileName, filePath };
    });

    console.info(
      `Prepared ${shards.length} shard(s) (${totalStatements} statements, max ${shardKbRaw} KB/shard) for ${association} -> ${database} (${mode}).`,
    );

    if (dryRun) {
      console.info(
        JSON.stringify(
          {
            dryRun: true,
            association,
            database,
            mode,
            configPath: configPath || null,
            totalStatements,
            shardCount: shards.length,
            resumeFrom: resumeFromRaw,
            shardsDir: workDir,
            permissionsSync: !skipPermissionsSync,
            verify: !skipVerify,
            largestShardBytes: shards.reduce((max, s) => Math.max(max, s.bytes), 0),
          },
          null,
          2,
        ),
      );
      return;
    }

    const startedAt = Date.now();
    for (const shard of shardFiles) {
      if (shard.index < resumeFromRaw) {
        continue;
      }
      const shardStart = Date.now();
      process.stdout.write(
        `[${shard.index}/${shards.length}] Applying ${shard.fileName} (${shard.statementCount} stmts, ${formatKb(shard.bytes)})... `,
      );
      try {
        runCommand(
          "pnpm",
          buildWranglerD1Args({
            database,
            mode,
            configPath,
            filePath: shard.filePath,
          }),
          { stdio: ["ignore", "ignore", "pipe"] },
        );
        console.info(`ok (${formatDurationMs(Date.now() - shardStart)})`);
      } catch (error) {
        console.error("FAILED");
        const stderr =
          error &&
          typeof error === "object" &&
          "stderr" in error &&
          typeof error.stderr === "string"
            ? error.stderr.trim()
            : "";
        if (stderr) console.error(stderr);
        const resumeFlag = sqlPathArg ? `--sql ${sqlPathArg}` : `--sql ${sqlFilePath}`;
        console.error(
          `\nImport stopped at shard ${shard.index}/${shards.length}. Resume with:\n  pnpm migrate:apply -- ${resumeFlag} --association ${association} --${mode}${configPath ? ` --config ${configPath}` : ""} --database ${database} --shard-kb ${shardKbRaw} --resume-from ${shard.index}`,
        );
        exitCode = 1;
        return;
      }
    }

    if (!skipPermissionsSync) {
      const syncSqlPath = path.join(workDir, "permissions-sync.sql");
      console.info(`Syncing permission catalogue and seed groups for '${association}'...`);
      runCommand("pnpm", [
        "permissions:sync",
        "--",
        "--association",
        association,
        ...(assocConfigPath ? ["--association-config", path.resolve(assocConfigPath)] : []),
        "--out",
        syncSqlPath,
      ]);
      runCommand(
        "pnpm",
        buildWranglerD1Args({
          database,
          mode,
          configPath,
          filePath: syncSqlPath,
        }),
        { stdio: ["ignore", "ignore", "pipe"] },
      );
      console.info("Permissions sync applied.");
    }

    if (!skipVerify) {
      console.info("Running post-import integrity check (PRAGMA foreign_key_check)...");
      const fkResult = runCommand(
        "pnpm",
        buildWranglerD1Args({
          database,
          mode,
          configPath,
          command: "PRAGMA foreign_key_check;",
          json: true,
        }),
        { captureJson: true },
      );
      const fkViolations = extractWranglerRows(fkResult);
      if (fkViolations.length > 0) {
        console.error(
          `ERROR: PRAGMA foreign_key_check reported ${fkViolations.length} violation(s):`,
        );
        console.error(JSON.stringify(fkViolations.slice(0, 20), null, 2));
        exitCode = 1;
        return;
      }
      console.info("PRAGMA foreign_key_check: 0 violations.");

      const countsResult = runCommand(
        "pnpm",
        buildWranglerD1Args({
          database,
          mode,
          configPath,
          command: buildRowCountsSql(),
          json: true,
        }),
        { captureJson: true },
      );
      const countRows = extractWranglerRows(countsResult);
      console.info("\nPost-import row counts:");
      for (const row of countRows) {
        const tableName = String(row.table_name ?? "");
        const rowCount = Number(row.row_count ?? 0);
        if (rowCount > 0) {
          console.info(`  ${tableName.padEnd(28)} ${rowCount}`);
        }
      }
    }

    console.info(
      `\nCompleted import for '${association}' in ${formatDurationMs(Date.now() - startedAt)}.`,
    );
  } finally {
    if (cleanupWorkDir) {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  }
  if (exitCode !== 0) {
    process.exit(exitCode);
  }
}

main();
