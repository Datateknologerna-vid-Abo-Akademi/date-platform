/**
 * Shared helpers for D1 backup and restore drill CLI scripts.
 */

import { createHash } from "node:crypto";

export function sha256Hex(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

export function extractD1Rows(results) {
  if (!Array.isArray(results)) return [];
  const rows = [];
  for (const entry of results) {
    if (entry && Array.isArray(entry.results)) {
      rows.push(...entry.results);
    }
  }
  return rows;
}

export function deriveMetaPath(filePath) {
  if (filePath.endsWith(".sql.gz")) {
    return `${filePath.slice(0, -".sql.gz".length)}.meta.json`;
  }
  return `${filePath}.meta.json`;
}
