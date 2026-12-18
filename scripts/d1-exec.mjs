#!/usr/bin/env node
/**
 * Executes SQL commands or SQL files against local or remote Cloudflare D1 via `cf`.
 *
 * Bridges the gap between file-based SQL workflows (E2E fixtures, permission sync,
 * Django import shards, superuser CLI) and `cf d1 query` / `cf d1 raw`:
 *   - Automatically resolves the D1 database ID from `--database-id`, a built
 *     `worker.config.json` or target JSON (`--config`), or the local default ID.
 *   - Uses `cf d1 raw --local --body '{"batch":[...]}'` for local D1 (the local
 *     explorer API implements `/raw`, not `/query`) and normalizes columnar rows
 *     into `{ results: Record<string, unknown>[] }[]`.
 *   - Uses `cf d1 query` for remote D1, automatically chunking large SQL files
 *     under 60 KiB per CLI invocation so Linux argv limits are never hit.
 *
 * Usage:
 *   node scripts/d1-exec.mjs --local --file tests/e2e/admin-workflows.sql
 *   node scripts/d1-exec.mjs --remote --config .cloudflare/output/v1/workers/default/worker.config.json --file /tmp/permissions-sync.sql
 *   node scripts/d1-exec.mjs --local --command "SELECT count(*) AS n FROM user;" --json
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "./lib/parse-args.mjs";
import { buildSqlShards, splitSqlStatements } from "./lib/sql-shards.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HEX32_RE = /^[0-9a-f]{32}$/i;
export const LOCAL_DEFAULT_D1_ID = "00000000-0000-4000-8000-000000000001";
const DEFAULT_WORKER_CONFIG_PATH = ".cloudflare/output/v1/workers/default/worker.config.json";
const DEFAULT_MAX_BATCH_BYTES = 56 * 1024;

export function isD1DatabaseId(value) {
  return typeof value === "string" && (UUID_V4_RE.test(value) || HEX32_RE.test(value));
}

export function resolveCfBin() {
  const localBin = path.resolve(ROOT, "node_modules/.bin/cf");
  if (fs.existsSync(localBin)) return localBin;
  return "cf";
}

function extractDatabaseIdFromConfig(configPath) {
  const resolved = path.resolve(ROOT, configPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Config file not found: ${resolved}`);
  }
  const parsed = JSON.parse(fs.readFileSync(resolved, "utf8"));
  // Build Output v1 worker.config.json
  const d1BindingId = parsed?.env?.DB?.id;
  if (isD1DatabaseId(d1BindingId)) {
    return d1BindingId;
  }
  // External target JSON (e.g. deploy/<target>.json or infra/workers/date-platform/<target>.json)
  if (isD1DatabaseId(parsed?.d1DatabaseId)) {
    return parsed.d1DatabaseId;
  }
  // Legacy Wrangler config format fallback
  const legacyId = Array.isArray(parsed?.d1_databases)
    ? parsed.d1_databases.find((db) => db?.binding === "DB")?.database_id
    : undefined;
  if (isD1DatabaseId(legacyId)) {
    return legacyId;
  }
  throw new Error(`Could not find a valid D1 database ID in ${resolved}.`);
}

export function resolveD1DatabaseId({ databaseId, configPath, remote = false } = {}) {
  if (databaseId && isD1DatabaseId(databaseId)) {
    return databaseId;
  }
  if (configPath) {
    return extractDatabaseIdFromConfig(configPath);
  }
  if (!remote) {
    return LOCAL_DEFAULT_D1_ID;
  }
  const defaultBuiltConfig = path.resolve(ROOT, DEFAULT_WORKER_CONFIG_PATH);
  if (fs.existsSync(defaultBuiltConfig)) {
    return extractDatabaseIdFromConfig(defaultBuiltConfig);
  }
  throw new Error(
    "Missing D1 database ID for remote execution. Pass --database-id <uuid> or --config <worker.config.json>.",
  );
}

function normalizeRawResults(parsed) {
  if (!Array.isArray(parsed)) return [];
  return parsed.map((entry) => {
    const columns = entry?.results?.columns ?? [];
    const rows = entry?.results?.rows ?? [];
    return {
      ...entry,
      results: rows.map((row) =>
        Object.fromEntries(columns.map((column, index) => [column, row[index]])),
      ),
    };
  });
}

function runCfD1Chunk({ databaseId, remote, persistTo, sql }) {
  const cfBin = resolveCfBin();
  const args = ["-q", "d1", remote ? "query" : "raw", databaseId];
  if (!remote) {
    args.push("--local");
    if (persistTo) {
      args.push("--persist-to", persistTo);
    }
    const statements = splitSqlStatements(sql);
    if (statements.length === 0) return [];
    args.push("--body", JSON.stringify({ batch: statements.map((stmt) => ({ sql: stmt })) }));
  } else {
    args.push("--sql", sql);
  }

  const output = execFileSync(cfBin, args, {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, CI: "true" },
    stdio: ["ignore", "pipe", "pipe"],
  });

  const trimmed = output.trim();
  if (!trimmed) return [];
  const parsed = JSON.parse(trimmed);
  return remote ? (Array.isArray(parsed) ? parsed : [parsed]) : normalizeRawResults(parsed);
}

/**
 * Executes a SQL string against local or remote D1 and returns normalized result sets
 * (`Array<{ results?: Record<string, unknown>[], meta?: Record<string, unknown> }>`).
 */
