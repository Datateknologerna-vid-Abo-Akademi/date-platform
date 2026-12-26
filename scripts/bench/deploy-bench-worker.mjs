#!/usr/bin/env node
/**
 * Builds, provisions, deploys, and tears down an ephemeral remote EU Cloudflare
 * Worker + EU D1 database for permanent performance regression benchmarking.
 *
 * Safety guardrails:
 *   - Ephemeral resources are always prefixed with `date-platform-bench-`.
 *   - Never touches production or QA Workers/D1 databases/Queues.
 *   - Tears down the Worker, D1 database, and optional Queue in `cleanup()`.
 *
 * Standalone CLI usage:
 *   node scripts/bench/deploy-bench-worker.mjs --worktree <path/to/worktree> --dry-run [--with-queue]
 */
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "../lib/parse-args.mjs";

const BENCH_DIR = path.dirname(fileURLToPath(import.meta.url));
const HARNESS_ROOT = path.resolve(BENCH_DIR, "../..");
const BENCH_WORKER_ENTRY = path.join(BENCH_DIR, "registration-bench-worker.ts");
const SAFE_BENCH_PREFIX = "date-platform-bench-";
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const QUEUE_ID_HEX_RE = /\b[0-9a-f]{32}\b/i;
const WORKERS_DEV_URL_RE = /https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev/gi;

function resolveCfBin(worktreePath) {
  for (const base of [worktreePath, HARNESS_ROOT]) {
    const candidate = path.resolve(base, "node_modules/.bin/cf");
    if (fs.existsSync(candidate)) return candidate;
  }
  return "cf";
}

function runCf(cfBin, args, options = {}) {
  const result = spawnSync(cfBin, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    ...options,
  });
  const combined = [result.stdout ?? "", result.stderr ?? ""].filter(Boolean).join("\n");
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`cf ${args.join(" ")} failed (exit ${result.status}):\n${combined}`);
  }
  return combined;
}

function parseD1CreateOutput(rawOutput) {
  const trimmed = rawOutput.trim();
  const jsonStart = trimmed.indexOf("{");
  if (jsonStart !== -1) {
    try {
      const parsed = JSON.parse(trimmed.slice(jsonStart));
      const candidate =
        parsed?.uuid ?? parsed?.id ?? parsed?.result?.uuid ?? parsed?.result?.id ?? null;
      if (typeof candidate === "string" && UUID_RE.test(candidate)) {
        return candidate;
      }
    } catch {
      // Fall through to regex extraction.
    }
  }
  const match = UUID_RE.exec(trimmed);
  if (match?.[0]) {
    return match[0];
  }
  throw new Error(`Could not parse D1 database UUID from cf d1 create output:\n${trimmed}`);
}

function parseQueueCreateOutput(rawOutput) {
  const trimmed = rawOutput.trim();
  const jsonStart = trimmed.indexOf("{");
  if (jsonStart !== -1) {
    try {
      const parsed = JSON.parse(trimmed.slice(jsonStart));
      const candidate =
        parsed?.queue_id ?? parsed?.id ?? parsed?.result?.queue_id ?? parsed?.result?.id ?? null;
      if (typeof candidate === "string" && candidate.trim().length > 0) {
        return candidate.trim();
      }
    } catch {
      // Fall through to regex extraction.
    }
  }
  const uuidMatch = UUID_RE.exec(trimmed);
  if (uuidMatch?.[0]) {
    return uuidMatch[0];
  }
  const hexMatch = QUEUE_ID_HEX_RE.exec(trimmed);
  if (hexMatch?.[0]) {
    return hexMatch[0];
  }
  throw new Error(`Could not parse Queue ID from cf queues create output:\n${trimmed}`);
}

function parseDeployedWorkerUrl(rawOutput, workerName) {
  const matches = rawOutput.match(WORKERS_DEV_URL_RE) ?? [];
  const exact = matches.find((url) => url.includes(`https://${workerName}.`));
  if (exact) return exact.replace(/\/+$/, "");
  if (matches[0]) return matches[0].replace(/\/+$/, "");
  throw new Error(
    `Could not parse deployed workers.dev URL from cf deploy output for ${workerName}:\n${rawOutput}`,
  );
}

