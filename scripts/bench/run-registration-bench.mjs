#!/usr/bin/env node
/**
 * Remote Cloudflare benchmark runner for event registration architectures,
 * production critical-path overhead, and populated-event index scaling.
 *
 * Suites (`--suite`):
 *   - `default`: concurrency ladder + child hard-cap + mixed cancel + idempotency
 *   - `prod`: full production path (`POST /bench/register-prod` with real auth
 *     lookup + D1 rate limiting + optional Queue) vs. direct `registerEventSignup`
 *   - `populated`: N=100 bursts on standalone and hard-capped child events
 *     pre-populated with 0..5,000 existing attendees, plus `EXPLAIN QUERY PLAN`
 *     and A/B benchmarking of `idx_event_attendees_event_original`
 *
 * Usage:
 *   # Direct against a deployed benchmark Worker:
 *   node scripts/bench/run-registration-bench.mjs --url https://...workers.dev --token <token>
 *
 *   # Ephemeral single worktree (provisions EU D1 + Worker, runs suite, tears down):
 *   node scripts/bench/run-registration-bench.mjs --ephemeral --worktree <path/to/worktree> --output /tmp/bench.json
 *
 *   # Full A/B comparison across baseline and candidate worktrees:
 *   node scripts/bench/run-registration-bench.mjs --compare --suite prod \
 *     --baseline-worktree <path/to/main> \
 *     --candidate-worktree <path/to/worktree> \
 *     --levels 10,50,100 --repeats 3 --output /tmp/prod-comparison.json
 *
 *   # Populated-event (0 -> 5,000) + composite index A/B on remote EU Cloudflare:
 *   node scripts/bench/run-registration-bench.mjs --ephemeral --suite populated \
 *     --worktree <path/to/worktree> --populated-counts 0,100,500,1000,5000 \
 *     --output /tmp/populated-bench.json
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "../lib/parse-args.mjs";
import { provisionBenchWorker } from "./deploy-bench-worker.mjs";

const DEFAULT_LEVELS = [10, 50, 100, 250, 500, 1000];
const DEFAULT_PROD_LEVELS = [10, 50, 100];
const DEFAULT_CHILD_BURST_LEVELS = [100, 250];
const DEFAULT_CHILD_CAP = 30;
const DEFAULT_POPULATED_COUNTS = [0, 100, 500, 1000, 5000];
const DEFAULT_POPULATED_CONCURRENCY = 100;
const REQUEST_TIMEOUT_MS = 30_000;
const POPULATE_TIMEOUT_MS = 90_000;
const VALID_SUITES = new Set(["default", "prod", "populated"]);

export const BENCH_THRESHOLDS = {
  maxP95MsAt100Concurrent: 500,
  maxOversubscriptions: 0,
  maxInvariantFailures: 0,
  maxOverloadErrorsAt100: 0,
  maxOtherErrors: 0,
};

export const INSTRUMENT_METADATA = {
  unitOfAnalysis:
    "One HTTP POST /bench/register (or /bench/cancel) request against a freshly seeded synthetic event in an isolated remote EU Cloudflare Worker + EU D1 database.",
  decides:
    "Whether pure-D1 atomic registration meets latency (< 500 ms p95 at 100 concurrent), zero-oversubscription, and zero-invariant-violation thresholds relative to baseline under real remote EU Cloudflare contention.",
  doesNotDecide:
    "Client browser rendering latency, Turnstile verification latency, Queue consumer throughput, or WebSocket fan-out scaling with thousands of concurrent viewers.",
  thresholds: BENCH_THRESHOLDS,
};

export function getInstrumentMetadata(suite) {
  if (suite === "prod") {
    return {
      suite: "prod",
      unitOfAnalysis:
        "One HTTP POST /bench/register-prod request (paired with a matched direct POST /bench/register baseline) executing parallel auth + event lookup, D1 rate limiting, and registerEventSignup on an isolated remote EU Worker + EU D1 database.",
      decides:
        "End-to-end production registration latency (p50/p95/p99), stage breakdown (preload, rate-limit, register), and overhead vs. direct registerEventSignup under remote EU Cloudflare concurrency with zero errors and zero invariant violations.",
      doesNotDecide:
        "Browser SSR latency, Turnstile external API latency, Queue consumer throughput, or WebSocket fan-out scaling.",
      thresholds: BENCH_THRESHOLDS,
    };
  }
  if (suite === "populated") {
    return {
      suite: "populated",
      unitOfAnalysis:
        "One HTTP registration request in a concurrent burst against an event pre-populated with K existing attendees (K in 0..5,000), measured with and without the experimental idx_event_attendees_event_original composite index on an isolated remote EU Worker + EU D1 database.",
      decides:
        "Whether registration latency degrades as existing attendee count scales from 0 to 5,000 on standalone and hard-capped child events, and whether idx_event_attendees_event_original converts child queries to covering-index scans and measurably reduces populated child-event latency.",
      doesNotDecide:
        "Write amplification on unrelated tables, production migration rollout timing, or browser rendering latency of large attendee lists.",
      thresholds: BENCH_THRESHOLDS,
    };
  }
  return {
    suite: "default",
    ...INSTRUMENT_METADATA,
  };
}

function percentile(sortedValues, p) {
  if (sortedValues.length === 0) return 0;
  const idx = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.ceil((p / 100) * sortedValues.length) - 1),
  );
  return Number(sortedValues[idx].toFixed(2));
}

function summarizeLatency(values) {
  if (values.length === 0) {
    return { count: 0, min: 0, p50: 0, p95: 0, p99: 0, max: 0, mean: 0 };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    count: sorted.length,
    min: Number(sorted[0].toFixed(2)),
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99),
    max: Number(sorted[sorted.length - 1].toFixed(2)),
    mean: Number((sum / sorted.length).toFixed(2)),
  };
}

async function benchRequest(
  baseUrl,
  token,
  method,
  routePath,
  body,
  { extraHeaders = null, timeoutMs = REQUEST_TIMEOUT_MS } = {},
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = performance.now();
  try {
    const headers = {
      Authorization: `Bearer ${token}`,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(extraHeaders ?? {}),
    };
    const response = await fetch(`${baseUrl}${routePath}`, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal,
    });
    const clientMs = Number((performance.now() - startedAt).toFixed(2));
    const text = await response.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = { rawText: text.slice(0, 300) };
    }
    return {
      status: response.status,
      ok: response.ok,
      clientMs,
      serverMs: typeof json?.serverMs === "number" ? json.serverMs : null,
      data: json,
      transportError: null,
    };
  } catch (error) {
    const clientMs = Number((performance.now() - startedAt).toFixed(2));
    return {
      status: 0,
      ok: false,
      clientMs,
      serverMs: null,
      data: null,
      transportError: error instanceof Error ? error.message : String(error),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function seedCell(baseUrl, token, options) {
  let lastRes = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await benchRequest(baseUrl, token, "POST", "/bench/seed", {
      runId: options.runId,
      standaloneMax: options.standaloneMax ?? 50,
      parentMax: options.parentMax ?? 500,
      childMax: options.childMax ?? DEFAULT_CHILD_CAP,
      reset: options.reset ?? true,
      ...(options.enableBilling ? { enableBilling: true } : {}),
      ...(options.seedAuthUser ? { seedAuthUser: true } : {}),
      ...(typeof options.seedAuthUsers === "number" && options.seedAuthUsers > 0
        ? { seedAuthUsers: options.seedAuthUsers }
        : {}),
    });
    if (res.ok && res.data?.ok) {
      return res.data;
    }
    lastRes = res;
    if (res.status === 404 || res.status === 500 || res.status === 502 || res.status === 503) {
      await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
      continue;
    }
    break;
  }
  throw new Error(`Seed failed (HTTP ${lastRes?.status}): ${JSON.stringify(lastRes?.data)}`);
}

async function populateEvent(baseUrl, token, { eventId, count, asParentOnly = false }) {
  if (count <= 0) {
    return { ok: true, inserted: 0, serverMs: 0, batchesExecuted: 0 };
  }
  let lastRes = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await benchRequest(
      baseUrl,
      token,
      "POST",
      "/bench/populate",
      { eventId, count, asParentOnly },
      { timeoutMs: POPULATE_TIMEOUT_MS },
    );
    if (res.ok && res.data?.ok) {
      return res.data;
    }
    lastRes = res;
    if (res.status === 500 || res.status === 502 || res.status === 503) {
      await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
      continue;
    }
    break;
  }
  throw new Error(
    `Populate failed for ${eventId} (count=${count}, HTTP ${lastRes?.status}): ${JSON.stringify(lastRes?.data)}`,
  );
}

async function toggleCompositeIndex(baseUrl, token, enabled) {
  let lastRes = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await benchRequest(baseUrl, token, "POST", "/bench/index-toggle", { enabled });
    if (res.ok && res.data?.ok) {
      return res.data;
    }
    lastRes = res;
    if (res.status === 500 || res.status === 502 || res.status === 503) {
      await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
      continue;
    }
    break;
  }
  throw new Error(
    `Index toggle (${enabled}) failed (HTTP ${lastRes?.status}): ${JSON.stringify(lastRes?.data)}`,
  );
}

async function fetchQueryPlan(baseUrl, token, { storageEventId, childEventId }) {
  const params = new URLSearchParams({ storageEventId });
  if (childEventId) params.set("childEventId", childEventId);
  const res = await benchRequest(baseUrl, token, "GET", `/bench/query-plan?${params.toString()}`);
  if (!res.ok || !res.data?.ok) {
    throw new Error(`Query plan failed (HTTP ${res.status}): ${JSON.stringify(res.data)}`);
  }
  return res.data;
}

const BILLING_DISPATCH_POLL_TIMEOUT_MS = 15_000;
const BILLING_DISPATCH_POLL_INTERVAL_MS = 250;

async function verifyCell(
  baseUrl,
  token,
  {
    storageEventId,
    childEventId,
    maxChild,
    expectBillingOutbox = false,
    expectBillingDispatched = false,
  },
) {
  const params = new URLSearchParams({ storageEventId });
  if (childEventId) params.set("childEventId", childEventId);
  if (typeof maxChild === "number" && maxChild > 0) params.set("maxChild", String(maxChild));
  if (expectBillingOutbox) params.set("expectBillingOutbox", "1");
  if (expectBillingDispatched) params.set("expectBillingDispatched", "1");
  let lastRes = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await benchRequest(baseUrl, token, "GET", `/bench/verify?${params.toString()}`);
    if (res.ok && res.data) {
      return res.data;
    }
    lastRes = res;
    if (res.status === 404 || res.status === 500 || res.status === 502 || res.status === 503) {
      await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
      continue;
    }
    break;
  }
  throw new Error(`Verify failed (HTTP ${lastRes?.status}): ${JSON.stringify(lastRes?.data)}`);
}

async function verifyCellWithBillingDrain(
  baseUrl,
  token,
  {
    storageEventId,
    childEventId,
    maxChild,
    expectBillingOutbox = false,
    expectBillingDispatched = false,
    maxWaitMs = BILLING_DISPATCH_POLL_TIMEOUT_MS,
    pollIntervalMs = BILLING_DISPATCH_POLL_INTERVAL_MS,
  },
) {
  const startedAt = performance.now();
  let verify = await verifyCell(baseUrl, token, {
    storageEventId,
    childEventId,
    maxChild,
    expectBillingOutbox,
    expectBillingDispatched,
  });
  if (!expectBillingOutbox || !expectBillingDispatched) {
    return { verify, billingDispatchDrainMs: null };
  }

  const deadline = startedAt + maxWaitMs;
  while (!verify.ok) {
    const totalAttendees = verify.invariants?.totalAttendees;
    const invoiceTotal = verify.outbox?.invoiceTotal ?? verify.invariants?.invoiceOutbox?.total;
    const invoicePending =
      verify.outbox?.invoicePending ?? verify.invariants?.invoiceOutbox?.pending ?? 0;
    const invoiceFailed =
      verify.outbox?.invoiceFailed ?? verify.invariants?.invoiceOutbox?.failed ?? 0;
    const stillDraining =
      typeof totalAttendees === "number" &&
      invoiceTotal === totalAttendees &&
      invoiceFailed === 0 &&
      invoicePending > 0;
    if (!stillDraining || performance.now() >= deadline) {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    verify = await verifyCell(baseUrl, token, {
      storageEventId,
      childEventId,
      maxChild,
      expectBillingOutbox,
      expectBillingDispatched,
    });
  }

  return {
    verify,
    billingDispatchDrainMs: Number((performance.now() - startedAt).toFixed(2)),
  };
}

export function summarizeOutcomes(responses, wallMs) {
  const clientLatencies = [];
  const serverLatencies = [];
  const preloadLatencies = [];
  const rateLimitLatencies = [];
  const registerLatencies = [];
  let accepted = 0;
  let businessRejected = 0;
  let httpOverloadErrors = 0;
  let otherErrors = 0;
  let authenticatedCount = 0;
  const codeCounts = {};
  const rateLimitPaths = new Set();
  const queueModes = new Set();
  const errorSamples = [];

  for (const res of responses) {
    clientLatencies.push(res.clientMs);
    if (res.serverMs !== null) serverLatencies.push(res.serverMs);
    if (res.data?.timingsMs) {
      if (typeof res.data.timingsMs.preloadMs === "number") {
        preloadLatencies.push(res.data.timingsMs.preloadMs);
      }
      if (typeof res.data.timingsMs.rateLimitMs === "number") {
        rateLimitLatencies.push(res.data.timingsMs.rateLimitMs);
      }
      if (typeof res.data.timingsMs.registerMs === "number") {
        registerLatencies.push(res.data.timingsMs.registerMs);
      }
    }
    if (res.status === 200 && res.data?.authenticated === true) authenticatedCount++;
    if (typeof res.data?.rateLimitPath === "string") rateLimitPaths.add(res.data.rateLimitPath);
    if (typeof res.data?.queueMode === "string") queueModes.add(res.data.queueMode);

    if (res.transportError) {
      otherErrors++;
      if (errorSamples.length < 5) errorSamples.push(`transport: ${res.transportError}`);
      continue;
    }

    if (res.status === 200 && res.data?.ok === true) {
      accepted++;
      continue;
    }

    if (res.status === 200 && res.data?.ok === false && typeof res.data.code === "string") {
      businessRejected++;
      codeCounts[res.data.code] = (codeCounts[res.data.code] ?? 0) + 1;
      continue;
    }

    if (res.status === 503 || res.status === 429 || res.data?.overloaded === true) {
      httpOverloadErrors++;
      if (errorSamples.length < 5) {
        errorSamples.push(
          `HTTP ${res.status}: ${res.data?.error ?? res.data?.rawText ?? "overload"}`,
        );
      }
      continue;
    }

    otherErrors++;
    if (errorSamples.length < 5) {
      errorSamples.push(`HTTP ${res.status}: ${res.data?.error ?? res.data?.rawText ?? "error"}`);
    }
  }

  const wallSec = Math.max(wallMs / 1000, 0.001);
  return {
    totalRequests: responses.length,
    accepted,
    businessRejected,
    httpOverloadErrors,
    otherErrors,
    authenticatedCount,
    rateLimitPath: rateLimitPaths.size > 0 ? Array.from(rateLimitPaths).join(",") : null,
    queueMode: queueModes.size > 0 ? Array.from(queueModes).join(",") : null,
    codeCounts,
    errorSamples,
    wallMs: Number(wallMs.toFixed(2)),
    successfulReqPerSec: Number((accepted / wallSec).toFixed(2)),
    clientLatencyMs: summarizeLatency(clientLatencies),
    serverLatencyMs: summarizeLatency(serverLatencies),
    ...(preloadLatencies.length > 0
      ? {
          stageLatencyMs: {
            preload: summarizeLatency(preloadLatencies),
            rateLimit: summarizeLatency(rateLimitLatencies),
            register: summarizeLatency(registerLatencies),
          },
        }
      : {}),
  };
}

/**
 * Single-cell smoke + positive & negative controls run before the default sweep.
 */