export function executeD1Sql({
  sql,
  databaseId,
  configPath,
  remote = false,
  persistTo,
  maxChunkBytes = DEFAULT_MAX_BATCH_BYTES,
}) {
  const resolvedId = resolveD1DatabaseId({ databaseId, configPath, remote });
  const bytes = Buffer.byteLength(sql, "utf8");
  if (bytes <= maxChunkBytes) {
    return runCfD1Chunk({ databaseId: resolvedId, remote, persistTo, sql });
  }

  const { shards } = buildSqlShards(sql, { maxBytes: maxChunkBytes });
  const allResults = [];
  for (const shard of shards) {
    const chunkResults = runCfD1Chunk({
      databaseId: resolvedId,
      remote,
      persistTo,
      sql: shard.sql,
    });
    allResults.push(...chunkResults);
  }
  return allResults;
}

function printUsage() {
  console.error(
    [
      "Usage:",
      "  node scripts/d1-exec.mjs (--local | --remote) (--file <path> | --command <sql>) [options]",
      "",
      "Options:",
      "  --local                 Target local D1 state (.cloudflare/state)",
      "  --remote                Target remote Cloudflare D1 via API",
      "  --database-id <uuid>    Explicit D1 database ID",
      "  --config <path>         Path to worker.config.json or target JSON containing D1 ID",
      "  --persist-to <dir>      Local state persistence directory",
      "  --file <path>           SQL file to execute",
      "  --command <sql>         Inline SQL statement(s) to execute",
      "  --json                  Print JSON results to stdout",
    ].join("\n"),
  );
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    process.exit(0);
  }

  const isRemote = Boolean(args.remote);
  const isLocal = Boolean(args.local);
  if (isRemote === isLocal) {
    console.error("Error: specify exactly one of --local or --remote.");
    printUsage();
    process.exit(1);
  }

  const filePath = typeof args.file === "string" ? args.file.trim() : "";
  const command = typeof args.command === "string" ? args.command.trim() : "";
  if ((!filePath && !command) || (filePath && command)) {
    console.error("Error: specify exactly one of --file <path> or --command <sql>.");
    printUsage();
    process.exit(1);
  }

  const sql = filePath ? fs.readFileSync(path.resolve(filePath), "utf8") : command;
  const databaseId =
    typeof args["database-id"] === "string"
      ? args["database-id"].trim()
      : typeof args.database === "string"
        ? args.database.trim()
        : undefined;
  const configPath = typeof args.config === "string" ? args.config.trim() : undefined;
  const persistTo = typeof args["persist-to"] === "string" ? args["persist-to"].trim() : undefined;

  const results = executeD1Sql({
    sql,
    databaseId,
    configPath,
    remote: isRemote,
    persistTo,
  });

  if (args.json) {
    process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
