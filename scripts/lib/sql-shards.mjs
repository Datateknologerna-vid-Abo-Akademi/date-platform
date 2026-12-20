/**
 * SQL statement splitter and byte-bounded shard builder for remote Cloudflare D1 imports.
 *
 * Cloudflare D1 rejects oversized single SQL uploads and single statements over ~100 KB.
 * This helper splits generated SQL at true statement boundaries (respecting SQL string
 * literals, escaped quotes, quoted identifiers, and comments) and packs statements
 * sequentially into byte-bounded shards that preserve foreign-key ordering.
 */

const FOREIGN_KEYS_PRAGMA_RE = /^PRAGMA\s+foreign_keys\s*=\s*ON\s*;?$/i;

/**
 * Splits a SQL document into individual trimmed statements ending with `;`.
 * Preserves semicolons inside single-quoted strings (`'...'` with `''` escapes),
 * double-quoted identifiers, backtick identifiers, and comments.
 */
export function splitSqlStatements(sql) {
  const statements = [];
  let start = 0;
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let inLineComment = false;
  let inBlockComment = false;

  const len = sql.length;
  for (let i = 0; i < len; i++) {
    const ch = sql[i];
    const next = i + 1 < len ? sql[i + 1] : "";

    if (inLineComment) {
      if (ch === "\n") {
        inLineComment = false;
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
        if (next === "'") {
          i++;
        } else {
          inSingle = false;
        }
      }
      continue;
    }

    if (inDouble) {
      if (ch === '"') {
        if (next === '"') {
          i++;
        } else {
          inDouble = false;
        }
      }
      continue;
    }

    if (inBacktick) {
      if (ch === "`") {
        if (next === "`") {
          i++;
        } else {
          inBacktick = false;
        }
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

    if (ch === ";") {
      const raw = sql.slice(start, i + 1);
      const cleaned = stripLeadingComments(raw).trim();
      if (cleaned.length > 1) {
        statements.push(cleaned);
      }
      start = i + 1;
    }
  }

  const tail = stripLeadingComments(sql.slice(start)).trim();
  if (tail.length > 0) {
    statements.push(tail.endsWith(";") ? tail : `${tail};`);
  }

  return statements;
}

function stripLeadingComments(segment) {
  let pos = 0;
  const len = segment.length;
  while (pos < len) {
    while (pos < len && /\s/.test(segment[pos])) pos++;
    if (segment[pos] === "-" && segment[pos + 1] === "-") {
      const nl = segment.indexOf("\n", pos + 2);
      if (nl === -1) return "";
      pos = nl + 1;
      continue;
    }
    if (segment[pos] === "/" && segment[pos + 1] === "*") {
      const end = segment.indexOf("*/", pos + 2);
      if (end === -1) return "";
      pos = end + 2;
      continue;
    }
    break;
  }
  return segment.slice(pos);
}

/**
 * Packs SQL statements sequentially into byte-bounded shard strings.
 * Each shard begins with `PRAGMA foreign_keys = ON;` unless `includeForeignKeysPragma` is false.
 */
export function buildSqlShards(
  sql,
  { maxBytes = 350 * 1024, includeForeignKeysPragma = true } = {},
) {
  if (!Number.isFinite(maxBytes) || maxBytes < 1024) {
    throw new Error(`maxBytes must be at least 1024 (got ${maxBytes})`);
  }

  const allStatements = splitSqlStatements(sql).filter(
    (stmt) => !includeForeignKeysPragma || !FOREIGN_KEYS_PRAGMA_RE.test(stmt),
  );

  const header = includeForeignKeysPragma ? "PRAGMA foreign_keys = ON;\n" : "";
  const headerBytes = Buffer.byteLength(header, "utf8");
  const shards = [];
  const oversizedStatements = [];

  let currentStmts = [];
  let currentBytes = headerBytes;

  const flush = () => {
    if (currentStmts.length === 0) return;
    const content = `${header}${currentStmts.join("\n")}\n`;
    shards.push({
      index: shards.length + 1,
      statementCount: currentStmts.length,
      bytes: Buffer.byteLength(content, "utf8"),
      sql: content,
    });
    currentStmts = [];
    currentBytes = headerBytes;
  };

  for (let i = 0; i < allStatements.length; i++) {
    const stmt = allStatements[i];
    const stmtBytes = Buffer.byteLength(stmt, "utf8") + 1;

    if (headerBytes + stmtBytes > maxBytes) {
      oversizedStatements.push({ statementIndex: i + 1, bytes: stmtBytes });
    }

    if (currentStmts.length > 0 && currentBytes + stmtBytes > maxBytes) {
      flush();
    }

    currentStmts.push(stmt);
    currentBytes += stmtBytes;

    if (currentBytes >= maxBytes) {
      flush();
    }
  }

  flush();

  return {
    totalStatements: allStatements.length,
    shards,
    oversizedStatements,
  };
}

export const VERIFICATION_TABLES = [
  "user",
  "member_profiles",
  "membership_types",
  "subscriptions",
  "subscription_payments",
  "events",
  "event_attendees",
  "news_posts",
  "static_pages",
  "navigation_items",
  "gallery_albums",
  "gallery_photos",
  "archive_collections",
  "archive_documents",
  "exam_archives",
  "exam_files",
  "publication_collections",
  "publications",
  "poll_questions",
  "poll_votes",
  "expense_claims",
  "expense_receipts",
  "ad_banners",
  "instagram_embeds",
  "permissions",
  "staff_groups",
  "staff_group_members",
  "staff_group_permissions",
];

/**
 * Builds read-only semicolon-separated SQL queries returning row counts for all
 * core tables without exceeding remote Cloudflare D1's compound SELECT limit.
 */
export function buildRowCountsSql(tables = VERIFICATION_TABLES) {
  return `${tables
    .map((table) => `SELECT '${table}' AS table_name, COUNT(*) AS row_count FROM "${table}"`)
    .join("; ")};`;
}
