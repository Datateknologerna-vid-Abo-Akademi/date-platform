import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../..");
const MIGRATIONS_DIR = path.join(ROOT, "migrations");
const DRIZZLE_BIN = path.join(ROOT, "node_modules", "drizzle-kit", "bin.cjs");

function listRelativeFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listRelativeFiles(full).map((child) => `${entry.name}/${child}`));
    } else {
      results.push(entry.name);
    }
  }
  return results.sort();
}

describe("Drizzle schema and migration snapshot drift", () => {
  it("has a snapshot and SQL file for the latest journal entry", () => {
    const journal = JSON.parse(
      fs.readFileSync(path.join(MIGRATIONS_DIR, "meta", "_journal.json"), "utf8"),
    ) as { entries: Array<{ idx: number; tag: string }> };
    const latest = journal.entries.at(-1);
    expect(latest).toBeDefined();
    if (!latest) return;

    const snapshot = path.join(
      MIGRATIONS_DIR,
      "meta",
      `${String(latest.idx).padStart(4, "0")}_snapshot.json`,
    );
    expect(fs.existsSync(snapshot)).toBe(true);
    expect(fs.existsSync(path.join(MIGRATIONS_DIR, `${latest.tag}.sql`))).toBe(true);
  });

  it("indexes every foreign key column with a leading-column index in the latest snapshot", () => {
    const journal = JSON.parse(
      fs.readFileSync(path.join(MIGRATIONS_DIR, "meta", "_journal.json"), "utf8"),
    ) as { entries: Array<{ idx: number; tag: string }> };
    const latest = journal.entries.at(-1);
    expect(latest).toBeDefined();
    if (!latest) return;

    const snapshot = JSON.parse(
      fs.readFileSync(
        path.join(MIGRATIONS_DIR, "meta", `${String(latest.idx).padStart(4, "0")}_snapshot.json`),
        "utf8",
      ),
    ) as {
      tables: Record<
        string,
        {
          columns: Record<string, { name: string; primaryKey?: boolean }>;
          compositePrimaryKeys?: Record<string, { columns: string[] }>;
          indexes?: Record<string, { columns: string[] }>;
          foreignKeys?: Record<string, { columnsFrom: string[]; tableTo: string }>;
        }
      >;
    };

    const unindexedFks: string[] = [];
    for (const [tableName, table] of Object.entries(snapshot.tables)) {
      const leadingCols = new Set<string>();
      const singlePkCols = Object.values(table.columns)
        .filter((col) => col.primaryKey)
        .map((col) => col.name);
      if (singlePkCols.length === 1 && singlePkCols[0]) {
        leadingCols.add(singlePkCols[0]);
      }
      for (const pk of Object.values(table.compositePrimaryKeys ?? {})) {
        if (pk.columns[0]) leadingCols.add(pk.columns[0]);
      }
      for (const idx of Object.values(table.indexes ?? {})) {
        if (idx.columns[0]) leadingCols.add(idx.columns[0]);
      }
      for (const fk of Object.values(table.foreignKeys ?? {})) {
        const col = fk.columnsFrom[0];
        if (col && !leadingCols.has(col)) {
          unindexedFks.push(`${tableName}.${col} -> ${fk.tableTo}`);
        }
      }
    }

    expect(unindexedFks).toEqual([]);
  });

  it("applies all SQL migrations cleanly and matches snapshot tables and indexes", () => {
    const journal = JSON.parse(
      fs.readFileSync(path.join(MIGRATIONS_DIR, "meta", "_journal.json"), "utf8"),
    ) as { entries: Array<{ idx: number; tag: string }> };
    const latest = journal.entries.at(-1);
    expect(latest).toBeDefined();
    if (!latest) return;

    const snapshot = JSON.parse(
      fs.readFileSync(
        path.join(MIGRATIONS_DIR, "meta", `${String(latest.idx).padStart(4, "0")}_snapshot.json`),
        "utf8",
      ),
    ) as {
      tables: Record<string, { indexes?: Record<string, { name: string }> }>;
    };

    const db = new DatabaseSync(":memory:");
    try {
      for (const entry of journal.entries) {
        const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, `${entry.tag}.sql`), "utf8");
        for (const rawStmt of sql.split("--> statement-breakpoint")) {
          const stmt = rawStmt.trim();
          if (!stmt) continue;
          db.exec(stmt);
        }
      }

      const sqliteTables = (
        db
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
          )
          .all() as Array<{ name: string }>
      )
        .map((row) => row.name)
        .sort();
      const snapshotTables = Object.keys(snapshot.tables).sort();
      expect(sqliteTables).toEqual(snapshotTables);

      const sqliteIndexes = new Set(
        (
          db
            .prepare(
              "SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'",
            )
            .all() as Array<{ name: string }>
        ).map((row) => row.name),
      );
      const missingIndexes: string[] = [];
      for (const [tableName, table] of Object.entries(snapshot.tables)) {
        for (const idx of Object.values(table.indexes ?? {})) {
          if (!sqliteIndexes.has(idx.name)) {
            missingIndexes.push(`${tableName}.${idx.name}`);
          }
        }
      }
      expect(missingIndexes).toEqual([]);
    } finally {
      db.close();
    }
  });

  it("fails when the Drizzle schema would generate a migration", () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "date-platform-drizzle-drift-"));
    try {
      const tempMigrations = path.join(tempRoot, "migrations");
      fs.cpSync(MIGRATIONS_DIR, tempMigrations, { recursive: true });
      const filesBefore = listRelativeFiles(tempMigrations);
      const configPath = path.join(tempRoot, "drizzle.config.ts");
      const schemaPath = path.join(ROOT, "src", "platform", "database", "schema.ts");
      fs.writeFileSync(
        configPath,
        `export default ${JSON.stringify({
          schema: schemaPath,
          out: tempMigrations,
          dialect: "sqlite",
          strict: true,
          verbose: true,
        })};\n`,
      );

      const result = spawnSync(
        process.execPath,
        [DRIZZLE_BIN, "generate", "--name", "schema_drift_probe", "--config", configPath],
        { cwd: tempRoot, encoding: "utf8", timeout: 60_000 },
      );
      if (result.error) throw result.error;
      if (result.status !== 0) {
        throw new Error(
          `drizzle-kit generate failed with status ${result.status}:\n${result.stdout}\n${result.stderr}`,
        );
      }

      expect(listRelativeFiles(tempMigrations)).toEqual(filesBefore);
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  }, 60_000);
});
