#!/usr/bin/env node
/**
 * Idempotent local developer environment bootstrap.
 *
 * Ensures a brand-new clone is ready to run `pnpm dev`, `pnpm typecheck`, and
 * `pnpm test` with zero manual copy-paste steps:
 *   1. Creates `.dev.vars` from `.dev.vars.example` with fresh random local secrets if missing.
 *   2. Generates `.cloudflare/types/index.d.ts` via `cf workers types` if missing.
 *   3. Optionally compiles Paraglide messages (`src/paraglide/`) if missing.
 *   4. Applies local D1 migrations via `cf d1 migrations apply --local` whenever the
 *      local state directory is missing or `migrations/*.sql` has changed.
 *
 * Repeat runs skip already-satisfied steps in a few milliseconds.
 *
 * Usage:
 *   pnpm dev:setup
 *   pnpm dev:setup --seed
 *   pnpm dev:setup --persist-to /tmp/custom-state
 */
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LOCAL_DEFAULT_D1_ID, resolveCfBin } from "./d1-exec.mjs";
import { parseArgs } from "./lib/parse-args.mjs";

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MIGRATION_STAMP_FILE = ".dev-migrations-stamp";

function runCommand(rootDir, bin, args, extraEnv = {}) {
  const result = spawnSync(bin, args, {
    cwd: rootDir,
    stdio: "inherit",
    env: { ...process.env, ...extraEnv },
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`Command failed (${result.status ?? 1}): ${bin} ${args.join(" ")}`);
  }
}

function resolveBin(rootDir, name) {
  const localBin = path.resolve(rootDir, "node_modules/.bin", name);
  if (fs.existsSync(localBin)) return localBin;
  return name;
}

/**
 * Generates `.dev.vars` from `.dev.vars.example` with random local secrets when absent.
 * Never overwrites an existing `.dev.vars` file.
 */
export function ensureDevVars(rootDir = DEFAULT_ROOT) {
  const devVarsPath = path.join(rootDir, ".dev.vars");
  if (fs.existsSync(devVarsPath)) {
    return { created: false, path: devVarsPath };
  }

  const examplePath = path.join(rootDir, ".dev.vars.example");
  const authSecret = crypto.randomBytes(32).toString("hex");
  const signingSecret = crypto.randomBytes(32).toString("hex");

  let content;
  if (fs.existsSync(examplePath)) {
    content = fs
      .readFileSync(examplePath, "utf8")
      .replace(/^BETTER_AUTH_SECRET=.*$/m, `BETTER_AUTH_SECRET="${authSecret}"`)
      .replace(/^SIGNING_SECRET=.*$/m, `SIGNING_SECRET="${signingSecret}"`);
  } else {
    content = [
      `BETTER_AUTH_SECRET="${authSecret}"`,
      'BETTER_AUTH_URL="http://localhost:5173"',
      `SIGNING_SECRET="${signingSecret}"`,
      "",
    ].join("\n");
  }

  fs.writeFileSync(devVarsPath, content, { encoding: "utf8", mode: 0o600 });
  return { created: true, path: devVarsPath };
}

/**
 * Computes a fast deterministic signature over `migrations/*.sql` so newly pulled
 * or generated SQL migrations automatically trigger a local D1 migrate.
 */
export function computeMigrationsSignature(rootDir = DEFAULT_ROOT) {
  const migrationsDir = path.join(rootDir, "migrations");
  if (!fs.existsSync(migrationsDir)) return "none";

  const entries = fs
    .readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .map((entry) => {
      const stat = fs.statSync(path.join(migrationsDir, entry.name));
      return `${entry.name}:${stat.size}`;
    })
    .sort();
  return entries.join("|");
}

export function resolveLocalStateDir(rootDir = DEFAULT_ROOT, persistTo) {
  const trimmed = typeof persistTo === "string" ? persistTo.trim() : "";
  if (trimmed) {
    return path.isAbsolute(trimmed) ? trimmed : path.resolve(rootDir, trimmed);
  }
  return path.join(rootDir, ".cloudflare", "state");
}

/**
 * Applies local D1 migrations only when local D1 state is missing or `migrations/*.sql`
 * has changed since the last recorded apply.
 */
