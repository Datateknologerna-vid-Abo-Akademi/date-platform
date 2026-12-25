import { execFileSync, spawnSync } from "node:child_process";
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

  it("matches admin-relevant paths and ignores public-only paths using real Git pathspecs from ci.yml", () => {
    const ciYaml = fs.readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");
    expect(ciYaml).toContain(
      "if: steps.browser.outputs.suite || steps.browser.outputs.admin_smoke == 'true'",
    );
    expect(ciYaml).toContain(
      "if: steps.browser.outputs.suite != 'full' && steps.browser.outputs.admin_smoke == 'true'",
    );

    const match =
      /\$GITHUB_EVENT_NAME" != "workflow_dispatch" \]\] && ! git diff --quiet --no-renames HEAD\^1 HEAD -- \\\n([\s\S]*?);\s*then\n\s*echo "admin_smoke=true"/.exec(
        ciYaml,
      );
    expect(match?.[1], "Could not parse admin_smoke git diff pathspecs from ci.yml").toBeTruthy();

    const rawArgs = (match?.[1] ?? "").replace(/\\\n/g, " ");
    const pathspecs = Array.from(rawArgs.matchAll(/'([^']+)'|(\S+)/g), (m) => m[1] ?? m[2] ?? "");
    expect(pathspecs.length).toBeGreaterThan(0);

    const tempRepo = fs.mkdtempSync(path.join(os.tmpdir(), "date-platform-ci-pathspec-test-"));
    try {
      const git = (args: string[]) =>
        execFileSync("git", args, {
          cwd: tempRepo,
          stdio: "pipe",
          env: {
            ...process.env,
            GIT_AUTHOR_NAME: "Test",
            GIT_AUTHOR_EMAIL: "test@example.com",
            GIT_COMMITTER_NAME: "Test",
            GIT_COMMITTER_EMAIL: "test@example.com",
          },
        });

      git(["init", "-q"]);
      fs.writeFileSync(path.join(tempRepo, "README.md"), "init\n", "utf8");
      git(["add", "README.md"]);
      git(["commit", "-q", "-m", "init"]);

      const matchesAdminSmoke = (relPath: string): boolean => {
        const fullPath = path.join(tempRepo, relPath);
        fs.mkdirSync(path.dirname(fullPath), { recursive: true });
        fs.writeFileSync(fullPath, `change ${Date.now()}\n`, "utf8");
        git(["add", relPath]);
        git(["commit", "-q", "-m", `touch ${relPath}`]);
        const diff = spawnSync(
          "git",
          ["diff", "--quiet", "--no-renames", "HEAD~1", "HEAD", "--", ...pathspecs],
          {
            cwd: tempRepo,
          },
        );
        expect(diff.status === 0 || diff.status === 1, `git diff errored for ${relPath}`).toBe(
          true,
        );
        return diff.status === 1;
      };

      const shouldTrigger = [
        "src/features/events/admin/EventAttendeesPanel.tsx",
        "src/features/events/admin/nested/SubPanel.tsx",
        "src/platform/auth/session.ts",
        "src/platform/permissions/catalogue.ts",
        "src/routes/admin/events.index.tsx",
        "src/components/admin/admin-ui.tsx",
        "tests/e2e/admin-events.spec.ts",
        "tests/e2e/helpers/admin-auth.ts",
        "cloudflare.config.ts",
      ];
      for (const relPath of shouldTrigger) {
        expect(matchesAdminSmoke(relPath), `${relPath} should trigger admin_smoke`).toBe(true);
      }

      const shouldIgnore = [
        "src/routes/events/index.tsx",
        "src/features/events/service.ts",
        "tests/e2e/smoke.spec.ts",
      ];
      for (const relPath of shouldIgnore) {
        expect(matchesAdminSmoke(relPath), `${relPath} should not trigger admin_smoke`).toBe(false);
      }
    } finally {
      fs.rmSync(tempRepo, { recursive: true, force: true });
    }
  });
});
