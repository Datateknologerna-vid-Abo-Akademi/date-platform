#!/usr/bin/env node
/**
 * Remote Cloudflare benchmark runner comparing event registration architectures:
 *   - DO + D1 reservation protocol (`main`)
 *   - Pure-D1 atomic batch registration (`exp/pure-d1-event-registration`)
 *
 * Measurement design (per measurement-validation):
 *   - Unit of analysis: one HTTP POST /bench/register (or /bench/cancel) request
 *     against a freshly seeded synthetic event in an isolated remote EU Worker + EU D1.
 *   - Decides: whether pure-D1 atomic registration meets latency (< 500 ms p95 at
 *     100 concurrent), zero-oversubscription, and zero-invariant-violation thresholds
 *     under real remote EU Cloudflare latency and contention.
 *   - Does NOT decide: browser SSR latency, Turnstile verification latency, Queue
 *     consumer throughput, or WebSocket fan-out scaling with thousands of viewers.
 *
 * Usage:
 *   # Direct against a deployed benchmark Worker:
 *   node scripts/bench/run-registration-bench.mjs --url https://...workers.dev --token <token>
 *
 *   # Ephemeral single worktree (provisions EU D1 + Worker, runs suite, tears down):
 *   node scripts/bench/run-registration-bench.mjs --ephemeral --worktree /path/to/worktree --output /tmp/pure-d1.json
 *
 *   # Full A/B comparison across main (DO+D1) and exp (Pure D1):
 *   node scripts/bench/run-registration-bench.mjs --compare \
 *     --baseline-worktree /home/ubuntu/code/date-platform \
 *     --candidate-worktree /home/ubuntu/code/worktrees/date-platform-issue-53 \
 *     --output /tmp/issue-53-comparison.json
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "../lib/parse-args.mjs";
import { provisionBenchWorker } from "./deploy-bench-worker.mjs";

const DEFAULT_LEVELS = [10, 50, 100, 250, 500, 1000];
const DEFAULT_CHILD_BURST_LEVELS = [100, 250];
const DEFAULT_CHILD_CAP = 30;
const REQUEST_TIMEOUT_MS = 30_000;

export const BENCH_THRESHOLDS = {
  maxP95MsAt100Concurrent: 500,
  maxOversubscriptions: 0,
  maxInvariantFailures: 0,
  maxOverloadErrorsAt100: 0,
};

export const INSTRUMENT_METADATA = {
  unitOfAnalysis:
    "One HTTP POST /bench/register (or /bench/cancel) request against a freshly seeded synthetic event in an isolated remote EU Cloudflare Worker + EU D1 database.",
  decides:
    "Whether pure-D1 atomic registration meets latency (< 500 ms p95 at 100 concurrent), zero-oversubscription, and zero-invariant-violation thresholds relative to DO+D1 under real remote EU Cloudflare contention.",
  doesNotDecide:
    "Client browser rendering latency, Turnstile verification latency, Queue consumer throughput, or WebSocket fan-out scaling with thousands of concurrent viewers.",
  thresholds: BENCH_THRESHOLDS,
};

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

async function benchRequest(baseUrl, token, method, routePath, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const startedAt = performance.now();
  try {
    const response = await fetch(`${baseUrl}${routePath}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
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

async function verifyCell(baseUrl, token, { storageEventId, childEventId, maxChild }) {
  const params = new URLSearchParams({ storageEventId });
  if (childEventId) params.set("childEventId", childEventId);
  if (typeof maxChild === "number" && maxChild > 0) params.set("maxChild", String(maxChild));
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

function summarizeOutcomes(responses, wallMs) {
  const clientLatencies = [];
  const serverLatencies = [];
  let accepted = 0;
  let businessRejected = 0;
  let httpOverloadErrors = 0;
  let otherErrors = 0;
  const codeCounts = {};
  const errorSamples = [];

  for (const res of responses) {
    clientLatencies.push(res.clientMs);
    if (res.serverMs !== null) serverLatencies.push(res.serverMs);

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
    codeCounts,
    errorSamples,
    wallMs: Number(wallMs.toFixed(2)),
    successfulReqPerSec: Number((accepted / wallSec).toFixed(2)),
    clientLatencyMs: summarizeLatency(clientLatencies),
    serverLatencyMs: summarizeLatency(serverLatencies),
  };
}

/**
 * Single-cell smoke + positive & negative controls run before the sweep.
 * Aborts the sweep if any control moves or fails.
 */