export function ensureLocalD1Migrations({
  rootDir = DEFAULT_ROOT,
  persistTo,
  force = false,
  execStep,
} = {}) {
  const stateDir = resolveLocalStateDir(rootDir, persistTo);
  const stampPath = path.join(stateDir, MIGRATION_STAMP_FILE);
  const d1Dir = path.join(stateDir, "v3", "d1");
  const signature = computeMigrationsSignature(rootDir);

  if (
    !force &&
    fs.existsSync(d1Dir) &&
    fs.existsSync(stampPath) &&
    fs.readFileSync(stampPath, "utf8").trim() === signature
  ) {
    return { applied: false, stateDir, signature };
  }

  const cfBin = resolveCfBin();
  const args = ["d1", "migrations", "apply", LOCAL_DEFAULT_D1_ID, "--local"];
  if (persistTo?.trim()) {
    args.push("--persist-to", stateDir);
  }

  if (execStep) {
    execStep(cfBin, args, { CI: "true" });
  } else {
    runCommand(rootDir, cfBin, args, { CI: "true" });
  }

  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(stampPath, `${signature}\n`, "utf8");
  return { applied: true, stateDir, signature };
}

/**
 * Generates gitignored Cloudflare `Env` types and (optionally) Paraglide messages
 * when absent on a fresh checkout.
 */
export function ensureGeneratedArtifacts({
  rootDir = DEFAULT_ROOT,
  includeI18n = true,
  execStep,
} = {}) {
  const generated = { cfTypes: false, i18n: false };
  const cfTypesPath = path.join(rootDir, ".cloudflare", "types", "index.d.ts");
  if (!fs.existsSync(cfTypesPath)) {
    const cfBin = resolveCfBin();
    if (execStep) {
      execStep(cfBin, ["workers", "types"], {});
    } else {
      runCommand(rootDir, cfBin, ["workers", "types"]);
    }
    generated.cfTypes = true;
  }

  if (includeI18n) {
    const paraglideMessagesPath = path.join(rootDir, "src", "paraglide", "messages.js");
    if (!fs.existsSync(paraglideMessagesPath)) {
      const paraglideBin = resolveBin(rootDir, "paraglide-js");
      const args = ["compile", "--project", "./project.inlang", "--outdir", "./src/paraglide"];
      if (execStep) {
        execStep(paraglideBin, args, {});
      } else {
        runCommand(rootDir, paraglideBin, args);
      }
      generated.i18n = true;
    }
  }

  return generated;
}

export function bootstrapLocalDev({
  rootDir = DEFAULT_ROOT,
  persistTo = process.env.CLOUDFLARE_PERSIST_STATE,
  includeI18n = true,
  forceMigrate = false,
  quiet = false,
  execStep,
} = {}) {
  const log = (msg) => {
    if (!quiet) console.log(msg);
  };

  const devVars = ensureDevVars(rootDir);
  if (devVars.created) {
    log("[dev:setup] Created .dev.vars from .dev.vars.example with generated local secrets.");
  }

  const artifacts = ensureGeneratedArtifacts({ rootDir, includeI18n, execStep });
  if (artifacts.cfTypes) {
    log("[dev:setup] Generated Cloudflare Worker types (.cloudflare/types/index.d.ts).");
  }
  if (artifacts.i18n) {
    log("[dev:setup] Compiled Paraglide messages (src/paraglide/).");
  }

  const migrations = ensureLocalD1Migrations({
    rootDir,
    persistTo,
    force: forceMigrate,
    execStep,
  });
  if (migrations.applied) {
    log("[dev:setup] Applied local D1 migrations.");
  }

  return { devVars, artifacts, migrations };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const persistTo =
    typeof args["persist-to"] === "string"
      ? args["persist-to"]
      : process.env.CLOUDFLARE_PERSIST_STATE;
  const forceMigrate = args["force-migrate"] === true;
  const shouldSeed = args.seed === true;

  bootstrapLocalDev({
    rootDir: DEFAULT_ROOT,
    persistTo,
    includeI18n: true,
    forceMigrate,
  });

  if (shouldSeed) {
    const tsxBin = resolveBin(DEFAULT_ROOT, "tsx");
    const seedArgs = ["scripts/dev-seed.ts"];
    if (persistTo) {
      seedArgs.push("--persist-to", persistTo);
    }
    runCommand(DEFAULT_ROOT, tsxBin, seedArgs);
  } else {
    console.log(
      "[dev:setup] Ready. Run `pnpm dev` to start, or `pnpm dev:seed` to load local demo content and an admin account.",
    );
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