async function bundleBenchWorker({ worktreePath, bundleDir, workerEntry = BENCH_WORKER_ENTRY }) {
  const resolvedWorktree = path.resolve(worktreePath);
  const resolvedEntry = path.resolve(workerEntry);
  const viteModulePath = path.join(HARNESS_ROOT, "node_modules/vite/dist/node/index.js");
  if (!fs.existsSync(viteModulePath)) {
    throw new Error(`Vite module not found at ${viteModulePath}. Run pnpm install first.`);
  }
  fs.mkdirSync(bundleDir, { recursive: true });
  const { build } = await import(pathToFileURL(viteModulePath).href);
  await build({
    root: resolvedWorktree,
    configFile: false,
    logLevel: "silent",
    resolve: {
      alias: {
        "@": path.join(resolvedWorktree, "src"),
        "@associations": path.join(resolvedWorktree, "associations"),
      },
    },
    build: {
      ssr: resolvedEntry,
      outDir: bundleDir,
      emptyOutDir: true,
      target: "esnext",
      minify: false,
      rollupOptions: {
        external: [/^cloudflare:/, /^node:/],
        output: {
          format: "esm",
          entryFileNames: "index.js",
        },
      },
    },
    ssr: {
      target: "webworker",
      noExternal: true,
    },
  });

  const bundledPath = path.join(bundleDir, "index.js");
  if (!fs.existsSync(bundledPath)) {
    throw new Error(`Expected bundled benchmark worker at ${bundledPath}`);
  }
  return bundledPath;
}

function writePrebuiltOutputConfig({
  tempDir,
  workerName,
  dbName,
  dbId,
  queueName = null,
  includeEventRoom = true,
}) {
  const outputV1Dir = path.join(tempDir, ".cloudflare/output/v1");
  const defaultWorkerDir = path.join(outputV1Dir, "workers/default");
  fs.mkdirSync(defaultWorkerDir, { recursive: true });

  fs.writeFileSync(
    path.join(outputV1Dir, "config.json"),
    JSON.stringify({
      producer: { name: "date-platform-bench", version: "1.0.0" },
      buildContext: { isPreview: false, mode: "production" },
    }),
    "utf8",
  );

  const workerConfigPath = path.join(defaultWorkerDir, "worker.config.json");
  const workerEnv = {
    ASSOCIATION_ID: { type: "text", value: "default" },
    ENABLE_LANGUAGE_FEATURES: { type: "text", value: "true" },
    PUBLIC_SITE_URL: { type: "text", value: "https://bench.example.invalid" },
    DB: { type: "d1", name: dbName, id: dbId },
    ...(includeEventRoom
      ? {
          EVENT_ROOM: {
            type: "durable-object",
            worker: workerName,
            exportName: "EventRegistrationRoom",
          },
        }
      : {}),
    ...(queueName ? { JOBS: { type: "queue", name: queueName } } : {}),
  };

  fs.writeFileSync(
    workerConfigPath,
    JSON.stringify(
      {
        name: workerName,
        compatibilityDate: "2026-12-01",
        compatibilityFlags: ["nodejs_compat"],
        placement: { mode: "smart" },
        env: workerEnv,
        ...(includeEventRoom
          ? {
              exports: {
                EventRegistrationRoom: { type: "durable-object", storage: "sqlite" },
              },
            }
          : {}),
        manifest: {
          type: "partial",
          mainModule: "index.js",
          modules: {},
        },
      },
      null,
      2,
    ),
    "utf8",
  );
  return workerConfigPath;
}