async function runControls(baseUrl, token) {
  const controls = [];

  // Control 1 (Negative): wrong bearer token must return HTTP 401.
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

  // Control 2 (Positive): n=1 valid registration commits attendee #10 and passes verify.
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

  // Control 3 (Negative): duplicate email without idempotency key must be rejected.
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

  // Control 4 (Negative): 2 concurrent signups on cap=1 child event must accept 1 and reject 1.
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
    concurrency,
    confirmedCount,
    reserveCount,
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

  // Pre-seed 25 attendees sequentially in small chunks so we know their IDs for cancellation.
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

function evaluateSuiteVerdict(armResult) {
  const cells100 = armResult.cells.filter(
    (c) =>
      c.kind === "standalone_concurrency" && c.concurrency === 100 && c.stopReason !== "errored",
  );
  const oversubscriptions = armResult.cells.filter(
    (c) => c.verify?.invariants?.oversubscribed === true,
  ).length;
  const invariantFailures = armResult.cells.reduce(
    (acc, c) => acc + (c.verify?.failures?.length ?? 0) + (c.stopReason === "errored" ? 1 : 0),
    0,
  );
  const idempotencyCell = armResult.cells.find((c) => c.kind === "idempotency_burst");
  const idempotencyOk = idempotencyCell ? Boolean(idempotencyCell.idempotencyPassed) : true;

  const serverP95Values = cells100
    .map((c) => c.serverLatencyMs?.p95)
    .filter((v) => typeof v === "number" && v > 0);
  const clientP95Values = cells100
    .map((c) => c.clientLatencyMs?.p95)
    .filter((v) => typeof v === "number" && v > 0);
  const serverP95At100 = serverP95Values.length > 0 ? summarizeLatency(serverP95Values).p50 : null;
  const clientP95At100 = clientP95Values.length > 0 ? summarizeLatency(clientP95Values).p50 : null;
  const overloadAt100 = cells100.reduce((acc, c) => acc + (c.httpOverloadErrors ?? 0), 0);
  const otherErrorsAt100 = cells100.reduce((acc, c) => acc + (c.otherErrors ?? 0), 0);

  const checks = {
    controlsPassed: armResult.controls.allPassed,
    serverP95At100WithinThreshold:
      serverP95At100 === null ? true : serverP95At100 <= BENCH_THRESHOLDS.maxP95MsAt100Concurrent,
    clientP95At100WithinThreshold:
      clientP95At100 === null ? true : clientP95At100 <= BENCH_THRESHOLDS.maxP95MsAt100Concurrent,
    zeroOversubscriptions: oversubscriptions <= BENCH_THRESHOLDS.maxOversubscriptions,
    zeroInvariantFailures: invariantFailures <= BENCH_THRESHOLDS.maxInvariantFailures,
    zeroOverloadAt100: overloadAt100 <= BENCH_THRESHOLDS.maxOverloadErrorsAt100,
    zeroOtherErrorsAt100: otherErrorsAt100 === 0,
    idempotencyOk,
  };

  return {
    passed:
      checks.controlsPassed &&
      checks.serverP95At100WithinThreshold &&
      checks.zeroOversubscriptions &&
      checks.zeroInvariantFailures &&
      checks.zeroOverloadAt100 &&
      checks.zeroOtherErrorsAt100 &&
      checks.idempotencyOk,
    serverP95At100Ms: serverP95At100,
    clientP95At100Ms: clientP95At100,
    serverP95At100Summary: serverP95Values.length > 0 ? summarizeLatency(serverP95Values) : null,
    clientP95At100Summary: clientP95Values.length > 0 ? summarizeLatency(clientP95Values) : null,
    overloadAt100,
    oversubscriptions,
    invariantFailures,
    checks,
  };
}

export async function runSuiteAgainstTarget({
  baseUrl,
  token,
  levels = DEFAULT_LEVELS,
  childBurstLevels = DEFAULT_CHILD_BURST_LEVELS,
  childCap = DEFAULT_CHILD_CAP,
  repeats = 1,
  skipAuxiliary = false,
  label = "target",
}) {
  const cleanUrl = baseUrl.replace(/\/+$/, "");
  const health = await benchRequest(cleanUrl, token, "GET", "/bench/health");
  if (!health.ok || !health.data?.ok) {
    throw new Error(`Health check failed for ${cleanUrl}: HTTP ${health.status}`);
  }

  const mode = health.data.mode ?? "unknown";
  console.log(`\n=== Running registration benchmark arm "${label}" (${mode}) at ${cleanUrl} ===`);
  console.log(`Unit of analysis: ${INSTRUMENT_METADATA.unitOfAnalysis}`);
  console.log(
    `Thresholds: server p95@100 <= ${BENCH_THRESHOLDS.maxP95MsAt100Concurrent}ms, oversubscriptions = 0, invariant failures = 0, idempotency = 100% ok`,
  );

  console.log("[bench] Running pre-sweep positive & negative controls ...");
  const controls = await runControls(cleanUrl, token);
  for (const ctrl of controls.controls) {
    console.log(`  [${ctrl.passed ? "PASS" : "FAIL"}] (${ctrl.kind}) ${ctrl.name}: ${ctrl.detail}`);
  }
  if (!controls.allPassed) {
    throw new Error(`Pre-sweep controls failed on ${label}; aborting sweep.`);
  }

  const cells = [];
  const standardLevels = levels.filter((level) => level <= 250);
  const stressLevels = levels.filter((level) => level > 250);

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
      console.log(`[bench] Cell: child hard-cap=${childCap} burst N=${level} (single + avec) ...`);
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

  // Run extreme stress levels (>250) last so D1 overload cooldown cannot affect earlier cells.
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

  const armResult = {
    label,
    mode,
    baseUrl: cleanUrl,
    startedAt: new Date().toISOString(),
    sampleSizePerCell: repeats,
    controls,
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
  console.log(
    `  -> ${cell.name}: ok=${cell.accepted}/${cell.totalRequests} rej=${cell.businessRejected} 503=${cell.httpOverloadErrors} err=${cell.otherErrors} | client p50/p95/p99=${cell.clientLatencyMs.p50}/${cell.clientLatencyMs.p95}/${cell.clientLatencyMs.p99}ms | server p95=${cell.serverLatencyMs.p95}ms | ${cell.successfulReqPerSec} ok/s | verify=${cell.verify?.ok ? "OK" : `FAIL(${cell.verify?.failures?.join(", ")})`}`,
  );
}

function formatSingleArmMarkdown(arm) {
  const lines = [
    `## Benchmark Results: ${arm.label} (${arm.mode})`,
    "",
    `- **Unit of analysis**: ${INSTRUMENT_METADATA.unitOfAnalysis}`,
    `- **Sample size**: ${arm.sampleSizePerCell} run(s) per standalone cell`,
    `- **Controls**: ${arm.controls.allPassed ? "ALL PASSED" : "FAILED"} (${arm.controls.controls.map((c) => `${c.name}=${c.passed ? "pass" : "fail"}`).join(", ")})`,
    `- **Verdict**: ${arm.verdict.passed ? "PASS" : "FAIL"} (server p95@100=${arm.verdict.serverP95At100Ms ?? "n/a"}ms, client p95@100=${arm.verdict.clientP95At100Ms ?? "n/a"}ms, oversubscriptions=${arm.verdict.oversubscriptions}, invariantFailures=${arm.verdict.invariantFailures}, idempotencyOk=${arm.verdict.checks.idempotencyOk})`,
    ...(arm.verdict.serverP95At100Summary && arm.verdict.serverP95At100Summary.count > 1
      ? [
          `- **N=100 across ${arm.verdict.serverP95At100Summary.count} repeats**: server p95 min/p50/mean/p95/max = ${arm.verdict.serverP95At100Summary.min}/${arm.verdict.serverP95At100Summary.p50}/${arm.verdict.serverP95At100Summary.mean}/${arm.verdict.serverP95At100Summary.p95}/${arm.verdict.serverP95At100Summary.max}ms | client p95 min/p50/mean/p95/max = ${arm.verdict.clientP95At100Summary.min}/${arm.verdict.clientP95At100Summary.p50}/${arm.verdict.clientP95At100Summary.mean}/${arm.verdict.clientP95At100Summary.p95}/${arm.verdict.clientP95At100Summary.max}ms`,
        ]
      : []),
    `- **Limits**: ${INSTRUMENT_METADATA.doesNotDecide}`,
    "",
    "| Cell | Stop | Retries | Accepted | Rejected | 503/Overload | Other Err | Client p50 (ms) | Client p95 (ms) | Client p99 (ms) | Server p95 (ms) | OK req/s | D1 Invariants |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
  ];
  for (const c of arm.cells) {
    if (c.stopReason === "errored") {
      lines.push(
        `| ${c.name} | errored | ${c.retries} | - | - | - | - | - | - | - | - | - | ERROR: ${c.error} |`,
      );
      continue;
    }
    const inv = c.verify?.ok ? "OK" : `FAIL (${c.verify?.failures?.join("; ")})`;
    lines.push(
      `| ${c.name} | ${c.stopReason} | ${c.retries} | ${c.accepted}/${c.totalRequests} | ${c.businessRejected} | ${c.httpOverloadErrors} | ${c.otherErrors} | ${c.clientLatencyMs.p50} | ${c.clientLatencyMs.p95} | ${c.clientLatencyMs.p99} | ${c.serverLatencyMs.p95} | ${c.successfulReqPerSec} | ${inv} |`,
    );
  }
  return lines.join("\n");
}

function formatComparisonMarkdown(baseline, candidate) {
  const lines = [
    "## Side-by-Side Comparison: DO+D1 vs. Pure D1",
    "",
    `- **Unit of analysis**: ${INSTRUMENT_METADATA.unitOfAnalysis}`,
    `- **Baseline**: \`${baseline.label}\` (${baseline.mode}) - verdict: **${baseline.verdict.passed ? "PASS" : "FAIL"}**`,
    `- **Candidate**: \`${candidate.label}\` (${candidate.mode}) - verdict: **${candidate.verdict.passed ? "PASS" : "FAIL"}**`,
    `- **Limits**: ${INSTRUMENT_METADATA.doesNotDecide}`,
    "",
    "| Cell | DO+D1 p50 (ms) | Pure D1 p50 (ms) | DO+D1 p95 (ms) | Pure D1 p95 (ms) | DO+D1 503s | Pure D1 503s | DO+D1 ok/s | Pure D1 ok/s | Invariants |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
  ];

  const candidateByName = new Map(candidate.cells.map((c) => [c.name, c]));
  for (const baseCell of baseline.cells) {
    const candCell = candidateByName.get(baseCell.name);
    const bP50 = baseCell.clientLatencyMs?.p50 ?? "-";
    const cP50 = candCell?.clientLatencyMs?.p50 ?? "-";
    const bP95 = baseCell.clientLatencyMs?.p95 ?? "-";
    const cP95 = candCell?.clientLatencyMs?.p95 ?? "-";
    const b503 = baseCell.httpOverloadErrors ?? "-";
    const c503 = candCell?.httpOverloadErrors ?? "-";
    const bRps = baseCell.successfulReqPerSec ?? "-";
    const cRps = candCell?.successfulReqPerSec ?? "-";
    const invStatus =
      baseCell.verify?.ok && candCell?.verify?.ok
        ? "Both OK"
        : `base=${baseCell.verify?.ok ? "OK" : "FAIL"}, cand=${candCell?.verify?.ok ? "OK" : "FAIL"}`;
    lines.push(
      `| ${baseCell.name} | ${bP50} | ${cP50} | ${bP95} | ${cP95} | ${b503} | ${c503} | ${bRps} | ${cRps} | ${invStatus} |`,
    );
  }
  return lines.join("\n");
}

function parseNumberList(raw, fallback) {
  if (typeof raw !== "string" || !raw.trim()) return fallback;
  const parsed = raw
    .split(",")
    .map((part) => Number.parseInt(part.trim(), 10))
    .filter((n) => Number.isFinite(n) && n > 0);
  return parsed.length > 0 ? parsed : fallback;
}

async function runEphemeralArm({
  worktreePath,
  label,
  levels,
  childBurstLevels,
  childCap,
  repeats,
  skipAuxiliary,
  profile,
}) {
  const deployment = await provisionBenchWorker({ worktreePath, label, profile });
  try {
    return await runSuiteAgainstTarget({
      baseUrl: deployment.url,
      token: deployment.token,
      levels,
      childBurstLevels,
      childCap,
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
  const levels = parseNumberList(args.levels, DEFAULT_LEVELS);
  const childBurstLevels = parseNumberList(args["child-levels"], DEFAULT_CHILD_BURST_LEVELS);
  const childCap =
    typeof args["child-cap"] === "string"
      ? Math.max(1, Number.parseInt(args["child-cap"], 10) || DEFAULT_CHILD_CAP)
      : DEFAULT_CHILD_CAP;
  const repeats =
    typeof args.repeats === "string" ? Math.max(1, Number.parseInt(args.repeats, 10) || 1) : 1;
  const skipAuxiliary = Boolean(args["skip-auxiliary"]);
  const outputPath = typeof args.output === "string" ? args.output : null;
  const profile = typeof args.profile === "string" ? args.profile : undefined;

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

    const baseline = await runEphemeralArm({
      worktreePath: baselineWorktree,
      label: "main-do-d1",
      levels,
      childBurstLevels,
      childCap,
      repeats,
      skipAuxiliary,
      profile,
    });
    const candidate = await runEphemeralArm({
      worktreePath: candidateWorktree,
      label: "exp-pure-d1",
      levels,
      childBurstLevels,
      childCap,
      repeats,
      skipAuxiliary,
      profile,
    });

    report = {
      instrument: INSTRUMENT_METADATA,
      generatedAt: new Date().toISOString(),
      levels,
      childBurstLevels,
      childCap,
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
      levels,
      childBurstLevels,
      childCap,
      repeats,
      skipAuxiliary,
      profile,
    });
    report = {
      instrument: INSTRUMENT_METADATA,
      generatedAt: new Date().toISOString(),
      levels,
      childBurstLevels,
      childCap,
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
      levels,
      childBurstLevels,
      childCap,
      repeats,
      skipAuxiliary,
      label,
    });
    report = {
      instrument: INSTRUMENT_METADATA,
      generatedAt: new Date().toISOString(),
      levels,
      childBurstLevels,
      childCap,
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
