/**
 * Pure, testable helpers for Cloudflare D1 backups, SQL export sanitization,
 * retention pruning, outbox neutralization, and post-restore DO reconciliation.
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

const REFERENCES_RE = new RegExp(`\\bREFERENCES\\s+${IDENT_PATTERN}`, "gi");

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
    return { kind: "strip", reason: "transaction" };
  }
  if (STRIPPED_PRAGMA_RE.test(stmt)) {
    return { kind: "strip", reason: "pragma" };
  }

  let match = CREATE_TABLE_RE.exec(stmt);
  if (match) {
    const table = extractIdent(match, 5);
    if (isInternalSystemName(table)) {
      return { kind: "strip", reason: "system_table", table };
    }
    return { kind: "create_table", table };
  }

  match = DROP_TABLE_RE.exec(stmt);
  if (match) {
    const table = extractIdent(match, 5);
    if (isInternalSystemName(table)) {
      return { kind: "strip", reason: "system_table", table };
    }
    return { kind: "other", table };
  }

  match = ALTER_TABLE_RE.exec(stmt);
  if (match) {
    const table = extractIdent(match, 5);
    if (isInternalSystemName(table)) {
      return { kind: "strip", reason: "system_table", table };
    }
    return { kind: "create_table", table };
  }

  match = INSERT_INTO_RE.exec(stmt);
  if (match) {
    const table = extractIdent(match, 5);
    if (isInternalSystemName(table)) {
      return { kind: "strip", reason: "system_dml", table };
    }
    return { kind: "insert", table };
  }

  match = DELETE_FROM_RE.exec(stmt);
  if (match) {
    const table = extractIdent(match, 5);
    if (isInternalSystemName(table)) {
      return { kind: "strip", reason: "system_dml", table };
    }
    return { kind: "other", table };
  }

  match = UPDATE_TABLE_RE.exec(stmt);
  if (match) {
    const table = extractIdent(match, 5);
    if (isInternalSystemName(table)) {
      return { kind: "strip", reason: "system_dml", table };
    }
    return { kind: "other", table };
  }

  match = CREATE_INDEX_RE.exec(stmt);
  if (match) {
    const indexName = extractIdent(match, 5);
    const table = extractIdent(match, 9);
    if (isInternalSystemName(indexName) || isInternalSystemName(table)) {
      return { kind: "strip", reason: "system_index", table };
    }
    return { kind: "create_index", table };
  }

  return { kind: "other", table: null };
}

/**
 * Splits a comma-separated SQL clause at depth 0, respecting single quotes,
 * double quotes, backticks, nested parentheses, and comments.
 */
