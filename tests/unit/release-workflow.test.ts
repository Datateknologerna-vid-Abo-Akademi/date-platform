import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  analyzeMigrations,
  categorizeCommit,
  compareSemver,
  computeNextVersion,
  findLatestTags,
  inferSemverBump,
  parseSemverTag,
  renderReleaseNotes,
} from "../../scripts/ci/release.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");

describe("Release workflow planner and notes generator", () => {
  describe("SemVer parsing, ordering, and tag lookup", () => {
    it("parses stable and prerelease SemVer tags and rejects invalid formats", () => {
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
      expect(parseSemverTag("release-1")).toBeNull();
    });

    it("compares SemVer tags according to SemVer 2.0.0 precedence", () => {
      expect(compareSemver("v1.0.0", "v1.0.0-rc.1")).toBeGreaterThan(0);
      expect(compareSemver("v1.0.0-rc.10", "v1.0.0-rc.2")).toBeGreaterThan(0);
      expect(compareSemver("v1.0.0-rc.1", "v1.0.0-beta.9")).toBeGreaterThan(0);
      expect(compareSemver("v2.0.0", "v1.9.9")).toBeGreaterThan(0);
    });

    it("finds highest stable and overall release tags ignoring non-release tags", () => {
      expect(
        findLatestTags(["qa", "v1.0.0", "v1.2.0-rc.1", "v1.1.0", "v1.2.0-rc.2", "backup-2026"]),
      ).toEqual({
        latestStable: "v1.1.0",
        latestAny: "v1.2.0-rc.2",
      });

      expect(findLatestTags(["qa", "dev"])).toEqual({
        latestStable: null,
        latestAny: null,
      });
    });
  });

  describe("inferSemverBump and computeNextVersion", () => {
    it("infers patch, minor, and major from labels and conventional commits", () => {
      expect(inferSemverBump([{ sha: "a", subject: "fix: lunch cache" }])).toBe("patch");
      expect(inferSemverBump([{ sha: "a", subject: "feat(events): waitlist export" }])).toBe(
        "minor",
      );
      expect(
        inferSemverBump([{ sha: "a", subject: "chore: add widget", labels: ["enhancement"] }]),
      ).toBe("minor");
      expect(inferSemverBump([{ sha: "a", subject: "feat!: new session cookie" }])).toBe("major");
      expect(
        inferSemverBump([
          { sha: "a", subject: "refactor: schema", prBody: "BREAKING CHANGE: drop old column" },
        ]),
      ).toBe("major");
      expect(
        inferSemverBump([
          { sha: "a", subject: "feat!: internal tool", labels: ["ignore-for-release"] },
          { sha: "b", subject: "fix: typo" },
        ]),
      ).toBe("patch");
    });

    it("computes initial, stable, prerelease, promotion, and custom versions accurately", () => {
      expect(
        computeNextVersion({
          latestStable: null,
          latestAny: null,
          bump: "auto",
          inferredBump: "minor",
        }),
      ).toEqual({
        nextTag: "v1.0.0",
        effectiveBump: "minor",
        isPrerelease: false,
        baseTag: "none",
      });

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

      // Prerelease progression: first RC -> second RC -> bumped RC when minor lands -> promoted to stable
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

      // Promoting RC to stable compares against latestStable so notes include everything since v1.2.3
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

      // Explicit custom version override
      expect(
        computeNextVersion({
          latestStable: null,
          latestAny: null,
          bump: "auto",
          customVersion: "v3.0.0",
        }),
      ).toEqual({
        nextTag: "v3.0.0",
        effectiveBump: "custom",
        isPrerelease: false,
        baseTag: "none",
      });

      expect(() =>
        computeNextVersion({
          latestStable: null,
          latestAny: null,
          bump: "auto",
          customVersion: "not-a-version",
        }),
      ).toThrow(/Invalid custom version/);
    });
  });

  describe("analyzeMigrations", () => {
    it("allows additive migrations without destructive warnings and ignores SQL comments", () => {
      const result = analyzeMigrations([
        {
          status: "A",
          filename: "migrations/0010_add_index.sql",
          content: [
            "-- Do not DROP TABLE old_events yet",
            "/* DROP COLUMN is postponed */",
            "CREATE INDEX idx_events_slug ON events(slug);",
          ].join("\n"),
        },
      ]);

      expect(result.hasMigrations).toBe(true);
      expect(result.hasDestructive).toBe(false);
      expect(result.warnings).toEqual([]);
    });

    it("flags destructive DDL and modified or deleted migration files", () => {
      const result = analyzeMigrations([
        {
          status: "A",
          filename: "migrations/0011_cleanup.sql",
          content: "ALTER TABLE legacy_sessions DROP COLUMN old_token;\nDROP TABLE temp_cache;",
        },
        {
          status: "M",
          filename: "migrations/0001_initial.sql",
          content: "SELECT 1;",
        },
      ]);

      expect(result.hasMigrations).toBe(true);
      expect(result.hasDestructive).toBe(true);
      expect(result.warnings).toContain("migrations/0011_cleanup.sql: contains DROP COLUMN");
      expect(result.warnings).toContain("migrations/0011_cleanup.sql: contains DROP TABLE");
      expect(result.warnings).toContain(
        "migrations/0001_initial.sql: existing migration file modified",
      );
    });
  });

  describe("categorizeCommit and renderReleaseNotes", () => {
    it("categorizes by labels first, falls back to conventional commits, and renders structured notes", () => {
      const repo = "Datateknologerna-vid-Abo-Akademi/date-platform";

      expect(
        categorizeCommit({
          repo,
          commit: {
            sha: "abcdef123456",
            subject: "fix(lunch): restore lunch widget (#13)",
            prNumber: 13,
            author: "alice",
            labels: [],
          },
        }),
      ).toMatchObject({
        skip: false,
        section: "fixed",
        title: "fix(lunch): restore lunch widget",
        item: "* fix(lunch): restore lunch widget by @alice in https://github.com/Datateknologerna-vid-Abo-Akademi/date-platform/pull/13",
      });

      const notes = renderReleaseNotes({
        repo,
        lastTag: "v1.0.0",
        nextTag: "v1.1.0",
        commits: [
          {
            sha: "1111111",
            subject: "feat!: switch B2 prefix format (#20)",
            prNumber: 20,
            author: "alice",
            labels: ["breaking", "enhancement"],
          },
          {
            sha: "2222222",
            subject: "fix(auth): tighten cookie flags (#21)",
            prNumber: 21,
            author: "bob",
            labels: ["bug", "security"],
          },
          {
            sha: "3333333",
            subject: "feat(events): add QR check-in (#22)",
            prNumber: 22,
            author: "alice",
            labels: ["enhancement"],
          },
          {
            sha: "4444444",
            subject: "build(deps): bump hono (#23)",
            prNumber: 23,
            author: "dependabot[bot]",
            labels: ["dependencies"],
          },
          {
            sha: "5555555",
            subject: "chore: internal note (#24)",
            prNumber: 24,
            author: "alice",
            labels: ["ignore-for-release"],
          },
        ],
        migrations: analyzeMigrations([
          {
            status: "A",
            filename: "migrations/0012_qr_checkin.sql",
            content: "ALTER TABLE event_attendees ADD COLUMN checked_in_at integer;",
          },
        ]),
      });

      expect(notes).toContain("### Breaking Changes");
      expect(notes).toContain("### Security");
      expect(notes).toContain("### Added");
      expect(notes).toContain("### Dependencies");
      expect(notes).not.toContain("internal note");
      expect(notes).toContain("## Database Migrations");
      expect(notes).toContain("`[A] migrations/0012_qr_checkin.sql`");
      expect(notes).toContain("## Contributors\n\n@alice, @bob");
      expect(notes).not.toContain("@dependabot[bot],");
      expect(notes).toContain(
        `**Full Changelog**: https://github.com/${repo}/compare/v1.0.0...v1.1.0`,
      );
      expect(notes).not.toContain("\u2014");
    });
  });

  describe("workflow wiring and security invariants", () => {
    it("pins all actions in release.yml to 40-char SHAs and wires workflow_call to notify-infra.yml", () => {
      const releaseYml = fs.readFileSync(path.join(ROOT, ".github/workflows/release.yml"), "utf8");
      const notifyYml = fs.readFileSync(
        path.join(ROOT, ".github/workflows/notify-infra.yml"),
        "utf8",
      );
      const releaseNotesConfig = fs.readFileSync(path.join(ROOT, ".github/release.yml"), "utf8");

      expect(releaseYml).toContain("concurrency:");
      expect(releaseYml).toContain("uses: ./.github/workflows/notify-infra.yml");
      expect(releaseYml).toContain("secrets: inherit");
      expect(releaseYml).not.toContain("\u2014");

      expect(notifyYml).toContain("workflow_call:");
      expect(notifyYml).toContain("resolveCommitSha");
      expect(notifyYml).not.toContain("\u2014");

      expect(releaseNotesConfig).toContain("ignore-for-release");
      expect(releaseNotesConfig).not.toContain("\u2014");

      const usesMatches = [...releaseYml.matchAll(/uses:\s*([^\s#]+)/g)].flatMap((m) =>
        m[1] ? [m[1]] : [],
      );
      expect(usesMatches.length).toBeGreaterThan(0);
      for (const ref of usesMatches) {
        if (ref.startsWith("./")) continue;
        expect(ref, `Action must be pinned to a 40-char SHA: ${ref}`).toMatch(
          /^[^@]+@[0-9a-f]{40}$/,
        );
      }
    });
  });
});
