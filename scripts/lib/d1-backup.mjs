/**
 * Pure, testable helpers for Cloudflare D1 backups, SQL export sanitization,
 * retention pruning, outbox neutralization, and non-PII operational alerts.
 */

import { splitSqlStatements } from "./sql-shards.mjs";

export const CORE_RESTORE_TABLES = [
  "user",
  "events",
  "event_attendees",
  "news_posts",
  "job_outbox",
  "d1_migrations",
];

const ASSOCIATION_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const BACKUP_TIMESTAMP_IN_KEY_RE =
  /(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})Z\.(?:sql\.gz|meta\.json)$/;

const TRANSACTION_CONTROL_RE =
  /^(?:BEGIN(?:\s+(?:DEFERRED|IMMEDIATE|EXCLUSIVE))?(?:\s+TRANSACTION)?|COMMIT(?:\s+TRANSACTION)?|END(?:\s+TRANSACTION)?|ROLLBACK(?:\s+TRANSACTION)?(?:\s+TO(?:\s+SAVEPOINT)?\s+\S+)?|SAVEPOINT\s+\S+|RELEASE(?:\s+SAVEPOINT)?\s+\S+)\s*;?$/i;

const STRIPPED_PRAGMA_RE =
  /^PRAGMA\s+(?:defer_foreign_keys|foreign_keys|legacy_alter_table|writable_schema)\s*(?:=|\()/i;

const IDENT_PATTERN = `(?:"([^"]*(?:""[^"]*)*)"|\`([^\`]*(?:\`\`[^\`]*)*)\`|\\[([^\\]]+)\\]|([a-zA-Z_][a-zA-Z0-9_]*))`;

const CREATE_TABLE_RE = new RegExp(
  `^CREATE\\s+(?:TEMP\\s+|TEMPORARY\\s+)?TABLE\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(?:${IDENT_PATTERN}\\s*\\.\\s*)?${IDENT_PATTERN}\\s*\\(`,
  "i",
);

const DROP_TABLE_RE = new RegExp(
  `^DROP\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:${IDENT_PATTERN}\\s*\\.\\s*)?${IDENT_PATTERN}(?=\\s|;|$)`,
  "i",
);

const ALTER_TABLE_RE = new RegExp(
  `^ALTER\\s+TABLE\\s+(?:${IDENT_PATTERN}\\s*\\.\\s*)?${IDENT_PATTERN}(?=\\s|;|$)`,
  "i",
);

const INSERT_INTO_RE = new RegExp(
  `^(?:INSERT(?:\\s+OR\\s+(?:ABORT|FAIL|IGNORE|REPLACE|ROLLBACK))?|REPLACE)\\s+INTO\\s+(?:${IDENT_PATTERN}\\s*\\.\\s*)?${IDENT_PATTERN}(?=\\s|\\(|;|$)`,
  "i",
);

const DELETE_FROM_RE = new RegExp(
  `^DELETE\\s+FROM\\s+(?:${IDENT_PATTERN}\\s*\\.\\s*)?${IDENT_PATTERN}(?=\\s|;|$)`,
  "i",
);

const UPDATE_TABLE_RE = new RegExp(
  `^UPDATE(?:\\s+OR\\s+(?:ABORT|FAIL|IGNORE|REPLACE|ROLLBACK))?\\s+(?:${IDENT_PATTERN}\\s*\\.\\s*)?${IDENT_PATTERN}(?=\\s|;|$)`,
  "i",
);

const CREATE_INDEX_RE = new RegExp(
  `^CREATE\\s+(?:UNIQUE\\s+)?INDEX\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?(?:${IDENT_PATTERN}\\s*\\.\\s*)?${IDENT_PATTERN}\\s+ON\\s+${IDENT_PATTERN}(?=\\s|\\(|;|$)`,
  "i",
);

function extractIdent(match, offset) {
  const doubleQuoted = match[offset];
  if (doubleQuoted !== undefined) return doubleQuoted.replace(/""/g, '"');
  const backtick = match[offset + 1];
  if (backtick !== undefined) return backtick.replace(/``/g, "`");
  const bracket = match[offset + 2];
  if (bracket !== undefined) return bracket;
  return match[offset + 3] ?? null;
}

function isInternalSystemName(name) {
  if (!name) return false;
  const lower = name.toLowerCase();
  return lower.startsWith("_cf_") || lower.startsWith("sqlite_");
}

function classifyStatement(stmt) {
  if (TRANSACTION_CONTROL_RE.test(stmt)) {
    return { kind: "strip" };
  }
  if (STRIPPED_PRAGMA_RE.test(stmt)) {
    return { kind: "strip" };
  }

  let match = CREATE_TABLE_RE.exec(stmt);
  if (match) {
    return isInternalSystemName(extractIdent(match, 5))
      ? { kind: "strip" }
      : { kind: "create_table" };
  }

  match = DROP_TABLE_RE.exec(stmt);
  if (match) {
    return isInternalSystemName(extractIdent(match, 5)) ? { kind: "strip" } : { kind: "other" };
  }

  match = ALTER_TABLE_RE.exec(stmt);
  if (match) {
    return isInternalSystemName(extractIdent(match, 5))
      ? { kind: "strip" }
      : { kind: "create_table" };
  }

  match = INSERT_INTO_RE.exec(stmt);
  if (match) {
    return isInternalSystemName(extractIdent(match, 5)) ? { kind: "strip" } : { kind: "insert" };
  }

  match = DELETE_FROM_RE.exec(stmt);
  if (match) {
    return isInternalSystemName(extractIdent(match, 5)) ? { kind: "strip" } : { kind: "other" };
  }

  match = UPDATE_TABLE_RE.exec(stmt);
  if (match) {
    return isInternalSystemName(extractIdent(match, 5)) ? { kind: "strip" } : { kind: "other" };
  }

  match = CREATE_INDEX_RE.exec(stmt);
  if (match) {
    const indexName = extractIdent(match, 5);
    const tableName = extractIdent(match, 9);
    if (isInternalSystemName(indexName) || isInternalSystemName(tableName)) {
      return { kind: "strip" };
    }
    return { kind: "create_index" };
  }

  return { kind: "other" };
}

/**
 * Strips transaction wrappers, disallowed PRAGMAs, and internal Cloudflare
 * (`_cf_*`) / SQLite (`sqlite_*`) system table statements from a D1 SQL export
 * while preserving `d1_migrations` and all application statements in order.
 *
 * Remote restores pass the sanitized SQL straight to Cloudflare's native D1
 * `/import` REST API with `PRAGMA defer_foreign_keys = TRUE;`, avoiding fragile
 * client-side FK topological sorting.
 */
export function sanitizeD1ExportSqlWithStats(rawSql) {
  const statements = splitSqlStatements(rawSql);
  const createTableStmts = [];
  const dataAndOtherStmts = [];
  const createIndexStmts = [];
  let strippedStatements = 0;
  let insertCount = 0;
  let otherCount = 0;

  for (const stmt of statements) {
    const info = classifyStatement(stmt);
    if (info.kind === "strip") {
      strippedStatements++;
      continue;
    }
    if (info.kind === "create_table") {
      createTableStmts.push(stmt);
    } else if (info.kind === "create_index") {
      createIndexStmts.push(stmt);
    } else {
      if (info.kind === "insert") insertCount++;
      else otherCount++;
      dataAndOtherStmts.push(stmt);
    }
  }

  // Emit all CREATE TABLEs before any INSERTs so SQLite never fails with
  // `no such table: main.<referenced_table>` when a D1 export interleaves
  // table definitions and row inserts while PRAGMA defer_foreign_keys = TRUE
  // handles row-level FK ordering natively.
  const kept = [...createTableStmts, ...dataAndOtherStmts, ...createIndexStmts];

  return {
    sql: kept.length > 0 ? `${kept.join("\n")}\n` : "",
    totalInputStatements: statements.length,
    keptStatements: kept.length,
    strippedStatements,
    tableCount: createTableStmts.length,
    insertCount,
    indexCount: createIndexStmts.length,
    otherCount,
  };
}

export function sanitizeD1ExportSql(rawSql) {
  return sanitizeD1ExportSqlWithStats(rawSql).sql;
}

/**
 * Builds SQL that neutralizes all non-terminal (`pending`, `processing`, etc.)
 * rows in `job_outbox` so `drainJobOutbox` will never dispatch historical jobs
 * after a restore, scrubbing `payload_json` and email columns, and returns
 * before/after counts.
 */
export function buildOutboxNeutralizationSql(nowMs = Date.now()) {
  const safeNowMs = Math.trunc(Number(nowMs));
  if (!Number.isSafeInteger(safeNowMs) || safeNowMs < 0) {
    throw new Error(`Invalid nowMs timestamp: ${nowMs}`);
  }
  return [
    "SELECT COUNT(*) AS pending_before FROM job_outbox WHERE status NOT IN ('dispatched', 'failed');",
    `UPDATE job_outbox SET status = 'failed', payload_json = '{}', recipient_email = NULL, subject_email = NULL, last_error = 'neutralized_after_restore', updated_at = ${safeNowMs} WHERE status NOT IN ('dispatched', 'failed');`,
    `SELECT COALESCE(SUM(CASE WHEN status NOT IN ('dispatched', 'failed') THEN 1 ELSE 0 END), 0) AS pending_after, COALESCE(SUM(CASE WHEN status = 'failed' AND last_error = 'neutralized_after_restore' AND updated_at = ${safeNowMs} THEN 1 ELSE 0 END), 0) AS neutralized_count, COUNT(*) AS total_rows FROM job_outbox;`,
  ].join("\n");
}

export function formatBackupTimestampSlug(timestamp = new Date()) {
  const date = timestamp instanceof Date ? timestamp : new Date(timestamp);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid backup timestamp: ${String(timestamp)}`);
  }
  const yyyy = String(date.getUTCFullYear()).padStart(4, "0");
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(date.getUTCDate()).padStart(2, "0");
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const min = String(date.getUTCMinutes()).padStart(2, "0");
  const sec = String(date.getUTCSeconds()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}T${hh}-${min}-${sec}Z`;
}

function normalizeSafePrefix(prefix) {
  const trimmed = String(prefix ?? "d1-backups")
    .trim()
    .replace(/^\/+|\/+$/g, "");
  if (!trimmed) return "";
  if (
    trimmed.includes("\\") ||
    trimmed.includes("\0") ||
    trimmed.includes("?") ||
    trimmed.includes("#")
  ) {
    throw new Error(`Invalid backup key prefix: "${prefix}"`);
  }
  const segments = trimmed.split("/");
  if (segments.some((s) => s === "" || s === "." || s === "..")) {
    throw new Error(`Invalid backup key prefix: "${prefix}"`);
  }
  return trimmed;
}

/**
 * Produces deterministic `.sql.gz` and `.meta.json` object keys for a D1 backup.
 */
export function buildBackupObjectKeys({
  prefix = "d1-backups",
  association,
  timestamp = new Date(),
}) {
  const cleanAssoc = typeof association === "string" ? association.trim() : "";
  if (!ASSOCIATION_ID_RE.test(cleanAssoc)) {
    throw new Error(`Invalid association slug: "${association}"`);
  }
  const cleanPrefix = normalizeSafePrefix(prefix);
  const timestampSlug = formatBackupTimestampSlug(timestamp);
  const basePrefix = cleanPrefix ? `${cleanPrefix}/${cleanAssoc}/` : `${cleanAssoc}/`;
  return {
    timestampSlug,
    basePrefix,
    sqlGzKey: `${basePrefix}${timestampSlug}.sql.gz`,
    metaKey: `${basePrefix}${timestampSlug}.meta.json`,
  };
}

export function parseBackupTimestampFromKey(key) {
  if (typeof key !== "string") return null;
  const match = BACKUP_TIMESTAMP_IN_KEY_RE.exec(key);
  if (!match) return null;
  const iso = `${match[1]}T${match[2]}:${match[3]}:${match[4]}Z`;
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? null : parsed;
}

function resolveObjectTimestampMs(obj) {
  if (
    obj &&
    typeof obj === "object" &&
    obj.lastModified !== undefined &&
    obj.lastModified !== null
  ) {
    const ms =
      obj.lastModified instanceof Date
        ? obj.lastModified.getTime()
        : typeof obj.lastModified === "number"
          ? obj.lastModified
          : Date.parse(String(obj.lastModified));
    if (Number.isFinite(ms)) return ms;
  }
  const key = typeof obj === "string" ? obj : obj?.key;
  return parseBackupTimestampFromKey(key);
}

/**
 * Pure retention selector for backup objects.
 * Keeps at least `keepMinCount` newest `.sql.gz` backups even when older than
 * `retentionDays`, and includes companion `.meta.json` keys for expired dumps.
 */
export function selectExpiredBackupKeys(
  objects,
  { retentionDays = 30, nowMs = Date.now(), keepMinCount = 3 } = {},
) {
  if (!Number.isFinite(retentionDays) || retentionDays <= 0) {
    throw new Error(`retentionDays must be positive (got ${retentionDays})`);
  }
  if (!Number.isFinite(nowMs)) {
    throw new Error(`nowMs must be finite (got ${nowMs})`);
  }
  const minKeep = Math.max(0, Math.trunc(keepMinCount));

  const allKeys = new Set();
  const sqlBackups = [];

  for (const item of objects ?? []) {
    const key = typeof item === "string" ? item : item?.key;
    if (typeof key !== "string" || !key) continue;
    allKeys.add(key);
    if (!key.endsWith(".sql.gz")) continue;
    const timestampMs = resolveObjectTimestampMs(item);
    if (timestampMs === null) continue;
    sqlBackups.push({ key, timestampMs });
  }

  sqlBackups.sort((a, b) => {
    if (b.timestampMs !== a.timestampMs) return b.timestampMs - a.timestampMs;
    return b.key.localeCompare(a.key);
  });

  const cutoffMs = nowMs - retentionDays * 24 * 60 * 60 * 1000;
  const expired = [];

  for (let i = minKeep; i < sqlBackups.length; i++) {
    const backup = sqlBackups[i];
    if (backup.timestampMs < cutoffMs) {
      expired.push(backup.key);
      const companionMeta = `${backup.key.slice(0, -".sql.gz".length)}.meta.json`;
      if (allKeys.has(companionMeta)) {
        expired.push(companionMeta);
      }
    }
  }

  return expired.sort((a, b) => a.localeCompare(b));
}

/**
 * Selects the newest `.sql.gz` backup key from a list of objects or key strings.
 */
export function selectLatestBackupKey(objects) {
  const candidates = [];
  for (const item of objects ?? []) {
    const key = typeof item === "string" ? item : item?.key;
    if (typeof key !== "string" || !key.endsWith(".sql.gz")) continue;
    const timestampMs = resolveObjectTimestampMs(item);
    candidates.push({ key, timestampMs: timestampMs ?? Number.NEGATIVE_INFINITY });
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    if (b.timestampMs !== a.timestampMs) return b.timestampMs - a.timestampMs;
    return b.key.localeCompare(a.key);
  });
  return candidates[0].key;
}

