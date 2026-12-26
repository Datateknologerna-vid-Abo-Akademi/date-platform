#!/usr/bin/env node
/**
 * Zero-friction `pnpm dev` launcher.
 *
 * Runs the fast idempotent local bootstrap (`.dev.vars`, Cloudflare types, and
 * unapplied local D1 migrations) before launching `vite dev`, forwarding all CLI
 * flags (`--port`, `--host`, etc.) and termination signals cleanly.
 *
 * Pass `--skip-setup` to launch raw `vite dev` without running the bootstrap check.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bootstrapLocalDev } from "./dev-setup.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const rawArgs = process.argv.slice(2);
const skipSetup = rawArgs.includes("--skip-setup");
const viteArgs = rawArgs.filter((arg) => arg !== "--skip-setup");

if (!skipSetup) {
  bootstrapLocalDev({
    rootDir: ROOT,
    persistTo: process.env.CLOUDFLARE_PERSIST_STATE,
    // Vite's paraglideVitePlugin compiles `src/paraglide/` automatically on startup.
    includeI18n: false,
  });
}

const localViteBin = path.resolve(ROOT, "node_modules/.bin/vite");
const viteBin = fs.existsSync(localViteBin) ? localViteBin : "vite";

const child = spawn(viteBin, ["dev", ...viteArgs], {
  cwd: ROOT,
  stdio: "inherit",
  env: process.env,
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    if (!child.killed) {
      child.kill(signal);
    }
  });
}

child.on("error", (error) => {
  console.error(error);
  process.exit(1);
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
