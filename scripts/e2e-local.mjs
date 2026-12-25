#!/usr/bin/env node
/**
 * Single-command local Playwright E2E runner with isolated D1 state.
 *
 * Uses a fresh temporary Cloudflare persistence directory (via `--persist-to`
 * and `CLOUDFLARE_PERSIST_STATE`) so E2E migrations and destructive SQL fixtures
 * never touch the developer's `.cloudflare/state` database. Any generated
 * `.dev.vars` and temporary persistence directory are always cleaned up in
 * `finally` (including when build or tests fail), preserving the failing exit code.
 *
 * Examples:
 *   pnpm test:e2e:local
 *   pnpm test:e2e:local --suite admin-smoke --skip-build
 *   pnpm test:e2e:local --suite admin --skip-build
 *   pnpm test:e2e:local --suite all -- --headed
 */
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LOCAL_DEFAULT_D1_ID = "00000000-0000-4000-8000-000000000001";
const VALID_SUITES = new Set(["public", "admin-smoke", "admin", "all"]);

export class ExitCodeError extends Error {
  constructor(exitCode, message) {
    super(message ?? `Command exited with status ${exitCode}`);
    this.exitCode = exitCode;
  }
}

export function parseCliArgs(argv) {
  let suite = "public";
  let skipBuild = false;
  const playwrightArgs = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--") {
      playwrightArgs.push(...argv.slice(i + 1));
      break;
    }
    if (arg === "--skip-build") {
      skipBuild = true;
      continue;
    }
    if (arg === "--suite") {
      suite = argv[i + 1] ?? suite;
      i += 1;
      continue;
    }
    if (arg.startsWith("--suite=")) {
      suite = arg.slice("--suite=".length);
      continue;
    }
    playwrightArgs.push(arg);
  }

  return { suite, skipBuild, playwrightArgs };
}

export function resolvePublicSpecs(rootDir = DEFAULT_ROOT) {
  const specs = [
    "tests/e2e/smoke.spec.ts",
    "tests/e2e/a11y-smoke.spec.ts",
    "tests/e2e/login-layout.spec.ts",
    "tests/e2e/language-switch.spec.ts",
    "tests/e2e/mobile-smoke.spec.ts",
    "tests/e2e/public-workflows.spec.ts",
  ];
  return specs.filter((relPath) => fs.existsSync(path.join(rootDir, relPath)));
}

function defaultRunStep(rootDir, command, args, extraEnv = {}) {
  const result = spawnSync(command, args, {
    cwd: rootDir,
    stdio: "inherit",
    env: { ...process.env, ...extraEnv },
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new ExitCodeError(result.status ?? 1, `${command} ${args.join(" ")} failed`);
  }
}

export function runLocalE2e(argv, options = {}) {
  const rootDir = options.rootDir ?? DEFAULT_ROOT;
  const execStep =
    options.execStep ??
    ((command, args, extraEnv) => defaultRunStep(rootDir, command, args, extraEnv));
  const env = options.env ?? process.env;
  const devVarsPath = path.join(rootDir, ".dev.vars");

  const { suite, skipBuild, playwrightArgs } = parseCliArgs(argv);
  if (!VALID_SUITES.has(suite)) {
    console.error(
      `Unknown suite "${suite}". Expected one of: ${Array.from(VALID_SUITES).join(", ")}.`,
    );
    return 1;
  }

  const port = Number.parseInt(env.PLAYWRIGHT_PORT ?? "5173", 10) || 5173;
  const baseUrl = env.PLAYWRIGHT_BASE_URL ?? `http://localhost:${port}`;
  const needsAdminSecrets = suite === "admin-smoke" || suite === "admin" || suite === "all";
  let createdDevVars = false;
  let persistDir = null;

  try {
    if (needsAdminSecrets && !fs.existsSync(devVarsPath)) {
      const content = [
        `BETTER_AUTH_URL=${baseUrl}`,
        `BETTER_AUTH_SECRET=${crypto.randomBytes(32).toString("hex")}`,
        `SIGNING_SECRET=${crypto.randomBytes(32).toString("hex")}`,
        "",
      ].join("\n");
      fs.writeFileSync(devVarsPath, content, { encoding: "utf8", mode: 0o600 });
      createdDevVars = true;
    }

    if (!skipBuild) {
      execStep("pnpm", ["build"]);
    }

    persistDir = fs.mkdtempSync(path.join(os.tmpdir(), "date-platform-e2e-state-"));
    const previewEnv = {
      CLOUDFLARE_PERSIST_STATE: persistDir,
      PLAYWRIGHT_PORT: String(port),
      PLAYWRIGHT_BASE_URL: baseUrl,
    };

    execStep(
      "pnpm",
      [
        "exec",
        "cf",
        "d1",
        "migrations",
        "apply",
        LOCAL_DEFAULT_D1_ID,
        "--local",
        "--persist-to",
        persistDir,
      ],
      { CI: "true" },
    );
    execStep("node", [
      "scripts/d1-exec.mjs",
      "--local",
      "--persist-to",
      persistDir,
      "--file",
      "tests/e2e/admin-workflows.sql",
    ]);

    if (suite === "admin-smoke") {
      execStep(
        "pnpm",
        ["exec", "playwright", "test", "tests/e2e/admin-smoke.spec.ts", ...playwrightArgs],
        previewEnv,
      );
    } else if (suite === "admin") {
      execStep(
        "pnpm",
        ["exec", "playwright", "test", "--workers=2", "tests/e2e/admin-", ...playwrightArgs],
        previewEnv,
      );
    } else if (suite === "public") {
      execStep("node", [
        "scripts/d1-exec.mjs",
        "--local",
        "--persist-to",
        persistDir,
        "--file",
        "tests/e2e/public-workflows.sql",
      ]);
      execStep(
        "pnpm",
        [
          "exec",
          "playwright",
          "test",
          "--workers=2",
          ...resolvePublicSpecs(rootDir),
          ...playwrightArgs,
        ],
        previewEnv,
      );
    } else {
      execStep(
        "pnpm",
        ["exec", "playwright", "test", "--workers=2", "tests/e2e/admin-", ...playwrightArgs],
        previewEnv,
      );
      execStep("node", [
        "scripts/d1-exec.mjs",
        "--local",
        "--persist-to",
        persistDir,
        "--file",
        "tests/e2e/public-workflows.sql",
      ]);
      execStep(
        "pnpm",
        ["exec", "playwright", "test", "--workers=2", "tests/e2e/(?!admin-)", ...playwrightArgs],
        previewEnv,
      );
    }
    return 0;
  } catch (error) {
    if (error instanceof ExitCodeError) {
      return error.exitCode;
    }
    console.error(error);
    return 1;
  } finally {
    if (createdDevVars && fs.existsSync(devVarsPath)) {
      fs.rmSync(devVarsPath, { force: true });
    }
    if (persistDir && fs.existsSync(persistDir)) {
      fs.rmSync(persistDir, { recursive: true, force: true });
    }
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  process.exitCode = runLocalE2e(process.argv.slice(2));
}