async function runDefaultControls(baseUrl, token) {
  const controls = [];

  const unauthRes = await benchRequest(
    baseUrl,
    "wrong-token-negative-control",
    "GET",
    "/bench/health",
  );
  controls.push({
    name: "auth_rejects_invalid_token",
    kind: "negative",
    passed: unauthRes.status === 401,
    detail: `HTTP ${unauthRes.status}`,
  });

  const seed = await seedCell(baseUrl, token, {
    runId: `ctrl_${crypto.randomBytes(3).toString("hex")}`,
    standaloneMax: 10,
    childMax: 1,
    reset: true,
  });
  const singleRes = await benchRequest(baseUrl, token, "POST", "/bench/register", {
    eventSlug: seed.standalone.slug,
    firstName: "Smoke",
    lastName: "Control",
    email: "smoke-control@bench.invalid",
    anonymous: false,
    preferences: {},
  });
  const singleVerify = await verifyCell(baseUrl, token, { storageEventId: seed.standalone.id });
  controls.push({
    name: "single_registration_positive",
    kind: "positive",
    passed:
      singleRes.status === 200 &&
      singleRes.data?.ok === true &&
      singleRes.data?.attendeeNr === 10 &&
      singleVerify.ok === true &&
      singleVerify.invariants.totalAttendees === 1,
    detail: `attendeeNr=${singleRes.data?.attendeeNr}, verifyOk=${singleVerify.ok}, clientMs=${singleRes.clientMs}, serverMs=${singleRes.serverMs}`,
  });

  const dupRes = await benchRequest(baseUrl, token, "POST", "/bench/register", {
    eventSlug: seed.standalone.slug,
    firstName: "Smoke",
    lastName: "Duplicate",
    email: "smoke-control@bench.invalid",
    anonymous: false,
    preferences: {},
  });
  controls.push({
    name: "duplicate_email_negative",
    kind: "negative",
    passed:
      dupRes.status === 200 && dupRes.data?.ok === false && dupRes.data?.code === "duplicate_email",
    detail: `code=${dupRes.data?.code ?? dupRes.status}`,
  });

  const raceResponses = await Promise.all([
    benchRequest(baseUrl, token, "POST", "/bench/register", {
      eventSlug: seed.child.slug,
      firstName: "Race",
      lastName: "One",
      email: "race-ctrl-1@bench.invalid",
      anonymous: false,
      preferences: {},
    }),
    benchRequest(baseUrl, token, "POST", "/bench/register", {
      eventSlug: seed.child.slug,
      firstName: "Race",
      lastName: "Two",
      email: "race-ctrl-2@bench.invalid",
      anonymous: false,
      preferences: {},
    }),
  ]);
  const raceVerify = await verifyCell(baseUrl, token, {
    storageEventId: seed.parent.id,
    childEventId: seed.child.id,
    maxChild: 1,
  });
  const raceAccepted = raceResponses.filter((r) => r.status === 200 && r.data?.ok === true).length;
  const raceFull = raceResponses.filter(
    (r) => r.status === 200 && r.data?.ok === false && r.data?.code === "child_event_full",
  ).length;
  controls.push({
    name: "child_cap1_oversubscribe_negative",
    kind: "negative",
    passed:
      raceAccepted === 1 &&
      raceFull === 1 &&
      raceVerify.ok === true &&
      raceVerify.invariants.childAttendees === 1,
    detail: `accepted=${raceAccepted}, child_event_full=${raceFull}, childAttendees=${raceVerify.invariants.childAttendees}`,
  });

  return {
    allPassed: controls.every((c) => c.passed),
    controls,
  };
}

/**
 * Pre-sweep controls for `--suite prod`: verifies token auth, real Better Auth
 * session resolution + prod registration, duplicate rejection, and D1 rate-limit enforcement.
 */
async function runProdControls(baseUrl, token, { authMode, simulateQueueMs }) {
  const controls = [];

  const unauthRes = await benchRequest(
    baseUrl,
    "wrong-token-negative-control",
    "GET",
    "/bench/health",
  );
  controls.push({
    name: "auth_rejects_invalid_token",
    kind: "negative",
    passed: unauthRes.status === 401,
    detail: `HTTP ${unauthRes.status}`,
  });

  const runId = `pctrl_${crypto.randomBytes(3).toString("hex")}`;
  const seed = await seedCell(baseUrl, token, {
    runId,
    standaloneMax: 50,
    childMax: 1,
    reset: true,
    ...(authMode === "authenticated" ? { seedAuthUsers: 2 } : {}),
  });
  const authUsers = Array.isArray(seed.authUsers) ? seed.authUsers : [];
  const authUser = authUsers[0] ?? seed.authUser ?? null;
  const rlAuthUser = authUsers[1] ?? authUser;

  const singleRes = await benchRequest(baseUrl, token, "POST", "/bench/register-prod", {
    eventSlug: seed.standalone.slug,
    firstName: "Prod",
    lastName: "Control",
    email: "prod-control@bench.invalid",
    anonymous: false,
    preferences: {},
    clientKey: `bench-ctrl-${runId}-1`,
    ...(authUser?.sessionCookie ? { sessionCookie: authUser.sessionCookie } : {}),
    ...(simulateQueueMs > 0 ? { simulateQueueMs } : {}),
  });
  const singleVerify = await verifyCell(baseUrl, token, { storageEventId: seed.standalone.id });
  const expectedAuth = authMode === "authenticated";
  controls.push({
    name: "prod_single_registration_positive",
    kind: "positive",
    passed:
      singleRes.status === 200 &&
      singleRes.data?.ok === true &&
      singleRes.data?.attendeeNr === 10 &&
      singleRes.data?.authenticated === expectedAuth &&
      singleVerify.ok === true &&
      singleVerify.invariants.totalAttendees === 1,
    detail: `attendeeNr=${singleRes.data?.attendeeNr}, auth=${singleRes.data?.authenticated}, rlPath=${singleRes.data?.rateLimitPath}, queue=${singleRes.data?.queueMode}, serverMs=${singleRes.serverMs}`,
  });

  const dupRes = await benchRequest(baseUrl, token, "POST", "/bench/register-prod", {
    eventSlug: seed.standalone.slug,
    firstName: "Prod",
    lastName: "Duplicate",
    email: "prod-control@bench.invalid",
    anonymous: false,
    preferences: {},
    clientKey: `bench-ctrl-${runId}-2`,
    ...(authUser?.sessionCookie ? { sessionCookie: authUser.sessionCookie } : {}),
  });
  controls.push({
    name: "prod_duplicate_email_negative",
    kind: "negative",
    passed:
      dupRes.status === 200 && dupRes.data?.ok === false && dupRes.data?.code === "duplicate_email",
    detail: `code=${dupRes.data?.code ?? dupRes.status}`,
  });

  // Negative control: exhaust the per-event D1 rate limit for the active auth mode
  // (30/10m for authenticated users, 60/10m for anonymous no-CAPTCHA visitors)
  // and confirm the next request returns code=rate_limited.
  const rateLimitThreshold = expectedAuth ? 30 : 60;
  const sharedClientKey = `bench-rl-ctrl-${runId}`;
  const probePayload = {
    eventSlug: seed.standalone.slug,
    firstName: "Rate",
    lastName: "Probe",
    email: "prod-control@bench.invalid",
    anonymous: false,
    preferences: {},
    clientKey: sharedClientKey,
    ...(expectedAuth && rlAuthUser?.sessionCookie
      ? { sessionCookie: rlAuthUser.sessionCookie }
      : {}),
  };
  const probeResponses = [];
  for (let offset = 0; offset < rateLimitThreshold; offset += 30) {
    const batchLen = Math.min(30, rateLimitThreshold - offset);
    const batch = await Promise.all(
      Array.from({ length: batchLen }, () =>
        benchRequest(baseUrl, token, "POST", "/bench/register-prod", probePayload),
      ),
    );
    probeResponses.push(...batch);
  }
  const prematureLimited = probeResponses.filter(
    (res) => res.status === 200 && res.data?.code === "rate_limited",
  ).length;
  const limitedRes = await benchRequest(baseUrl, token, "POST", "/bench/register-prod", {
    eventSlug: seed.standalone.slug,
    firstName: "Rate",
    lastName: "Blocked",
    email: "prod-rl-blocked@bench.invalid",
    anonymous: false,
    preferences: {},
    clientKey: sharedClientKey,
    ...(expectedAuth && rlAuthUser?.sessionCookie
      ? { sessionCookie: rlAuthUser.sessionCookie }
      : {}),
  });
  controls.push({
    name: "prod_rate_limit_enforced_negative",
    kind: "negative",
    passed:
      prematureLimited === 0 &&
      limitedRes.status === 200 &&
      limitedRes.data?.ok === false &&
      limitedRes.data?.code === "rate_limited" &&
      limitedRes.data?.authenticated === expectedAuth,
    detail: `limit=${rateLimitThreshold}, prematureLimited=${prematureLimited}, nextCode=${limitedRes.data?.code ?? limitedRes.status}, auth=${limitedRes.data?.authenticated}, rlPath=${limitedRes.data?.rateLimitPath}`,
  });

  return {
    allPassed: controls.every((c) => c.passed),
    controls,
  };
}

