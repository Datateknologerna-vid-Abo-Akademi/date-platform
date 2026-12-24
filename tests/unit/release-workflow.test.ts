import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  analyzeMigrations,
  compareSemver,
  computeNextVersion,
  findLatestTags,
  formatMigrationNotice,
  inferSemverBump,
  parseSemverTag,
} from "../../scripts/ci/release.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");

describe("Release workflow planner", () => {
  it("parses, compares, and resolves latest stable and prerelease SemVer tags", () => {
    expect(parseSemverTag("v3.2.1")).toEqual({
      raw: "v3.2.1",
      major: 3,
      minor: 2,
      patch: 1,
      prerelease: null,
      prereleaseId: null,
      prereleaseNum: null,
    });
    expect(parseSemverTag("v1.2.0-rc.4")).toEqual({
      raw: "v1.2.0-rc.4",
      major: 1,
      minor: 2,
      patch: 0,
      prerelease: "rc.4",
      prereleaseId: "rc",
      prereleaseNum: 4,
    });
    expect(parseSemverTag("1.0.0")).toBeNull();
    expect(parseSemverTag("v01.0.0")).toBeNull();

    expect(compareSemver("v1.0.0", "v1.0.0-rc.1")).toBeGreaterThan(0);
    expect(compareSemver("v1.0.0-rc.10", "v1.0.0-rc.2")).toBeGreaterThan(0);
    expect(compareSemver("v1.0.0-rc.1", "v1.0.0-beta.9")).toBeGreaterThan(0);

    expect(
      findLatestTags(["qa", "v1.0.0", "v1.2.0-rc.1", "v1.1.0", "v1.2.0-rc.2", "backup-2026"]),
    ).toEqual({
      latestStable: "v1.1.0",
      latestAny: "v1.2.0-rc.2",
    });
    expect(findLatestTags(["qa", "dev"])).toEqual({ latestStable: null, latestAny: null });
  });

  it("infers patch, minor, and major bumps and computes next stable/prerelease/custom versions", () => {
    expect(inferSemverBump([{ sha: "a", subject: "fix: lunch cache" }])).toBe("patch");
    expect(inferSemverBump([{ sha: "a", subject: "feat(events): waitlist export" }])).toBe("minor");
    expect(
      inferSemverBump([{ sha: "a", subject: "chore: add widget", labels: ["enhancement"] }]),
    ).toBe("minor");
    expect(inferSemverBump([{ sha: "a", subject: "feat!: new session cookie" }])).toBe("major");
    expect(
      inferSemverBump([
        { sha: "a", subject: "refactor: schema", body: "BREAKING CHANGE: drop old column" },
      ]),
    ).toBe("major");
    expect(
      inferSemverBump([
        { sha: "a", subject: "feat!: internal tool", labels: ["ignore-for-release"] },
        { sha: "b", subject: "fix: typo" },
      ]),
    ).toBe("patch");

    expect(
      computeNextVersion({
        latestStable: null,
        latestAny: null,
        bump: "auto",
        inferredBump: "minor",
      }),
    ).toEqual({ nextTag: "v1.0.0", effectiveBump: "minor", isPrerelease: false, baseTag: "none" });

    expect(
      computeNextVersion({
        latestStable: "v1.2.3",
        latestAny: "v1.2.3",
        bump: "auto",
        inferredBump: "minor",
      }),
    ).toEqual({
      nextTag: "v1.3.0",
      effectiveBump: "minor",
      isPrerelease: false,
      baseTag: "v1.2.3",
    });

    expect(
      computeNextVersion({
        latestStable: "v1.2.3",
        latestAny: "v1.2.3",
        bump: "prerelease",
        prereleaseId: "rc",
        inferredBump: "patch",
      }),
    ).toEqual({
      nextTag: "v1.2.4-rc.1",
      effectiveBump: "prerelease",
      isPrerelease: true,
      baseTag: "v1.2.3",
    });

    expect(
      computeNextVersion({
        latestStable: "v1.2.3",
        latestAny: "v1.2.4-rc.1",
        bump: "prerelease",
        prereleaseId: "rc",
        inferredBump: "patch",
      }),
    ).toEqual({
      nextTag: "v1.2.4-rc.2",
      effectiveBump: "prerelease",
      isPrerelease: true,
      baseTag: "v1.2.4-rc.1",
    });

    expect(
      computeNextVersion({
        latestStable: "v1.2.3",
        latestAny: "v1.2.4-rc.2",
        bump: "prerelease",
        prereleaseId: "rc",
        inferredBump: "minor",
      }),
    ).toEqual({
      nextTag: "v1.3.0-rc.1",
      effectiveBump: "prerelease",
      isPrerelease: true,
      baseTag: "v1.2.4-rc.2",
    });

    expect(
      computeNextVersion({
        latestStable: "v1.2.3",
        latestAny: "v1.3.0-rc.1",
        bump: "minor",
        inferredBump: "minor",
      }),
    ).toEqual({
      nextTag: "v1.3.0",
      effectiveBump: "minor",
      isPrerelease: false,
      baseTag: "v1.2.3",
    });

    expect(
      computeNextVersion({
        latestStable: null,
        latestAny: null,
        bump: "auto",
        customVersion: "v3.0.0",
      }),
    ).toEqual({ nextTag: "v3.0.0", effectiveBump: "custom", isPrerelease: false, baseTag: "none" });

    expect(() =>
      computeNextVersion({
        latestStable: null,
        latestAny: null,
        bump: "auto",
        customVersion: "bad",
      }),
    ).toThrow(/Invalid custom version/);
  });

  it("analyzes SQL migrations, ignores comments, flags destructive/modified DDL, and formats notice", () => {
    const additive = analyzeMigrations([
      {
        status: "A",
        filename: "migrations/0010_add_index.sql",
        content:
          "-- Do not DROP TABLE old_events\n/* DROP COLUMN */\nCREATE INDEX idx_e ON events(slug);",
      },
    ]);
    expect(additive.hasMigrations).toBe(true);
    expect(additive.hasDestructive).toBe(false);
    expect(additive.warnings).toEqual([]);
    expect(formatMigrationNotice(additive)).toContain("`[A] migrations/0010_add_index.sql`");
    expect(formatMigrationNotice(additive)).not.toContain("[!WARNING]");

    const destructive = analyzeMigrations([
      {
        status: "A",
        filename: "migrations/0011_cleanup.sql",
        content: "ALTER TABLE legacy_sessions DROP COLUMN old_token;\nDROP TABLE temp_cache;",
      },
      { status: "M", filename: "migrations/0001_initial.sql", content: "SELECT 1;" },
    ]);
    expect(destructive.hasDestructive).toBe(true);
    expect(destructive.warnings).toContain("migrations/0011_cleanup.sql: contains DROP COLUMN");
    expect(destructive.warnings).toContain("migrations/0011_cleanup.sql: contains DROP TABLE");
    expect(destructive.warnings).toContain(
      "migrations/0001_initial.sql: existing migration file modified",
    );
    expect(formatMigrationNotice(destructive)).toContain("[!WARNING]");
    expect(formatMigrationNotice(analyzeMigrations([]))).toBe("");
  });

  it("wires native --generate-notes, SHA-pinned actions, and notify-infra.yml in release.yml", () => {
    const releaseYml = fs.readFileSync(path.join(ROOT, ".github/workflows/release.yml"), "utf8");
    const notifyYml = fs.readFileSync(
      path.join(ROOT, ".github/workflows/notify-infra.yml"),
      "utf8",
    );
    const releaseNotesConfig = fs.readFileSync(path.join(ROOT, ".github/release.yml"), "utf8");

    expect(releaseYml).toContain("concurrency:");
    expect(releaseYml).toContain("--generate-notes");
    expect(releaseYml).toContain("--notes-start-tag");
    expect(releaseYml).toContain("uses: ./.github/workflows/notify-infra.yml");
    expect(releaseYml).toContain("secrets: inherit");
    expect(releaseYml).not.toContain("\u2014");

    expect(notifyYml).toContain("workflow_call:");
    expect(notifyYml).toContain("resolveCommitSha");
    expect(releaseNotesConfig).toContain("ignore-for-release");

    const usesMatches = [...releaseYml.matchAll(/uses:\s*([^\s#]+)/g)].flatMap((m) =>
      m[1] ? [m[1]] : [],
    );
    expect(usesMatches.length).toBeGreaterThan(0);
    for (const ref of usesMatches) {
      if (ref.startsWith("./")) continue;
      expect(ref, `Action must be pinned to a 40-char SHA: ${ref}`).toMatch(/^[^@]+@[0-9a-f]{40}$/);
    }
  });
});
