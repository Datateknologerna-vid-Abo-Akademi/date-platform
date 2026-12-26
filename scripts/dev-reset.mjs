#!/usr/bin/env node
/**
 * Resets local Cloudflare D1/DO state (and optionally `.local/media/`) and
 * re-applies migrations cleanly for local development.
 *
 * Strictly local-only; never touches remote Cloudflare resources or `.dev.vars`.
 *
 * Usage:
 *   pnpm dev:reset
 *   pnpm dev:reset --seed
 *   pnpm dev:reset --keep-media
 *   pnpm dev:reset --persist-to /tmp/custom-state
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bootstrapLocalDev, resolveLocalStateDir } from "./dev-setup.mjs";
import { parseArgs } from "./lib/parse-args.mjs";

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function resolveBin(rootDir, name) {
  const localBin = path.resolve(rootDir, "node_modules/.bin", name);
  if (fs.existsSync(localBin)) return localBin;
  return name;
}

export function resetLocalDevState({
  rootDir = DEFAULT_ROOT,
  persistTo = process.env.CLOUDFLARE_PERSIST_STATE,
  keepMedia = false,
  seed = false,
  quiet = false,
  execStep,
} = {}) {
  const log = (msg) => {
    if (!quiet) console.log(msg);
  };

  const stateDir = resolveLocalStateDir(rootDir, persistTo);
  if (fs.existsSync(stateDir)) {
    fs.rmSync(stateDir, { recursive: true, force: true });
    log(
      `[dev:reset] Removed local state directory (${path.relative(rootDir, stateDir) || stateDir}).`,
    );
  }

  let removedMedia = false;
  if (!keepMedia) {
    const localMediaDir = path.join(rootDir, ".local", "media");
    if (fs.existsSync(localMediaDir)) {
      fs.rmSync(localMediaDir, { recursive: true, force: true });
      removedMedia = true;
      log("[dev:reset] Cleared local dev media (.local/media/).");
    }
  }

  const bootstrap = bootstrapLocalDev({
    rootDir,
    persistTo,
    includeI18n: true,
    forceMigrate: true,
    quiet,
    execStep,
  });

  if (seed) {
    const tsxBin = resolveBin(rootDir, "tsx");
    const seedArgs = ["scripts/dev-seed.ts"];
    if (persistTo?.trim()) {
      seedArgs.push("--persist-to", stateDir);
    }
    if (execStep) {
      execStep(tsxBin, seedArgs, {});
    } else {
      const result = spawnSync(tsxBin, seedArgs, {
        cwd: rootDir,
        stdio: "inherit",
        env: process.env,
      });
      if (result.error) throw result.error;
      if (result.status !== 0) {
        throw new Error(`dev:seed failed (${result.status ?? 1})`);
      }
    }
  } else {
    log("[dev:reset] Clean local D1 database is ready. Run `pnpm dev:seed` to load demo data.");
  }

  return { stateDir, removedMedia, bootstrap };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.remote === true) {
    throw new Error(
      "Refusing to reset a remote database. `pnpm dev:reset` is strictly local-only.",
    );
  }
  const persistTo =
    typeof args["persist-to"] === "string"
      ? args["persist-to"]
      : process.env.CLOUDFLARE_PERSIST_STATE;
  const keepMedia = args["keep-media"] === true;
  const seed = args.seed === true;

  resetLocalDevState({
    rootDir: DEFAULT_ROOT,
    persistTo,
    keepMedia,
    seed,
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