/**
 * Pre-sweep controls for `--suite populated`: verifies token auth, bulk populate
 * invariants, composite index toggle + EXPLAIN QUERY PLAN reflection, and child cap=1 race.
 */
async function runPopulatedControls(baseUrl, token) {
  const controls = [];

  const unauthRes = await benchRequest(
    baseUrl,
    "wrong-token-negative-control",
    "GET",
    "/bench/health",
  );
  controls.push({
    name: "auth_rejects_invalid_token",
    kind: "negative",
    passed: unauthRes.status === 401,
    detail: `HTTP ${unauthRes.status}`,
  });

  const runId = `popctrl_${crypto.randomBytes(3).toString("hex")}`;
  const seed = await seedCell(baseUrl, token, {
    runId,
    standaloneMax: 50,
    parentMax: 500,
    childMax: 1,
    reset: true,
  });

  const popRes = await populateEvent(baseUrl, token, { eventId: seed.standalone.id, count: 20 });
  const popVerify = await verifyCell(baseUrl, token, { storageEventId: seed.standalone.id });
  controls.push({
    name: "populate_and_verify_positive",
    kind: "positive",
    passed:
      popRes.ok === true &&
      popRes.inserted === 20 &&
      popVerify.ok === true &&
      popVerify.invariants.totalAttendees === 20 &&
      popVerify.invariants.step10Violations === 0 &&
      popVerify.invariants.counterConsistent === true,
    detail: `inserted=${popRes.inserted}, total=${popVerify.invariants.totalAttendees}, serverMs=${popRes.serverMs}`,
  });

  await toggleCompositeIndex(baseUrl, token, false);
  const planOff = await fetchQueryPlan(baseUrl, token, {
    storageEventId: seed.parent.id,
    childEventId: seed.child.id,
  });
  await toggleCompositeIndex(baseUrl, token, true);
  const planOn = await fetchQueryPlan(baseUrl, token, {
    storageEventId: seed.parent.id,
    childEventId: seed.child.id,
  });
  await toggleCompositeIndex(baseUrl, token, false);
  const onPlanText = JSON.stringify(planOn.plans.childCapCount);
  controls.push({
    name: "index_toggle_and_query_plan_positive",
    kind: "positive",
    passed:
      planOff.hasCompositeIndex === false &&
      planOn.hasCompositeIndex === true &&
      onPlanText.includes("idx_event_attendees_event_original"),
    detail: `off=${planOff.hasCompositeIndex}, on=${planOn.hasCompositeIndex}, usesIndex=${onPlanText.includes("idx_event_attendees_event_original")}`,
  });

  const raceResponses = await Promise.all([
    benchRequest(baseUrl, token, "POST", "/bench/register", {
      eventSlug: seed.child.slug,
      firstName: "PopRace",
      lastName: "One",
      email: "pop-race-1@bench.invalid",
      anonymous: false,
      preferences: {},
    }),
    benchRequest(baseUrl, token, "POST", "/bench/register", {
      eventSlug: seed.child.slug,
      firstName: "PopRace",
      lastName: "Two",
      email: "pop-race-2@bench.invalid",
      anonymous: false,
      preferences: {},
    }),
  ]);
  const raceVerify = await verifyCell(baseUrl, token, {
    storageEventId: seed.parent.id,
    childEventId: seed.child.id,
    maxChild: 1,
  });
  const raceAccepted = raceResponses.filter((r) => r.status === 200 && r.data?.ok === true).length;
  const raceFull = raceResponses.filter(
    (r) => r.status === 200 && r.data?.ok === false && r.data?.code === "child_event_full",
  ).length;
  controls.push({
    name: "child_cap1_oversubscribe_negative",
    kind: "negative",
    passed:
      raceAccepted === 1 &&
      raceFull === 1 &&
      raceVerify.ok === true &&
      raceVerify.invariants.childAttendees === 1,
    detail: `accepted=${raceAccepted}, child_event_full=${raceFull}, childAttendees=${raceVerify.invariants.childAttendees}`,
  });

  return {
    allPassed: controls.every((c) => c.passed),
    controls,
  };
}

