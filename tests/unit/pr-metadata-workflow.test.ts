import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  computePathLabels,
  computePrSizeLabel,
  computeTitleLabels,
  evaluatePrTitle,
  isBotUser,
  loadLabelCatalog,
  parseConventionalTitle,
  planPrMetadataUpdates,
} from "../../scripts/ci/pr-metadata.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");

describe("PR metadata automation", () => {
  it("validates conventional commit titles, reverts, and draft skips", () => {
    expect(parseConventionalTitle("feat(events): add waitlist CSV export")).toEqual({
      valid: true,
      type: "feat",
      scope: "events",
      breaking: false,
      description: "add waitlist CSV export",
    });
    expect(parseConventionalTitle("fix!: rotate session signing format")).toMatchObject({
      valid: true,
      type: "fix",
      breaking: true,
    });
    expect(parseConventionalTitle('Revert "feat: add lunch banner"')).toMatchObject({
      valid: true,
      type: "revert",
    });

    for (const bad of ["Update README", "yolo: ship it", "fix:   ", ""]) {
      expect(parseConventionalTitle(bad).valid).toBe(false);
    }

    expect(evaluatePrTitle({ title: "WIP lunch fix", draft: true })).toMatchObject({
      valid: true,
      skippedForDraft: true,
    });
    expect(evaluatePrTitle({ title: "WIP lunch fix", draft: false })).toMatchObject({
      valid: false,
      skippedForDraft: false,
    });
  });

  it("derives title, path, and size labels while excluding generated files", () => {
    expect(computeTitleLabels({ title: "feat(polls): add anonymous voting" })).toEqual([
      "enhancement",
    ]);
    expect(computeTitleLabels({ title: "fix(security): validate redirect host" })).toEqual([
      "bug",
      "security",
    ]);
    expect(computeTitleLabels({ title: "feat(api)!: remove v0", body: "" })).toEqual([
      "breaking",
      "enhancement",
    ]);
    expect(
      computeTitleLabels({ title: "feat: switch B2 layout", body: "BREAKING CHANGE: env rename" }),
    ).toEqual(["breaking", "enhancement"]);
    expect(
      computeTitleLabels({ title: "build(deps): bump hono", authorLogin: "dependabot[bot]" }),
    ).toEqual(["dependencies"]);

    expect(
      computePathLabels([
        { filename: "migrations/0012_add_event_tags.sql", additions: 12, deletions: 0 },
        { filename: "src/features/events/services/registration.ts", additions: 40, deletions: 10 },
        { filename: "src/features/agentaccess/services/oauth.ts", additions: 5, deletions: 2 },
        { filename: "src/routes/events/index.tsx", additions: 20, deletions: 5 },
        { filename: "messages/sv.json", additions: 4, deletions: 0 },
        { filename: "associations/schema.ts", additions: 8, deletions: 0 },
        { filename: "tests/unit/events.test.ts", additions: 50, deletions: 0 },
        { filename: ".github/workflows/release.yml", additions: 80, deletions: 0 },
        { filename: "docs/performance.md", additions: 10, deletions: 2 },
        { filename: "scripts/migrate-from-django/index.ts", additions: 6, deletions: 1 },
        { filename: "pnpm-lock.yaml", additions: 500, deletions: 200 },
      ]),
    ).toEqual([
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

    expect(
      computePrSizeLabel([
        { filename: "src/routes/index.tsx", additions: 4, deletions: 3 },
        { filename: "pnpm-lock.yaml", additions: 2000, deletions: 1500 },
        { filename: "src/routeTree.gen.ts", additions: 800, deletions: 100 },
      ]),
    ).toEqual({ label: "size/XS", changedLines: 7 });
    expect(computePrSizeLabel([{ filename: "a.ts", additions: 70, deletions: 0 }]).label).toBe(
      "size/S",
    );
    expect(computePrSizeLabel([{ filename: "a.ts", additions: 300, deletions: 0 }]).label).toBe(
      "size/M",
    );
    expect(computePrSizeLabel([{ filename: "a.ts", additions: 750, deletions: 0 }]).label).toBe(
      "size/L",
    );
    expect(computePrSizeLabel([{ filename: "a.ts", additions: 1200, deletions: 0 }]).label).toBe(
      "size/XL",
    );
  });

  it("plans label updates, stale size replacement, and non-bot author assignment", () => {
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

    expect(isBotUser({ login: "dependabot[bot]", type: "Bot" })).toBe(true);
    expect(
      planPrMetadataUpdates({
        pr: {
          number: 43,
          title: "build(deps): bump hono",
          user: { login: "dependabot[bot]", type: "Bot" },
        },
        files: [{ filename: "pnpm-lock.yaml", additions: 10, deletions: 10 }],
      }).assigneeToAdd,
    ).toBeNull();
    expect(
      planPrMetadataUpdates({
        pr: {
          number: 44,
          title: "docs: clarify setup",
          user: { login: "alice" },
          assignees: [{ login: "bob" }],
        },
        files: [{ filename: "README.md", additions: 4, deletions: 1 }],
      }).assigneeToAdd,
    ).toBeNull();
  });

  it("validates label catalog and keeps pr-metadata.yml safe under pull_request_target", () => {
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

    const workflow = fs.readFileSync(path.join(ROOT, ".github/workflows/pr-metadata.yml"), "utf8");
    expect(workflow).toContain("pull_request_target:");
    expect(workflow).not.toContain("github.event.pull_request.head");
    expect(workflow).not.toContain("\u2014");

    const usesMatches = [...workflow.matchAll(/uses:\s*([^\s#]+)/g)].flatMap((m) =>
      m[1] ? [m[1]] : [],
    );
    expect(usesMatches.length).toBeGreaterThan(0);
    for (const ref of usesMatches) {
      if (ref.startsWith("./")) continue;
      expect(ref, `Action must be pinned to a 40-char SHA: ${ref}`).toMatch(/^[^@]+@[0-9a-f]{40}$/);
    }
  });
});