async function waitForHealth(url, token, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = "no response";
  let lastData = null;
  while (Date.now() < deadline) {
    try {
      // Probe with a 20-way concurrent burst so all edge pool workers serving this
      // freshly deployed *.workers.dev hostname have propagated before timed cells run.
      const probes = await Promise.all(
        Array.from({ length: 20 }, async () => {
          const response = await fetch(`${url}/bench/health`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (!response.ok) return { ok: false, status: response.status, data: null };
          const data = await response.json().catch(() => null);
          return { ok: Boolean(data?.ok), status: response.status, data };
        }),
      );
      const passed = probes.filter((p) => p.ok).length;
      if (passed === probes.length) {
        lastData = probes[0].data;
        // Require two consecutive clean 20-way bursts spaced 2s apart.
        await new Promise((resolve) => setTimeout(resolve, 2000));
        const confirm = await Promise.all(
          Array.from({ length: 20 }, async () => {
            const response = await fetch(`${url}/bench/health`, {
              headers: { Authorization: `Bearer ${token}` },
            });
            return response.ok;
          }),
        );
        if (confirm.every(Boolean)) {
          return lastData;
        }
        lastError = `confirm burst ${confirm.filter(Boolean).length}/20`;
      } else {
        lastError = `health burst ${passed}/${probes.length} ok`;
      }
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  throw new Error(`Timed out waiting for ${url}/bench/health (${lastError})`);
}

/**
 * Provisions an ephemeral EU D1 database + optional ephemeral EU Queue +
 * ephemeral benchmark Worker from a target worktree, and returns connection
 * details plus an idempotent `cleanup()`.
 */
export async function provisionBenchWorker({
  worktreePath,
  label = "arm",
  dryRun = false,
  withQueue = false,
  includeEventRoom = true,
  profile,
  workerEntry = BENCH_WORKER_ENTRY,
  prefix = SAFE_BENCH_PREFIX,
} = {}) {
  const resolvedWorktree = path.resolve(worktreePath ?? HARNESS_ROOT);
  const migrationsDir = path.join(resolvedWorktree, "migrations");
  if (!fs.existsSync(migrationsDir)) {
    throw new Error(`Migrations directory not found in worktree: ${migrationsDir}`);
  }
  if (!prefix.startsWith(SAFE_BENCH_PREFIX)) {
    throw new Error(
      `Refusing to provision benchmark resources with prefix "${prefix}" (must start with "${SAFE_BENCH_PREFIX}").`,
    );
  }

  const sanitizedLabel =
    label
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, "")
      .slice(0, 12) || "arm";
  const suffix = `${sanitizedLabel}-${crypto.randomBytes(4).toString("hex")}`;
  const workerName = `${prefix}${suffix}`;
  const dbName = `${prefix}db-${suffix}`;
  const queueName = withQueue ? `${prefix}q-${suffix}` : null;

  if (
    !workerName.startsWith(SAFE_BENCH_PREFIX) ||
    !dbName.startsWith(SAFE_BENCH_PREFIX) ||
    (queueName && !queueName.startsWith(SAFE_BENCH_PREFIX))
  ) {
    throw new Error("Refusing to provision benchmark resources without safe ephemeral prefix.");
  }

  const cfBin = resolveCfBin(resolvedWorktree);
  const profileArgs = profile ? ["--profile", profile] : [];
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "date-platform-bench-"));
  const token = crypto.randomBytes(24).toString("hex");
  const signingSecret = crypto.randomBytes(24).toString("hex");
  const betterAuthSecret = crypto.randomBytes(24).toString("hex");

  let dbId = null;
  let queueId = null;
  let workerDeployed = false;
  let cleaned = false;

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    const errors = [];
    if (workerDeployed) {
      try {
        runCf(
          cfBin,
          ["workers", "delete", workerName, "--delete-with-references", "-f", ...profileArgs],
          { cwd: tempDir },
        );
      } catch (error) {
        errors.push(
          `delete worker ${workerName}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    if (dbId) {
      try {
        runCf(cfBin, ["d1", "delete", dbId, "-f", ...profileArgs], { cwd: tempDir });
      } catch (error) {
        errors.push(`delete d1 ${dbId}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    if (queueId) {
      try {
        runCf(cfBin, ["queues", "delete", queueId, "-f", ...profileArgs], { cwd: tempDir });
      } catch (error) {
        errors.push(
          `delete queue ${queueName} (${queueId}): ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // Ignore temp cleanup failure.
    }
    if (errors.length > 0) {
      console.error(`[bench cleanup warnings] ${errors.join("; ")}`);
    }
  };

  try {
    console.log(`[bench] Bundling benchmark Worker from ${resolvedWorktree} ...`);
    const bundleDir = path.join(tempDir, ".cloudflare/output/v1/workers/default/bundle");
    const bundlePath = await bundleBenchWorker({
      worktreePath: resolvedWorktree,
      bundleDir,
      workerEntry,
    });

    if (dryRun) {
      writePrebuiltOutputConfig({
        tempDir,
        workerName,
        dbName,
        dbId: "00000000-0000-4000-8000-000000000099",
        queueName,
        includeEventRoom,
      });
      const bundleSizeKb = (fs.statSync(bundlePath).size / 1024).toFixed(1);
      const queueNote = queueName ? `, JOBS queue binding=${queueName}` : "";
      console.log(
        `[bench dry-run] Bundled ${bundlePath} (${bundleSizeKb} KiB) for ${workerName} (Build Output v1 ready${queueNote}, no remote resources created).`,
      );
      return {
        dryRun: true,
        url: null,
        token,
        mode: "dry-run",
        workerName,
        dbName,
        dbId: null,
        queueName,
        queueId: null,
        tempDir,
        cleanup,
      };
    }

    console.log(`[bench] Creating remote EU D1 database ${dbName} ...`);
    const createOut = runCf(
      cfBin,
      ["d1", "create", "--name", dbName, "--jurisdiction", "eu", ...profileArgs],
      { cwd: tempDir },
    );
    dbId = parseD1CreateOutput(createOut);
    console.log(`[bench] Created EU D1 ${dbName} (${dbId}). Applying migrations ...`);

    runCf(cfBin, ["d1", "migrations", "apply", dbId, "--dir", migrationsDir, ...profileArgs], {
      cwd: tempDir,
    });

    if (queueName) {
      console.log(`[bench] Creating ephemeral EU Queue ${queueName} ...`);
      const queueOut = runCf(
        cfBin,
        ["queues", "create", "--queue-name", queueName, "--jurisdiction", "eu", ...profileArgs],
        { cwd: tempDir },
      );
      queueId = parseQueueCreateOutput(queueOut);
      console.log(`[bench] Created EU Queue ${queueName} (${queueId}).`);
    }

    writePrebuiltOutputConfig({ tempDir, workerName, dbName, dbId, queueName, includeEventRoom });
    const secretsPath = path.join(tempDir, "secrets.json");
    fs.writeFileSync(
      secretsPath,
      JSON.stringify({
        BENCH_TOKEN: token,
        SIGNING_SECRET: signingSecret,
        BETTER_AUTH_SECRET: betterAuthSecret,
      }),
      { mode: 0o600 },
    );

    console.log(`[bench] Deploying ephemeral Worker ${workerName} ...`);
    const deployOut = runCf(
      cfBin,
      [
        "deploy",
        "--prebuilt",
        "--no-provision",
        "--secrets-file",
        secretsPath,
        "-f",
        ...profileArgs,
      ],
      { cwd: tempDir },
    );
    workerDeployed = true;
    const url = parseDeployedWorkerUrl(deployOut, workerName);
    console.log(`[bench] Deployed ${url}. Waiting for /bench/health ...`);

    const health = await waitForHealth(url, token);
    console.log(
      `[bench] Healthy (${health.mode}, rateLimitBatch=${Boolean(health.rateLimitBatchSupported)}, realQueue=${Boolean(health.hasRealQueueBinding)}) at ${url}`,
    );

    return {
      dryRun: false,
      url,
      token,
      mode: health.mode,
      workerName,
      dbName,
      dbId,
      queueName,
      queueId,
      tempDir,
      cleanup,
    };
  } catch (error) {
    cleanup();
    throw error;
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const worktreePath = typeof args.worktree === "string" ? args.worktree : HARNESS_ROOT;
  const label = typeof args.label === "string" ? args.label : "arm";
  const dryRun = Boolean(args["dry-run"]);
  const withQueue = Boolean(args["with-queue"]);
  const profile = typeof args.profile === "string" ? args.profile : undefined;
  const keep = Boolean(args.keep);

  const deployment = await provisionBenchWorker({
    worktreePath,
    label,
    dryRun,
    withQueue,
    profile,
  });
  if (dryRun) {
    deployment.cleanup();
    return;
  }
  console.log(
    JSON.stringify(
      {
        url: deployment.url,
        mode: deployment.mode,
        workerName: deployment.workerName,
        dbName: deployment.dbName,
        dbId: deployment.dbId,
        ...(deployment.queueName
          ? { queueName: deployment.queueName, queueId: deployment.queueId }
          : {}),
        token: deployment.token,
      },
      null,
      2,
    ),
  );
  if (!keep) {
    console.log("[bench] Cleaning up ephemeral resources (pass --keep to retain) ...");
    deployment.cleanup();
  }
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectRun) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
