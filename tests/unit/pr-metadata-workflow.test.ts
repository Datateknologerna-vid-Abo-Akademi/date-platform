import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  computePathLabels,
  computePrSizeLabel,
  computeTitleLabels,
  evaluatePrTitle,
  formatPrMetadataSummary,
  isBotUser,
  isGeneratedOrIgnoredForSize,
  loadLabelCatalog,
  parseConventionalTitle,
  planPrMetadataUpdates,
} from "../../scripts/ci/pr-metadata.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");

describe("PR metadata automation", () => {
  describe("parseConventionalTitle", () => {
    it("parses valid conventional commit titles with optional scope and breaking marker", () => {
      expect(parseConventionalTitle("feat(events): add waitlist CSV export")).toEqual({
        valid: true,
        type: "feat",
        scope: "events",
        breaking: false,
        description: "add waitlist CSV export",
      });

      expect(parseConventionalTitle("fix!: rotate session signing format")).toEqual({
        valid: true,
        type: "fix",
        scope: null,
        breaking: true,
        description: "rotate session signing format",
      });

      expect(parseConventionalTitle('Revert "feat: add lunch banner"')).toEqual({
        valid: true,
        type: "revert",
        scope: null,
        breaking: false,
        description: "feat: add lunch banner",
      });
    });

    it("rejects non-conventional or unknown type titles", () => {
      expect(parseConventionalTitle("Update README").valid).toBe(false);
      expect(parseConventionalTitle("yolo: ship it").valid).toBe(false);
      expect(parseConventionalTitle("fix:   ").valid).toBe(false);
      expect(parseConventionalTitle("").valid).toBe(false);
    });
  });

  describe("computeTitleLabels", () => {
    it("maps conventional commit types and scopes to catalog labels", () => {
      expect(computeTitleLabels({ title: "feat(polls): add anonymous voting" })).toEqual([
        "enhancement",
      ]);
      expect(computeTitleLabels({ title: "fix(security): validate redirect host" })).toEqual([
        "bug",
        "security",
      ]);
      expect(computeTitleLabels({ title: "build(deps-dev): bump vitest to 5.1.3" })).toEqual([
        "dependencies",
      ]);
      expect(computeTitleLabels({ title: "refactor: split events service" })).toEqual(["refactor"]);
      expect(computeTitleLabels({ title: "perf(db): batch attendee inserts" })).toEqual([
        "performance",
      ]);
      expect(computeTitleLabels({ title: "docs: update cutover runbook" })).toEqual([
        "documentation",
      ]);
      expect(computeTitleLabels({ title: "ci: add release workflow" })).toEqual(["ci"]);
      expect(computeTitleLabels({ title: "test(e2e): verify login layout" })).toEqual(["tests"]);
      expect(computeTitleLabels({ title: "chore: clean up unused helper" })).toEqual(["chore"]);
    });

    it("detects breaking changes from ! suffix or PR body footer and bot authors", () => {
      expect(
        computeTitleLabels({
          title: "feat(api)!: remove legacy v0 endpoint",
          body: "",
        }),
      ).toEqual(["breaking", "enhancement"]);

      expect(
        computeTitleLabels({
          title: "feat: switch B2 key layout",
          body: "Details\n\nBREAKING CHANGE: requires env var rename",
        }),
      ).toEqual(["breaking", "enhancement"]);

      expect(
        computeTitleLabels({
          title: "build(deps): bump hono",
          authorLogin: "dependabot[bot]",
        }),
      ).toEqual(["dependencies"]);
    });
  });

  describe("computePathLabels", () => {
    it("detects area and risk labels matching the date-platform repository layout", () => {
      const labels = computePathLabels([
        { filename: "migrations/0012_add_event_tags.sql", additions: 12, deletions: 0 },
        { filename: "src/features/events/services/registration.ts", additions: 40, deletions: 10 },
        { filename: "src/features/agentaccess/services/oauth.ts", additions: 5, deletions: 2 },
        { filename: "src/routes/events/index.tsx", additions: 20, deletions: 5 },
        { filename: "messages/sv.json", additions: 4, deletions: 0 },
        { filename: "associations/schema.ts", additions: 8, deletions: 0 },
        { filename: "tests/unit/events.test.ts", additions: 50, deletions: 0 },
        { filename: ".github/workflows/release.yml", additions: 80, deletions: 0 },
        { filename: "docs/specs/events.md", additions: 10, deletions: 2 },
        { filename: "scripts/migrate-from-django/index.ts", additions: 6, deletions: 1 },
        { filename: "pnpm-lock.yaml", additions: 500, deletions: 200 },
      ]);

      expect(labels).toEqual([
        "associations",
        "backend",
        "ci",
        "data-migration",
        "database",
        "dependencies",
        "documentation",
        "frontend",
        "i18n",
        "migration",
        "security",
        "tests",
      ]);
    });
  });

  describe("computePrSizeLabel", () => {
    it("excludes generated and lock files when calculating diff size buckets", () => {
      expect(isGeneratedOrIgnoredForSize("pnpm-lock.yaml")).toBe(true);
      expect(isGeneratedOrIgnoredForSize("src/routeTree.gen.ts")).toBe(true);
      expect(isGeneratedOrIgnoredForSize("src/paraglide/messages/sv.js")).toBe(true);
      expect(isGeneratedOrIgnoredForSize("src/routes/index.tsx")).toBe(false);

      const xs = computePrSizeLabel([
        { filename: "src/routes/index.tsx", additions: 4, deletions: 3 },
        { filename: "pnpm-lock.yaml", additions: 2000, deletions: 1500 },
        { filename: "src/routeTree.gen.ts", additions: 800, deletions: 100 },
      ]);
      expect(xs).toEqual({
        label: "size/XS",
        changedLines: 7,
        ignoredFiles: ["pnpm-lock.yaml", "src/routeTree.gen.ts"],
      });

      expect(computePrSizeLabel([{ filename: "a.ts", additions: 50, deletions: 20 }]).label).toBe(
        "size/S",
      );
      expect(computePrSizeLabel([{ filename: "a.ts", additions: 200, deletions: 100 }]).label).toBe(
        "size/M",
      );
      expect(computePrSizeLabel([{ filename: "a.ts", additions: 500, deletions: 250 }]).label).toBe(
        "size/L",
      );
      expect(computePrSizeLabel([{ filename: "a.ts", additions: 900, deletions: 300 }]).label).toBe(
        "size/XL",
      );
    });
  });

  describe("planPrMetadataUpdates", () => {
    it("assigns the PR author when unassigned, replaces stale size labels, and keeps manual labels", () => {
      const plan = planPrMetadataUpdates({
        pr: {
          number: 42,
          title: "fix(auth): enforce strict session expiry",
          body: "",
          draft: false,
          user: { login: "alice", type: "User" },
          assignees: [],
          labels: [{ name: "size/XL" }, { name: "ignore-for-release" }, { name: "bug" }],
        },
        files: [
          { filename: "src/platform/auth/session.ts", additions: 20, deletions: 10 },
          { filename: "migrations/0009_session_ttl.sql", additions: 5, deletions: 0 },
        ],
      });

      expect(plan.assigneeToAdd).toBe("alice");
      expect(plan.labelsToRemove).toEqual(["size/XL"]);
      expect(plan.labelsToAdd).toEqual(["backend", "database", "migration", "security", "size/S"]);
      expect(plan.titleCheck.valid).toBe(true);
      expect(plan.reviewHighlights.length).toBe(2);

      const summary = formatPrMetadataSummary({
        pr: { number: 42, title: "fix(auth): enforce strict session expiry" },
        plan,
        applied: {
          addedLabels: plan.labelsToAdd,
          removedLabels: plan.labelsToRemove,
          assignedUser: "alice",
          assigneeNote: null,
        },
      });
      expect(summary).toContain("PR #42 Metadata");
      expect(summary).toContain("@alice");
      expect(summary).toContain("`size/S`");
    });

    it("skips bot assignment and preserves existing manual assignees", () => {
      expect(isBotUser({ login: "dependabot[bot]", type: "Bot" })).toBe(true);
      expect(isBotUser({ login: "alice", type: "User" })).toBe(false);

      const botPlan = planPrMetadataUpdates({
        pr: {
          number: 43,
          title: "build(deps): bump hono",
          user: { login: "dependabot[bot]", type: "Bot" },
          assignees: [],
          labels: [],
        },
        files: [{ filename: "pnpm-lock.yaml", additions: 10, deletions: 10 }],
      });
      expect(botPlan.assigneeToAdd).toBeNull();

      const assignedPlan = planPrMetadataUpdates({
        pr: {
          number: 44,
          title: "docs: clarify setup",
          user: { login: "alice", type: "User" },
          assignees: [{ login: "bob" }],
          labels: [],
        },
        files: [{ filename: "README.md", additions: 4, deletions: 1 }],
      });
      expect(assignedPlan.assigneeToAdd).toBeNull();
    });

    it("allows draft PRs with work-in-progress titles while failing ready PRs", () => {
      expect(evaluatePrTitle({ title: "WIP lunch fix", draft: true })).toMatchObject({
        valid: true,
        skippedForDraft: true,
      });
      expect(evaluatePrTitle({ title: "WIP lunch fix", draft: false })).toMatchObject({
        valid: false,
        skippedForDraft: false,
      });
    });
  });

  describe("label catalog and workflow safety invariants", () => {
    it("has valid label definitions for every managed label", () => {
      const catalog = loadLabelCatalog();
      const seen = new Set<string>();
      for (const item of catalog) {
        expect(item.name.trim().length).toBeGreaterThan(0);
        expect(seen.has(item.name.toLowerCase())).toBe(false);
        seen.add(item.name.toLowerCase());
        expect(item.color).toMatch(/^[0-9a-f]{6}$/i);
        expect(item.description.trim().length).toBeGreaterThan(0);
        expect(item.description).not.toContain("\u2014");
      }

      for (const expected of [
        "enhancement",
        "bug",
        "breaking",
        "security",
        "performance",
        "reliability",
        "ui/ux",
        "parity",
        "documentation",
        "dependencies",
        "refactor",
        "chore",
        "ci",
        "devx",
        "tests",
        "ignore-for-release",
        "frontend",
        "backend",
        "database",
        "migration",
        "associations",
        "i18n",
        "data-migration",
        "prio:critical",
        "prio:high",
        "prio:medium",
        "prio:low",
        "triage",
        "blocked",
        "needs-testing",
        "needs-info",
        "help wanted",
        "good first issue",
        "question",
        "duplicate",
        "invalid",
        "wontfix",
        "size/XS",
        "size/S",
        "size/M",
        "size/L",
        "size/XL",
      ]) {
        expect(seen.has(expected.toLowerCase()), `Missing label in catalog: ${expected}`).toBe(
          true,
        );
      }
    });

    it("keeps pr-metadata.yml safe under pull_request_target with SHA-pinned actions", () => {
      const workflow = fs.readFileSync(
        path.join(ROOT, ".github/workflows/pr-metadata.yml"),
        "utf8",
      );
      expect(workflow).toContain("pull_request_target:");
      expect(workflow).not.toContain("github.event.pull_request.head");
      expect(workflow).not.toContain("\u2014");

      const usesMatches = [...workflow.matchAll(/uses:\s*([^\s#]+)/g)].flatMap((m) =>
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
