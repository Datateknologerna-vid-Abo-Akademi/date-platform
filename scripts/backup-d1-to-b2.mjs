#!/usr/bin/env node
/**
 * Exports a remote Cloudflare D1 database via Cloudflare's D1 Export polling
 * REST API, compresses it with gzip, computes SHA-256 checksums, writes local
 * `.sql.gz` + `.meta.json` and/or uploads them to Backblaze B2, and prunes
 * expired backups according to retention policy.
 *
 * Usage:
 *   node scripts/backup-d1-to-b2.mjs --database-id <uuid> --association date --bucket <b2-bucket>
 *   node scripts/backup-d1-to-b2.mjs --config deploy/target.json --out-file /tmp/date.sql.gz
 */

import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { resolveD1DatabaseId } from "./d1-exec.mjs";
import {
  DEFAULT_B2_ENDPOINT,
  DEFAULT_B2_REGION,
  deleteB2Object,
  listB2Objects,
  putB2Object,
  readConfigDefaults,
  resolveB2Credentials,
} from "./lib/b2-s3.mjs";
import {
  exportRemoteD1Sql,
  resolveCloudflareAccountId,
  resolveCloudflareToken,
} from "./lib/cf-d1-api.mjs";
import {
  buildBackupObjectKeys,
  scrubAlertText,
  selectExpiredBackupKeys,
  sendBackupAlert,
} from "./lib/d1-backup.mjs";
import { parseArgs } from "./lib/parse-args.mjs";

function printUsage() {
  console.error(
    [
      "Usage:",
      "  node scripts/backup-d1-to-b2.mjs (--database-id <uuid> | --config <path>) --association <slug> [options]",
      "",
      "Options:",
      "  --database-id <uuid>       Remote Cloudflare D1 database ID",
      "  --config <path>            worker.config.json or target JSON containing D1 ID and B2 defaults",
      "  --association <slug>       Association slug (optional if present in --config)",
      "  --account-id <hex32>       Cloudflare account ID (defaults to CLOUDFLARE_ACCOUNT_ID or /accounts lookup)",
      "  --profile <name>           cf CLI auth profile fallback when CLOUDFLARE_API_TOKEN is unset (default: default)",
      "  --out-file <path>          Write .sql.gz (and companion .meta.json) to local disk (mode 0600)",
      "  --bucket <name>            Upload backup to Backblaze B2 bucket (or B2_BACKUP_BUCKET env)",
      "  --prefix <prefix>          B2 key prefix (default: d1-backups)",
      "  --endpoint <url>           B2 S3 endpoint URL (default: config or B2_ENDPOINT_URL)",
      "  --region <region>          B2 S3 region (default: config or B2_REGION)",
      "  --retention-days <n>       Days to retain backups in B2 before pruning (default: 30)",
      "  --keep-min-count <n>       Minimum newest backups to always retain in B2 (default: 3)",
      "  --skip-prune               Upload without pruning expired B2 backups",
      "  --alert-webhook-url <url>  Optional HTTPS webhook URL for failure alerts (or ALERT_WEBHOOK_URL env)",
      "  --dry-run                  Print backup plan without exporting or writing",
      "  --json                     Emit only JSON summary to stdout",
    ].join("\n"),
  );
}

function deriveLocalMetaPath(outFilePath) {
  if (outFilePath.endsWith(".sql.gz")) {
    return `${outFilePath.slice(0, -".sql.gz".length)}.meta.json`;
  }
  return `${outFilePath}.meta.json`;
}

