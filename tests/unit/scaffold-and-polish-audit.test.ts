import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { extractAdminUiStaticProps, runPolishAudit } from "../../scripts/audit-i18n";
import { buildFeatureTemplates, parseScaffoldArgs } from "../../scripts/scaffold-feature";

const ROOT = path.resolve(import.meta.dirname, "../..");
const BIOME_BIN = path.join(ROOT, "node_modules/.bin/biome");
const BIOME_CONFIG = fs.readFileSync(path.join(ROOT, "biome.json"), "utf8");

describe("feature scaffolding and polish audit", () => {
  it("parses scaffold CLI arguments and builds a minimal passing vertical slice", () => {
    const options = parseScaffoldArgs([
      "--name",
      "lost-and-found",
      "--title",
      "Lost and found",
      "--group",
      "Community",
      "--public",
      "--dry-run",
    ]);
    expect(options.name).toBe("lost-and-found");
    expect(options.title).toBe("Lost and found");
    expect(options.group).toBe("Community");
    expect(options.includePublic).toBe(true);
    expect(options.dryRun).toBe(true);

    const { files, wiringChecklist } = buildFeatureTemplates(options);
    expect([...files.keys()].sort()).toEqual([
      "src/features/lost-and-found/feature.ts",
      "src/features/lost-and-found/schema.ts",
      "src/features/lost-and-found/server-fns.ts",
      "src/features/lost-and-found/service.ts",
      "src/routes/admin/lost-and-found.$itemId.tsx",
      "src/routes/admin/lost-and-found.index.tsx",
      "src/routes/admin/lost-and-found.new.tsx",
      "src/routes/lost-and-found.tsx",
    ]);

    const manifest = files.get("src/features/lost-and-found/feature.ts") ?? "";
    expect(manifest).toContain("defineFeature(");
    expect(manifest).toContain('key: "lostAndFound"');
    expect(manifest).toContain('publicRoutes: ["/lost-and-found"]');
    expect(manifest).toContain('label: "Lost and found"');

    const serverFns = files.get("src/features/lost-and-found/server-fns.ts") ?? "";
    expect(serverFns).toContain("adminHandler(");
    expect(serverFns).toContain('"lost_and_found.item.view"');

    const listRoute = files.get("src/routes/admin/lost-and-found.index.tsx") ?? "";
    expect(listRoute).toContain('className="admin-primary-button"');
    expect(listRoute).not.toContain("asChild");

    const detailRoute = files.get("src/routes/admin/lost-and-found.$itemId.tsx") ?? "";
    expect(detailRoute).toContain("remountDeps: ({ params }) => params");
    expect(detailRoute).toContain("invalidate: true");
    expect(detailRoute).toContain("successMessage:");
    expect(detailRoute).not.toContain("successNotice");
    expect(detailRoute).toContain("<AdminNotice tone={notice.tone}>{notice.message}</AdminNotice>");
    expect(detailRoute).toContain("<AdminDangerZone");
    expect(detailRoute).toContain("action={");

    expect(wiringChecklist).toContain("associations/schema.ts");
    expect(wiringChecklist).toContain("src/features/registry.ts");
    expect(wiringChecklist).toContain("src/platform/database/schema.ts");
    expect(wiringChecklist).toContain("src/routeTree.gen.ts");
  });

  it("avoids redundant table names for plural slugs, escapes special titles, and rejects invalid inputs", () => {
    const { files } = buildFeatureTemplates({
      name: "widgets",
      title: 'Board "Widgets"',
      group: "Workspace",
    });
    expect(files.has("src/routes/widgets.tsx")).toBe(false);
    expect(files.get("src/features/widgets/schema.ts")).toContain('"widgets"');
    expect(files.get("src/features/widgets/schema.ts")).not.toContain('"widgets_widgets"');
    expect(files.get("src/features/widgets/feature.ts")).toContain('label: "Board \\"Widgets\\""');

    expect(() => buildFeatureTemplates({ name: "Bad_Slug" })).toThrow(/Invalid feature name/);
    expect(() => buildFeatureTemplates({ name: "widgets", group: "Unknown" })).toThrow(
      /Invalid admin nav group/,
    );
  });

  it("emits Biome-clean TypeScript and TSX files out of the box", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "date-scaffold-biome-"));
    try {
      for (const opts of [
        { name: "widgets", group: "Community", includePublic: true },
        {
          name: "lost-and-found",
          title: "Lost and found",
          group: "Workspace",
          includePublic: true,
        },
      ]) {
        const dir = path.join(tmpRoot, opts.name);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, "biome.json"), BIOME_CONFIG, "utf8");
        const { files } = buildFeatureTemplates(opts);
        for (const [relPath, content] of files) {
          const target = path.join(dir, relPath);
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.writeFileSync(target, content, "utf8");
        }
        execFileSync(BIOME_BIN, ["check", "--error-on-warnings", "src"], {
          cwd: dir,
          stdio: "pipe",
        });
      }
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("extracts static Admin UI props and reports untranslated phrases without blocking opt-in features", () => {
    const sample = `
      <AdminPageHeader title="Sample title" description="Sample desc" />
      <AdminPageHeader title="Dynamic record" literalTitle />
      <AdminSection title="Details" />
    `;
    expect(extractAdminUiStaticProps(sample)).toEqual(["Sample title", "Sample desc", "Details"]);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "date-polish-audit-"));
    try {
      fs.writeFileSync(
        path.join(tmpDir, "Sample.tsx"),
        `
          import { translateAdminPhrase } from "@/features/admin/copy";
          export function Sample() {
            const ok = translateAdminPhrase("Status");
            const missing = translateAdminPhrase("Totally untranslated phrase");
            return (
              <AdminPageHeader
                title="Status"
                description="Another untranslated description"
              />
            );
          }
        `,
      );
      const report = runPolishAudit(tmpDir);
      expect(report.missingAdminPhrases).toEqual([
        "Another untranslated description",
        "Totally untranslated phrase",
      ]);
      expect(Array.isArray(report.missingAdminHelpApps)).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
