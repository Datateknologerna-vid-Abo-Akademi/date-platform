import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../..");
const SRC_DIR = path.join(ROOT, "src");

/**
 * Programmatic file-length budgets matching `.agents/skills/date-platform-modularity/SKILL.md`.
 *
 * New and currently compliant files must stay within their category cap.
 * Grandfathered oversized files have a per-file ceiling in `LEGACY_LINE_CEILINGS`
 * that can only ratchet downward (removed once at or below the category cap, or
 * tightened whenever a refactor trims >= 50 lines below the recorded ceiling).
 */
interface SizeCategory {
  readonly name: string;
  readonly cap: number;
  readonly matches: (relPath: string) => boolean;
}

const SIZE_CATEGORIES: readonly SizeCategory[] = [
  {
    name: "route",
    cap: 450,
    matches: (p) => p.startsWith("src/routes/") && p.endsWith(".tsx"),
  },
  {
    name: "ui-component",
    cap: 400,
    matches: (p) =>
      (p.startsWith("src/components/") || p.startsWith("src/features/")) && p.endsWith(".tsx"),
  },
  {
    name: "service",
    cap: 500,
    matches: (p) => /^src\/features\/[^/]+\/(?:service\.ts|services\/.+\.ts)$/.test(p),
  },
  {
    name: "feature-module",
    cap: 600,
    matches: (p) =>
      p.startsWith("src/features/") &&
      p.endsWith(".ts") &&
      !/^src\/features\/[^/]+\/(?:service\.ts|services\/.+\.ts)$/.test(p),
  },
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

// Grandfathered ceilings for existing oversized files (current lines + ~15-25 line bugfix buffer).
// Do not add new entries here; split new or growing files along feature boundaries instead.
const LEGACY_LINE_CEILINGS: Record<string, number> = {
  "src/components/admin/admin-ui.tsx": 550,
  "src/components/admin/help/AdminHelpOverlay.tsx": 530,
  "src/components/events/SeasonalEventShell.tsx": 750,
  "src/components/home/AssociationHomepage.tsx": 470,
  "src/components/home/KkAprilFoolsPage.tsx": 520,
  "src/features/agentaccess/policy/mcp-tool-catalog.ts": 660,
  "src/features/agentaccess/services/admin.ts": 550,
  "src/features/agentaccess/services/oauth.ts": 660,
  "src/features/alumni/sync.ts": 680,
  "src/features/archive/ArchiveDocumentsPanel.tsx": 500,
  "src/features/archive/service.ts": 530,
  "src/features/attendance/services/administration.ts": 530,
  "src/features/attendance/services/reports.ts": 530,
  "src/features/booking/services/administration.ts": 610,
  "src/features/booking/services/reservations.ts": 570,
  "src/features/ctf/admin/CtfFlagsPanel.tsx": 490,
  "src/features/events/admin/EventEditSections.tsx": 440,
  "src/features/events/admin/RegistrationFieldsPanel.tsx": 610,
  "src/features/events/room.do.ts": 820,
  "src/features/events/server-fns.ts": 900,
  "src/features/events/services/administration.ts": 750,
  "src/features/events/services/attendees.ts": 910,
  "src/features/events/services/management.ts": 600,
  "src/features/events/services/publication.ts": 650,
  "src/features/events/services/registration.ts": 780,
  "src/features/exambank/service.ts": 650,
  "src/features/expenses/pdf.ts": 930,
  "src/features/expenses/services/claims.ts": 600,
  "src/features/functionaries/service.ts": 670,
  "src/features/gallery/GalleryPhotosPanel.tsx": 490,
  "src/features/members/server-fns.ts": 730,
  "src/features/pages/NavigationHeaderPreview.tsx": 860,
  "src/features/pages/admin/NavigationTreePanel.tsx": 530,
  "src/features/pages/services/news.ts": 610,
  "src/features/polls/PollFields.tsx": 440,
  "src/features/publications/PublicationIssuesPanel.tsx": 760,
  "src/features/publications/services/administration.ts": 650,
  "src/features/publications/services/public.ts": 530,
  "src/platform/auth/session.ts": 590,
  "src/platform/email/templates.ts": 690,
  "src/platform/permissions/services/groups.ts": 530,
  "src/platform/security/sanitize-html.ts": 660,
  "src/routes/admin/archive.$collectionId.tsx": 480,
  "src/routes/admin/booking.$roomId.tsx": 550,
  "src/routes/admin/events.$eventId.tsx": 490,
  "src/routes/admin/events.index.tsx": 660,
  "src/routes/admin/functionaries.assignments.index.tsx": 610,
  "src/routes/admin/index.tsx": 610,
  "src/routes/admin/navigation.$itemId.tsx": 500,
  "src/routes/admin/news.index.tsx": 590,
  "src/routes/admin/pages.$pageId.tsx": 600,
  "src/routes/admin/pages.index.tsx": 490,
  "src/routes/admin/polls.$questionId.tsx": 480,
  "src/routes/admin/publications.$collectionId.tsx": 560,
  "src/routes/admin/settings.groups.$groupId.tsx": 700,
  "src/routes/attendance/$slug/overview.tsx": 710,
  "src/routes/events/$slug/change/$token.tsx": 520,
  "src/routes/events/$slug/index.tsx": 1080,
  "src/routes/gallery/$slug.tsx": 820,
  "src/routes/members/security.tsx": 580,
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
      if (!category || relPath === "src/routeTree.gen.ts") return null;
      return { relPath, category, lines: countLines(absPath) };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  it("keeps every source file within its category budget or grandfathered ceiling", () => {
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
      `Split oversized files along domain boundaries (see .agents/skills/date-platform-modularity/SKILL.md):\n${violations.join("\n")}`,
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