function sha256Hex(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    process.exit(0);
  }

  const configPath = typeof args.config === "string" ? args.config.trim() : "";
  const configDefaults = readConfigDefaults(configPath || undefined);

  const databaseIdArg =
    typeof args["database-id"] === "string"
      ? args["database-id"].trim()
      : typeof args.database === "string"
        ? args.database.trim()
        : "";
  const association =
    (typeof args.association === "string" ? args.association.trim() : "") ||
    configDefaults.association ||
    "";
  const accountIdArg = typeof args["account-id"] === "string" ? args["account-id"].trim() : "";
  const profile =
    typeof args.profile === "string" && args.profile.trim() ? args.profile.trim() : "default";
  const outFileArg = typeof args["out-file"] === "string" ? args["out-file"].trim() : "";
  const bucket =
    (typeof args.bucket === "string" ? args.bucket.trim() : "") ||
    (typeof process.env.B2_BACKUP_BUCKET === "string" ? process.env.B2_BACKUP_BUCKET.trim() : "");
  const prefix =
    typeof args.prefix === "string" && args.prefix.trim() ? args.prefix.trim() : "d1-backups";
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
  const retentionDays =
    typeof args["retention-days"] === "string" ? Number.parseFloat(args["retention-days"]) : 30;
  const keepMinCount =
    typeof args["keep-min-count"] === "string" ? Number.parseInt(args["keep-min-count"], 10) : 3;
  const skipPrune = Boolean(args["skip-prune"]);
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

  try {
    if (!association) {
      throw new Error("Missing --association <slug> (or associationId in --config).");
    }
    if (!Number.isFinite(retentionDays) || retentionDays < 0) {
      throw new Error(
        `--retention-days must be a non-negative number (got ${args["retention-days"]}).`,
      );
    }
    const effectiveSkipPrune = skipPrune || retentionDays === 0;
    if (!Number.isInteger(keepMinCount) || keepMinCount < 0) {
      throw new Error(
        `--keep-min-count must be a non-negative integer (got ${args["keep-min-count"]}).`,
      );
    }
    if (!dryRun && !outFileArg && !bucket) {
      throw new Error(
        "Specify at least one destination: --out-file <path> and/or --bucket <name>.",
      );
    }

    const databaseId = resolveD1DatabaseId({
      databaseId: databaseIdArg || undefined,
      configPath: configPath || undefined,
      remote: true,
    });

    const now = new Date();
    const keys = buildBackupObjectKeys({ prefix, association, timestamp: now });
    const localOutFile = outFileArg ? path.resolve(outFileArg) : null;
    const localMetaFile = localOutFile ? deriveLocalMetaPath(localOutFile) : null;

    if (dryRun) {
      const plan = {
        dryRun: true,
        association,
        databaseId,
        timestampSlug: keys.timestampSlug,
        localOutFile,
        localMetaFile,
        b2: bucket
          ? {
              bucket,
              endpoint,
              region,
              sqlGzKey: keys.sqlGzKey,
              metaKey: keys.metaKey,
              retentionDays,
              keepMinCount,
              prune: !effectiveSkipPrune,
            }
          : null,
      };
      process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
      return;
    }

    const { token, source: tokenSource } = resolveCloudflareToken({ profile });
    const b2Credentials = bucket ? resolveB2Credentials() : null;
    const accountId = await resolveCloudflareAccountId({ accountId: accountIdArg, token });

    log(
      `Exporting remote D1 database ${databaseId} for '${association}' (auth: ${tokenSource})...`,
    );
    const startedAt = Date.now();
    const exported = await exportRemoteD1Sql({
      accountId,
      databaseId,
      token,
    });

    const rawSqlBuffer = Buffer.from(exported.sql, "utf8");
    const gzipBuffer = gzipSync(rawSqlBuffer, { level: 9 });
    const sha256 = sha256Hex(gzipBuffer);
    const uncompressedSha256 = sha256Hex(rawSqlBuffer);

    const metadata = {
      version: 1,
      association,
      databaseId,
      createdAt: now.toISOString(),
      timestampSlug: keys.timestampSlug,
      bookmark: exported.bookmark,
      compression: "gzip",
      uncompressedBytes: rawSqlBuffer.byteLength,
      compressedBytes: gzipBuffer.byteLength,
      sha256,
      uncompressedSha256,
      objectKey: bucket ? keys.sqlGzKey : null,
    };
    const metaJson = `${JSON.stringify(metadata, null, 2)}\n`;

    if (localOutFile && localMetaFile) {
      fs.mkdirSync(path.dirname(localOutFile), { recursive: true, mode: 0o700 });
      fs.writeFileSync(localOutFile, gzipBuffer, { mode: 0o600 });
      fs.chmodSync(localOutFile, 0o600);
      fs.writeFileSync(localMetaFile, metaJson, { encoding: "utf8", mode: 0o600 });
      fs.chmodSync(localMetaFile, 0o600);
      log(`Wrote local backup (${gzipBuffer.byteLength} bytes gzipped) to ${localOutFile}.`);
    }

    let prunedKeys = [];
    if (bucket && b2Credentials) {
      log(`Uploading backup to B2 bucket '${bucket}' at ${keys.sqlGzKey}...`);
      await putB2Object({
        endpoint,
        region,
        bucket,
        key: keys.sqlGzKey,
        body: gzipBuffer,
        contentType: "application/gzip",
        credentials: b2Credentials,
        metadata: {
          association,
          sha256,
          "uncompressed-bytes": rawSqlBuffer.byteLength,
        },
      });
      await putB2Object({
        endpoint,
        region,
        bucket,
        key: keys.metaKey,
        body: metaJson,
        contentType: "application/json",
        credentials: b2Credentials,
      });

      if (!effectiveSkipPrune) {
        const listed = await listB2Objects({
          endpoint,
          region,
          bucket,
          prefix: keys.basePrefix,
          credentials: b2Credentials,
        });
        prunedKeys = selectExpiredBackupKeys(listed, {
          retentionDays,
          nowMs: now.getTime(),
          keepMinCount,
        });
        for (const expiredKey of prunedKeys) {
          await deleteB2Object({
            endpoint,
            region,
            bucket,
            key: expiredKey,
            credentials: b2Credentials,
          });
        }
        if (prunedKeys.length > 0) {
          log(`Pruned ${prunedKeys.length} expired backup object(s) from B2.`);
        }
      }
    }

    const summary = {
      ok: true,
      association,
      databaseId,
      timestampSlug: keys.timestampSlug,
      bookmark: exported.bookmark,
      pollAttempts: exported.pollAttempts,
      durationMs: Date.now() - startedAt,
      uncompressedBytes: rawSqlBuffer.byteLength,
      compressedBytes: gzipBuffer.byteLength,
      sha256,
      localOutFile,
      localMetaFile,
      b2: bucket
        ? {
            bucket,
            sqlGzKey: keys.sqlGzKey,
            metaKey: keys.metaKey,
            prunedCount: prunedKeys.length,
          }
        : null,
    };

    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } catch (error) {
    const safeMessage = scrubAlertText(error instanceof Error ? error.message : String(error));
    console.error(`Backup failed: ${safeMessage}`);
    if (alertWebhookUrl) {
      await sendBackupAlert({
        webhookUrl: alertWebhookUrl,
        association: association || "unknown",
        event: "d1.backup_failed",
        summary: safeMessage,
        details: {
          bucket: bucket || undefined,
          prefix,
        },
      });
    }
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