function splitTopLevelCommas(input) {
  const parts = [];
  let start = 0;
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    const next = i + 1 < input.length ? input[i + 1] : "";

    if (inLineComment) {
      if (ch === "\n") inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inSingle) {
      if (ch === "'") {
        if (next === "'") i++;
        else inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      if (ch === '"') {
        if (next === '"') i++;
        else inDouble = false;
      }
      continue;
    }
    if (inBacktick) {
      if (ch === "`") {
        if (next === "`") i++;
        else inBacktick = false;
      }
      continue;
    }

    if (ch === "-" && next === "-") {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === "`") {
      inBacktick = true;
      continue;
    }
    if (ch === "(") {
      depth++;
      continue;
    }
    if (ch === ")") {
      if (depth > 0) depth--;
      continue;
    }
    if (ch === "," && depth === 0) {
      parts.push(input.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = input.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

/**
 * Extracts the parenthesized body starting at `openParenIndex`, returning
 * `{ body, endIndex }` or `null` if unbalanced.
 */
function extractParenthesized(sql, openParenIndex) {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = openParenIndex; i < sql.length; i++) {
    const ch = sql[i];
    const next = i + 1 < sql.length ? sql[i + 1] : "";

    if (inLineComment) {
      if (ch === "\n") inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inSingle) {
      if (ch === "'") {
        if (next === "'") i++;
        else inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      if (ch === '"') {
        if (next === '"') i++;
        else inDouble = false;
      }
      continue;
    }
    if (inBacktick) {
      if (ch === "`") {
        if (next === "`") i++;
        else inBacktick = false;
      }
      continue;
    }
    if (ch === "-" && next === "-") {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === "`") {
      inBacktick = true;
      continue;
    }
    if (ch === "(") {
      depth++;
    } else if (ch === ")") {
      depth--;
      if (depth === 0) {
        return { body: sql.slice(openParenIndex + 1, i), endIndex: i };
      }
    }
  }
  return null;
}

function unquoteIdentifier(raw) {
  const trimmed = raw.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/""/g, '"');
  }
  if (trimmed.startsWith("`") && trimmed.endsWith("`")) {
    return trimmed.slice(1, -1).replace(/``/g, "`");
  }
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

const TABLE_CONSTRAINT_START_RE = /^(?:CONSTRAINT|PRIMARY\s+KEY|FOREIGN\s+KEY|UNIQUE|CHECK)\b/i;
const LEADING_IDENT_RE = new RegExp(`^${IDENT_PATTERN}`);
const TABLE_FK_RE = new RegExp(
  `FOREIGN\\s+KEY\\s*\\(\\s*${IDENT_PATTERN}\\s*\\)\\s*REFERENCES\\s+${IDENT_PATTERN}`,
  "i",
);
const TABLE_PK_RE = new RegExp(`PRIMARY\\s+KEY\\s*\\(\\s*${IDENT_PATTERN}\\s*\\)`, "i");

/**
 * Strips single-quoted SQL literals and comments so keyword regexes never match
 * inside default string values or comments.
 */
function stripSqlStringsAndComments(sql) {
  let out = "";
  let inSingle = false;
  let inLineComment = false;
  let inBlockComment = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = i + 1 < sql.length ? sql[i + 1] : "";
    if (inLineComment) {
      if (ch === "\n") {
        inLineComment = false;
        out += "\n";
      }
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inSingle) {
      if (ch === "'") {
        if (next === "'") i++;
        else inSingle = false;
      }
      continue;
    }
    if (ch === "-" && next === "-") {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      out += "''";
      continue;
    }
    out += ch;
  }
  return out;
}

function parseTableMetadata(tableName, createTableSql) {
  const lowerTable = tableName.toLowerCase();
  const openIdx = createTableSql.indexOf("(");
  if (openIdx === -1) {
    return { columns: [], pkColumn: null, deps: new Set(), selfFkColumns: new Set() };
  }
  const paren = extractParenthesized(createTableSql, openIdx);
  if (!paren) {
    return { columns: [], pkColumn: null, deps: new Set(), selfFkColumns: new Set() };
  }

  const sanitizedBody = stripSqlStringsAndComments(paren.body);
  const deps = new Set();
  for (const refMatch of sanitizedBody.matchAll(REFERENCES_RE)) {
    const refTable = extractIdent(refMatch, 1)?.toLowerCase();
    if (refTable && refTable !== lowerTable) {
      deps.add(refTable);
    }
  }

  const columns = [];
  let pkColumn = null;
  const selfFkColumns = new Set();

  for (const item of splitTopLevelCommas(sanitizedBody)) {
    if (!item) continue;
    if (TABLE_CONSTRAINT_START_RE.test(item)) {
      const fkMatch = TABLE_FK_RE.exec(item);
      if (fkMatch) {
        const col = extractIdent(fkMatch, 1)?.toLowerCase();
        const refTable = extractIdent(fkMatch, 5)?.toLowerCase();
        if (col && refTable === lowerTable) {
          selfFkColumns.add(col);
        }
      }
      const pkMatch = TABLE_PK_RE.exec(item);
      if (pkMatch && !pkColumn) {
        pkColumn = extractIdent(pkMatch, 1)?.toLowerCase() ?? null;
      }
      continue;
    }

    const colMatch = LEADING_IDENT_RE.exec(item);
    if (!colMatch) continue;
    const colName = extractIdent(colMatch, 1)?.toLowerCase();
    if (!colName) continue;
    columns.push(colName);

    if (/\bPRIMARY\s+KEY\b/i.test(item) && !pkColumn) {
      pkColumn = colName;
    }
    for (const refMatch of item.matchAll(REFERENCES_RE)) {
      const refTable = extractIdent(refMatch, 1)?.toLowerCase();
      if (refTable === lowerTable) {
        selfFkColumns.add(colName);
      }
    }
  }

  return { columns, pkColumn, deps, selfFkColumns };
}

/**
 * Topologically orders table keys so referenced parent tables come before child
 * tables, preserving original relative order for independent tables.
 */
function topoSortTables(tableOrder, tableMetaByLower) {
  const result = [];
  const visiting = new Set();
  const visited = new Set();

  function visit(tableLower) {
    if (visited.has(tableLower) || visiting.has(tableLower)) return;
    visiting.add(tableLower);
    const meta = tableMetaByLower.get(tableLower);
    if (meta) {
      for (const dep of meta.deps) {
        if (tableMetaByLower.has(dep) || tableOrder.includes(dep)) {
          visit(dep);
        }
      }
    }
    visiting.delete(tableLower);
    visited.add(tableLower);
    result.push(tableLower);
  }

  for (const tableLower of tableOrder) {
    visit(tableLower);
  }
  return result;
}

function extractInsertValuesForSelfRef(stmt, meta) {
  const match = INSERT_INTO_RE.exec(stmt);
  if (!match) return null;
  let pos = match.index + match[0].length;
  while (pos < stmt.length && /\s/.test(stmt[pos])) pos++;

  let colNames = meta.columns;
  if (stmt[pos] === "(") {
    const colParen = extractParenthesized(stmt, pos);
    if (!colParen) return null;
    colNames = splitTopLevelCommas(colParen.body).map((c) => unquoteIdentifier(c).toLowerCase());
    pos = colParen.endIndex + 1;
    while (pos < stmt.length && /\s/.test(stmt[pos])) pos++;
  }

  if (!/^VALUES\b/i.test(stmt.slice(pos))) {
    return null;
  }
  pos += 6;
  while (pos < stmt.length && /\s/.test(stmt[pos])) pos++;
  if (stmt[pos] !== "(") return null;

  const valParen = extractParenthesized(stmt, pos);
  if (!valParen) return null;

  // Skip multi-row INSERT VALUES (...), (...) so we never reorder partial multi-row statements.
  const trailing = stmt.slice(valParen.endIndex + 1).trim();
  if (trailing.startsWith(",")) return null;

  const values = splitTopLevelCommas(valParen.body);
  if (values.length !== colNames.length) return null;

  const pkIndex = meta.pkColumn ? colNames.indexOf(meta.pkColumn) : -1;
  const pkVal = pkIndex >= 0 ? normalizeSqlValueToken(values[pkIndex]) : null;
  const fkVals = [];
  for (const fkCol of meta.selfFkColumns) {
    const fkIdx = colNames.indexOf(fkCol);
    if (fkIdx >= 0) {
      const normalized = normalizeSqlValueToken(values[fkIdx]);
      if (normalized !== null) {
        fkVals.push(normalized);
      }
    }
  }
  return { pkVal, fkVals };
}

function normalizeSqlValueToken(expr) {
  if (expr === undefined) return null;
  const trimmed = expr.trim();
  if (!trimmed || /^NULL$/i.test(trimmed)) return null;
  return trimmed;
}

/**
 * Orders INSERT statements for a self-referencing table (such as `events` or
 * `event_attendees`) so parent rows are inserted before child rows that point
 * to them.
 */
function orderSelfReferencingInserts(stmts, meta) {
  if (stmts.length <= 1 || meta.selfFkColumns.size === 0 || !meta.pkColumn) {
    return stmts;
  }

  const parsed = stmts.map((stmt, index) => ({
    stmt,
    index,
    info: extractInsertValuesForSelfRef(stmt, meta),
  }));

  if (parsed.some((entry) => entry.info === null)) {
    return stmts;
  }

  const byPk = new Map();
  for (const entry of parsed) {
    if (entry.info.pkVal !== null && !byPk.has(entry.info.pkVal)) {
      byPk.set(entry.info.pkVal, entry);
    }
  }

  // Put rows with zero self-FKs first, then resolve parent-before-child dependencies.
  const ordered = [];
  const visited = new Set();
  const visiting = new Set();

  function visit(entry) {
    if (visited.has(entry.index) || visiting.has(entry.index)) return;
    visiting.add(entry.index);
    for (const fkVal of entry.info.fkVals) {
      const parent = byPk.get(fkVal);
      if (parent && parent.index !== entry.index) {
        visit(parent);
      }
    }
    visiting.delete(entry.index);
    visited.add(entry.index);
    ordered.push(entry.stmt);
  }

  for (const entry of parsed) {
    if (entry.info.fkVals.length === 0) {
      visit(entry);
    }
  }
  for (const entry of parsed) {
    visit(entry);
  }
  return ordered;
}

/**
 * Sanitizes a Cloudflare D1 export SQL dump for safe replay via `d1-exec.mjs`
 * or Cloudflare D1's `/query` HTTP API, returning both sanitized SQL and stats.
 */
export function sanitizeD1ExportSqlWithStats(rawSql, { orderByForeignKeys = true } = {}) {
  const inputStatements = splitSqlStatements(rawSql);
  const createTableStmts = [];
  const createIndexStmts = [];
  const otherStmts = [];
  const insertsByTable = new Map();
  const tableOrder = [];
  const tableMetaByLower = new Map();

  let strippedStatements = 0;

  for (const stmt of inputStatements) {
    const info = classifyStatement(stmt);
    if (info.kind === "strip") {
      strippedStatements++;
      continue;
    }

    if (info.kind === "create_table") {
      createTableStmts.push(stmt);
      if (info.table) {
        const lower = info.table.toLowerCase();
        if (!tableOrder.includes(lower)) {
          tableOrder.push(lower);
        }
        if (/^CREATE\s+/i.test(stmt)) {
          tableMetaByLower.set(lower, parseTableMetadata(info.table, stmt));
        }
      }
      continue;
    }

    if (info.kind === "insert") {
      const lower = (info.table ?? "").toLowerCase();
      if (!insertsByTable.has(lower)) {
        insertsByTable.set(lower, []);
      }
      insertsByTable.get(lower).push(stmt);
      if (lower && !tableOrder.includes(lower)) {
        tableOrder.push(lower);
      }
      continue;
    }

    if (info.kind === "create_index") {
      createIndexStmts.push(stmt);
      continue;
    }

    otherStmts.push(stmt);
  }

  let orderedStatements;
  if (orderByForeignKeys) {
    const sortedTables = topoSortTables(tableOrder, tableMetaByLower);
    const orderedInserts = [];
    for (const tableLower of sortedTables) {
      const stmts = insertsByTable.get(tableLower);
      if (!stmts || stmts.length === 0) continue;
      const meta = tableMetaByLower.get(tableLower);
      if (meta && meta.selfFkColumns.size > 0) {
        orderedInserts.push(...orderSelfReferencingInserts(stmts, meta));
      } else {
        orderedInserts.push(...stmts);
      }
    }
    orderedStatements = [
      ...createTableStmts,
      ...orderedInserts,
      ...createIndexStmts,
      ...otherStmts,
    ];
  } else {
    // Preserve relative statement order of non-stripped statements.
    orderedStatements = inputStatements.filter((stmt) => classifyStatement(stmt).kind !== "strip");
  }

  const insertCount = Array.from(insertsByTable.values()).reduce(
    (sum, list) => sum + list.length,
    0,
  );
  const sql = orderedStatements.length > 0 ? `${orderedStatements.join("\n")}\n` : "";

  return {
    sql,
    totalInputStatements: inputStatements.length,
    keptStatements: orderedStatements.length,
    strippedStatements,
    tableCount: createTableStmts.length,
    insertCount,
    indexCount: createIndexStmts.length,
    otherCount: otherStmts.length,
  };
}

/**
 * Transforms a Cloudflare D1 export SQL dump so it can be safely replayed into
 * a target D1 database via `scripts/d1-exec.mjs` / D1's `/query` API:
 *   - Strips transaction wrappers and disallowed PRAGMAs
 *   - Strips internal Cloudflare (`_cf_*`) and SQLite (`sqlite_*`) tables/DML
 *   - Preserves `d1_migrations` and all application tables, rows, and indexes
 *   - Orders `CREATE TABLE`, FK-topological `INSERT`, and `CREATE INDEX` statements
 */
export function sanitizeD1ExportSql(rawSql, options = {}) {
  return sanitizeD1ExportSqlWithStats(rawSql, options).sql;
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

function escapeSqlString(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

/**
 * Builds idempotent `INSERT OR IGNORE INTO job_outbox` statements to enqueue
 * `event.reconcile_room` jobs for post-restore `EventRegistrationRoom`
 * Durable Object reconciliation.
 */
export function buildEventRoomReconcileOutboxSql(
  storageEventIds,
  { nowMs = Date.now(), idPrefix = "restore-reconcile" } = {},
) {
  const safeNowMs = Math.trunc(Number(nowMs));
  if (!Number.isSafeInteger(safeNowMs) || safeNowMs < 0) {
    throw new Error(`Invalid nowMs timestamp: ${nowMs}`);
  }
  const uniqueIds = Array.from(
    new Set(
      storageEventIds
        .map((id) => (typeof id === "string" ? id.trim() : ""))
        .filter((id) => id.length > 0),
    ),
  );
  if (uniqueIds.length === 0) {
    return "";
  }

  const statements = uniqueIds.map((storageEventId) => {
    const outboxId = `${idPrefix}:${safeNowMs}:${storageEventId}`;
    const payload = JSON.stringify({
      type: "event.reconcile_room",
      storageEventId,
      outboxId,
    });
    return `INSERT OR IGNORE INTO job_outbox (id, job_type, payload_json, recipient_email, subject_email, status, attempts, next_attempt_at, created_at, updated_at) VALUES (${escapeSqlString(outboxId)}, 'event.reconcile_room', ${escapeSqlString(payload)}, NULL, NULL, 'pending', 0, ${safeNowMs}, ${safeNowMs}, ${safeNowMs});`;
  });
  return `${statements.join("\n")}\n`;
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

  // Sort newest-first; tie-break lexicographically descending on key.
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
