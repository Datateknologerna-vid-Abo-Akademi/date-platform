import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkAllRegisteredFeatures, checkFeatureWiring } from "../../scripts/check-feature";
import { scaffoldFeature } from "../../scripts/scaffold-feature";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "date-platform-check-feature-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("check:feature diagnostics", () => {
  it("passes for every registered admin app feature in the repository", () => {
    const reports = checkAllRegisteredFeatures();
    expect(reports.length).toBeGreaterThanOrEqual(15);
    const failed = reports.filter((r) => !r.ok);
    expect(
      failed.map((r) => ({
        flag: r.flagKey,
        failures: r.checks.filter((c) => c.status === "fail"),
      })),
    ).toEqual([]);
  });

  it("reports specific missing wiring steps with fix hints for a freshly scaffolded feature", () => {
    const root = makeTempDir();
    scaffoldFeature({
      name: "announcements",
      title: "Announcements",
      group: "Content",
      outDir: root,
      dryRun: false,
      force: false,
    });

    const report = checkFeatureWiring("announcements", root);
    expect(report.ok).toBe(false);

    const byId = new Map(report.checks.map((c) => [c.id, c]));
    expect(byId.get("feature-slice")?.status).toBe("pass");
    expect(byId.get("admin-routes")?.status).toBe("pass");
    expect(byId.get("feature-flag")?.status).toBe("fail");
    expect(byId.get("feature-registry")?.status).toBe("fail");
    expect(byId.get("db-schema-export")?.status).toBe("fail");
    expect(byId.get("permissions")?.status).toBe("fail");
    expect(byId.get("admin-nav-help")?.status).toBe("fail");

    for (const check of report.checks) {
      if (check.status === "fail") {
        expect(check.hint, `Missing hint for ${check.id}`).toBeTruthy();
      }
    }
  });
});
