import { describe, expect, it } from "vitest";
import { extractAdminUiStaticProps, runPolishAudit } from "../../scripts/audit-i18n";
import { buildFeatureTemplates, parseScaffoldArgs } from "../../scripts/scaffold-feature";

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

    const detailRoute = files.get("src/routes/admin/lost-and-found.$itemId.tsx") ?? "";
    expect(detailRoute).toContain("remountDeps: ({ params }) => params");

    expect(wiringChecklist).toContain("associations/schema.ts");
    expect(wiringChecklist).toContain("src/features/registry.ts");
    expect(wiringChecklist).toContain("src/platform/database/schema.ts");
  });

  it("omits public route when --public is not set and rejects invalid slugs or groups", () => {
    const { files } = buildFeatureTemplates({ name: "widgets", group: "Workspace" });
    expect(files.has("src/routes/widgets.tsx")).toBe(false);
    expect(files.has("src/features/widgets/feature.ts")).toBe(true);

    expect(() => buildFeatureTemplates({ name: "Bad_Slug" })).toThrow(/Invalid feature name/);
    expect(() => buildFeatureTemplates({ name: "widgets", group: "Unknown" })).toThrow(
      /Invalid admin nav group/,
    );
  });

  it("extracts static Admin UI props and reports clean baseline polish coverage", () => {
    const sample = `
      <AdminPageHeader title="Sample title" description="Sample desc" />
      <AdminPageHeader title="Dynamic record" literalTitle />
      <AdminSection title="Details" />
    `;
    expect(extractAdminUiStaticProps(sample)).toEqual(["Sample title", "Sample desc", "Details"]);

    const report = runPolishAudit();
    expect(report.missingAdminPhrases).toEqual([]);
    expect(report.missingAdminHelpApps).toEqual([]);
  });
});
