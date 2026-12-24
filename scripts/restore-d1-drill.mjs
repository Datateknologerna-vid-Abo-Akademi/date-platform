#!/usr/bin/env node
/**
 * Isolated Cloudflare D1 restore drill CLI.
 *
 * Loads a `.sql` or `.sql.gz` backup from disk (`--input`) or fetches the latest
 * backup from Backblaze B2 (`--from-b2`), verifies SHA-256 against companion
 * `.meta.json` when present, sanitizes the D1 export SQL, replays it into:
 *   - `--local`: an isolated temporary local D1 state directory
 *   - `--target-database-id <uuid>`: an explicit remote target D1 database
 *   - `--ephemeral`: a freshly created EU remote D1 database (deleted in `finally`)
 *
 * By default neutralizes all non-terminal rows in `job_outbox`, verifies zero
 * `PRAGMA foreign_key_check` violations, checks core tables and row counts,
 * verifies 0 pending outbox rows remain, and exits non-zero on any failure.
 *
 * Usage:
 *   node scripts/restore-d1-drill.mjs --input backup.sql.gz --local
 *   node scripts/restore-d1-drill.mjs --from-b2 --bucket my-backups --association date --ephemeral
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { executeD1Sql, isD1DatabaseId, resolveCfBin } from "./d1-exec.mjs";
import {
  DEFAULT_B2_ENDPOINT,
  DEFAULT_B2_REGION,
  getB2Object,
  listB2Objects,
  readConfigDefaults,
  resolveB2Credentials,
} from "./lib/b2-s3.mjs";
import {
  importRemoteD1Sql,
  resolveCloudflareAccountId,
  resolveCloudflareToken,
} from "./lib/cf-d1-api.mjs";
import {
  buildOutboxNeutralizationSql,
  CORE_RESTORE_TABLES,
  formatBackupTimestampSlug,
  sanitizeD1ExportSqlWithStats,
  scrubAlertText,
  selectLatestBackupKey,
  sendBackupAlert,
} from "./lib/d1-backup.mjs";
import { parseArgs } from "./lib/parse-args.mjs";
import { buildRowCountsSql, buildSqlShards, VERIFICATION_TABLES } from "./lib/sql-shards.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const UUID_FIND_RE = /[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i;

function printUsage() {
  console.error(
    [
      "Usage:",
      "  node scripts/restore-d1-drill.mjs (--input <file> | --from-b2 --bucket <name>) (--local | --target-database-id <uuid> | --ephemeral) [options]",
      "",
      "Source options:",
      "  --input <path>               Local .sql or .sql.gz backup file",
      "  --from-b2                    Fetch latest (or --key) backup from Backblaze B2",
      "  --bucket <name>              B2 bucket name (or B2_BACKUP_BUCKET env)",
      "  --prefix <prefix>            B2 key prefix (default: d1-backups)",
      "  --association <slug>         Association slug appended to B2 search prefix when --key is omitted",
      "  --key <object-key>           Explicit B2 object key to restore",
      "  --config <path>              Optional config JSON for B2 endpoint/region/association defaults only",
      "  --endpoint <url>             B2 S3 endpoint URL",
      "  --region <region>            B2 S3 region",
      "",
      "Target options (choose exactly one):",
      "  --local                      Restore into an isolated temporary local D1 state dir",
      "  --target-database-id <uuid>  Restore into an explicit remote target D1 database",
      "  --ephemeral                  Create a temporary remote EU D1, restore, verify, and delete it",
      "",
      "Additional options:",
      "  --account-id <hex32>         Cloudflare account ID (or CLOUDFLARE_ACCOUNT_ID env)",
      "  --profile <name>             Local cf CLI profile name (default: default)",
      "  --persist-to <dir>           Custom persist directory for --local (kept after exit)",
      "  --keep-local                 Do not delete temporary local D1 persist dir after --local drill",
      "  --keep-ephemeral             Do not delete ephemeral remote D1 after --ephemeral drill",
      "  --ephemeral-name <name>      Custom database name for --ephemeral",
      "  --jurisdiction <eu|us|fedramp> Jurisdiction for --ephemeral (default: eu)",
      "  --shard-kb <n>               Max SQL shard size in KiB for --local replay (default: 56)",
      "  --skip-outbox-neutralize     Do NOT neutralize pending job_outbox rows (use with caution)",
      "  --alert-webhook-url <url>    Optional HTTPS webhook URL for failure alerts (or ALERT_WEBHOOK_URL env)",
      "  --dry-run                    Print restore drill plan without modifying any database",
      "  --json                       Emit only JSON summary to stdout",
    ].join("\n"),
  );
}

function sha256Hex(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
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

function deriveMetaPath(inputPath) {
  if (inputPath.endsWith(".sql.gz")) {
    return `${inputPath.slice(0, -".sql.gz".length)}.meta.json`;
  }
  return `${inputPath}.meta.json`;
}

function isGzipBuffer(buf) {
  return buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b;
}

function createEphemeralRemoteD1({ name, jurisdiction = "eu" }) {
  const cfBin = resolveCfBin();
  const output = execFileSync(
    cfBin,
    ["-q", "d1", "create", "--name", name, "--jurisdiction", jurisdiction],
    {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, CI: "true" },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const trimmed = output.trim();
  let parsed = null;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    parsed = null;
  }
  const candidate =
    parsed?.uuid ?? parsed?.result?.uuid ?? parsed?.id ?? parsed?.result?.id ?? null;
  if (isD1DatabaseId(candidate)) {
    return candidate;
  }
  const uuidMatch = UUID_FIND_RE.exec(trimmed);
  if (uuidMatch && isD1DatabaseId(uuidMatch[0])) {
    return uuidMatch[0];
  }
  throw new Error("Could not parse database UUID from `cf d1 create` output.");
}

function deleteRemoteD1(databaseId) {
  const cfBin = resolveCfBin();
  execFileSync(cfBin, ["-q", "d1", "delete", databaseId, "--force"], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, CI: "true" },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

async function loadBackupPayload({
  inputPath,
  fromB2,
  bucket,
  prefix,
  association,
  explicitKey,
  endpoint,
  region,
}) {
  if (inputPath) {
    const resolved = path.resolve(inputPath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Backup file not found: ${resolved}`);
    }
    const rawBuffer = fs.readFileSync(resolved);
    const metaPath = deriveMetaPath(resolved);
    let metadata = null;
    if (fs.existsSync(metaPath)) {
      metadata = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    }
    return {
      source: "file",
      sourceRef: resolved,
      buffer: rawBuffer,
      isGzip: resolved.endsWith(".gz") || isGzipBuffer(rawBuffer),
      metadata,
    };
  }

  if (!fromB2) {
    throw new Error("Specify either --input <file> or --from-b2.");
  }
  if (!bucket) {
    throw new Error("--from-b2 requires --bucket <name> (or B2_BACKUP_BUCKET env).");
  }
  const credentials = resolveB2Credentials();

  let targetKey = explicitKey;
  if (!targetKey) {
    const cleanPrefix = prefix.replace(/^\/+|\/+$/g, "");
    const searchPrefix = association
      ? cleanPrefix
        ? `${cleanPrefix}/${association}/`
        : `${association}/`
      : cleanPrefix
        ? `${cleanPrefix}/`
        : "";
    const objects = await listB2Objects({
      endpoint,
      region,
      bucket,
      prefix: searchPrefix,
      credentials,
    });
    targetKey = selectLatestBackupKey(objects);
    if (!targetKey) {
      throw new Error(
        `No .sql.gz backups found in B2 bucket '${bucket}' under prefix '${searchPrefix}'.`,
      );
    }
  }

  const downloaded = await getB2Object({
    endpoint,
    region,
    bucket,
    key: targetKey,
    credentials,
  });
  if (!downloaded) {
    throw new Error(`Backup object not found in B2: ${bucket}/${targetKey}`);
  }

  let metadata = null;
  if (targetKey.endsWith(".sql.gz")) {
    const metaKey = `${targetKey.slice(0, -".sql.gz".length)}.meta.json`;
    const metaObj = await getB2Object({
      endpoint,
      region,
      bucket,
      key: metaKey,
      credentials,
    });
    if (metaObj) {
      metadata = JSON.parse(metaObj.buffer.toString("utf8"));
    }
  }

  return {
    source: "b2",
    sourceRef: `${bucket}/${targetKey}`,
    buffer: downloaded.buffer,
    isGzip: targetKey.endsWith(".gz") || isGzipBuffer(downloaded.buffer),
    metadata,
  };
}

function verifyChecksumIfPresent({ buffer, sqlBuffer, metadata }) {
  const archiveSha256 = sha256Hex(buffer);
  const uncompressedSha256 = sha256Hex(sqlBuffer);
  if (!metadata || typeof metadata !== "object") {
    return { verified: false, archiveSha256, uncompressedSha256 };
  }
  if (typeof metadata.sha256 === "string" && metadata.sha256.trim()) {
    const expected = metadata.sha256.trim().toLowerCase();
    if (archiveSha256 !== expected) {
      throw new Error(
        `Backup SHA-256 checksum mismatch: expected ${expected}, got ${archiveSha256}.`,
      );
    }
  }
  if (typeof metadata.uncompressedSha256 === "string" && metadata.uncompressedSha256.trim()) {
    const expectedRaw = metadata.uncompressedSha256.trim().toLowerCase();
    if (uncompressedSha256 !== expectedRaw) {
      throw new Error(
        `Uncompressed SQL SHA-256 mismatch: expected ${expectedRaw}, got ${uncompressedSha256}.`,
      );
    }
  }
  return { verified: true, archiveSha256, uncompressedSha256 };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    process.exit(0);
  }

  const configPath = typeof args.config === "string" ? args.config.trim() : "";
  const configDefaults = readConfigDefaults(configPath || undefined);

  const inputPath = typeof args.input === "string" ? args.input.trim() : "";
  const fromB2 = Boolean(args["from-b2"]);
  const bucket =
    (typeof args.bucket === "string" ? args.bucket.trim() : "") ||
    (typeof process.env.B2_BACKUP_BUCKET === "string" ? process.env.B2_BACKUP_BUCKET.trim() : "");
  const prefix =
    typeof args.prefix === "string" && args.prefix.trim() ? args.prefix.trim() : "d1-backups";
  const association =
    (typeof args.association === "string" ? args.association.trim() : "") ||
    configDefaults.association ||
    "";
  const explicitKey = typeof args.key === "string" ? args.key.trim() : "";
  const endpoint =
    (typeof args.endpoint === "string" ? args.endpoint.trim() : "") ||
    (typeof process.env.B2_ENDPOINT_URL === "string" ? process.env.B2_ENDPOINT_URL.trim() : "") ||
    configDefaults.endpoint ||
    DEFAULT_B2_ENDPOINT;
  const region =
    (typeof args.region === "string" ? args.region.trim() : "") ||
    (typeof process.env.B2_REGION === "string" ? process.env.B2_REGION.trim() : "") ||
    configDefaults.region ||
    DEFAULT_B2_REGION;

  const isLocal = Boolean(args.local);
  const isEphemeral = Boolean(args.ephemeral);
  const targetDatabaseId =
    typeof args["target-database-id"] === "string" ? args["target-database-id"].trim() : "";
  const accountIdArg = typeof args["account-id"] === "string" ? args["account-id"].trim() : "";
  const profile =
    typeof args.profile === "string" && args.profile.trim() ? args.profile.trim() : "default";

  const persistToArg = typeof args["persist-to"] === "string" ? args["persist-to"].trim() : "";
  const keepLocal = Boolean(args["keep-local"]) || Boolean(persistToArg);
  const keepEphemeral = Boolean(args["keep-ephemeral"]);
  const ephemeralNameArg =
    typeof args["ephemeral-name"] === "string" ? args["ephemeral-name"].trim() : "";
  const jurisdiction =
    typeof args.jurisdiction === "string" && args.jurisdiction.trim()
      ? args.jurisdiction.trim()
      : "eu";
  const shardKbRaw =
    typeof args["shard-kb"] === "string" ? Number.parseFloat(args["shard-kb"]) : 56;
  const neutralizeOutbox = !args["skip-outbox-neutralize"];
  const dryRun = Boolean(args["dry-run"]);
  const jsonOnly = Boolean(args.json);
  const alertWebhookUrl =
    (typeof args["alert-webhook-url"] === "string" ? args["alert-webhook-url"].trim() : "") ||
    (typeof process.env.ALERT_WEBHOOK_URL === "string" ? process.env.ALERT_WEBHOOK_URL.trim() : "");

  const log = (msg) => {
    if (jsonOnly) {
      console.error(msg);
    } else {
      console.info(msg);
    }
  };

  let tempPersistDir = null;
  let ephemeralDatabaseId = null;
  let ephemeralDeleted = false;

  try {
    if (Boolean(inputPath) === fromB2) {
      throw new Error("Specify exactly one source: --input <file> or --from-b2.");
    }
    const targetModes = [isLocal, isEphemeral, Boolean(targetDatabaseId)].filter(Boolean).length;
    if (targetModes !== 1) {
      throw new Error(
        "Specify exactly one target: --local, --target-database-id <uuid>, or --ephemeral.",
      );
    }
    if (targetDatabaseId && !isD1DatabaseId(targetDatabaseId)) {
      throw new Error(`Invalid --target-database-id (expected UUID): ${targetDatabaseId}`);
    }
    if (!Number.isFinite(shardKbRaw) || shardKbRaw < 16 || shardKbRaw > 5000) {
      throw new Error(`--shard-kb must be between 16 and 5000 (got ${args["shard-kb"]}).`);
    }

    const mode = isLocal ? "local" : isEphemeral ? "ephemeral" : "remote";
    const compactTs = formatBackupTimestampSlug(new Date())
      .replace(/[^0-9a-z]/gi, "")
      .toLowerCase();
    const ephemeralName = ephemeralNameArg || `date-platform-restore-drill-${compactTs}`;

    if (dryRun) {
      const plan = {
        dryRun: true,
        source: inputPath
          ? { type: "file", path: path.resolve(inputPath) }
          : {
              type: "b2",
              bucket,
              prefix,
              association: association || null,
              key: explicitKey || "latest",
            },
        target: {
          mode,
          databaseId: targetDatabaseId || null,
          ephemeralName: isEphemeral ? ephemeralName : null,
          jurisdiction: isEphemeral ? jurisdiction : null,
        },
        neutralizeOutbox,
        shardKb: shardKbRaw,
      };
      process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
      return;
    }

    const startedAt = Date.now();
    const loaded = await loadBackupPayload({
      inputPath,
      fromB2,
      bucket,
      prefix,
      association,
      explicitKey,
      endpoint,
      region,
    });

    const sqlBuffer = loaded.isGzip ? gunzipSync(loaded.buffer) : loaded.buffer;
    const checksum = verifyChecksumIfPresent({
      buffer: loaded.buffer,
      sqlBuffer,
      metadata: loaded.metadata,
    });
    const rawSql = sqlBuffer.toString("utf8");
    const sanitized = sanitizeD1ExportSqlWithStats(rawSql);

    if (sanitized.keptStatements === 0) {
      throw new Error("Sanitized backup SQL contains 0 executable statements.");
    }

    let databaseId = targetDatabaseId || undefined;
    let persistTo = persistToArg ? path.resolve(persistToArg) : undefined;
    const isRemote = !isLocal;

    if (isLocal && !persistTo) {
      tempPersistDir = fs.mkdtempSync(path.join(os.tmpdir(), "date-platform-restore-drill-"));
      persistTo = tempPersistDir;
    }

    let remoteImport = null;
    let shardCount = 0;

    if (isRemote) {
      const { token } = resolveCloudflareToken({ profile });
      const accountId = await resolveCloudflareAccountId({ accountId: accountIdArg, token });

      if (isEphemeral) {
        log(`Creating ephemeral remote D1 database '${ephemeralName}' (${jurisdiction})...`);
        ephemeralDatabaseId = createEphemeralRemoteD1({ name: ephemeralName, jurisdiction });
        databaseId = ephemeralDatabaseId;
        log(`Created ephemeral D1 database ${ephemeralDatabaseId}.`);
      }

      const importSql = `PRAGMA defer_foreign_keys = TRUE;\n${sanitized.sql}`;
      log(
        `Importing ${sanitized.keptStatements} statements (${Buffer.byteLength(importSql, "utf8")} bytes, stripped ${sanitized.strippedStatements}) via Cloudflare D1 /import REST API into ${mode} D1...`,
      );
      remoteImport = await importRemoteD1Sql({
        accountId,
        databaseId,
        token,
        sql: importSql,
      });
    } else {
      const { shards } = buildSqlShards(sanitized.sql, {
        maxBytes: Math.floor(shardKbRaw * 1024),
        includeForeignKeysPragma: false,
      });
      shardCount = shards.length;
      log(
        `Replaying ${sanitized.keptStatements} statements (${shards.length} shard(s), stripped ${sanitized.strippedStatements}) into local D1...`,
      );
      for (const shard of shards) {
        // Local D1 `/raw` batches execute inside a SQLite transaction where
        // `PRAGMA foreign_keys = OFF` is ignored, whereas `PRAGMA defer_foreign_keys = TRUE`
        // defers FK checks until transaction commit (matching remote D1 `/import`).
        const localShardSql = `PRAGMA defer_foreign_keys = TRUE;\n${shard.sql}`;
        executeD1Sql({
          sql: localShardSql,
          databaseId,
          remote: false,
          persistTo,
          maxChunkBytes: Math.max(
            Buffer.byteLength(localShardSql, "utf8") + 1024,
            Math.floor(shardKbRaw * 1024),
          ),
        });
      }
    }

    let outboxSummary = {
      neutralized: false,
      pendingBefore: null,
      pendingAfter: null,
      neutralizedCount: 0,
      totalRows: null,
    };

    // Verify required core tables exist before querying them.
    const allTablesRes = executeD1Sql({
      sql: "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%';",
      databaseId,
      remote: isRemote,
      persistTo,
    });
    const allExistingTables = new Set(
      extractD1Rows(allTablesRes).map((row) => String(row.name ?? "")),
    );
    const missingCoreTables = CORE_RESTORE_TABLES.filter((t) => !allExistingTables.has(t));
    if (missingCoreTables.length > 0) {
      throw new Error(
        `Restored database is missing required core table(s): ${missingCoreTables.join(", ")}`,
      );
    }

    if (neutralizeOutbox) {
      const neutralizeSql = buildOutboxNeutralizationSql(Date.now());
      const neutralizeRes = executeD1Sql({
        sql: neutralizeSql,
        databaseId,
        remote: isRemote,
        persistTo,
      });
      const rows = extractD1Rows(neutralizeRes);
      const beforeRow = rows.find((r) => "pending_before" in r);
      const afterRow = rows.find((r) => "pending_after" in r);
      outboxSummary = {
        neutralized: true,
        pendingBefore: Number(beforeRow?.pending_before ?? 0),
        pendingAfter: Number(afterRow?.pending_after ?? 0),
        neutralizedCount: Number(afterRow?.neutralized_count ?? 0),
        totalRows: Number(afterRow?.total_rows ?? 0),
      };
    }

    // Verification 1 & 2: PRAGMA foreign_key_check (0 violations) and outbox pending count.
    const verifyRes = executeD1Sql({
      sql: [
        "PRAGMA foreign_key_check;",
        "SELECT COUNT(*) AS pending_count FROM job_outbox WHERE status NOT IN ('dispatched', 'failed');",
      ].join("\n"),
      databaseId,
      remote: isRemote,
      persistTo,
    });
    const fkViolations = Array.isArray(verifyRes[0]?.results) ? verifyRes[0].results : [];
    if (fkViolations.length > 0) {
      throw new Error(
        `PRAGMA foreign_key_check reported ${fkViolations.length} foreign key violation(s).`,
      );
    }

    const remainingPendingOutbox = Number(verifyRes[1]?.results?.[0]?.pending_count ?? 0);
    if (neutralizeOutbox && remainingPendingOutbox !== 0) {
      throw new Error(
        `Outbox neutralization invariant failed: ${remainingPendingOutbox} dispatchable row(s) still remain in job_outbox.`,
      );
    }

    // Verification 3: Row counts for core tables + existing verification tables.
    const tablesToCount = Array.from(
      new Set([...CORE_RESTORE_TABLES, ...VERIFICATION_TABLES]),
    ).filter((t) => allExistingTables.has(t));

    const countsResult = executeD1Sql({
      sql: buildRowCountsSql(tablesToCount),
      databaseId,
      remote: isRemote,
      persistTo,
    });
    const rowCounts = {};
    for (const row of extractD1Rows(countsResult)) {
      const name = String(row.table_name ?? "");
      if (name) {
        rowCounts[name] = Number(row.row_count ?? 0);
      }
    }

    // Delete ephemeral D1 before printing final summary so summary reports cleanup status accurately.
    if (ephemeralDatabaseId && !keepEphemeral) {
      log(`Deleting ephemeral remote D1 database ${ephemeralDatabaseId}...`);
      deleteRemoteD1(ephemeralDatabaseId);
      ephemeralDeleted = true;
    }

    const summary = {
      ok: true,
      mode,
      source: loaded.source,
      sourceRef: loaded.sourceRef,
      checksumVerified: checksum.verified,
      archiveSha256: checksum.archiveSha256,
      databaseId: databaseId ?? "local",
      ephemeralDeleted: isEphemeral ? ephemeralDeleted : null,
      durationMs: Date.now() - startedAt,
      sanitization: {
        totalInputStatements: sanitized.totalInputStatements,
        keptStatements: sanitized.keptStatements,
        strippedStatements: sanitized.strippedStatements,
        tableCount: sanitized.tableCount,
        insertCount: sanitized.insertCount,
        indexCount: sanitized.indexCount,
        ...(isRemote
          ? { importMethod: "d1-import-api", importResult: remoteImport }
          : { importMethod: "local-shards", shardCount }),
      },
      checks: {
        foreignKeyViolations: 0,
        coreTablesVerified: CORE_RESTORE_TABLES,
        remainingPendingOutbox,
        outboxNeutralization: outboxSummary,
      },
      rowCounts,
    };

    if (!jsonOnly) {
      log(
        `Restore drill PASSED (${mode}): 0 FK violations, ${CORE_RESTORE_TABLES.length} core tables verified, ${remainingPendingOutbox} pending outbox rows.`,
      );
    }
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } catch (error) {
    const stderrText =
      error &&
      typeof error === "object" &&
      "stderr" in error &&
      typeof error.stderr === "string" &&
      error.stderr.trim()
        ? error.stderr.trim()
        : "";
    const rawMessage = stderrText || (error instanceof Error ? error.message : String(error));
    const safeMessage = scrubAlertText(rawMessage);
    console.error(`Restore drill FAILED: ${safeMessage}`);
    if (alertWebhookUrl) {
      await sendBackupAlert({
        webhookUrl: alertWebhookUrl,
        association: association || "unknown",
        event: "d1.restore_drill_failed",
        summary: safeMessage,
        details: {
          mode: isLocal ? "local" : isEphemeral ? "ephemeral" : "remote",
          bucket: bucket || undefined,
        },
      });
    }
    process.exitCode = 1;
  } finally {
    if (ephemeralDatabaseId && !keepEphemeral && !ephemeralDeleted) {
      try {
        console.error(`Cleaning up ephemeral remote D1 database ${ephemeralDatabaseId}...`);
        deleteRemoteD1(ephemeralDatabaseId);
      } catch (cleanupError) {
        const msg = scrubAlertText(
          cleanupError instanceof Error ? cleanupError.message : String(cleanupError),
        );
        console.error(
          `WARNING: Failed to delete ephemeral D1 ${ephemeralDatabaseId} during cleanup: ${msg}`,
        );
        process.exitCode = 1;
      }
    }
    if (tempPersistDir && !keepLocal) {
      fs.rmSync(tempPersistDir, { recursive: true, force: true });
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