/**
 * Scrubs common PII, tokens, signed URL query strings, and hex secrets from
 * operational alert payloads before sending to a webhook.
 */
export function scrubAlertText(input) {
  return String(input ?? "")
    .replace(/https?:\/\/[^\s"']+\?[^\s"']+/gi, "[redacted-signed-url]")
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[redacted-email]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}\b/gi, "Bearer [redacted-token]")
    .replace(/\b[0-9a-f]{32,}\b/gi, "[redacted-hex]")
    .replace(/\?[^\s"']+/g, "?[redacted-query]")
    .slice(0, 600);
}

function isDisallowedWebhookHost(hostname) {
  const host = hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal")) {
    return true;
  }
  if (
    host === "::1" ||
    host === "::" ||
    host.startsWith("fc") ||
    host.startsWith("fd") ||
    host.startsWith("fe80:")
  ) {
    return true;
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return true;
    }
  }
  return false;
}

export function isAllowedWebhookUrl(raw) {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    if (isDisallowedWebhookHost(parsed.hostname)) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Best-effort, non-PII webhook notification for backup/restore failures.
 * Never throws and never prints webhook URLs or tokens.
 */
export async function sendBackupAlert({
  webhookUrl,
  association = "unknown",
  event,
  summary,
  severity = "error",
  details,
  fetchImpl = globalThis.fetch,
}) {
  const safeUrl = isAllowedWebhookUrl(webhookUrl);
  if (!safeUrl || typeof fetchImpl !== "function") return false;

  const safeSummary = scrubAlertText(summary);
  const detailParts = [];
  if (details && typeof details === "object") {
    for (const [k, v] of Object.entries(details)) {
      if (v === undefined || v === null) continue;
      detailParts.push(`${k}=${scrubAlertText(String(v))}`);
    }
  }
  const suffix = detailParts.length > 0 ? ` | ${detailParts.join(" ")}` : "";
  const message = `[date-platform:${association}] ${severity.toUpperCase()} ${event}: ${safeSummary}${suffix}`;
  const payload = {
    content: message,
    text: message,
    event,
    association,
    severity,
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetchImpl(safeUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      redirect: "error",
      signal: controller.signal,
    });
    return Boolean(response?.ok);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
