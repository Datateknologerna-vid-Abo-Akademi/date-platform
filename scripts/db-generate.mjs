#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const MIGRATIONS_META_DIR = path.join(ROOT, "migrations", "meta");
const DRIZZLE_BIN = path.join(ROOT, "node_modules", "drizzle-kit", "bin.cjs");

function minifyLatestSnapshot() {
  const journalPath = path.join(MIGRATIONS_META_DIR, "_journal.json");
  const journal = JSON.parse(fs.readFileSync(journalPath, "utf8"));
  const latest = Array.isArray(journal.entries) ? journal.entries.at(-1) : undefined;
  if (!latest || typeof latest.idx !== "number") return;

  const snapshotPath = path.join(
    MIGRATIONS_META_DIR,
    `${String(latest.idx).padStart(4, "0")}_snapshot.json`,
  );
  if (!fs.existsSync(snapshotPath)) return;

  const parsed = JSON.parse(fs.readFileSync(snapshotPath, "utf8"));
  fs.writeFileSync(snapshotPath, `${JSON.stringify(parsed)}\n`, "utf8");
}

const args = process.argv.slice(2);
if (args.includes("--minify-latest")) {
  minifyLatestSnapshot();
  process.exit(0);
}

const result = spawnSync(process.execPath, [DRIZZLE_BIN, "generate", ...args], {
  cwd: ROOT,
  stdio: "inherit",
});
if (result.error) {
  throw result.error;
}
if (result.status !== 0) {
  process.exit(result.status ?? 1);
}

minifyLatestSnapshot();
