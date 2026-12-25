import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../..");

interface E2eLocalModule {
  ExitCodeError: new (exitCode: number, message?: string) => Error & { exitCode: number };
  resolvePublicSpecs: (rootDir?: string) => string[];
  runLocalE2e: (
    argv: string[],
    options?: {
      rootDir?: string;
      env?: Record<string, string | undefined>;
      execStep?: (
        command: string,
        args: string[],
        extraEnv?: Record<string, string | undefined>,
      ) => void;
    },
  ) => number;
}

async function loadE2eLocalModule(): Promise<E2eLocalModule> {
  const modUrl = pathToFileURL(path.join(ROOT, "scripts/e2e-local.mjs")).href;
  return (await import(modUrl)) as E2eLocalModule;
}

describe("local E2E runner (scripts/e2e-local.mjs)", () => {
  it("cleans up generated .dev.vars and preserves exit code when build fails", async () => {
    const { ExitCodeError, runLocalE2e } = await loadE2eLocalModule();
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "date-platform-e2e-runner-test-"));
    try {
      let devVarsExistedDuringBuild = false;
      const exitCode = runLocalE2e(["--suite", "admin-smoke"], {
        rootDir: tempRoot,
        execStep: (command, args) => {
          if (command === "pnpm" && args[0] === "build") {
            devVarsExistedDuringBuild = fs.existsSync(path.join(tempRoot, ".dev.vars"));
            throw new ExitCodeError(2, "simulated build failure");
          }
        },
      });

      expect(devVarsExistedDuringBuild).toBe(true);
      expect(exitCode).toBe(2);
      expect(fs.existsSync(path.join(tempRoot, ".dev.vars"))).toBe(false);
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it("isolates D1 state in a temporary persist dir, cleans it up after failure, and preserves existing .dev.vars", async () => {
    const { ExitCodeError, runLocalE2e } = await loadE2eLocalModule();
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "date-platform-e2e-runner-test-"));
    const devVarsPath = path.join(tempRoot, ".dev.vars");
    fs.writeFileSync(devVarsPath, "BETTER_AUTH_SECRET=existing-dev-secret\n", "utf8");
    const observedPersistDirs = new Set<string>();

    try {
      const exitCode = runLocalE2e(["--suite", "admin-smoke", "--skip-build"], {
        rootDir: tempRoot,
        execStep: (command, args, extraEnv) => {
          const persistFlagIdx = args.indexOf("--persist-to");
          const persistArg = persistFlagIdx !== -1 ? args[persistFlagIdx + 1] : undefined;
          if (persistArg) {
            observedPersistDirs.add(persistArg);
          }
          if (extraEnv?.CLOUDFLARE_PERSIST_STATE) {
            observedPersistDirs.add(extraEnv.CLOUDFLARE_PERSIST_STATE);
          }
          if (command === "pnpm" && args.includes("playwright")) {
            throw new ExitCodeError(3, "simulated test failure");
          }
        },
      });

      expect(exitCode).toBe(3);
      expect(observedPersistDirs.size).toBe(1);
      const [persistDir] = Array.from(observedPersistDirs);
      expect(persistDir).not.toContain(path.join(tempRoot, ".cloudflare/state"));
      expect(fs.existsSync(persistDir ?? "")).toBe(false);
      expect(fs.readFileSync(devVarsPath, "utf8")).toBe("BETTER_AUTH_SECRET=existing-dev-secret\n");
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it("includes a11y-smoke.spec.ts in public specs when present", async () => {
    const { resolvePublicSpecs } = await loadE2eLocalModule();
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "date-platform-e2e-specs-test-"));
    try {
      const e2eDir = path.join(tempRoot, "tests/e2e");
      fs.mkdirSync(e2eDir, { recursive: true });
      fs.writeFileSync(path.join(e2eDir, "smoke.spec.ts"), "", "utf8");
      fs.writeFileSync(path.join(e2eDir, "a11y-smoke.spec.ts"), "", "utf8");
      fs.writeFileSync(path.join(e2eDir, "mobile-smoke.spec.ts"), "", "utf8");

      expect(resolvePublicSpecs(tempRoot)).toEqual([
        "tests/e2e/smoke.spec.ts",
        "tests/e2e/a11y-smoke.spec.ts",
        "tests/e2e/mobile-smoke.spec.ts",
      ]);
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it("wires CI admin smoke triggers for auth, permissions, feature admin panels, and admin specs", () => {
    const ciYaml = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
    expect(ciYaml).toContain("'src/features/*/admin'");
    expect(ciYaml).toContain("'tests/e2e/admin-*.spec.ts'");
    expect(ciYaml).toContain(
      "if: steps.browser.outputs.suite || steps.browser.outputs.admin_smoke == 'true'",
    );
    expect(ciYaml).toContain(
      "if: steps.browser.outputs.suite != 'full' && steps.browser.outputs.admin_smoke == 'true'",
    );
  });
});
