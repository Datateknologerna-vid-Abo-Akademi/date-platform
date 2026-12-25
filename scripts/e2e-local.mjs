#!/usr/bin/env node
/**
 * Single-command local Playwright E2E runner.
 *
 * Prepares local D1 migrations, seeds E2E fixtures, ensures throwaway local
 * `.dev.vars` auth secrets exist when running admin suites (cleaning up any
 * file it created on exit), builds the Worker bundle (unless `--skip-build`),
 * and executes Playwright.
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
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const devVarsPath = path.join(root, ".dev.vars");

function runStep(command, args, extraEnv = {}) {
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, ...extraEnv },
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function parseCliArgs(argv) {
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

const VALID_SUITES = new Set(["public", "admin-smoke", "admin", "all"]);
const { suite, skipBuild, playwrightArgs } = parseCliArgs(process.argv.slice(2));

if (!VALID_SUITES.has(suite)) {
  console.error(
    `Unknown suite "${suite}". Expected one of: ${Array.from(VALID_SUITES).join(", ")}.`,
  );
  process.exit(1);
}

const needsAdminSecrets = suite === "admin-smoke" || suite === "admin" || suite === "all";
let createdDevVars = false;

try {
  if (needsAdminSecrets && !fs.existsSync(devVarsPath)) {
    const content = [
      "BETTER_AUTH_URL=http://localhost:5173",
      `BETTER_AUTH_SECRET=${crypto.randomBytes(32).toString("hex")}`,
      `SIGNING_SECRET=${crypto.randomBytes(32).toString("hex")}`,
      "",
    ].join("\n");
    fs.writeFileSync(devVarsPath, content, { encoding: "utf8", mode: 0o600 });
    createdDevVars = true;
  }

  if (!skipBuild) {
    runStep("pnpm", ["build"]);
  }

  runStep("pnpm", ["db:migrate:local"], { CI: "true" });
  runStep("node", ["scripts/d1-exec.mjs", "--local", "--file", "tests/e2e/admin-workflows.sql"]);

  if (suite === "admin-smoke") {
    runStep("pnpm", [
      "exec",
      "playwright",
      "test",
      "tests/e2e/admin-smoke.spec.ts",
      ...playwrightArgs,
    ]);
  } else if (suite === "admin") {
    runStep("pnpm", [
      "exec",
      "playwright",
      "test",
      "--workers=2",
      "tests/e2e/admin-",
      ...playwrightArgs,
    ]);
  } else if (suite === "public") {
    runStep("node", ["scripts/d1-exec.mjs", "--local", "--file", "tests/e2e/public-workflows.sql"]);
    runStep("pnpm", [
      "exec",
      "playwright",
      "test",
      "--workers=2",
      "tests/e2e/smoke.spec.ts",
      "tests/e2e/login-layout.spec.ts",
      "tests/e2e/language-switch.spec.ts",
      "tests/e2e/mobile-smoke.spec.ts",
      "tests/e2e/public-workflows.spec.ts",
      ...playwrightArgs,
    ]);
  } else {
    runStep("pnpm", [
      "exec",
      "playwright",
      "test",
      "--workers=2",
      "tests/e2e/admin-",
      ...playwrightArgs,
    ]);
    runStep("node", ["scripts/d1-exec.mjs", "--local", "--file", "tests/e2e/public-workflows.sql"]);
    runStep("pnpm", [
      "exec",
      "playwright",
      "test",
      "--workers=2",
      "tests/e2e/(?!admin-)",
      ...playwrightArgs,
    ]);
  }
} finally {
  if (createdDevVars && fs.existsSync(devVarsPath)) {
    fs.rmSync(devVarsPath, { force: true });
  }
}
