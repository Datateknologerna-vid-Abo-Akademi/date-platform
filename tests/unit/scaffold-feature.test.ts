import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildFeatureTemplates,
  parseScaffoldArgs,
  scaffoldFeature,
} from "../../scripts/scaffold-feature";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "date-platform-scaffold-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("feature scaffolder", () => {
  it("parses CLI options cleanly", () => {
    const parsed = parseScaffoldArgs([
      "--",
      "--name",
      "press-releases",
      "--title",
      "Press releases",
      "--resource",
      "release",
      "--group",
      "Content",
      "--dry-run",
    ]);
    expect(parsed.name).toBe("press-releases");
    expect(parsed.title).toBe("Press releases");
    expect(parsed.resource).toBe("release");
    expect(parsed.group).toBe("Content");
    expect(parsed.dryRun).toBe(true);
  });

  it("rejects invalid slugs and nav groups", () => {
    expect(() => buildFeatureTemplates({ name: "BadName" })).toThrow(/Invalid feature name/);
    expect(() => buildFeatureTemplates({ name: "widgets", group: "Unknown" })).toThrow(
      /Invalid admin nav group/,
    );
  });

  it("generates an invariant-compliant starter slice without overwriting existing files", () => {
    const outDir = makeTempDir();
    const result = scaffoldFeature({
      name: "press-releases",
      title: "Press releases",
      resource: "release",
      group: "Content",
      outDir,
      dryRun: false,
      force: false,
    });

    expect(result.written).toEqual([
      "src/features/press-releases/schema.ts",
      "src/features/press-releases/validation.ts",
      "src/features/press-releases/service.ts",
      "src/features/press-releases/server-fns.ts",
      "src/features/press-releases/admin/PressReleasesFields.tsx",
      "src/routes/admin/press-releases.tsx",
      "src/routes/admin/press-releases.index.tsx",
      "src/routes/admin/press-releases.new.tsx",
      "src/routes/admin/press-releases.$itemId.tsx",
      "src/features/admin/lexicon/press-releases.ts",
      "tests/unit/press-releases-validation.test.ts",
    ]);

    for (const relPath of result.written) {
      const content = fs.readFileSync(path.join(outDir, relPath), "utf8");
      expect(content.includes("\u2014") || content.includes("\u2013"), relPath).toBe(false);
    }

    const detailRoute = fs.readFileSync(
      path.join(outDir, "src/routes/admin/press-releases.$itemId.tsx"),
      "utf8",
    );
    expect(detailRoute).toContain("remountDeps: ({ params }) => params");
    expect(detailRoute).toContain("useAdminFormAction");

    const newRoute = fs.readFileSync(
      path.join(outDir, "src/routes/admin/press-releases.new.tsx"),
      "utf8",
    );
    expect(newRoute).toContain("useAdminFormAction");

    const serverFns = fs.readFileSync(
      path.join(outDir, "src/features/press-releases/server-fns.ts"),
      "utf8",
    );
    expect(serverFns).toContain(
      'requirePermission(env, getRequestHeaders(), "press_releases.release.view")',
    );
    expect(serverFns).toContain(
      'requirePermission(env, getRequestHeaders(), "press_releases.release.add")',
    );
    expect(serverFns).toContain(
      'requirePermission(env, getRequestHeaders(), "press_releases.release.change")',
    );
    expect(serverFns).toContain(
      'requirePermission(env, getRequestHeaders(), "press_releases.release.delete")',
    );

    const lexicon = fs.readFileSync(
      path.join(outDir, "src/features/admin/lexicon/press-releases.ts"),
      "utf8",
    );
    expect(lexicon).toContain("defineAdminPhrases");
    expect(lexicon).toContain('"Press releases"');
    expect(lexicon).toContain('"No items yet"');

    expect(result.wiringChecklist).toContain("FEATURE_REGISTRY");
    expect(result.wiringChecklist).toContain("defineResourcePermissions");
    expect(result.wiringChecklist).toContain("check:feature press-releases");
    expect(result.wiringChecklist).toContain("pressReleases");

    // Refuses to overwrite without --force
    expect(() =>
      scaffoldFeature({
        name: "press-releases",
        title: "Press releases",
        resource: "release",
        group: "Content",
        outDir,
        dryRun: false,
        force: false,
      }),
    ).toThrow(/Refusing to overwrite/);
  });

  it("supports dry-run without writing files", () => {
    const outDir = makeTempDir();
    const result = scaffoldFeature({
      name: "widgets",
      outDir,
      dryRun: true,
      force: false,
    });
    expect(result.written.length).toBe(11);
    expect(fs.readdirSync(outDir)).toEqual([]);
  });
});
