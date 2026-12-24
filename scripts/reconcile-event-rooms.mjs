#!/usr/bin/env node
/**
 * Post-restore Durable Object reconciliation helper for `EventRegistrationRoom`.
 *
 * After an in-place D1 restore (Time Travel or SQL replay into an active D1
 * database), already-initialized `EventRegistrationRoom` Durable Objects may
 * hold stale `claimed_emails`, `event_counts`, or `room_state` from after the
 * restored point in time.
 *
 * This CLI queries canonical storage events (`parent_event_id IS NULL`) from D1
 * and enqueues idempotent `event.reconcile_room` rows into `job_outbox`. The
 * Worker's 5-minute scheduled outbox drainer (`drainJobOutbox`) dispatches those
 * entries onto Cloudflare Queues, where `handleEventReconcileRoomJob` calls
 * `syncEventRoomWithD1` -> `EventRegistrationRoom.reconcileFromD1(...)`.
 *
 * Usage:
 *   node scripts/reconcile-event-rooms.mjs --remote --config .cloudflare/output/v1/workers/default/worker.config.json
 *   node scripts/reconcile-event-rooms.mjs --remote --database-id <uuid> --all
 *   node scripts/reconcile-event-rooms.mjs --local --event-id <event-id>
 */

import path from "node:path";
import { fileURLToPath } from "node:url";
import { executeD1Sql, resolveD1DatabaseId } from "./d1-exec.mjs";
import { buildEventRoomReconcileOutboxSql } from "./lib/d1-backup.mjs";
import { parseArgs } from "./lib/parse-args.mjs";

const LOOKBACK_WINDOW_MS = 24 * 60 * 60 * 1000;

function printUsage() {
  console.error(
    [
      "Usage:",
      "  node scripts/reconcile-event-rooms.mjs (--local | --remote) [options]",
      "",
      "Options:",
      "  --local                 Target local D1 state",
      "  --remote                Target remote Cloudflare D1",
      "  --database-id <uuid>    Explicit D1 database ID",
      "  --config <path>         Path to worker.config.json or target JSON",
      "  --persist-to <dir>      Local state persistence directory",
      "  --all                   Reconcile ALL storage events (default: active/upcoming ending within last 24h or later)",
      "  --event-id <id>         Reconcile a single event (resolves parent_event_id if a child event is given)",
      "  --dry-run               Print target storage event IDs and SQL plan without inserting outbox rows",
      "  --json                  Emit only JSON summary to stdout",
    ].join("\n"),
  );
}

function extractD1Rows(results) {
  if (!Array.isArray(results)) return [];
  const rows = [];
  for (const entry of results) {
    if (entry && Array.isArray(entry.results)) {
      rows.push(...entry.results);
    }
  }
  return rows;
}

function escapeSqlLiteral(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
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

  const databaseIdArg =
    typeof args["database-id"] === "string"
      ? args["database-id"].trim()
      : typeof args.database === "string"
        ? args.database.trim()
        : undefined;
  const configPath = typeof args.config === "string" ? args.config.trim() : undefined;
  const persistTo = typeof args["persist-to"] === "string" ? args["persist-to"].trim() : undefined;
  const includeAll = Boolean(args.all);
  const singleEventId = typeof args["event-id"] === "string" ? args["event-id"].trim() : "";
  const dryRun = Boolean(args["dry-run"]);
  const jsonOnly = Boolean(args.json);

  const databaseId = resolveD1DatabaseId({
    databaseId: databaseIdArg,
    configPath,
    remote: isRemote,
  });

  const nowMs = Date.now();
  let querySql;
  if (singleEventId) {
    querySql = `SELECT COALESCE(parent_event_id, id) AS storage_event_id FROM events WHERE id = ${escapeSqlLiteral(singleEventId)} LIMIT 1;`;
  } else if (includeAll) {
    querySql =
      "SELECT id AS storage_event_id FROM events WHERE parent_event_id IS NULL ORDER BY event_date_start DESC;";
  } else {
    const cutoffMs = nowMs - LOOKBACK_WINDOW_MS;
    querySql = `SELECT id AS storage_event_id FROM events WHERE parent_event_id IS NULL AND (event_date_end >= ${cutoffMs} OR sign_up_deadline >= ${cutoffMs}) ORDER BY event_date_start ASC;`;
  }

  const queryRes = executeD1Sql({
    sql: querySql,
    databaseId,
    remote: isRemote,
    persistTo,
  });
  const storageEventIds = Array.from(
    new Set(
      extractD1Rows(queryRes)
        .map((row) => String(row.storage_event_id ?? "").trim())
        .filter((id) => id.length > 0),
    ),
  );

  if (singleEventId && storageEventIds.length === 0) {
    console.error(`Error: event '${singleEventId}' was not found in D1.`);
    process.exit(1);
  }

  const outboxSql = buildEventRoomReconcileOutboxSql(storageEventIds, { nowMs });

  if (!dryRun && outboxSql) {
    executeD1Sql({
      sql: outboxSql,
      databaseId,
      remote: isRemote,
      persistTo,
    });
  }

  const summary = {
    ok: true,
    dryRun,
    mode: isRemote ? "remote" : "local",
    databaseId,
    scope: singleEventId ? "single" : includeAll ? "all" : "active_and_upcoming",
    queuedCount: storageEventIds.length,
    storageEventIds,
    nextStep:
      storageEventIds.length > 0
        ? "The Worker 5-minute scheduled outbox drainer (*/5 * * * *) will dispatch these event.reconcile_room jobs onto Cloudflare Queues to reconcile each EventRegistrationRoom Durable Object from D1."
        : "No matching storage events require Durable Object reconciliation.",
  };

  if (!jsonOnly) {
    console.info(
      `${dryRun ? "[dry-run] Would enqueue" : "Enqueued"} ${storageEventIds.length} event.reconcile_room job(s) into job_outbox (${summary.mode}: ${databaseId}).`,
    );
  }
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
