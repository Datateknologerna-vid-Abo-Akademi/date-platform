import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../..");
const SRC_DIR = path.join(ROOT, "src");

/**
 * Programmatic file-length budgets for shared platform core and global stylesheets.
 *
 * Feature routes, UI components, and services follow soft size guidance in
 * `.agents/skills/date-platform-modularity/SKILL.md` rather than hard CI failures so
 * small feature PRs are not blocked by line counts.
 */
interface SizeCategory {
  readonly name: string;
  readonly cap: number;
  readonly matches: (relPath: string) => boolean;
}

const SIZE_CATEGORIES: readonly SizeCategory[] = [
  {
    name: "platform-or-style",
    cap: 500,
    matches: (p) =>
      (p.startsWith("src/platform/") && p.endsWith(".ts")) ||
      (p.startsWith("src/styles/") && p.endsWith(".css")),
  },
];

// Require tightening a legacy ceiling once a file drops at least this many lines below it.
const RATCHET_SLACK_LINES = 50;

// Grandfathered ceilings for existing oversized platform/style files.
const LEGACY_LINE_CEILINGS: Record<string, number> = {
  "src/platform/email/templates.ts": 690,
  "src/platform/permissions/services/groups.ts": 530,
  "src/platform/security/sanitize-html.ts": 660,
};

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "paraglide") continue;
      walkFiles(full, out);
    } else if (/\.(?:ts|tsx|css)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function toRelPath(absPath: string): string {
  return path.relative(ROOT, absPath).split(path.sep).join("/");
}

function countLines(absPath: string): number {
  const raw = fs.readFileSync(absPath, "utf8");
  if (!raw) return 0;
  return raw.endsWith("\n") ? raw.split("\n").length - 1 : raw.split("\n").length;
}

describe("Modularity file-size budgets", () => {
  const measuredFiles = walkFiles(SRC_DIR)
    .map((absPath) => {
      const relPath = toRelPath(absPath);
      const category = SIZE_CATEGORIES.find((cat) => cat.matches(relPath));
      if (!category) return null;
      return { relPath, category, lines: countLines(absPath) };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  it("keeps shared platform and stylesheet files within their budget or grandfathered ceiling", () => {
    const violations: string[] = [];

    for (const { relPath, category, lines } of measuredFiles) {
      const legacyCeiling = LEGACY_LINE_CEILINGS[relPath];
      const maxAllowed = legacyCeiling ?? category.cap;
      if (lines > maxAllowed) {
        const budgetLabel = legacyCeiling
          ? `grandfathered ceiling ${legacyCeiling} (category cap ${category.cap})`
          : `${category.name} cap ${category.cap}`;
        violations.push(`${relPath}: ${lines} lines exceeds ${budgetLabel}`);
      }
    }

    expect(
      violations,
      `Split oversized platform/style files (see .agents/skills/date-platform-modularity/SKILL.md):\n${violations.join("\n")}`,
    ).toEqual([]);
  });

  it("ratchets down and removes obsolete entries in LEGACY_LINE_CEILINGS", () => {
    const byPath = new Map(measuredFiles.map((entry) => [entry.relPath, entry]));
    const issues: string[] = [];

    for (const [relPath, ceiling] of Object.entries(LEGACY_LINE_CEILINGS)) {
      const entry = byPath.get(relPath);
      if (!entry) {
        issues.push(`${relPath}: file missing or outside budgeted categories; remove entry`);
        continue;
      }
      if (entry.lines <= entry.category.cap) {
        issues.push(
          `${relPath}: now ${entry.lines} lines (<= ${entry.category.name} cap ${entry.category.cap}); remove from LEGACY_LINE_CEILINGS`,
        );
        continue;
      }
      if (ceiling - entry.lines >= RATCHET_SLACK_LINES) {
        const suggested = Math.ceil((entry.lines + 15) / 10) * 10;
        issues.push(
          `${relPath}: now ${entry.lines} lines (ceiling ${ceiling} has >= ${RATCHET_SLACK_LINES} lines slack); tighten ceiling to ${suggested}`,
        );
      }
    }

    expect(issues, `Update LEGACY_LINE_CEILINGS:\n${issues.join("\n")}`).toEqual([]);
  });
});
