#!/usr/bin/env node
/**
 * Permanent remote EU Cloudflare regression benchmark runner for event registration.
 *
 * Suites (`--suite`):
 *   - `prod` (default): full production path (`POST /bench/register-prod` with real auth
 *     lookup + D1 batch rate limiting + optional Queue + billing outbox) vs. direct
 *     `registerEventSignup`, covering `prod-100`, `prod-billing-100`, and `prod-child-cap30-100`
 *   - `default`: standalone concurrency ladder + child hard-cap (single + avec) +
 *     mixed simultaneous register/cancel + idempotency retry burst
 *
 * Usage:
 *   # Ephemeral single run (provisions EU D1 + Worker, runs suite, tears down):
 *   node scripts/bench/run-registration-bench.mjs --ephemeral --suite prod --output /tmp/bench.json
 *
 *   # Direct against an already-deployed benchmark Worker:
 *   node scripts/bench/run-registration-bench.mjs --url https://...workers.dev --token <token>
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "../lib/parse-args.mjs";
import { benchRequest, parseIntList, summarizeLatency } from "./bench-utils.mjs";
import { provisionBenchWorker } from "./deploy-bench-worker.mjs";

const DEFAULT_LEVELS = [10, 50, 100];
const DEFAULT_CHILD_BURST_LEVELS = [100];
const DEFAULT_CHILD_CAP = 30;
const VALID_SUITES = new Set(["default", "prod"]);
const BILLING_DISPATCH_POLL_TIMEOUT_MS = 15_000;
const BILLING_DISPATCH_POLL_INTERVAL_MS = 250;

export const BENCH_THRESHOLDS = {
  maxP95MsAt100Concurrent: 500,
  maxProdP95MsAt100Concurrent: 500,
  maxBillingP95MsAt100Concurrent: 500,
  maxOversubscriptions: 0,
  maxInvariantFailures: 0,
  maxOverloadErrorsAt100: 0,
  maxOtherErrors: 0,
};

export function getInstrumentMetadata(suite) {
  if (suite === "prod") {
    return {
      suite: "prod",
      unitOfAnalysis:
        "One HTTP POST /bench/register-prod request (paired with direct POST /bench/register) executing single-batch auth + event preload, folded D1 rate limiting, and registerEventSignup on an isolated remote EU Worker + EU D1 database.",
      decides:
        "End-to-end production registration latency (< 500 ms server p95 for ordinary prod-100, < 500 ms server p95 for billed prod-billing-100, < 500 ms for direct standalone), stage breakdown, billing outbox dispatch, and zero oversubscriptions or invariant violations.",
      doesNotDecide:
        "Browser SSR latency, Turnstile external API latency, Queue consumer throughput, or WebSocket fan-out scaling.",
      thresholds: BENCH_THRESHOLDS,
    };
  }
  return {
    suite: "default",
    unitOfAnalysis:
      "One HTTP POST /bench/register (or /bench/cancel) request against a freshly seeded synthetic event in an isolated remote EU Cloudflare Worker + EU D1 database.",
    decides:
      "Whether pure-D1 atomic registration meets latency (< 500 ms server p95 at 100 concurrent), zero-oversubscription, and zero-invariant-violation thresholds under real remote EU contention.",
    doesNotDecide:
      "Client browser rendering latency, Turnstile verification latency, Queue consumer throughput, or WebSocket fan-out scaling.",
    thresholds: BENCH_THRESHOLDS,
  };
}

async function retryTransient(fn, label, maxAttempts = 5) {
  let lastRes = null;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const res = await fn();
    if (res.ok && res.data && (res.data.ok !== undefined || res.data.invariants)) {
      if (res.data.ok !== false || label === "Verify") return res.data;
    }
    lastRes = res;
    if (res.status === 404 || res.status === 500 || res.status === 502 || res.status === 503) {
      await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
      continue;
    }
    break;
  }
  throw new Error(`${label} failed (HTTP ${lastRes?.status}): ${JSON.stringify(lastRes?.data)}`);
}

async function seedCell(baseUrl, token, options) {
  return retryTransient(
    () =>
      benchRequest(baseUrl, token, "POST", "/bench/seed", {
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
      }),
    "Seed",
  );
}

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
  return retryTransient(
    () => benchRequest(baseUrl, token, "GET", `/bench/verify?${params.toString()}`),
    "Verify",
  );
}

async function verifyCellWithBillingDrain(baseUrl, token, options) {
  const startedAt = performance.now();
  let verify = await verifyCell(baseUrl, token, options);
  if (!options.expectBillingOutbox || !options.expectBillingDispatched) {
    return { verify, billingDispatchDrainMs: null };
  }

  const deadline = startedAt + BILLING_DISPATCH_POLL_TIMEOUT_MS;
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
    if (!stillDraining || performance.now() >= deadline) break;
    await new Promise((resolve) => setTimeout(resolve, BILLING_DISPATCH_POLL_INTERVAL_MS));
    verify = await verifyCell(baseUrl, token, options);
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
    detail: `attendeeNr=${singleRes.data?.attendeeNr}, verifyOk=${singleVerify.ok}, serverMs=${singleRes.serverMs}`,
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

  const raceResponses = await Promise.all(
    [1, 2].map((n) =>
      benchRequest(baseUrl, token, "POST", "/bench/register", {
        eventSlug: seed.child.slug,
        firstName: "Race",
        lastName: `User${n}`,
        email: `race-ctrl-${n}@bench.invalid`,
        anonymous: false,
        preferences: {},
      }),
    ),
  );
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

  return { allPassed: controls.every((c) => c.passed), controls };
}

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
  const expectedAuth = authMode === "authenticated";
  const seed = await seedCell(baseUrl, token, {
    runId,
    standaloneMax: 50,
    childMax: 1,
    reset: true,
    ...(expectedAuth ? { seedAuthUsers: 2 } : {}),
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
    detail: `attendeeNr=${singleRes.data?.attendeeNr}, auth=${singleRes.data?.authenticated}, serverMs=${singleRes.serverMs}`,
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
    ...probePayload,
    lastName: "Blocked",
    email: "prod-rl-blocked@bench.invalid",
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
    detail: `limit=${rateLimitThreshold}, prematureLimited=${prematureLimited}, nextCode=${limitedRes.data?.code ?? limitedRes.status}`,
  });

  return { allPassed: controls.every((c) => c.passed), controls };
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
          `[bench] Transient failure in cell "${name}", retrying once: ${error instanceof Error ? error.message : String(error)}`,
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
  const seed = await seedCell(baseUrl, token, { runId, standaloneMax: 50, reset: true });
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
  const summary = summarizeOutcomes(responses, performance.now() - startedAt);
  const verify = await verifyCell(baseUrl, token, { storageEventId: seed.standalone.id });
  return {
    kind: "standalone_concurrency",
    pathKind: "direct",
    initialExisting: 0,
    concurrency,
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
    childCap = DEFAULT_CHILD_CAP,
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
        idempotencyKey: `bench-${runId}-${idx}-${crypto.randomBytes(4).toString("hex")}`,
        clientKey: `bench-${runId}-ip-${idx}`,
        ...(userEntry?.sessionCookie ? { sessionCookie: userEntry.sessionCookie } : {}),
        ...(simulateQueueMs > 0 ? { simulateQueueMs } : {}),
      });
    }),
  );
  const summary = summarizeOutcomes(responses, performance.now() - startedAt);
  const { verify, billingDispatchDrainMs } = await verifyCellWithBillingDrain(baseUrl, token, {
    storageEventId: target === "child" ? seed.parent.id : seed.standalone.id,
    ...(target === "child" ? { childEventId: seed.child.id, maxChild: childCap } : {}),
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
  const summary = summarizeOutcomes(responses, performance.now() - startedAt);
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
    cancellations: summarizeOutcomes(cancelResponses, wallMs),
    ...summarizeOutcomes(regResponses, wallMs),
    verify,
  };
}

async function runIdempotencyBurstCell(baseUrl, token) {
  const runId = `idem_${crypto.randomBytes(3).toString("hex")}`;
  const burstSize = 20;
  const seed = await seedCell(baseUrl, token, { runId, standaloneMax: 50, reset: true });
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
  const summary = summarizeOutcomes(responses, performance.now() - startedAt);
  const verify = await verifyCell(baseUrl, token, { storageEventId: seed.standalone.id });
  const uniqueAttendeeIds = new Set(
    responses
      .filter((r) => r.status === 200 && r.data?.ok && r.data?.attendeeId)
      .map((r) => r.data.attendeeId),
  );
  const idempotencyPassed =
    summary.accepted === burstSize &&
    summary.businessRejected === 0 &&
    summary.httpOverloadErrors === 0 &&
    summary.otherErrors === 0 &&
    uniqueAttendeeIds.size === 1 &&
    verify.invariants.totalAttendees === 1 &&
    verify.ok;

  return {
    kind: "idempotency_burst",
    concurrency: burstSize,
    uniqueAttendeeIdsCount: uniqueAttendeeIds.size,
    idempotencyPassed,
    ...summary,
    verify,
  };
}

const UNCAPPED_REGISTRATION_KINDS = new Set([
  "standalone_concurrency",
  "prod_concurrency",
  "prod_registration",
]);
const HARD_CAPPED_CHILD_KINDS = new Set(["child_hard_cap", "prod_child_hard_cap"]);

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
    return { ok: false, reason: `invoiceFailed=${invoiceFailed} !== 0` };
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
    const initialExisting = typeof c.initialExisting === "number" ? c.initialExisting : 0;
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
        checkFailures.push(`${cellLabel}: unexpected rejections (${JSON.stringify(codeCounts)})`);
      }
      const persistedTotal = invariants?.totalAttendees;
      const expectedPersisted = stressCell
        ? initialExisting + accepted
        : initialExisting + totalRequests;
      const billingCheck = checkBillingOutbox(c, invariants);
      if (
        typeof persistedTotal !== "number" ||
        persistedTotal !== initialExisting + accepted ||
        persistedTotal !== expectedPersisted ||
        !billingCheck.ok
      ) {
        persistedCountsOk = false;
        checkFailures.push(
          `${cellLabel}: persisted totalAttendees=${persistedTotal ?? "missing"} expected=${expectedPersisted}${billingCheck.reason ? `; ${billingCheck.reason}` : ""}`,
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
          cellAcceptOk =
            totalRequests >= openSeats
              ? childAttendees >= Math.max(initialExisting + 1, maxChild - 1) &&
                childAttendees <= maxChild
              : accepted === totalRequests &&
                childAttendees >= initialExisting + accepted &&
                childAttendees <= maxChild;
        } else {
          const expectedAccepted = Math.min(totalRequests, openSeats);
          cellAcceptOk =
            accepted === expectedAccepted && childAttendees === initialExisting + expectedAccepted;
        }
      }
      if (!cellAcceptOk) {
        expectedAcceptancesOk = false;
        checkFailures.push(
          `${cellLabel}: child hard-cap acceptance mismatch (accepted=${accepted}, childAttendees=${childAttendees ?? "missing"}, maxChild=${maxChild})`,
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
          `${cellLabel}: rejection mismatch on child hard-cap (businessRejected=${businessRejected}, expected=${expectedRejected}, codes=${JSON.stringify(codeCounts)})`,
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
          `${cellLabel}: persisted childAttendees=${childAttendees ?? "missing"} invalid for maxChild=${maxChild}${billingCheck.reason ? `; ${billingCheck.reason}` : ""}`,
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
        checkFailures.push(`${cellLabel}: mixed register/cancel failed acceptance check`);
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
        checkFailures.push(`${cellLabel}: rejection mismatch on mixed_register_cancel`);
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
        checkFailures.push(`${cellLabel}: idempotency burst accepted=${accepted}/${totalRequests}`);
      }
      if (businessRejected !== 0 || rejectedCodes.length > 0) {
        rejectionReasonsOk = false;
        checkFailures.push(`${cellLabel}: unexpected rejections on idempotency burst`);
      }
      if (invariants?.totalAttendees !== 1) {
        persistedCountsOk = false;
        checkFailures.push(
          `${cellLabel}: idempotency burst persisted totalAttendees=${invariants?.totalAttendees ?? "missing"} expected=1`,
        );
      }
    }
  }

  const billingCells100 = cells.filter(
    (c) =>
      c.stopReason !== "errored" &&
      (c.kind === "prod_concurrency" || c.kind === "prod_registration") &&
      c.concurrency === 100 &&
      Boolean(c.billingEnabled),
  );
  const directCells100 =
    suite === "prod"
      ? cells.filter(
          (c) =>
            c.stopReason !== "errored" &&
            c.kind === "standalone_concurrency" &&
            c.concurrency === 100,
        )
      : [];
  const serverP95Values = primaryCells100
    .filter((c) => hasValidLatencySample(c.serverLatencyMs))
    .map((c) => c.serverLatencyMs.p95);
  const clientP95Values = primaryCells100
    .filter((c) => hasValidLatencySample(c.clientLatencyMs))
    .map((c) => c.clientLatencyMs.p95);
  const billingServerP95Values = billingCells100
    .filter((c) => hasValidLatencySample(c.serverLatencyMs))
    .map((c) => c.serverLatencyMs.p95);
  const directServerP95Values = directCells100
    .filter((c) => hasValidLatencySample(c.serverLatencyMs))
    .map((c) => c.serverLatencyMs.p95);
  const primaryServerLatencyPresent =
    primaryCells100.length > 0 && serverP95Values.length === primaryCells100.length;
  const primaryClientLatencyPresent =
    primaryCells100.length > 0 && clientP95Values.length === primaryCells100.length;
  const billingServerLatencyPresent =
    billingCells100.length === 0 || billingServerP95Values.length === billingCells100.length;
  const directServerLatencyPresent =
    directCells100.length === 0 || directServerP95Values.length === directCells100.length;
  const serverP95At100 = primaryServerLatencyPresent ? summarizeLatency(serverP95Values).p50 : null;
  const clientP95At100 = primaryClientLatencyPresent ? summarizeLatency(clientP95Values).p50 : null;
  const billingServerP95At100 =
    billingCells100.length > 0 && billingServerLatencyPresent
      ? summarizeLatency(billingServerP95Values).p50
      : null;
  const directServerP95At100 =
    directCells100.length > 0 && directServerLatencyPresent
      ? summarizeLatency(directServerP95Values).p50
      : null;

  const primaryP95ThresholdMs =
    suite === "prod"
      ? nonBilledProd100.length > 0
        ? BENCH_THRESHOLDS.maxProdP95MsAt100Concurrent
        : BENCH_THRESHOLDS.maxBillingP95MsAt100Concurrent
      : BENCH_THRESHOLDS.maxP95MsAt100Concurrent;
  const serverP95At100WithinThreshold =
    primaryServerLatencyPresent &&
    serverP95At100 !== null &&
    serverP95At100 <= primaryP95ThresholdMs;
  const billingServerP95At100WithinThreshold =
    billingCells100.length === 0 ||
    (billingServerLatencyPresent &&
      billingServerP95At100 !== null &&
      billingServerP95At100 <= BENCH_THRESHOLDS.maxBillingP95MsAt100Concurrent);
  const directServerP95At100WithinThreshold =
    directCells100.length === 0 ||
    (directServerLatencyPresent &&
      directServerP95At100 !== null &&
      directServerP95At100 <= BENCH_THRESHOLDS.maxP95MsAt100Concurrent);

  if (primaryServerLatencyPresent && serverP95At100 !== null && !serverP95At100WithinThreshold) {
    checkFailures.push(
      `primary_latency: server p95@100=${serverP95At100}ms exceeded threshold ${primaryP95ThresholdMs}ms`,
    );
  }
  if (billingCells100.length > 0 && !billingServerP95At100WithinThreshold) {
    checkFailures.push(
      `billing_latency: server p95@100=${billingServerP95At100 ?? "missing"}ms exceeded threshold ${BENCH_THRESHOLDS.maxBillingP95MsAt100Concurrent}ms`,
    );
  }
  if (directCells100.length > 0 && !directServerP95At100WithinThreshold) {
    checkFailures.push(
      `direct_latency: server p95@100=${directServerP95At100 ?? "missing"}ms exceeded threshold ${BENCH_THRESHOLDS.maxP95MsAt100Concurrent}ms`,
    );
  }

  const cellsAt100 = Array.from(
    new Set([...primaryCells100, ...billingCells100, ...directCells100]),
  );
  const overloadAt100 = cellsAt100.reduce((acc, c) => acc + (c.httpOverloadErrors ?? 0), 0);
  const nonStressCells = cells.filter((c) => c.stopReason !== "errored" && !isStressCell(c));
  const nonStressOverloadErrors = nonStressCells.reduce(
    (acc, c) => acc + (c.httpOverloadErrors ?? 0) + (c.cancellations?.httpOverloadErrors ?? 0),
    0,
  );
  const otherErrorsAt100 = cellsAt100.reduce((acc, c) => acc + (c.otherErrors ?? 0), 0);
  const totalOtherErrors = cells.reduce((acc, c) => acc + (c.otherErrors ?? 0), 0);

  const checks = {
    controlsPassed: Boolean(armResult.controls?.allPassed),
    serverLatencyMeasuredOk:
      serverLatencyMeasuredOk &&
      primaryServerLatencyPresent &&
      billingServerLatencyPresent &&
      directServerLatencyPresent,
    serverP95At100WithinThreshold,
    billingServerP95At100WithinThreshold,
    directServerP95At100WithinThreshold,
    clientP95At100WithinThreshold:
      primaryClientLatencyPresent &&
      clientP95At100 !== null &&
      clientP95At100 <= primaryP95ThresholdMs,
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
      checks.billingServerP95At100WithinThreshold &&
      checks.directServerP95At100WithinThreshold &&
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
    billingServerP95At100Ms: billingServerP95At100,
    directServerP95At100Ms: directServerP95At100,
    clientP95At100Ms: clientP95At100,
    serverP95At100Summary: serverP95Values.length > 0 ? summarizeLatency(serverP95Values) : null,
    billingServerP95At100Summary:
      billingServerP95Values.length > 0 ? summarizeLatency(billingServerP95Values) : null,
    directServerP95At100Summary:
      directServerP95Values.length > 0 ? summarizeLatency(directServerP95Values) : null,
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

function logCellSummary(cell) {
  if (cell.stopReason === "errored") {
    console.log(`  -> ERROR (${cell.name}): ${cell.error}`);
    return;
  }
  const stageNote = cell.stageLatencyMs
    ? ` | stages p95 preload=${cell.stageLatencyMs.preload.p95} rl=${cell.stageLatencyMs.rateLimit.p95} reg=${cell.stageLatencyMs.register.p95}ms`
    : "";
  const drainNote =
    typeof cell.billingDispatchDrainMs === "number"
      ? ` | billingDrain=${cell.billingDispatchDrainMs}ms (${cell.verify?.outbox?.invoiceDispatched ?? "?"}/${cell.verify?.outbox?.invoiceTotal ?? "?"})`
      : "";
  console.log(
    `  -> ${cell.name}: ok=${cell.accepted}/${cell.totalRequests} rej=${cell.businessRejected} 503=${cell.httpOverloadErrors} err=${cell.otherErrors} | client p50/p95=${cell.clientLatencyMs.p50}/${cell.clientLatencyMs.p95}ms | server p50/p95=${cell.serverLatencyMs.p50}/${cell.serverLatencyMs.p95}ms${stageNote}${drainNote} | verify=${cell.verify?.ok ? "OK" : `FAIL(${cell.verify?.failures?.join(", ")})`}`,
  );
}

export async function runSuiteAgainstTarget({
  baseUrl,
  token,
  suite = "prod",
  levels = DEFAULT_LEVELS,
  childBurstLevels = DEFAULT_CHILD_BURST_LEVELS,
  childCap = DEFAULT_CHILD_CAP,
  authMode = "authenticated",
  simulateQueueMs = 0,
  billing = false,
  repeats = 1,
  skipAuxiliary = false,
  label = "target",
}) {
  if (!VALID_SUITES.has(suite)) {
    throw new Error(`Invalid --suite "${suite}". Expected one of: prod, default.`);
  }
  const cleanUrl = baseUrl.replace(/\/+$/, "");
  const health = await benchRequest(cleanUrl, token, "GET", "/bench/health");
  if (!health.ok || !health.data?.ok) {
    throw new Error(`Health check failed for ${cleanUrl}: HTTP ${health.status}`);
  }

  const mode = health.data.mode ?? "pure-d1";
  console.log(
    `\n=== Registration regression benchmark "${label}" (suite=${suite}, mode=${mode}) at ${cleanUrl} ===`,
  );

  const controls =
    suite === "prod"
      ? await runProdControls(cleanUrl, token, { authMode, simulateQueueMs })
      : await runDefaultControls(cleanUrl, token);
  for (const ctrl of controls.controls) {
    console.log(`  [${ctrl.passed ? "PASS" : "FAIL"}] (${ctrl.kind}) ${ctrl.name}: ${ctrl.detail}`);
  }
  if (!controls.allPassed) {
    throw new Error(`Pre-sweep controls failed on ${label}; aborting sweep.`);
  }

  const cells = [];
  if (suite === "default") {
    for (const level of levels) {
      for (let rep = 1; rep <= repeats; rep++) {
        const name = repeats > 1 ? `standalone-${level}-r${rep}` : `standalone-${level}`;
        const cell = await runCellWithRetry(name, () =>
          runStandaloneConcurrencyCell(cleanUrl, token, level),
        );
        cells.push(cell);
        logCellSummary(cell);
        if (level >= 100) await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    }
    if (!skipAuxiliary) {
      for (const level of childBurstLevels) {
        const cell = await runCellWithRetry(`child-cap${childCap}-${level}`, () =>
          runChildHardCapCell(cleanUrl, token, level, childCap),
        );
        cells.push(cell);
        logCellSummary(cell);
      }
      const mixedCell = await runCellWithRetry("mixed-register-cancel", () =>
        runMixedRegisterCancelCell(cleanUrl, token),
      );
      cells.push(mixedCell);
      logCellSummary(mixedCell);

      const idemCell = await runCellWithRetry("idempotency-burst-20", () =>
        runIdempotencyBurstCell(cleanUrl, token),
      );
      cells.push(idemCell);
      logCellSummary(idemCell);
    }
  } else {
    for (const level of levels) {
      for (let rep = 1; rep <= repeats; rep++) {
        const suffix = repeats > 1 ? `-r${rep}` : "";
        const directCell = await runCellWithRetry(`direct-${level}${suffix}`, () =>
          runStandaloneConcurrencyCell(cleanUrl, token, level),
        );
        cells.push(directCell);
        logCellSummary(directCell);

        const prodCell = await runCellWithRetry(`prod-${level}${suffix}`, () =>
          runProdConcurrencyCell(cleanUrl, token, level, {
            authMode,
            simulateQueueMs,
            target: "standalone",
            enableBilling: billing,
          }),
        );
        cells.push(prodCell);
        logCellSummary(prodCell);
        if (level >= 100) await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    }

    if (!billing) {
      for (let rep = 1; rep <= repeats; rep++) {
        const suffix = repeats > 1 ? `-r${rep}` : "";
        const billingCell = await runCellWithRetry(`prod-billing-100${suffix}`, () =>
          runProdConcurrencyCell(cleanUrl, token, 100, {
            authMode,
            simulateQueueMs,
            target: "standalone",
            enableBilling: true,
          }),
        );
        cells.push(billingCell);
        logCellSummary(billingCell);
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    }

    if (!skipAuxiliary) {
      const childLevel = childBurstLevels[0] ?? 100;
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
    cells,
  };
  armResult.verdict = evaluateSuiteVerdict(armResult);
  return armResult;
}

function formatSummaryMarkdown(arm) {
  const lines = [
    `## Benchmark Results: ${arm.label} (suite=${arm.suite}, mode=${arm.mode})`,
    "",
    `- **Verdict**: ${arm.verdict.passed ? "PASS" : "FAIL"} (server p95@100=${arm.verdict.serverP95At100Ms ?? "n/a"}ms${arm.verdict.billingServerP95At100Ms !== null ? `, billing p95@100=${arm.verdict.billingServerP95At100Ms}ms` : ""}, client p95@100=${arm.verdict.clientP95At100Ms ?? "n/a"}ms, oversubscriptions=${arm.verdict.oversubscriptions}, invariantFailures=${arm.verdict.invariantFailures})`,
    ...(arm.verdict.checkFailures.length > 0
      ? [`- **Failures**: ${arm.verdict.checkFailures.join("; ")}`]
      : []),
    "",
    "| Cell | Accepted | Rejected | 503 | Err | Client p95 (ms) | Server p50/p95 (ms) | OK req/s | Invariants |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
  ];
  for (const c of arm.cells) {
    if (c.stopReason === "errored") {
      lines.push(`| ${c.name} | - | - | - | - | - | - | - | ERROR: ${c.error} |`);
      continue;
    }
    const inv = c.verify?.ok ? "OK" : `FAIL (${c.verify?.failures?.join("; ")})`;
    lines.push(
      `| ${c.name} | ${c.accepted}/${c.totalRequests} | ${c.businessRejected} | ${c.httpOverloadErrors} | ${c.otherErrors} | ${c.clientLatencyMs.p95} | ${c.serverLatencyMs.p50}/${c.serverLatencyMs.p95} | ${c.successfulReqPerSec} | ${inv} |`,
    );
  }
  return lines.join("\n");
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const suite = typeof args.suite === "string" ? args.suite.trim().toLowerCase() : "prod";
  if (!VALID_SUITES.has(suite)) {
    throw new Error(`Invalid --suite "${suite}". Expected one of: prod, default.`);
  }
  const levels = parseIntList(args.levels, DEFAULT_LEVELS);
  const childBurstLevels = parseIntList(args["child-levels"], DEFAULT_CHILD_BURST_LEVELS);
  const childCap =
    typeof args["child-cap"] === "string"
      ? Math.max(1, Number.parseInt(args["child-cap"], 10) || DEFAULT_CHILD_CAP)
      : DEFAULT_CHILD_CAP;
  const authMode = args["auth-mode"] === "anonymous" ? "anonymous" : "authenticated";
  const simulateQueueMs =
    typeof args["simulate-queue-ms"] === "string"
      ? Math.max(0, Number.parseInt(args["simulate-queue-ms"], 10) || 0)
      : 0;
  const billing = Boolean(args.billing);
  const withQueue = Boolean(args["with-queue"]);
  const repeats =
    typeof args.repeats === "string" ? Math.max(1, Number.parseInt(args.repeats, 10) || 1) : 1;
  const skipAuxiliary = Boolean(args["skip-auxiliary"]);
  const outputPath = typeof args.output === "string" ? args.output : null;
  const profile = typeof args.profile === "string" ? args.profile : undefined;
  const dryRun = Boolean(args["dry-run"]);

  let arm;
  if (args.ephemeral || dryRun) {
    const worktreePath = typeof args.worktree === "string" ? args.worktree : process.cwd();
    const label = typeof args.label === "string" ? args.label : path.basename(worktreePath);
    const deployment = await provisionBenchWorker({
      worktreePath,
      label,
      dryRun,
      withQueue,
      profile,
    });
    try {
      if (dryRun) {
        console.log("[bench] Dry run succeeded.");
        return;
      }
      arm = await runSuiteAgainstTarget({
        baseUrl: deployment.url,
        token: deployment.token,
        suite,
        levels,
        childBurstLevels,
        childCap,
        authMode,
        simulateQueueMs,
        billing,
        repeats,
        skipAuxiliary,
        label,
      });
    } finally {
      console.log(`[bench] Tearing down ephemeral arm "${label}" (${deployment.workerName}) ...`);
      deployment.cleanup();
    }
  } else {
    const baseUrl = typeof args.url === "string" ? args.url : process.env.BENCH_URL;
    const token = typeof args.token === "string" ? args.token : process.env.BENCH_TOKEN;
    if (!baseUrl || !token) {
      throw new Error(
        "Provide --ephemeral [--worktree <path>] or --url <worker-url> --token <token>.",
      );
    }
    arm = await runSuiteAgainstTarget({
      baseUrl,
      token,
      suite,
      levels,
      childBurstLevels,
      childCap,
      authMode,
      simulateQueueMs,
      billing,
      repeats,
      skipAuxiliary,
      label: typeof args.label === "string" ? args.label : "direct",
    });
  }

  console.log(`\n${formatSummaryMarkdown(arm)}\n`);

  if (outputPath) {
    const resolvedOut = path.resolve(outputPath);
    fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
    fs.writeFileSync(
      resolvedOut,
      JSON.stringify(
        {
          instrument: getInstrumentMetadata(suite),
          generatedAt: new Date().toISOString(),
          suite,
          arm,
        },
        null,
        2,
      ),
      "utf8",
    );
    console.log(`[bench] Saved raw JSON results to ${resolvedOut}`);
  }

  if (!arm.verdict.passed) {
    process.exitCode = 1;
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
