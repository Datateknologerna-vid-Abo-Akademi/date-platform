import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildRowCountsSql,
  buildSqlShards,
  splitSqlStatements,
  VERIFICATION_TABLES,
} from "../../scripts/lib/sql-shards.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");

describe("SQL statement splitter and D1 shard builder", () => {
  it("splits SQL statements without breaking on semicolons, quotes, or comments inside literals", () => {
    const sql = [
      "-- Leading comment; with semicolon",
      "PRAGMA foreign_keys = ON;",
      "/* Block comment; still not a statement */",
      `INSERT INTO news_posts (id, body_sv) VALUES ('p1', '<p>Hello &nbsp;; it''s -- not a comment; /* still text */</p>\n<p>Line 2;</p>');`,
      `UPDATE news_posts SET body_sv = body_sv || '<p>Chunk 2;</p>' WHERE id = 'p1';`,
      `INSERT INTO "user" ("id", "name") VALUES ('u1', 'Alice; Bob');`,
    ].join("\n");

    const statements = splitSqlStatements(sql);
    expect(statements).toHaveLength(4);
    expect(statements[0]).toBe("PRAGMA foreign_keys = ON;");
    expect(statements[1]).toContain("&nbsp;; it''s -- not a comment; /* still text */");
    expect(statements[1]).toContain("<p>Line 2;</p>");
    expect(statements[2]).toContain("body_sv || '<p>Chunk 2;</p>'");
    expect(statements[3]).toContain("'Alice; Bob'");
  });

  it("packs statements sequentially into byte-bounded shards with PRAGMA foreign_keys = ON", () => {
    const padding = "x".repeat(600);
    const sql = [
      "-- Generated header",
      "PRAGMA foreign_keys = ON;",
      `INSERT INTO events (id, title_sv) VALUES ('e1', '${padding}');`,
      `INSERT INTO events (id, title_sv) VALUES ('e2', '${padding}');`,
      `INSERT INTO events (id, title_sv) VALUES ('e3', '${padding}');`,
      `INSERT INTO events (id, title_sv) VALUES ('e4', '${padding}');`,
    ].join("\n");

    const result = buildSqlShards(sql, { maxBytes: 1500 });
    expect(result.totalStatements).toBe(4);
    expect(result.oversizedStatements).toEqual([]);
    expect(result.shards.length).toBeGreaterThanOrEqual(2);

    // Every shard starts with PRAGMA foreign_keys = ON and respects byte bound
    let reassembledCount = 0;
    for (const shard of result.shards) {
      expect(shard.sql.startsWith("PRAGMA foreign_keys = ON;\n")).toBe(true);
      expect(shard.bytes).toBeLessThanOrEqual(1500);
      reassembledCount += shard.statementCount;
    }
    expect(reassembledCount).toBe(4);

    // Order is strictly preserved across shards
    const joined = result.shards.map((s) => s.sql).join("\n");
    expect(joined.indexOf("'e1'")).toBeLessThan(joined.indexOf("'e2'"));
    expect(joined.indexOf("'e2'")).toBeLessThan(joined.indexOf("'e3'"));
    expect(joined.indexOf("'e3'")).toBeLessThan(joined.indexOf("'e4'"));
  });

  it("isolates oversized single statements into their own shard and reports them", () => {
    const huge = "a".repeat(2500);
    const sql = [
      `INSERT INTO news_posts (id, body_sv) VALUES ('p1', 'small');`,
      `INSERT INTO news_posts (id, body_sv) VALUES ('p2', '${huge}');`,
      `INSERT INTO news_posts (id, body_sv) VALUES ('p3', 'small-2');`,
    ].join("\n");

    const result = buildSqlShards(sql, { maxBytes: 1200 });
    expect(result.totalStatements).toBe(3);
    expect(result.oversizedStatements).toHaveLength(1);
    expect(result.oversizedStatements[0]?.statementIndex).toBe(2);
    expect(result.shards).toHaveLength(3);
    expect(result.shards[1]?.statementCount).toBe(1);
    expect(result.shards[1]?.sql).toContain("'p2'");
  });

  it("builds separate semicolon-delimited row-count queries across all verification tables", () => {
    const query = buildRowCountsSql();
    expect(query.endsWith(";")).toBe(true);
    expect(query).not.toContain("UNION ALL");
    expect(splitSqlStatements(query)).toHaveLength(VERIFICATION_TABLES.length);
    for (const table of VERIFICATION_TABLES) {
      expect(query).toContain(
        `SELECT '${table}' AS table_name, COUNT(*) AS row_count FROM "${table}";`,
      );
    }
  });

  it("supports --dry-run in scripts/apply-d1-import.mjs without running Wrangler", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "date-platform-shard-test-"));
    try {
      const sqlFile = path.join(tmpDir, "sample.sql");
      const shardsDir = path.join(tmpDir, "shards");
      fs.writeFileSync(
        sqlFile,
        [
          "PRAGMA foreign_keys = ON;",
          "INSERT INTO news_categories (id, slug, name_sv) VALUES ('c1', 'cat', 'Nyheter; Allt');",
          "INSERT INTO news_categories (id, slug, name_sv) VALUES ('c2', 'cat2', 'Mer');",
        ].join("\n"),
        "utf8",
      );

      const stdout = execFileSync(
        process.execPath,
        [
          path.join(ROOT, "scripts/apply-d1-import.mjs"),
          "--sql",
          sqlFile,
          "--association",
          "date",
          "--local",
          "--shards-dir",
          shardsDir,
          "--dry-run",
        ],
        { cwd: ROOT, encoding: "utf8" },
      );

      expect(stdout).toContain('"dryRun": true');
      expect(stdout).toContain('"totalStatements": 2');
      expect(stdout).toContain('"shardCount": 1');
      expect(fs.existsSync(path.join(shardsDir, "shard-0001.sql"))).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