async function runCellWithRetry(name, runner) {
  let retries = 0;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const result = await runner();
      return {
        name,
        stopReason: retries > 0 ? "retried_and_completed" : "completed",
        retries,
        ...result,
      };
    } catch (error) {
      if (attempt === 0) {
        retries++;
        console.warn(
          `[bench] Transient setup/transport failure in cell "${name}", retrying once: ${error instanceof Error ? error.message : String(error)}`,
        );
        continue;
      }
      return {
        name,
        stopReason: "errored",
        retries,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
}

async function runStandaloneConcurrencyCell(baseUrl, token, concurrency) {
  const runId = `std${concurrency}_${crypto.randomBytes(3).toString("hex")}`;
  const seed = await seedCell(baseUrl, token, {
    runId,
    standaloneMax: 50,
    reset: true,
  });

  const startedAt = performance.now();
  const responses = await Promise.all(
    Array.from({ length: concurrency }, (_, idx) =>
      benchRequest(baseUrl, token, "POST", "/bench/register", {
        eventSlug: seed.standalone.slug,
        firstName: "Bench",
        lastName: `User${idx}`,
        email: `std-${runId}-${idx}@bench.invalid`,
        anonymous: idx % 5 === 0,
        preferences: {},
      }),
    ),
  );
  const wallMs = performance.now() - startedAt;
  const summary = summarizeOutcomes(responses, wallMs);
  const verify = await verifyCell(baseUrl, token, { storageEventId: seed.standalone.id });

  const reserveCount = responses.filter(
    (r) => r.status === 200 && r.data?.ok === true && r.data?.isReserveOverflow === true,
  ).length;
  const confirmedCount = responses.filter(
    (r) => r.status === 200 && r.data?.ok === true && r.data?.isReserveOverflow === false,
  ).length;

  return {
    kind: "standalone_concurrency",
    pathKind: "direct",
    initialExisting: 0,
    concurrency,
    confirmedCount,
    reserveCount,
    ...summary,
    verify,
  };
}

async function runProdConcurrencyCell(
  baseUrl,
  token,
  concurrency,
  {
    authMode = "authenticated",
    simulateQueueMs = 0,
    target = "standalone",
    childCap = 30,
    enableBilling = false,
  } = {},
) {
  const runId = `prod${target === "child" ? "c" : "s"}${enableBilling ? "b" : ""}${concurrency}_${crypto.randomBytes(3).toString("hex")}`;
  const seedAuthUsersCount = authMode === "authenticated" ? Math.min(concurrency, 500) : 0;
  const seed = await seedCell(baseUrl, token, {
    runId,
    standaloneMax: 50,
    parentMax: 500,
    childMax: childCap,
    reset: true,
    enableBilling,
    seedAuthUsers: seedAuthUsersCount,
  });
  const authUsers = Array.isArray(seed.authUsers) ? seed.authUsers : [];
  const targetSlug = target === "child" ? seed.child.slug : seed.standalone.slug;

  const startedAt = performance.now();
  const responses = await Promise.all(
    Array.from({ length: concurrency }, (_, idx) => {
      const userEntry =
        authMode === "authenticated" && authUsers.length > 0
          ? authUsers[idx % authUsers.length]
          : null;
      return benchRequest(baseUrl, token, "POST", "/bench/register-prod", {
        eventSlug: targetSlug,
        firstName: "Prod",
        lastName: `User${idx}`,
        email: `prod-${runId}-${idx}@bench.invalid`,
        anonymous: idx % 5 === 0,
        preferences: {},
        clientKey: `bench-${runId}-ip-${idx}`,
        ...(userEntry?.sessionCookie ? { sessionCookie: userEntry.sessionCookie } : {}),
        ...(simulateQueueMs > 0 ? { simulateQueueMs } : {}),
      });
    }),
  );
  const wallMs = performance.now() - startedAt;
  const summary = summarizeOutcomes(responses, wallMs);
  const { verify, billingDispatchDrainMs } =
    target === "child"
      ? await verifyCellWithBillingDrain(baseUrl, token, {
          storageEventId: seed.parent.id,
          childEventId: seed.child.id,
          maxChild: childCap,
          expectBillingOutbox: enableBilling,
          expectBillingDispatched: enableBilling,
        })
      : await verifyCellWithBillingDrain(baseUrl, token, {
          storageEventId: seed.standalone.id,
          expectBillingOutbox: enableBilling,
          expectBillingDispatched: enableBilling,
        });

  return {
    kind: target === "child" ? "prod_child_hard_cap" : "prod_concurrency",
    pathKind: "prod",
    authMode,
    authUsersSeeded: authUsers.length,
    billingEnabled: enableBilling,
    ...(billingDispatchDrainMs !== null ? { billingDispatchDrainMs } : {}),
    initialExisting: 0,
    concurrency,
    ...(target === "child" ? { maxChild: childCap } : {}),
    ...summary,
    verify,
  };
}

async function runPopulatedCell(
  baseUrl,
  token,
  {
    target,
    existingCount,
    concurrency,
    childCap,
    compositeIndexEnabled,
    useProdPath = false,
    simulateQueueMs = 0,
  },
) {
  const runId = `pop${target === "child" ? "c" : "s"}${existingCount}_${crypto.randomBytes(3).toString("hex")}`;
  const maxChild = existingCount + childCap;
  const seed = await seedCell(baseUrl, token, {
    runId,
    standaloneMax: existingCount + 50,
    parentMax: existingCount + 500,
    childMax: maxChild,
    reset: true,
    ...(useProdPath ? { seedAuthUsers: Math.min(concurrency, 500) } : {}),
  });

  const targetEvent = target === "child" ? seed.child : seed.standalone;
  const pop = await populateEvent(baseUrl, token, {
    eventId: targetEvent.id,
    count: existingCount,
  });

  const authUsers = Array.isArray(seed.authUsers) ? seed.authUsers : [];
  const endpoint = useProdPath ? "/bench/register-prod" : "/bench/register";

  const startedAt = performance.now();
  const responses = await Promise.all(
    Array.from({ length: concurrency }, (_, idx) => {
      const userEntry =
        useProdPath && authUsers.length > 0 ? authUsers[idx % authUsers.length] : null;
      return benchRequest(baseUrl, token, "POST", endpoint, {
        eventSlug: targetEvent.slug,
        firstName: "Burst",
        lastName: `User${idx}`,
        email: `pop-burst-${runId}-${idx}@bench.invalid`,
        anonymous: false,
        preferences: {},
        ...(useProdPath
          ? {
              clientKey: `bench-${runId}-ip-${idx}`,
              ...(userEntry?.sessionCookie ? { sessionCookie: userEntry.sessionCookie } : {}),
              ...(simulateQueueMs > 0 ? { simulateQueueMs } : {}),
            }
          : {}),
      });
    }),
  );
  const wallMs = performance.now() - startedAt;
  const summary = summarizeOutcomes(responses, wallMs);

  const verify =
    target === "child"
      ? await verifyCell(baseUrl, token, {
          storageEventId: seed.parent.id,
          childEventId: seed.child.id,
          maxChild,
        })
      : await verifyCell(baseUrl, token, { storageEventId: seed.standalone.id });

  return {
    kind: target === "child" ? "populated_child" : "populated_standalone",
    target,
    existingCount,
    initialExisting: existingCount,
    compositeIndexEnabled,
    populateMs: pop.serverMs ?? 0,
    concurrency,
    ...(useProdPath ? { authMode: "authenticated" } : {}),
    ...(target === "child" ? { maxChild, openSeats: childCap } : {}),
    ...summary,
    verify,
  };
}

async function runChildHardCapCell(baseUrl, token, concurrency, maxChild) {
  const runId = `chd${concurrency}_${crypto.randomBytes(3).toString("hex")}`;
  const seed = await seedCell(baseUrl, token, {
    runId,
    parentMax: 500,
    childMax: maxChild,
    reset: true,
  });

  const startedAt = performance.now();
  const responses = await Promise.all(
    Array.from({ length: concurrency }, (_, idx) => {
      const includeAvec = idx % 4 === 0;
      return benchRequest(baseUrl, token, "POST", "/bench/register", {
        eventSlug: seed.child.slug,
        firstName: "Child",
        lastName: `Racer${idx}`,
        email: `chd-${runId}-${idx}@bench.invalid`,
        anonymous: false,
        preferences: {},
        ...(includeAvec
          ? {
              avec: {
                firstName: "Avec",
                lastName: `Partner${idx}`,
                email: `chd-avec-${runId}-${idx}@bench.invalid`,
                anonymous: false,
                preferences: {},
              },
            }
          : {}),
      });
    }),
  );
  const wallMs = performance.now() - startedAt;
  const summary = summarizeOutcomes(responses, wallMs);
  const verify = await verifyCell(baseUrl, token, {
    storageEventId: seed.parent.id,
    childEventId: seed.child.id,
    maxChild,
  });

  return {
    kind: "child_hard_cap",
    initialExisting: 0,
    includesAvec: true,
    concurrency,
    maxChild,
    ...summary,
    verify,
  };
}

async function runMixedRegisterCancelCell(baseUrl, token) {
  const runId = `mix_${crypto.randomBytes(3).toString("hex")}`;
  const maxChild = 30;
  const initialSeeds = 25;
  const incomingRegistrations = 60;
  const seed = await seedCell(baseUrl, token, {
    runId,
    parentMax: 500,
    childMax: maxChild,
    reset: true,
  });

  const seededAttendees = [];
  for (let i = 0; i < initialSeeds; i++) {
    const email = `mix-seed-${runId}-${i}@bench.invalid`;
    const res = await benchRequest(baseUrl, token, "POST", "/bench/register", {
      eventSlug: seed.child.slug,
      firstName: "Initial",
      lastName: `Seat${i}`,
      email,
      anonymous: false,
      preferences: {},
    });
    if (res.status === 200 && res.data?.ok) {
      seededAttendees.push({ attendeeId: res.data.attendeeId, email });
    }
  }

  const startedAt = performance.now();
  const [cancelResponses, regResponses] = await Promise.all([
    Promise.all(
      seededAttendees.map((item) =>
        benchRequest(baseUrl, token, "POST", "/bench/cancel", {
          eventSlug: seed.child.slug,
          eventId: seed.child.id,
          attendeeId: item.attendeeId,
          email: item.email,
        }),
      ),
    ),
    Promise.all(
      Array.from({ length: incomingRegistrations }, (_, idx) =>
        benchRequest(baseUrl, token, "POST", "/bench/register", {
          eventSlug: seed.child.slug,
          firstName: "Incoming",
          lastName: `User${idx}`,
          email: `mix-new-${runId}-${idx}@bench.invalid`,
          anonymous: false,
          preferences: {},
        }),
      ),
    ),
  ]);
  const wallMs = performance.now() - startedAt;
  const cancelSummary = summarizeOutcomes(cancelResponses, wallMs);
  const regSummary = summarizeOutcomes(regResponses, wallMs);
  const verify = await verifyCell(baseUrl, token, {
    storageEventId: seed.parent.id,
    childEventId: seed.child.id,
    maxChild,
  });

  return {
    kind: "mixed_register_cancel",
    concurrency: seededAttendees.length + incomingRegistrations,
    maxChild,
    initialSeeded: seededAttendees.length,
    cancellations: cancelSummary,
    ...regSummary,
    verify,
  };
}

async function runIdempotencyBurstCell(baseUrl, token) {
  const runId = `idem_${crypto.randomBytes(3).toString("hex")}`;
  const burstSize = 20;
  const seed = await seedCell(baseUrl, token, {
    runId,
    standaloneMax: 50,
    reset: true,
  });

  const sharedKey = `bench-idempotency-key-${runId}`;
  const startedAt = performance.now();
  const responses = await Promise.all(
    Array.from({ length: burstSize }, () =>
      benchRequest(baseUrl, token, "POST", "/bench/register", {
        eventSlug: seed.standalone.slug,
        firstName: "Idempotent",
        lastName: "User",
        email: `idem-${runId}@bench.invalid`,
        anonymous: false,
        idempotencyKey: sharedKey,
        preferences: {},
      }),
    ),
  );
  const wallMs = performance.now() - startedAt;
  const summary = summarizeOutcomes(responses, wallMs);
  const verify = await verifyCell(baseUrl, token, { storageEventId: seed.standalone.id });
  const uniqueAttendeeIds = Array.from(
    new Set(
      responses
        .filter((r) => r.status === 200 && r.data?.ok && r.data?.attendeeId)
        .map((r) => r.data.attendeeId),
    ),
  );
  const idempotencyPassed =
    summary.accepted === burstSize &&
    summary.businessRejected === 0 &&
    summary.httpOverloadErrors === 0 &&
    summary.otherErrors === 0 &&
    uniqueAttendeeIds.length === 1 &&
    verify.invariants.totalAttendees === 1 &&
    verify.ok;

  return {
    kind: "idempotency_burst",
    concurrency: burstSize,
    uniqueAttendeeIdsCount: uniqueAttendeeIds.length,
    idempotencyPassed,
    ...summary,
    verify,
  };
}

const UNCAPPED_REGISTRATION_KINDS = new Set([
  "standalone_concurrency",
  "prod_concurrency",
  "prod_registration",
  "populated_standalone",
]);

const HARD_CAPPED_CHILD_KINDS = new Set([
  "child_hard_cap",
  "populated_child",
  "prod_child_hard_cap",
]);

function isStressCell(cell) {
  return cell.isStress === true || (typeof cell.concurrency === "number" && cell.concurrency > 100);
}

function hasValidLatencySample(latency) {
  return (
    typeof latency?.p95 === "number" &&
    Number.isFinite(latency.p95) &&
    latency.p95 > 0 &&
    (typeof latency.count !== "number" || latency.count > 0)
  );
}

function checkBillingOutbox(cell, invariants) {
  if (cell.billingEnabled !== true) return { ok: true, reason: null };
  const totalAttendees = invariants?.totalAttendees;
  const invoiceTotal = cell.verify?.outbox?.invoiceTotal ?? invariants?.invoiceOutbox?.total;
  const invoiceDispatched =
    cell.verify?.outbox?.invoiceDispatched ?? invariants?.invoiceOutbox?.dispatched;
  const invoicePending = cell.verify?.outbox?.invoicePending ?? invariants?.invoiceOutbox?.pending;
  const invoiceFailed =
    cell.verify?.outbox?.invoiceFailed ?? invariants?.invoiceOutbox?.failed ?? 0;

  if (typeof totalAttendees !== "number" || typeof invoiceTotal !== "number") {
    return {
      ok: false,
      reason: `missing billing outbox counts (invoiceTotal=${invoiceTotal ?? "missing"}, totalAttendees=${totalAttendees ?? "missing"})`,
    };
  }
  if (invoiceTotal !== totalAttendees) {
    return {
      ok: false,
      reason: `invoiceTotal=${invoiceTotal} !== totalAttendees=${totalAttendees}`,
    };
  }
  if (invoiceFailed !== 0) {
    return {
      ok: false,
      reason: `invoiceFailed=${invoiceFailed} !== 0`,
    };
  }
  if (
    typeof invoiceDispatched !== "number" ||
    invoiceDispatched !== totalAttendees ||
    (typeof invoicePending === "number" && invoicePending !== 0)
  ) {
    return {
      ok: false,
      reason: `billing jobs not fully dispatched (dispatched=${invoiceDispatched ?? "missing"}, pending=${invoicePending ?? "missing"}, expected=${totalAttendees})`,
    };
  }
  return { ok: true, reason: null };
}

export function evaluateSuiteVerdict(armResult) {
  const suite = armResult.suite ?? "default";
  const cells = Array.isArray(armResult.cells) ? armResult.cells : [];

  const nonBilledProd100 = cells.filter(
    (c) =>
      c.stopReason !== "errored" &&
      (c.kind === "prod_concurrency" || c.kind === "prod_registration") &&
      c.concurrency === 100 &&
      !c.billingEnabled,
  );
  const primaryCells100 = cells.filter((c) => {
    if (c.stopReason === "errored") return false;
    if (suite === "prod") {
      if (nonBilledProd100.length > 0) {
        return (
          (c.kind === "prod_concurrency" || c.kind === "prod_registration") &&
          c.concurrency === 100 &&
          !c.billingEnabled
        );
      }
      return (
        (c.kind === "prod_concurrency" || c.kind === "prod_registration") && c.concurrency === 100
      );
    }
    if (suite === "populated") return c.kind === "populated_child" && c.compositeIndexEnabled;
    return c.kind === "standalone_concurrency" && c.concurrency === 100;
  });

  const oversubscriptions = cells.filter(
    (c) => c.verify?.invariants?.oversubscribed === true,
  ).length;
  const invariantFailures = cells.reduce(
    (acc, c) => acc + (c.verify?.failures?.length ?? 0) + (c.stopReason === "errored" ? 1 : 0),
    0,
  );
  const idempotencyCell = cells.find((c) => c.kind === "idempotency_burst");
  const idempotencyOk = idempotencyCell ? Boolean(idempotencyCell.idempotencyPassed) : true;

  let expectedAcceptancesOk = cells.length > 0;
  let rejectionReasonsOk = true;
  let persistedCountsOk = cells.length > 0;
  let authenticatedResolutionOk = true;
  let serverLatencyMeasuredOk = primaryCells100.length > 0;
  const checkFailures = [];

  if (primaryCells100.length === 0) {
    checkFailures.push(
      `primary_latency: no completed primary N=100 cell present for suite=${suite}`,
    );
  }

  for (const c of cells) {
    const cellLabel = c.name ?? c.kind ?? "unknown_cell";
    if (c.stopReason === "errored") {
      expectedAcceptancesOk = false;
      persistedCountsOk = false;
      checkFailures.push(`${cellLabel}: cell errored (${c.error ?? "unknown"})`);
      continue;
    }

    const stressCell = isStressCell(c);
    const totalRequests = typeof c.totalRequests === "number" ? c.totalRequests : 0;
    const accepted = typeof c.accepted === "number" ? c.accepted : 0;
    const businessRejected = typeof c.businessRejected === "number" ? c.businessRejected : 0;
    const httpOverloadErrors = typeof c.httpOverloadErrors === "number" ? c.httpOverloadErrors : 0;
    const cancelOverloadErrors =
      typeof c.cancellations?.httpOverloadErrors === "number"
        ? c.cancellations.httpOverloadErrors
        : 0;
    const initialExisting =
      typeof c.initialExisting === "number"
        ? c.initialExisting
        : typeof c.existingCount === "number"
          ? c.existingCount
          : 0;
    const codeCounts = c.codeCounts && typeof c.codeCounts === "object" ? c.codeCounts : {};
    const rejectedCodes = Object.keys(codeCounts).filter((code) => (codeCounts[code] ?? 0) > 0);
    const totalCodedRejections = rejectedCodes.reduce(
      (acc, code) => acc + Number(codeCounts[code] ?? 0),
      0,
    );
    const invariants = c.verify?.invariants ?? null;

    if (totalRequests > 0 && !hasValidLatencySample(c.serverLatencyMs)) {
      serverLatencyMeasuredOk = false;
      checkFailures.push(`${cellLabel}: missing or zero serverLatencyMs.p95 measurement`);
    }

    if (!stressCell && (httpOverloadErrors > 0 || cancelOverloadErrors > 0)) {
      checkFailures.push(
        `${cellLabel}: non-stress cell had overload errors (httpOverloadErrors=${httpOverloadErrors}, cancelOverloadErrors=${cancelOverloadErrors})`,
      );
    }

    if (c.authMode === "authenticated") {
      if (typeof c.authenticatedCount !== "number" || c.authenticatedCount !== totalRequests) {
        authenticatedResolutionOk = false;
        checkFailures.push(
          `${cellLabel}: authenticatedCount=${c.authenticatedCount ?? "missing"} !== totalRequests=${totalRequests}`,
        );
      }
    }

    if (UNCAPPED_REGISTRATION_KINDS.has(c.kind)) {
      if (stressCell) {
        if (
          totalRequests <= 0 ||
          accepted + httpOverloadErrors !== totalRequests ||
          businessRejected !== 0
        ) {
          expectedAcceptancesOk = false;
          checkFailures.push(
            `${cellLabel}: stress uncapped cell mismatch (accepted=${accepted}, overload=${httpOverloadErrors}, businessRejected=${businessRejected}, totalRequests=${totalRequests})`,
          );
        }
      } else if (totalRequests <= 0 || accepted !== totalRequests || businessRejected !== 0) {
        expectedAcceptancesOk = false;
        checkFailures.push(
          `${cellLabel}: expected accepted=${totalRequests} and businessRejected=0, got accepted=${accepted} businessRejected=${businessRejected}`,
        );
      }
      if (businessRejected !== 0 || rejectedCodes.length > 0) {
        rejectionReasonsOk = false;
        checkFailures.push(
          `${cellLabel}: unexpected rejections on uncapped cell (${JSON.stringify(codeCounts)})`,
        );
      }
      const persistedTotal = invariants?.totalAttendees;
      const expectedPersistedFromAccepted = initialExisting + accepted;
      const expectedPersistedFromRequests = stressCell
        ? initialExisting + accepted
        : initialExisting + totalRequests;
      const billingCheck = checkBillingOutbox(c, invariants);
      if (
        typeof persistedTotal !== "number" ||
        persistedTotal !== expectedPersistedFromAccepted ||
        persistedTotal !== expectedPersistedFromRequests ||
        !billingCheck.ok
      ) {
        persistedCountsOk = false;
        checkFailures.push(
          `${cellLabel}: persisted totalAttendees=${persistedTotal ?? "missing"} expected=${expectedPersistedFromRequests} (accepted=${accepted}, initialExisting=${initialExisting})${billingCheck.reason ? `; ${billingCheck.reason}` : ""}`,
        );
      }
    } else if (HARD_CAPPED_CHILD_KINDS.has(c.kind)) {
      const maxChild = typeof c.maxChild === "number" ? c.maxChild : (invariants?.maxChild ?? 0);
      const openSeats = Math.max(0, maxChild - initialExisting);
      const childAttendees = invariants?.childAttendees;
      const isMixedAvec = c.includesAvec === true || c.kind === "child_hard_cap";

      let cellAcceptOk = maxChild > 0 && typeof childAttendees === "number";
      if (cellAcceptOk && openSeats > 0 && totalRequests > 0) {
        if (accepted <= 0 || accepted > openSeats) {
          cellAcceptOk = false;
        } else if (isMixedAvec) {
          if (totalRequests >= openSeats) {
            cellAcceptOk =
              childAttendees >= Math.max(initialExisting + 1, maxChild - 1) &&
              childAttendees <= maxChild;
          } else {
            cellAcceptOk =
              accepted === totalRequests &&
              childAttendees >= initialExisting + accepted &&
              childAttendees <= maxChild;
          }
        } else {
          const expectedAccepted = Math.min(totalRequests, openSeats);
          cellAcceptOk =
            accepted === expectedAccepted && childAttendees === initialExisting + expectedAccepted;
        }
      }
      if (!cellAcceptOk) {
        expectedAcceptancesOk = false;
        checkFailures.push(
          `${cellLabel}: child hard-cap acceptance mismatch (accepted=${accepted}, childAttendees=${childAttendees ?? "missing"}, maxChild=${maxChild}, initialExisting=${initialExisting}, totalRequests=${totalRequests})`,
        );
      }

      const unexpectedCodes = rejectedCodes.filter((code) => code !== "child_event_full");
      const expectedRejected = isMixedAvec
        ? Math.max(0, totalRequests - accepted)
        : Math.max(0, totalRequests - Math.min(totalRequests, openSeats));
      const nonStressRejectionCountMismatch =
        !stressCell &&
        (accepted + businessRejected !== totalRequests ||
          businessRejected !== expectedRejected ||
          totalCodedRejections !== businessRejected);
      if (
        unexpectedCodes.length > 0 ||
        (businessRejected > 0 && rejectedCodes.length === 0) ||
        nonStressRejectionCountMismatch
      ) {
        rejectionReasonsOk = false;
        checkFailures.push(
          `${cellLabel}: rejection count/code mismatch on hard-capped child cell (businessRejected=${businessRejected}, expectedRejected=${expectedRejected}, codeCounts=${JSON.stringify(codeCounts)}, httpOverloadErrors=${httpOverloadErrors})`,
        );
      }

      const billingCheck = checkBillingOutbox(c, invariants);
      let cellPersistOk =
        typeof childAttendees === "number" &&
        childAttendees >= initialExisting + accepted &&
        childAttendees <= maxChild &&
        billingCheck.ok;
      if (cellPersistOk && openSeats > 0 && totalRequests > 0) {
        if (isMixedAvec && totalRequests >= openSeats) {
          cellPersistOk = childAttendees >= Math.max(initialExisting + 1, maxChild - 1);
        } else if (!isMixedAvec) {
          cellPersistOk = childAttendees === Math.min(initialExisting + totalRequests, maxChild);
        } else {
          cellPersistOk = childAttendees >= initialExisting + totalRequests;
        }
      }
      if (!cellPersistOk) {
        persistedCountsOk = false;
        checkFailures.push(
          `${cellLabel}: persisted childAttendees=${childAttendees ?? "missing"} invalid for initialExisting=${initialExisting}, accepted=${accepted}, maxChild=${maxChild}${billingCheck.reason ? `; ${billingCheck.reason}` : ""}`,
        );
      }
    } else if (c.kind === "mixed_register_cancel") {
      const maxChild = typeof c.maxChild === "number" ? c.maxChild : (invariants?.maxChild ?? 0);
      const childAttendees = invariants?.childAttendees;
      const cancelErrors =
        (c.cancellations?.httpOverloadErrors ?? 0) + (c.cancellations?.otherErrors ?? 0);
      if (
        accepted <= 0 ||
        typeof childAttendees !== "number" ||
        childAttendees > maxChild ||
        cancelErrors > 0
      ) {
        expectedAcceptancesOk = false;
        checkFailures.push(
          `${cellLabel}: mixed register/cancel failed acceptance check (accepted=${accepted}, childAttendees=${childAttendees ?? "missing"}, maxChild=${maxChild}, cancelErrors=${cancelErrors})`,
        );
      }
      const unexpectedCodes = rejectedCodes.filter((code) => code !== "child_event_full");
      const mixedCountMismatch =
        !stressCell &&
        (accepted + businessRejected !== totalRequests ||
          totalCodedRejections !== businessRejected);
      if (
        unexpectedCodes.length > 0 ||
        (businessRejected > 0 && rejectedCodes.length === 0) ||
        mixedCountMismatch
      ) {
        rejectionReasonsOk = false;
        checkFailures.push(
          `${cellLabel}: rejection count/code mismatch on mixed_register_cancel (accepted=${accepted}, businessRejected=${businessRejected}, totalRequests=${totalRequests}, codeCounts=${JSON.stringify(codeCounts)})`,
        );
      }
      const expectedMixedCount =
        typeof c.initialSeeded === "number" && typeof c.cancellations?.accepted === "number"
          ? c.initialSeeded - c.cancellations.accepted + accepted
          : null;
      if (
        typeof childAttendees !== "number" ||
        childAttendees > maxChild ||
        (expectedMixedCount !== null && childAttendees !== expectedMixedCount)
      ) {
        persistedCountsOk = false;
        checkFailures.push(
          `${cellLabel}: mixed_register_cancel persisted childAttendees=${childAttendees ?? "missing"} expected=${expectedMixedCount ?? `<=${maxChild}`}`,
        );
      }
    } else if (c.kind === "idempotency_burst") {
      if (totalRequests <= 0 || accepted !== totalRequests || businessRejected !== 0) {
        expectedAcceptancesOk = false;
        checkFailures.push(
          `${cellLabel}: idempotency burst accepted=${accepted}/${totalRequests} businessRejected=${businessRejected}`,
        );
      }
      if (businessRejected !== 0 || rejectedCodes.length > 0) {
        rejectionReasonsOk = false;
        checkFailures.push(
          `${cellLabel}: unexpected rejections on idempotency burst (${JSON.stringify(codeCounts)})`,
        );
      }
      if (invariants?.totalAttendees !== 1) {
        persistedCountsOk = false;
        checkFailures.push(
          `${cellLabel}: idempotency burst persisted totalAttendees=${invariants?.totalAttendees ?? "missing"} expected=1`,
        );
      }
    }
  }

  const serverP95Values = primaryCells100
    .filter((c) => hasValidLatencySample(c.serverLatencyMs))
    .map((c) => c.serverLatencyMs.p95);
  const clientP95Values = primaryCells100
    .filter((c) => hasValidLatencySample(c.clientLatencyMs))
    .map((c) => c.clientLatencyMs.p95);
  const primaryServerLatencyPresent =
    primaryCells100.length > 0 && serverP95Values.length === primaryCells100.length;
  const primaryClientLatencyPresent =
    primaryCells100.length > 0 && clientP95Values.length === primaryCells100.length;
  const serverP95At100 = primaryServerLatencyPresent ? summarizeLatency(serverP95Values).p50 : null;
  const clientP95At100 = primaryClientLatencyPresent ? summarizeLatency(clientP95Values).p50 : null;
  const overloadAt100 = primaryCells100.reduce((acc, c) => acc + (c.httpOverloadErrors ?? 0), 0);
  const nonStressCells = cells.filter((c) => c.stopReason !== "errored" && !isStressCell(c));
  const nonStressOverloadErrors = nonStressCells.reduce(
    (acc, c) => acc + (c.httpOverloadErrors ?? 0) + (c.cancellations?.httpOverloadErrors ?? 0),
    0,
  );
  const otherErrorsAt100 = primaryCells100.reduce((acc, c) => acc + (c.otherErrors ?? 0), 0);
  const totalOtherErrors = cells.reduce((acc, c) => acc + (c.otherErrors ?? 0), 0);

  const checks = {
    controlsPassed: Boolean(armResult.controls?.allPassed),
    serverLatencyMeasuredOk: serverLatencyMeasuredOk && primaryServerLatencyPresent,
    serverP95At100WithinThreshold:
      primaryServerLatencyPresent &&
      serverP95At100 !== null &&
      serverP95At100 <= BENCH_THRESHOLDS.maxP95MsAt100Concurrent,
    clientP95At100WithinThreshold:
      primaryClientLatencyPresent &&
      clientP95At100 !== null &&
      clientP95At100 <= BENCH_THRESHOLDS.maxP95MsAt100Concurrent,
    zeroOversubscriptions: oversubscriptions <= BENCH_THRESHOLDS.maxOversubscriptions,
    zeroInvariantFailures: invariantFailures <= BENCH_THRESHOLDS.maxInvariantFailures,
    zeroOverloadAt100: overloadAt100 <= BENCH_THRESHOLDS.maxOverloadErrorsAt100,
    zeroOverloadNonStressCells: nonStressOverloadErrors === 0,
    zeroOtherErrorsAt100: otherErrorsAt100 === 0,
    zeroOtherErrorsAllCells: totalOtherErrors === 0,
    idempotencyOk,
    expectedAcceptancesOk,
    rejectionReasonsOk,
    persistedCountsOk,
    authenticatedResolutionOk,
  };

  return {
    passed:
      checks.controlsPassed &&
      checks.serverLatencyMeasuredOk &&
      checks.serverP95At100WithinThreshold &&
      checks.zeroOversubscriptions &&
      checks.zeroInvariantFailures &&
      checks.zeroOverloadAt100 &&
      checks.zeroOverloadNonStressCells &&
      checks.zeroOtherErrorsAt100 &&
      checks.zeroOtherErrorsAllCells &&
      checks.idempotencyOk &&
      checks.expectedAcceptancesOk &&
      checks.rejectionReasonsOk &&
      checks.persistedCountsOk &&
      checks.authenticatedResolutionOk,
    serverP95At100Ms: serverP95At100,
    clientP95At100Ms: clientP95At100,
    serverP95At100Summary: serverP95Values.length > 0 ? summarizeLatency(serverP95Values) : null,
    clientP95At100Summary: clientP95Values.length > 0 ? summarizeLatency(clientP95Values) : null,
    overloadAt100,
    nonStressOverloadErrors,
    totalOtherErrors,
    oversubscriptions,
    invariantFailures,
    checks,
    checkFailures,
  };
}

function logQueryPlan(label, planResponse) {
  console.log(
    `[bench] EXPLAIN QUERY PLAN (${label}, hasCompositeIndex=${planResponse.hasCompositeIndex}):`,
  );
  for (const [queryName, rows] of Object.entries(planResponse.plans ?? {})) {
    const details = (rows ?? []).map((row) => row.detail ?? JSON.stringify(row)).join(" | ");
    console.log(`  - ${queryName}: ${details}`);
  }
}

export async function runSuiteAgainstTarget({
  baseUrl,
  token,
  suite = "default",
  levels,
  childBurstLevels = DEFAULT_CHILD_BURST_LEVELS,
  childCap = DEFAULT_CHILD_CAP,
  populatedCounts = DEFAULT_POPULATED_COUNTS,
  populatedConcurrency = DEFAULT_POPULATED_CONCURRENCY,
  authMode = "authenticated",
  simulateQueueMs = 0,
  billing = false,
  useProdPathInPopulated = false,
  repeats = 1,
  skipAuxiliary = false,
  label = "target",
}) {
  if (!VALID_SUITES.has(suite)) {
    throw new Error(`Invalid --suite "${suite}". Expected one of: default, prod, populated.`);
  }
  const effectiveLevels = levels ?? (suite === "prod" ? DEFAULT_PROD_LEVELS : DEFAULT_LEVELS);
  const instrument = getInstrumentMetadata(suite);
  const cleanUrl = baseUrl.replace(/\/+$/, "");
  const health = await benchRequest(cleanUrl, token, "GET", "/bench/health");
  if (!health.ok || !health.data?.ok) {
    throw new Error(`Health check failed for ${cleanUrl}: HTTP ${health.status}`);
  }

  const mode = health.data.mode ?? "unknown";
  console.log(
    `\n=== Running registration benchmark arm "${label}" (suite=${suite}, mode=${mode}, rlBatch=${Boolean(health.data.rateLimitBatchSupported)}, realQueue=${Boolean(health.data.hasRealQueueBinding)}) at ${cleanUrl} ===`,
  );
  console.log(`Unit of analysis: ${instrument.unitOfAnalysis}`);
  console.log(
    `Thresholds: server p95@100 <= ${BENCH_THRESHOLDS.maxP95MsAt100Concurrent}ms, oversubscriptions = 0, invariant failures = 0, errors = 0`,
  );

  console.log("[bench] Running pre-sweep positive & negative controls ...");
  const controls =
    suite === "prod"
      ? await runProdControls(cleanUrl, token, { authMode, simulateQueueMs })
      : suite === "populated"
        ? await runPopulatedControls(cleanUrl, token)
        : await runDefaultControls(cleanUrl, token);

  for (const ctrl of controls.controls) {
    console.log(`  [${ctrl.passed ? "PASS" : "FAIL"}] (${ctrl.kind}) ${ctrl.name}: ${ctrl.detail}`);
  }
  if (!controls.allPassed) {
    throw new Error(`Pre-sweep controls failed on ${label}; aborting sweep.`);
  }

  const cells = [];
  let queryPlans = null;

  if (suite === "default") {
    const standardLevels = effectiveLevels.filter((level) => level <= 250);
    const stressLevels = effectiveLevels.filter((level) => level > 250);

    for (const level of standardLevels) {
      for (let rep = 1; rep <= repeats; rep++) {
        const cellName = repeats > 1 ? `standalone-${level}-r${rep}` : `standalone-${level}`;
        console.log(
          `[bench] Cell: standalone concurrency N=${level}${repeats > 1 ? ` (repeat ${rep}/${repeats})` : ""} ...`,
        );
        const cell = await runCellWithRetry(cellName, () =>
          runStandaloneConcurrencyCell(cleanUrl, token, level),
        );
        cells.push(cell);
        logCellSummary(cell);
        if (level >= 100) {
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
      }
    }

    if (!skipAuxiliary) {
      for (const level of childBurstLevels) {
        console.log(
          `[bench] Cell: child hard-cap=${childCap} burst N=${level} (single + avec) ...`,
        );
        const cell = await runCellWithRetry(`child-cap${childCap}-${level}`, () =>
          runChildHardCapCell(cleanUrl, token, level, childCap),
        );
        cells.push(cell);
        logCellSummary(cell);
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }

      console.log("[bench] Cell: mixed simultaneous registrations + cancellations ...");
      const mixedCell = await runCellWithRetry("mixed-register-cancel", () =>
        runMixedRegisterCancelCell(cleanUrl, token),
      );
      cells.push(mixedCell);
      logCellSummary(mixedCell);

      console.log("[bench] Cell: idempotency retry burst (N=20) ...");
      const idemCell = await runCellWithRetry("idempotency-burst-20", () =>
        runIdempotencyBurstCell(cleanUrl, token),
      );
      cells.push(idemCell);
      logCellSummary(idemCell);
    }

    for (const level of stressLevels) {
      for (let rep = 1; rep <= repeats; rep++) {
        await new Promise((resolve) => setTimeout(resolve, 3000));
        const cellName = repeats > 1 ? `standalone-${level}-r${rep}` : `standalone-${level}`;
        console.log(
          `[bench] Cell: standalone concurrency N=${level}${repeats > 1 ? ` (repeat ${rep}/${repeats})` : ""} ...`,
        );
        const cell = await runCellWithRetry(cellName, () =>
          runStandaloneConcurrencyCell(cleanUrl, token, level),
        );
        cells.push(cell);
        logCellSummary(cell);
      }
    }
  } else if (suite === "prod") {
    for (const level of effectiveLevels) {
      for (let rep = 1; rep <= repeats; rep++) {
        const suffix = repeats > 1 ? `-r${rep}` : "";
        const directName = `direct-${level}${suffix}`;
        console.log(
          `[bench] Cell: direct registerEventSignup N=${level}${repeats > 1 ? ` (repeat ${rep}/${repeats})` : ""} ...`,
        );
        const directCell = await runCellWithRetry(directName, () =>
          runStandaloneConcurrencyCell(cleanUrl, token, level),
        );
        cells.push(directCell);
        logCellSummary(directCell);
        if (level >= 100) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
        }

        const prodName = `prod-${level}${suffix}`;
        console.log(
          `[bench] Cell: production register-prod (${authMode}${billing ? ", billing=on" : ""}) N=${level}${repeats > 1 ? ` (repeat ${rep}/${repeats})` : ""} ...`,
        );
        const prodCell = await runCellWithRetry(prodName, () =>
          runProdConcurrencyCell(cleanUrl, token, level, {
            authMode,
            simulateQueueMs,
            target: "standalone",
            enableBilling: billing,
          }),
        );
        cells.push(prodCell);
        logCellSummary(prodCell);
        if (level >= 100) {
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
      }
    }

    if (!billing) {
      for (let rep = 1; rep <= repeats; rep++) {
        const suffix = repeats > 1 ? `-r${rep}` : "";
        const billingName = `prod-billing-100${suffix}`;
        console.log(
          `[bench] Cell: production billing-enabled register-prod (${authMode}, billing=on) N=100${repeats > 1 ? ` (repeat ${rep}/${repeats})` : ""} ...`,
        );
        const billingCell = await runCellWithRetry(billingName, () =>
          runProdConcurrencyCell(cleanUrl, token, 100, {
            authMode,
            simulateQueueMs,
            target: "standalone",
            enableBilling: true,
          }),
        );
        cells.push(billingCell);
        logCellSummary(billingCell);
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }

    if (!skipAuxiliary) {
      const childLevel = childBurstLevels[0] ?? 100;
      console.log(
        `[bench] Cell: production child hard-cap=${childCap} (${authMode}${billing ? ", billing=on" : ""}) N=${childLevel} ...`,
      );
      const prodChildCell = await runCellWithRetry(`prod-child-cap${childCap}-${childLevel}`, () =>
        runProdConcurrencyCell(cleanUrl, token, childLevel, {
          authMode,
          simulateQueueMs,
          target: "child",
          childCap,
          enableBilling: billing,
        }),
      );
      cells.push(prodChildCell);
      logCellSummary(prodChildCell);
    }
  } else if (suite === "populated") {
    const planSeed = await seedCell(cleanUrl, token, {
      runId: `plan_${crypto.randomBytes(3).toString("hex")}`,
      parentMax: 5000,
      childMax: childCap,
      reset: true,
    });
    await toggleCompositeIndex(cleanUrl, token, false);
    const planBefore = await fetchQueryPlan(cleanUrl, token, {
      storageEventId: planSeed.parent.id,
      childEventId: planSeed.child.id,
    });
    logQueryPlan("before composite index", planBefore);

    try {
      for (const existingCount of populatedCounts) {
        for (let rep = 1; rep <= repeats; rep++) {
          const suffix = repeats > 1 ? `-r${rep}` : "";
          const stdName = `pop-standalone-${existingCount}${suffix}`;
          console.log(
            `[bench] Cell: populated standalone existing=${existingCount}, burst N=${populatedConcurrency}${repeats > 1 ? ` (repeat ${rep}/${repeats})` : ""} ...`,
          );
          const stdCell = await runCellWithRetry(stdName, () =>
            runPopulatedCell(cleanUrl, token, {
              target: "standalone",
              existingCount,
              concurrency: populatedConcurrency,
              childCap,
              compositeIndexEnabled: false,
              useProdPath: useProdPathInPopulated,
              simulateQueueMs,
            }),
          );
          cells.push(stdCell);
          logCellSummary(stdCell);
          await new Promise((resolve) => setTimeout(resolve, 1500));

          const childNoIdxName = `pop-child-noindex-${existingCount}${suffix}`;
          console.log(
            `[bench] Cell: populated child (no composite index) existing=${existingCount}, cap=+${childCap}, burst N=${populatedConcurrency}${repeats > 1 ? ` (repeat ${rep}/${repeats})` : ""} ...`,
          );
          const childNoIdxCell = await runCellWithRetry(childNoIdxName, () =>
            runPopulatedCell(cleanUrl, token, {
              target: "child",
              existingCount,
              concurrency: populatedConcurrency,
              childCap,
              compositeIndexEnabled: false,
              useProdPath: useProdPathInPopulated,
              simulateQueueMs,
            }),
          );
          cells.push(childNoIdxCell);
          logCellSummary(childNoIdxCell);
          await new Promise((resolve) => setTimeout(resolve, 1500));
        }
      }

      console.log(
        "[bench] Enabling experimental composite index idx_event_attendees_event_original ...",
      );
      await toggleCompositeIndex(cleanUrl, token, true);
      const planAfter = await fetchQueryPlan(cleanUrl, token, {
        storageEventId: planSeed.parent.id,
        childEventId: planSeed.child.id,
      });
      logQueryPlan("after composite index", planAfter);
      queryPlans = { before: planBefore, after: planAfter };

      for (const existingCount of populatedCounts) {
        for (let rep = 1; rep <= repeats; rep++) {
          const suffix = repeats > 1 ? `-r${rep}` : "";
          const childIdxName = `pop-child-withindex-${existingCount}${suffix}`;
          console.log(
            `[bench] Cell: populated child (WITH composite index) existing=${existingCount}, cap=+${childCap}, burst N=${populatedConcurrency}${repeats > 1 ? ` (repeat ${rep}/${repeats})` : ""} ...`,
          );
          const childIdxCell = await runCellWithRetry(childIdxName, () =>
            runPopulatedCell(cleanUrl, token, {
              target: "child",
              existingCount,
              concurrency: populatedConcurrency,
              childCap,
              compositeIndexEnabled: true,
              useProdPath: useProdPathInPopulated,
              simulateQueueMs,
            }),
          );
          cells.push(childIdxCell);
          logCellSummary(childIdxCell);
          await new Promise((resolve) => setTimeout(resolve, 1500));
        }
      }
    } finally {
      await toggleCompositeIndex(cleanUrl, token, false).catch(() => undefined);
    }
  }

  const armResult = {
    label,
    suite,
    mode,
    capabilities: {
      rateLimitBatchSupported: Boolean(health.data.rateLimitBatchSupported),
      hasRealQueueBinding: Boolean(health.data.hasRealQueueBinding),
    },
    baseUrl: cleanUrl,
    startedAt: new Date().toISOString(),
    sampleSizePerCell: repeats,
    controls,
    ...(queryPlans ? { queryPlans } : {}),
    cells,
  };
  armResult.verdict = evaluateSuiteVerdict(armResult);
  return armResult;
}

function logCellSummary(cell) {
  if (cell.stopReason === "errored") {
    console.log(`  -> ERROR (${cell.name}): ${cell.error}`);
    return;
  }
  const stageNote = cell.stageLatencyMs
    ? ` | stages p95 preload=${cell.stageLatencyMs.preload.p95} rl=${cell.stageLatencyMs.rateLimit.p95} reg=${cell.stageLatencyMs.register.p95}ms`
    : "";
  const popNote = typeof cell.populateMs === "number" ? ` | pop=${cell.populateMs}ms` : "";
  const drainNote =
    typeof cell.billingDispatchDrainMs === "number"
      ? ` | billingDrain=${cell.billingDispatchDrainMs}ms (${cell.verify?.outbox?.invoiceDispatched ?? "?"}/${cell.verify?.outbox?.invoiceTotal ?? "?"})`
      : "";
  console.log(
    `  -> ${cell.name}: ok=${cell.accepted}/${cell.totalRequests} rej=${cell.businessRejected} 503=${cell.httpOverloadErrors} err=${cell.otherErrors} | client p50/p95/p99=${cell.clientLatencyMs.p50}/${cell.clientLatencyMs.p95}/${cell.clientLatencyMs.p99}ms | server p50/p95=${cell.serverLatencyMs.p50}/${cell.serverLatencyMs.p95}ms${stageNote}${popNote}${drainNote} | ${cell.successfulReqPerSec} ok/s | verify=${cell.verify?.ok ? "OK" : `FAIL(${cell.verify?.failures?.join(", ")})`}`,
  );
}

function formatQueryPlansMarkdown(queryPlans) {
  if (!queryPlans) return [];
  const formatPlanList = (planObj) =>
    Object.entries(planObj?.plans ?? {}).map(([queryName, rows]) => {
      const details = (rows ?? []).map((row) => row.detail ?? JSON.stringify(row)).join(" ; ");
      return `- \`${queryName}\`: \`${details}\``;
    });
  return [
    "### SQLite EXPLAIN QUERY PLAN (Composite Index A/B)",
    "",
    "**Before (`idx_event_attendees_event_original` absent):**",
    ...formatPlanList(queryPlans.before),
    "",
    "**After (`idx_event_attendees_event_original` enabled):**",
    ...formatPlanList(queryPlans.after),
    "",
  ];
}

function formatProdOverheadMarkdown(arm) {
  const directByLevel = new Map();
  const prodByKey = new Map();
  for (const c of arm.cells) {
    if (c.stopReason === "errored") continue;
    if (c.kind === "standalone_concurrency") {
      const list = directByLevel.get(c.concurrency) ?? [];
      list.push(c);
      directByLevel.set(c.concurrency, list);
    } else if (c.kind === "prod_concurrency" || c.kind === "prod_registration") {
      const key = `${c.concurrency}:${c.billingEnabled ? "billing" : "standard"}`;
      const list = prodByKey.get(key) ?? [];
      list.push(c);
      prodByKey.set(key, list);
    }
  }
  const keys = Array.from(prodByKey.keys()).sort((a, b) => {
    const [aN, aKind] = a.split(":");
    const [bN, bKind] = b.split(":");
    const diff = Number(aN) - Number(bN);
    if (diff !== 0) return diff;
    return aKind === bKind ? 0 : aKind === "standard" ? -1 : 1;
  });
  if (keys.length === 0) return [];

  const lines = [
    "### Direct `registerEventSignup` vs. Production `register-prod` Overhead",
    "",
    "| Concurrency | Direct Server p95 (ms) | Prod Server p95 (ms) | Overhead (ms / %) | Prod Preload p95 (ms) | Prod RateLimit p95 (ms) | Prod Register p95 (ms) | RL Path |",
    "| ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
  ];
  for (const key of keys) {
    const [levelRaw, variant] = key.split(":");
    const level = Number(levelRaw);
    const directs = directByLevel.get(level) ?? [];
    const prods = prodByKey.get(key) ?? [];
    const dP95 =
      directs.length > 0 ? summarizeLatency(directs.map((c) => c.serverLatencyMs.p95)).p50 : 0;
    const pP95 = summarizeLatency(prods.map((c) => c.serverLatencyMs.p95)).p50;
    const delta = Number((pP95 - dP95).toFixed(2));
    const pct = dP95 > 0 ? `${((delta / dP95) * 100).toFixed(1)}%` : "n/a";
    const preloadP95 = summarizeLatency(prods.map((c) => c.stageLatencyMs?.preload?.p95 ?? 0)).p50;
    const rlP95 = summarizeLatency(prods.map((c) => c.stageLatencyMs?.rateLimit?.p95 ?? 0)).p50;
    const regP95 = summarizeLatency(prods.map((c) => c.stageLatencyMs?.register?.p95 ?? 0)).p50;
    const rlPath = prods[0]?.rateLimitPath ?? "-";
    const levelLabel = variant === "billing" ? `${level} (billing)` : String(level);
    lines.push(
      `| ${levelLabel} | ${dP95 || "n/a"} | ${pP95} | ${dP95 > 0 ? `${delta >= 0 ? "+" : ""}${delta} (${pct})` : "n/a"} | ${preloadP95} | ${rlP95} | ${regP95} | ${rlPath} |`,
    );
  }
  lines.push("");
  return lines;
}

function formatPopulatedIndexComparisonMarkdown(arm) {
  const noIdxByCount = new Map();
  const withIdxByCount = new Map();
  for (const c of arm.cells) {
    if (c.stopReason === "errored" || c.kind !== "populated_child") continue;
    const targetMap = c.compositeIndexEnabled ? withIdxByCount : noIdxByCount;
    const list = targetMap.get(c.existingCount) ?? [];
    list.push(c);
    targetMap.set(c.existingCount, list);
  }
  const counts = Array.from(new Set([...noIdxByCount.keys(), ...withIdxByCount.keys()])).sort(
    (a, b) => a - b,
  );
  if (counts.length === 0) return [];

  const lines = [
    "### Populated Child Event: Without vs. With `idx_event_attendees_event_original`",
    "",
    "| Existing Attendees | No-Index Server p50 / p95 (ms) | With-Index Server p50 / p95 (ms) | Server p95 Delta | No-Index Client p95 (ms) | With-Index Client p95 (ms) | Invariants |",
    "| ---: | ---: | ---: | ---: | ---: | ---: | --- |",
  ];
  for (const existing of counts) {
    const noIdx = noIdxByCount.get(existing) ?? [];
    const withIdx = withIdxByCount.get(existing) ?? [];
    const noP50 = summarizeLatency(noIdx.map((c) => c.serverLatencyMs.p50)).p50;
    const noP95 = summarizeLatency(noIdx.map((c) => c.serverLatencyMs.p95)).p50;
    const withP50 = summarizeLatency(withIdx.map((c) => c.serverLatencyMs.p50)).p50;
    const withP95 = summarizeLatency(withIdx.map((c) => c.serverLatencyMs.p95)).p50;
    const delta = Number((withP95 - noP95).toFixed(2));
    const pct = noP95 > 0 ? `${((delta / noP95) * 100).toFixed(1)}%` : "n/a";
    const noClientP95 = summarizeLatency(noIdx.map((c) => c.clientLatencyMs.p95)).p50;
    const withClientP95 = summarizeLatency(withIdx.map((c) => c.clientLatencyMs.p95)).p50;
    const allOk = [...noIdx, ...withIdx].every((c) => c.verify?.ok);
    lines.push(
      `| ${existing} | ${noP50} / ${noP95} | ${withP50} / ${withP95} | ${delta >= 0 ? "+" : ""}${delta}ms (${pct}) | ${noClientP95} | ${withClientP95} | ${allOk ? "All OK" : "FAIL"} |`,
    );
  }
  lines.push("");
  return lines;
}

function formatSingleArmMarkdown(arm) {
  const suite = arm.suite ?? "default";
  const instrument = getInstrumentMetadata(suite);
  const lines = [
    `## Benchmark Results: ${arm.label} (suite=${suite}, mode=${arm.mode})`,
    "",
    `- **Unit of analysis**: ${instrument.unitOfAnalysis}`,
    `- **Capabilities**: rateLimitBatch=${arm.capabilities?.rateLimitBatchSupported ?? false}, realQueue=${arm.capabilities?.hasRealQueueBinding ?? false}`,
    `- **Sample size**: ${arm.sampleSizePerCell} run(s) per cell`,
    `- **Controls**: ${arm.controls.allPassed ? "ALL PASSED" : "FAILED"} (${arm.controls.controls.map((c) => `${c.name}=${c.passed ? "pass" : "fail"}`).join(", ")})`,
    `- **Verdict**: ${arm.verdict.passed ? "PASS" : "FAIL"} (server p95@100=${arm.verdict.serverP95At100Ms ?? "n/a"}ms, client p95@100=${arm.verdict.clientP95At100Ms ?? "n/a"}ms, oversubscriptions=${arm.verdict.oversubscriptions}, invariantFailures=${arm.verdict.invariantFailures}, otherErrors=${arm.verdict.totalOtherErrors ?? 0}, acceptancesOk=${arm.verdict.checks.expectedAcceptancesOk}, rejectionsOk=${arm.verdict.checks.rejectionReasonsOk}, persistedOk=${arm.verdict.checks.persistedCountsOk}, authOk=${arm.verdict.checks.authenticatedResolutionOk}, idempotencyOk=${arm.verdict.checks.idempotencyOk})`,
    ...(arm.verdict.checkFailures?.length > 0
      ? [`- **Verdict check failures**: ${arm.verdict.checkFailures.join("; ")}`]
      : []),
    ...(arm.verdict.serverP95At100Summary && arm.verdict.serverP95At100Summary.count > 1
      ? [
          `- **Primary N=100 across ${arm.verdict.serverP95At100Summary.count} runs**: server p95 min/p50/mean/p95/max = ${arm.verdict.serverP95At100Summary.min}/${arm.verdict.serverP95At100Summary.p50}/${arm.verdict.serverP95At100Summary.mean}/${arm.verdict.serverP95At100Summary.p95}/${arm.verdict.serverP95At100Summary.max}ms | client p95 min/p50/mean/p95/max = ${arm.verdict.clientP95At100Summary.min}/${arm.verdict.clientP95At100Summary.p50}/${arm.verdict.clientP95At100Summary.mean}/${arm.verdict.clientP95At100Summary.p95}/${arm.verdict.clientP95At100Summary.max}ms`,
        ]
      : []),
    `- **Limits**: ${instrument.doesNotDecide}`,
    "",
    ...(suite === "populated" ? formatQueryPlansMarkdown(arm.queryPlans) : []),
    ...(suite === "populated" ? formatPopulatedIndexComparisonMarkdown(arm) : []),
    ...(suite === "prod" ? formatProdOverheadMarkdown(arm) : []),
    "| Cell | Stop | Retries | Accepted | Rejected | 503/Overload | Other Err | Client p50 (ms) | Client p95 (ms) | Client p99 (ms) | Server p50 (ms) | Server p95 (ms) | OK req/s | D1 Invariants |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
  ];
  for (const c of arm.cells) {
    if (c.stopReason === "errored") {
      lines.push(
        `| ${c.name} | errored | ${c.retries} | - | - | - | - | - | - | - | - | - | - | ERROR: ${c.error} |`,
      );
      continue;
    }
    const inv = c.verify?.ok ? "OK" : `FAIL (${c.verify?.failures?.join("; ")})`;
    lines.push(
      `| ${c.name} | ${c.stopReason} | ${c.retries} | ${c.accepted}/${c.totalRequests} | ${c.businessRejected} | ${c.httpOverloadErrors} | ${c.otherErrors} | ${c.clientLatencyMs.p50} | ${c.clientLatencyMs.p95} | ${c.clientLatencyMs.p99} | ${c.serverLatencyMs.p50} | ${c.serverLatencyMs.p95} | ${c.successfulReqPerSec} | ${inv} |`,
    );
  }
  return lines.join("\n");
}

function formatComparisonMarkdown(baseline, candidate) {
  const suite = baseline.suite ?? "default";
  const instrument = getInstrumentMetadata(suite);
  const bLabel = baseline.label;
  const cLabel = candidate.label;
  const lines = [
    `## Side-by-Side Comparison (suite=${suite}): ${bLabel} vs. ${cLabel}`,
    "",
    `- **Unit of analysis**: ${instrument.unitOfAnalysis}`,
    `- **Baseline**: \`${bLabel}\` (mode=${baseline.mode}, rlBatch=${baseline.capabilities?.rateLimitBatchSupported ?? false}) - verdict: **${baseline.verdict.passed ? "PASS" : "FAIL"}**`,
    `- **Candidate**: \`${cLabel}\` (mode=${candidate.mode}, rlBatch=${candidate.capabilities?.rateLimitBatchSupported ?? false}) - verdict: **${candidate.verdict.passed ? "PASS" : "FAIL"}**`,
    `- **Limits**: ${instrument.doesNotDecide}`,
    "",
    `| Cell | ${bLabel} Server p95 (ms) | ${cLabel} Server p95 (ms) | Server p95 Delta | ${bLabel} Client p95 (ms) | ${cLabel} Client p95 (ms) | ${bLabel} 503s | ${cLabel} 503s | ${bLabel} ok/s | ${cLabel} ok/s | Invariants |`,
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
  ];

  const candidateByName = new Map(candidate.cells.map((c) => [c.name, c]));
  for (const baseCell of baseline.cells) {
    const candCell = candidateByName.get(baseCell.name);
    const bSrvP95 = baseCell.serverLatencyMs?.p95;
    const cSrvP95 = candCell?.serverLatencyMs?.p95;
    const deltaStr =
      typeof bSrvP95 === "number" && typeof cSrvP95 === "number" && bSrvP95 > 0
        ? `${cSrvP95 - bSrvP95 >= 0 ? "+" : ""}${(cSrvP95 - bSrvP95).toFixed(2)}ms (${(((cSrvP95 - bSrvP95) / bSrvP95) * 100).toFixed(1)}%)`
        : "-";
    const bCliP95 = baseCell.clientLatencyMs?.p95 ?? "-";
    const cCliP95 = candCell?.clientLatencyMs?.p95 ?? "-";
    const b503 = baseCell.httpOverloadErrors ?? "-";
    const c503 = candCell?.httpOverloadErrors ?? "-";
    const bRps = baseCell.successfulReqPerSec ?? "-";
    const cRps = candCell?.successfulReqPerSec ?? "-";
    const invStatus =
      baseCell.verify?.ok && candCell?.verify?.ok
        ? "Both OK"
        : `base=${baseCell.verify?.ok ? "OK" : "FAIL"}, cand=${candCell?.verify?.ok ? "OK" : "FAIL"}`;
    lines.push(
      `| ${baseCell.name} | ${bSrvP95 ?? "-"} | ${cSrvP95 ?? "-"} | ${deltaStr} | ${bCliP95} | ${cCliP95} | ${b503} | ${c503} | ${bRps} | ${cRps} | ${invStatus} |`,
    );
  }
  return lines.join("\n");
}

function parseNumberList(raw, fallback, { allowZero = false } = {}) {
  if (typeof raw !== "string" || !raw.trim()) return fallback;
  const parsed = raw
    .split(",")
    .map((part) => Number.parseInt(part.trim(), 10))
    .filter((n) => Number.isFinite(n) && (allowZero ? n >= 0 : n > 0));
  return parsed.length > 0 ? parsed : fallback;
}

async function runEphemeralArm({
  worktreePath,
  label,
  suite,
  levels,
  childBurstLevels,
  childCap,
  populatedCounts,
  populatedConcurrency,
  authMode,
  simulateQueueMs,
  billing,
  useProdPathInPopulated,
  repeats,
  skipAuxiliary,
  withQueue,
  profile,
}) {
  const deployment = await provisionBenchWorker({ worktreePath, label, withQueue, profile });
  try {
    return await runSuiteAgainstTarget({
      baseUrl: deployment.url,
      token: deployment.token,
      suite,
      levels,
      childBurstLevels,
      childCap,
      populatedCounts,
      populatedConcurrency,
      authMode,
      simulateQueueMs,
      billing,
      useProdPathInPopulated,
      repeats,
      skipAuxiliary,
      label,
    });
  } finally {
    console.log(`[bench] Tearing down ephemeral arm "${label}" (${deployment.workerName}) ...`);
    deployment.cleanup();
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const suite = typeof args.suite === "string" ? args.suite.trim().toLowerCase() : "default";
  if (!VALID_SUITES.has(suite)) {
    throw new Error(`Invalid --suite "${suite}". Expected one of: default, prod, populated.`);
  }
  const levels =
    typeof args.levels === "string"
      ? parseNumberList(args.levels, suite === "prod" ? DEFAULT_PROD_LEVELS : DEFAULT_LEVELS)
      : suite === "prod"
        ? DEFAULT_PROD_LEVELS
        : DEFAULT_LEVELS;
  const childBurstLevels = parseNumberList(args["child-levels"], DEFAULT_CHILD_BURST_LEVELS);
  const childCap =
    typeof args["child-cap"] === "string"
      ? Math.max(1, Number.parseInt(args["child-cap"], 10) || DEFAULT_CHILD_CAP)
      : DEFAULT_CHILD_CAP;
  const populatedCounts = parseNumberList(args["populated-counts"], DEFAULT_POPULATED_COUNTS, {
    allowZero: true,
  });
  const populatedConcurrency =
    typeof args["populated-concurrency"] === "string"
      ? Math.max(
          1,
          Number.parseInt(args["populated-concurrency"], 10) || DEFAULT_POPULATED_CONCURRENCY,
        )
      : DEFAULT_POPULATED_CONCURRENCY;
  const authMode = args["auth-mode"] === "anonymous" ? "anonymous" : "authenticated";
  const simulateQueueMs =
    typeof args["simulate-queue-ms"] === "string"
      ? Math.max(0, Number.parseInt(args["simulate-queue-ms"], 10) || 0)
      : 0;
  const billing = Boolean(args.billing);
  const useProdPathInPopulated = Boolean(args["prod-path"]);
  const withQueue = Boolean(args["with-queue"]);
  const repeats =
    typeof args.repeats === "string" ? Math.max(1, Number.parseInt(args.repeats, 10) || 1) : 1;
  const skipAuxiliary = Boolean(args["skip-auxiliary"]);
  const outputPath = typeof args.output === "string" ? args.output : null;
  const profile = typeof args.profile === "string" ? args.profile : undefined;
  const instrument = getInstrumentMetadata(suite);

  let report;
  let markdown;

  if (args.compare) {
    const baselineWorktree =
      typeof args["baseline-worktree"] === "string" ? args["baseline-worktree"] : null;
    const candidateWorktree =
      typeof args["candidate-worktree"] === "string" ? args["candidate-worktree"] : null;
    if (!baselineWorktree || !candidateWorktree) {
      throw new Error(
        "--compare requires both --baseline-worktree <path> and --candidate-worktree <path>.",
      );
    }
    const baselineLabel =
      typeof args["baseline-label"] === "string" ? args["baseline-label"] : "baseline";
    const candidateLabel =
      typeof args["candidate-label"] === "string" ? args["candidate-label"] : "candidate";

    const baseline = await runEphemeralArm({
      worktreePath: baselineWorktree,
      label: baselineLabel,
      suite,
      levels,
      childBurstLevels,
      childCap,
      populatedCounts,
      populatedConcurrency,
      authMode,
      simulateQueueMs,
      billing,
      useProdPathInPopulated,
      repeats,
      skipAuxiliary,
      withQueue,
      profile,
    });
    const candidate = await runEphemeralArm({
      worktreePath: candidateWorktree,
      label: candidateLabel,
      suite,
      levels,
      childBurstLevels,
      childCap,
      populatedCounts,
      populatedConcurrency,
      authMode,
      simulateQueueMs,
      billing,
      useProdPathInPopulated,
      repeats,
      skipAuxiliary,
      withQueue,
      profile,
    });

    report = {
      instrument,
      generatedAt: new Date().toISOString(),
      suite,
      levels,
      childBurstLevels,
      childCap,
      populatedCounts,
      populatedConcurrency,
      authMode,
      simulateQueueMs,
      billing,
      withQueue,
      repeats,
      skipAuxiliary,
      baseline,
      candidate,
    };
    markdown = [
      formatComparisonMarkdown(baseline, candidate),
      "",
      formatSingleArmMarkdown(baseline),
      "",
      formatSingleArmMarkdown(candidate),
    ].join("\n");
  } else if (args.ephemeral) {
    const worktreePath = typeof args.worktree === "string" ? args.worktree : process.cwd();
    const label = typeof args.label === "string" ? args.label : path.basename(worktreePath);
    const arm = await runEphemeralArm({
      worktreePath,
      label,
      suite,
      levels,
      childBurstLevels,
      childCap,
      populatedCounts,
      populatedConcurrency,
      authMode,
      simulateQueueMs,
      billing,
      useProdPathInPopulated,
      repeats,
      skipAuxiliary,
      withQueue,
      profile,
    });
    report = {
      instrument,
      generatedAt: new Date().toISOString(),
      suite,
      levels,
      childBurstLevels,
      childCap,
      populatedCounts,
      populatedConcurrency,
      authMode,
      simulateQueueMs,
      billing,
      withQueue,
      repeats,
      skipAuxiliary,
      arm,
    };
    markdown = formatSingleArmMarkdown(arm);
  } else {
    const baseUrl = typeof args.url === "string" ? args.url : process.env.BENCH_URL;
    const token = typeof args.token === "string" ? args.token : process.env.BENCH_TOKEN;
    if (!baseUrl || !token) {
      throw new Error(
        "Provide --url <worker-url> --token <token>, or --ephemeral --worktree <path>, or --compare --baseline-worktree <p1> --candidate-worktree <p2>.",
      );
    }
    const label = typeof args.label === "string" ? args.label : "direct";
    const arm = await runSuiteAgainstTarget({
      baseUrl,
      token,
      suite,
      levels,
      childBurstLevels,
      childCap,
      populatedCounts,
      populatedConcurrency,
      authMode,
      simulateQueueMs,
      billing,
      useProdPathInPopulated,
      repeats,
      skipAuxiliary,
      label,
    });
    report = {
      instrument,
      generatedAt: new Date().toISOString(),
      suite,
      levels,
      childBurstLevels,
      childCap,
      populatedCounts,
      populatedConcurrency,
      authMode,
      simulateQueueMs,
      billing,
      repeats,
      skipAuxiliary,
      arm,
    };
    markdown = formatSingleArmMarkdown(arm);
  }

  console.log(`\n${markdown}\n`);

  if (outputPath) {
    const resolvedOut = path.resolve(outputPath);
    fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
    fs.writeFileSync(resolvedOut, JSON.stringify(report, null, 2), "utf8");
    console.log(`[bench] Saved raw JSON results to ${resolvedOut}`);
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
