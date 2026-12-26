#!/usr/bin/env node
/**
 * Permanent remote EU Cloudflare regression benchmark runner for meeting attendance
 * check-in/out and detail reads.
 *
 * Suites (`--suite`):
 *   - `prod` (default): full production path (`POST /bench/checkin-prod` + `GET /bench/detail-prod`
 *     with real Better Auth HMAC cookies, single-batch preload, local Web Crypto TOTP verification,
 *     atomic guarded check-in write, and waitUntil EventRegistrationRoom broadcast) vs. direct
 *     `POST /bench/checkin`
 *   - `default`: direct `recordAttendanceChange` concurrency ladder + duplicate-ENTER race burst
 *
 * Usage:
 *   # Dry-run bundle check (no remote resources):
 *   node scripts/bench/run-attendance-bench.mjs --dry-run
 *
 *   # Ephemeral single run (provisions EU D1 + Worker + DO, runs suite, tears down):
 *   node scripts/bench/run-attendance-bench.mjs --ephemeral --suite prod --output /tmp/att-bench.json
 *
 *   # Direct against an already-deployed attendance benchmark Worker:
 *   node scripts/bench/run-attendance-bench.mjs --url https://...workers.dev --token <token>
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "../lib/parse-args.mjs";
import { benchRequest, parseIntList, summarizeLatency } from "./bench-utils.mjs";
import { provisionBenchWorker } from "./deploy-bench-worker.mjs";

const BENCH_DIR = path.dirname(fileURLToPath(import.meta.url));
const ATTENDANCE_BENCH_WORKER_ENTRY = path.join(BENCH_DIR, "attendance-bench-worker.ts");

const DEFAULT_LEVELS = [100];
const VALID_SUITES = new Set(["default", "prod"]);

export const ATTENDANCE_BENCH_THRESHOLDS = {
  maxP95MsAt100Concurrent: 500,
  maxProdP95MsAt100Concurrent: 500,
  maxDetailP95MsAt100Concurrent: 250,
  maxDuplicateConsecutiveEnters: 0,
  maxInvalidTransitions: 0,
  maxInvariantFailures: 0,
  maxOverloadErrorsAt100: 0,
  maxOtherErrors: 0,
};

export function getAttendanceInstrumentMetadata(suite = "prod") {
  if (suite === "prod") {
    return {
      suite: "prod",
      unitOfAnalysis:
        "One HTTP POST /bench/checkin-prod (or GET /bench/detail-prod, paired with direct POST /bench/checkin) executing Web Crypto Better Auth cookie verification, single-batch event/actor/lockout preload, local RFC 6238 TOTP validation, atomic guarded check-in write, and waitUntil EventRegistrationRoom broadcast on an isolated remote EU Worker + EU D1 database.",
      decides:
        "Whether production attendance check-in (100 concurrent distinct members, 20-way duplicate ENTER race) and authenticated attendance detail reads meet latency (< 500 ms check-in p95 / < 250 ms detail p95 at 100 concurrent), zero duplicate consecutive ENTERs, zero invalid state transitions, and exact presentCount thresholds.",
      doesNotDecide:
        "Browser QR scanner camera performance, WebSocket fan-out delivery latency to connected staff browsers, or admin report CSV export latency.",
      thresholds: ATTENDANCE_BENCH_THRESHOLDS,
    };
  }
  return {
    suite: "default",
    unitOfAnalysis:
      "One HTTP POST /bench/checkin request against a freshly seeded synthetic attendance meeting in an isolated remote EU Cloudflare Worker + EU D1 database.",
    decides:
      "Whether direct pure-D1 guarded attendance check-ins meet latency (< 500 ms server p95 at 100 concurrent), zero duplicate consecutive ENTERs, and zero invalid state transitions under real remote EU contention.",
    doesNotDecide:
      "Session cookie verification, browser SSR rendering, or WebSocket client fan-out latency.",
    thresholds: ATTENDANCE_BENCH_THRESHOLDS,
  };
}

function generateTotp(secret, stepSeconds = 30, timestampMs = Date.now(), stepOffset = 0) {
  const safeStep = Math.max(1, stepSeconds);
  const counter = BigInt(Math.floor(timestampMs / 1_000 / safeStep) + stepOffset);
  const counterBytes = Buffer.alloc(8);
  counterBytes.writeBigUInt64BE(counter, 0);
  const digest = crypto
    .createHmac("sha1", Buffer.from(secret, "utf8"))
    .update(counterBytes)
    .digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, "0");
}

function generateWrongTotp(validCode) {
  return validCode === "000000" ? "999999" : "000000";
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
        reset: options.reset ?? true,
        seedAuthUsers: options.seedAuthUsers ?? 0,
        ...(typeof options.presentAuthUsers === "number"
          ? { presentAuthUsers: options.presentAuthUsers }
          : {}),
        ...(typeof options.allowNonMembers === "boolean"
          ? { allowNonMembers: options.allowNonMembers }
          : {}),
      }),
    "Seed",
  );
}

async function verifyAttendanceCell(baseUrl, token, eventId) {
  const params = new URLSearchParams({ eventId });
  return retryTransient(
    () => benchRequest(baseUrl, token, "GET", `/bench/verify?${params.toString()}`),
    "Verify",
  );
}

export function summarizeAttendanceOutcomes(responses, wallMs) {
  const clientLatencies = [];
  const serverLatencies = [];
  const preloadLatencies = [];
  const checkinLatencies = [];
  let accepted = 0;
  let businessRejected = 0;
  let httpOverloadErrors = 0;
  let otherErrors = 0;
  let authenticatedCount = 0;
  const codeCounts = {};
  const errorSamples = [];

  for (const res of responses) {
    clientLatencies.push(res.clientMs);
    if (res.serverMs !== null) serverLatencies.push(res.serverMs);
    if (res.data?.timingsMs) {
      if (typeof res.data.timingsMs.preloadMs === "number") {
        preloadLatencies.push(res.data.timingsMs.preloadMs);
      }
      if (typeof res.data.timingsMs.checkinMs === "number") {
        checkinLatencies.push(res.data.timingsMs.checkinMs);
      }
    }
    if (res.status === 200 && res.data?.authenticated === true) authenticatedCount++;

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
            checkin: summarizeLatency(checkinLatencies),
          },
        }
      : {}),
  };
}

async function runAttendanceControls(baseUrl, token, suite) {
  const controls = [];

  let unauthRes = await benchRequest(
    baseUrl,
    "wrong-token-negative-control",
    "GET",
    "/bench/health",
  );
  // Fresh ephemeral workers.dev deployments can transiently return 404 on a
  // newly reached edge PoP for ~1-2s while route propagation finishes.
  for (let attempt = 0; attempt < 4 && unauthRes.status === 404; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    unauthRes = await benchRequest(baseUrl, "wrong-token-negative-control", "GET", "/bench/health");
  }
  controls.push({
    name: "auth_rejects_invalid_token",
    kind: "negative",
    passed: unauthRes.status === 401,
    detail: `HTTP ${unauthRes.status}`,
  });

  const seed = await seedCell(baseUrl, token, {
    runId: `ctrl_${crypto.randomBytes(3).toString("hex")}`,
    reset: true,
    seedAuthUsers: 2,
    presentAuthUsers: 0,
  });
  const member1 = seed.authUsers[0];
  const member2 = seed.authUsers[1];
  const event = seed.event;
  const endpoint = suite === "prod" ? "/bench/checkin-prod" : "/bench/checkin";
  const validCode = generateTotp(event.codeSecret, event.codeValiditySeconds);
  const wrongCode = generateWrongTotp(validCode);

  const buildPayload = (member, code, type) =>
    suite === "prod"
      ? { eventSlug: event.slug, code, type }
      : {
          eventSlug: event.slug,
          code,
          type,
          userId: member.userId,
          sessionKey: `user:${member.userId}`,
        };
  const buildHeaders = (member) => (suite === "prod" ? { Cookie: member.sessionCookie } : null);

  // 1. Positive control: valid ENTER
  const enterRes = await benchRequest(
    baseUrl,
    token,
    "POST",
    endpoint,
    buildPayload(member1, validCode, "ENTER"),
    { extraHeaders: buildHeaders(member1) },
  );
  const enterVerify = await verifyAttendanceCell(baseUrl, token, event.id);
  controls.push({
    name: "valid_enter_positive",
    kind: "positive",
    passed:
      enterRes.status === 200 &&
      enterRes.data?.ok === true &&
      (suite !== "prod" || enterRes.data?.authenticated === true) &&
      enterVerify.ok === true &&
      enterVerify.invariants.presentCount === 1 &&
      enterVerify.invariants.invalidTransitions === 0,
    detail: `ok=${enterRes.data?.ok}, auth=${enterRes.data?.authenticated ?? "n/a"}, present=${enterVerify.invariants.presentCount}, serverMs=${enterRes.serverMs}`,
  });

  // 2. Negative control: duplicate ENTER -> already_present
  const dupRes = await benchRequest(
    baseUrl,
    token,
    "POST",
    endpoint,
    buildPayload(member1, validCode, "ENTER"),
    { extraHeaders: buildHeaders(member1) },
  );
  controls.push({
    name: "duplicate_enter_negative",
    kind: "negative",
    passed:
      dupRes.status === 200 && dupRes.data?.ok === false && dupRes.data?.code === "already_present",
    detail: `code=${dupRes.data?.code}`,
  });

  // 3. Negative control: invalid TOTP -> invalid_code + 5th attempt rate_limited
  let firstFourInvalid = true;
  for (let i = 0; i < 4; i++) {
    const res = await benchRequest(
      baseUrl,
      token,
      "POST",
      endpoint,
      buildPayload(member2, wrongCode, "ENTER"),
      { extraHeaders: buildHeaders(member2) },
    );
    if (res.status !== 200 || res.data?.ok !== false || res.data?.code !== "invalid_code") {
      firstFourInvalid = false;
      break;
    }
  }
  const fifthBad = await benchRequest(
    baseUrl,
    token,
    "POST",
    endpoint,
    buildPayload(member2, wrongCode, "ENTER"),
    { extraHeaders: buildHeaders(member2) },
  );
  const lockedValid = await benchRequest(
    baseUrl,
    token,
    "POST",
    endpoint,
    buildPayload(member2, generateTotp(event.codeSecret, event.codeValiditySeconds), "ENTER"),
    { extraHeaders: buildHeaders(member2) },
  );
  controls.push({
    name: "invalid_totp_lockout_negative",
    kind: "negative",
    passed:
      firstFourInvalid &&
      fifthBad.status === 200 &&
      fifthBad.data?.ok === false &&
      fifthBad.data?.code === "rate_limited" &&
      lockedValid.status === 200 &&
      lockedValid.data?.ok === false &&
      lockedValid.data?.code === "rate_limited",
    detail: `first4Invalid=${firstFourInvalid}, 5th=${fifthBad.data?.code}, lockedValid=${lockedValid.data?.code}`,
  });

  // 4. Positive control: valid LEAVE
  const leaveCode = generateTotp(event.codeSecret, event.codeValiditySeconds);
  const leaveRes = await benchRequest(
    baseUrl,
    token,
    "POST",
    endpoint,
    buildPayload(member1, leaveCode, "LEAVE"),
    { extraHeaders: buildHeaders(member1) },
  );
  const leaveVerify = await verifyAttendanceCell(baseUrl, token, event.id);
  controls.push({
    name: "valid_leave_positive",
    kind: "positive",
    passed:
      leaveRes.status === 200 &&
      leaveRes.data?.ok === true &&
      leaveVerify.ok === true &&
      leaveVerify.invariants.presentCount === 0 &&
      leaveVerify.invariants.invalidTransitions === 0,
    detail: `ok=${leaveRes.data?.ok}, present=${leaveVerify.invariants.presentCount}, serverMs=${leaveRes.serverMs}`,
  });

  return {
    allPassed: controls.every((c) => c.passed),
    controls,
  };
}

async function runCellWithRetry(name, runner) {
  let retried = false;
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const cell = await runner();
      return { name, ...cell, retried, stopReason: "completed" };
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      retried = attempt === 0;
      if (attempt === 0) {
        console.warn(`  [retry] ${name} threw transient error (${lastError}); retrying once...`);
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }
  }
  return {
    name,
    retried,
    stopReason: "errored",
    error: lastError ?? "unknown error",
  };
}

async function runDirectCheckinCell(baseUrl, token, concurrency) {
  const runId = `dc${concurrency}_${crypto.randomBytes(2).toString("hex")}`;
  const seed = await seedCell(baseUrl, token, {
    runId,
    reset: true,
    seedAuthUsers: concurrency,
    presentAuthUsers: 0,
  });
  const event = seed.event;
  const code = generateTotp(event.codeSecret, event.codeValiditySeconds);

  const startedAt = performance.now();
  const responses = await Promise.all(
    seed.authUsers.map((authUser) =>
      benchRequest(baseUrl, token, "POST", "/bench/checkin", {
        eventSlug: event.slug,
        code,
        type: "ENTER",
        userId: authUser.userId,
        sessionKey: `user:${authUser.userId}`,
      }),
    ),
  );
  const wallMs = performance.now() - startedAt;
  const summary = summarizeAttendanceOutcomes(responses, wallMs);
  const verify = await verifyAttendanceCell(baseUrl, token, event.id);

  return {
    kind: "direct_checkin",
    concurrency,
    expectedPresentCount: concurrency,
    ...summary,
    verify,
  };
}

async function runProdCheckinCell(baseUrl, token, concurrency) {
  const runId = `pc${concurrency}_${crypto.randomBytes(2).toString("hex")}`;
  const seed = await seedCell(baseUrl, token, {
    runId,
    reset: true,
    seedAuthUsers: concurrency,
    presentAuthUsers: 0,
  });
  const event = seed.event;
  const code = generateTotp(event.codeSecret, event.codeValiditySeconds);

  const startedAt = performance.now();
  const responses = await Promise.all(
    seed.authUsers.map((authUser, idx) =>
      benchRequest(
        baseUrl,
        token,
        "POST",
        "/bench/checkin-prod",
        {
          eventSlug: event.slug,
          code,
          type: "ENTER",
          clientKey: `bench-att-ip-${runId}-${idx}`,
        },
        { extraHeaders: { Cookie: authUser.sessionCookie } },
      ),
    ),
  );
  const wallMs = performance.now() - startedAt;
  const summary = summarizeAttendanceOutcomes(responses, wallMs);
  const verify = await verifyAttendanceCell(baseUrl, token, event.id);

  return {
    kind: "prod_checkin",
    authMode: "authenticated",
    concurrency,
    expectedPresentCount: concurrency,
    ...summary,
    verify,
  };
}

async function runDuplicateRaceCell(baseUrl, token, suite, concurrency = 20) {
  const runId = `dup_${crypto.randomBytes(2).toString("hex")}`;
  const seed = await seedCell(baseUrl, token, {
    runId,
    reset: true,
    seedAuthUsers: 1,
    presentAuthUsers: 0,
  });
  const authUser = seed.authUsers[0];
  const event = seed.event;
  const endpoint = suite === "prod" ? "/bench/checkin-prod" : "/bench/checkin";
  const code = generateTotp(event.codeSecret, event.codeValiditySeconds);

  const startedAt = performance.now();
  const responses = await Promise.all(
    Array.from({ length: concurrency }, () =>
      benchRequest(
        baseUrl,
        token,
        "POST",
        endpoint,
        suite === "prod"
          ? { eventSlug: event.slug, code, type: "ENTER" }
          : {
              eventSlug: event.slug,
              code,
              type: "ENTER",
              userId: authUser.userId,
              sessionKey: `user:${authUser.userId}`,
            },
        { extraHeaders: suite === "prod" ? { Cookie: authUser.sessionCookie } : null },
      ),
    ),
  );
  const wallMs = performance.now() - startedAt;
  const summary = summarizeAttendanceOutcomes(responses, wallMs);
  const verify = await verifyAttendanceCell(baseUrl, token, event.id);

  return {
    kind: "duplicate_checkin_race",
    authMode: suite === "prod" ? "authenticated" : "direct",
    concurrency,
    expectedPresentCount: 1,
    ...summary,
    verify,
  };
}

async function runProdDetailCell(baseUrl, token, concurrency) {
  const runId = `det${concurrency}_${crypto.randomBytes(2).toString("hex")}`;
  const presentTarget = Math.floor(concurrency * 0.7);
  const seed = await seedCell(baseUrl, token, {
    runId,
    reset: true,
    seedAuthUsers: concurrency,
    presentAuthUsers: presentTarget,
  });
  const event = seed.event;

  const startedAt = performance.now();
  const responses = await Promise.all(
    seed.authUsers.map((authUser) =>
      benchRequest(
        baseUrl,
        token,
        "GET",
        `/bench/detail-prod?slug=${encodeURIComponent(event.slug)}`,
        undefined,
        { extraHeaders: { Cookie: authUser.sessionCookie } },
      ),
    ),
  );
  const wallMs = performance.now() - startedAt;
  const summary = summarizeAttendanceOutcomes(responses, wallMs);
  const verify = await verifyAttendanceCell(baseUrl, token, event.id);

  return {
    kind: "prod_detail",
    authMode: "authenticated",
    concurrency,
    expectedPresentCount: presentTarget,
    ...summary,
    verify,
  };
}

function hasValidLatencySample(summary) {
  return (
    summary !== null &&
    typeof summary === "object" &&
    typeof summary.count === "number" &&
    summary.count > 0 &&
    typeof summary.p95 === "number" &&
    Number.isFinite(summary.p95) &&
    summary.p95 > 0
  );
}

function isStressCell(cell) {
  return typeof cell.concurrency === "number" && cell.concurrency > 100;
}

export function evaluateAttendanceSuiteVerdict(armResult) {
  const cells = armResult.cells ?? [];
  const suite = armResult.suite ?? "prod";
  const checkFailures = [];

  let duplicateConsecutiveEnters = 0;
  let invalidTransitions = 0;
  let invariantFailures = 0;
  let serverLatencyMeasuredOk = true;
  let expectedAcceptancesOk = true;
  let rejectionReasonsOk = true;
  let persistedCountsOk = true;
  let authenticatedResolutionOk = true;
  let duplicateRaceOk = true;

  const completedCells = cells.filter((c) => c.stopReason !== "errored");
  for (const c of cells) {
    if (c.stopReason === "errored") {
      invariantFailures++;
      checkFailures.push(`${c.name}: cell errored (${c.error ?? "unknown"})`);
    }
  }

  for (const c of completedCells) {
    const label = c.name ?? c.kind ?? "cell";
    const totalRequests = typeof c.totalRequests === "number" ? c.totalRequests : 0;
    const accepted = typeof c.accepted === "number" ? c.accepted : 0;
    const businessRejected = typeof c.businessRejected === "number" ? c.businessRejected : 0;
    const httpOverloadErrors = typeof c.httpOverloadErrors === "number" ? c.httpOverloadErrors : 0;
    const codeCounts = c.codeCounts && typeof c.codeCounts === "object" ? c.codeCounts : {};
    const rejectedCodes = Object.keys(codeCounts);
    const totalCodedRejections = Object.values(codeCounts).reduce(
      (acc, n) => acc + (typeof n === "number" ? n : 0),
      0,
    );
    const inv = c.verify?.invariants ?? null;

    if (!hasValidLatencySample(c.serverLatencyMs)) {
      serverLatencyMeasuredOk = false;
      checkFailures.push(`${label}: missing or zero serverLatencyMs`);
    }

    if (c.verify && !c.verify.ok) {
      invariantFailures++;
      checkFailures.push(`${label}: verify failed (${(c.verify.failures ?? []).join(", ")})`);
    }
    if (inv) {
      duplicateConsecutiveEnters += Number(inv.duplicateConsecutiveEnters ?? 0);
      invalidTransitions += Number(inv.invalidTransitions ?? 0);
    }

    if (c.authMode === "authenticated") {
      if (typeof c.authenticatedCount !== "number" || c.authenticatedCount !== totalRequests) {
        authenticatedResolutionOk = false;
        checkFailures.push(
          `${label}: authenticatedCount=${c.authenticatedCount ?? "missing"} !== totalRequests=${totalRequests}`,
        );
      }
    }

    const stressCell = isStressCell(c);
    if (c.kind === "direct_checkin" || c.kind === "prod_checkin") {
      if (stressCell) {
        if (
          totalRequests <= 0 ||
          accepted + httpOverloadErrors !== totalRequests ||
          businessRejected !== 0
        ) {
          expectedAcceptancesOk = false;
          checkFailures.push(`${label}: stress cell mismatch`);
        }
      } else if (totalRequests <= 0 || accepted !== totalRequests || businessRejected !== 0) {
        expectedAcceptancesOk = false;
        checkFailures.push(
          `${label}: expected accepted=${totalRequests} businessRejected=0, got accepted=${accepted} businessRejected=${businessRejected}`,
        );
      }
      if (businessRejected !== 0 || rejectedCodes.length > 0) {
        rejectionReasonsOk = false;
        checkFailures.push(`${label}: unexpected rejections (${JSON.stringify(codeCounts)})`);
      }
      if (inv && inv.presentCount !== accepted) {
        persistedCountsOk = false;
        checkFailures.push(
          `${label}: persisted presentCount=${inv.presentCount} !== accepted=${accepted}`,
        );
      }
    } else if (c.kind === "duplicate_checkin_race") {
      const expectedRejected = Math.max(0, totalRequests - 1);
      const unexpectedCodes = rejectedCodes.filter((code) => code !== "already_present");
      const racePassed =
        accepted === 1 &&
        businessRejected === expectedRejected &&
        unexpectedCodes.length === 0 &&
        totalCodedRejections === businessRejected &&
        inv?.presentCount === 1 &&
        inv?.duplicateConsecutiveEnters === 0 &&
        inv?.invalidTransitions === 0;
      if (!racePassed) {
        duplicateRaceOk = false;
        checkFailures.push(
          `${label}: duplicate race failed (accepted=${accepted}, rejected=${businessRejected}, codes=${JSON.stringify(codeCounts)}, presentCount=${inv?.presentCount})`,
        );
      }
    } else if (c.kind === "prod_detail") {
      if (totalRequests <= 0 || accepted !== totalRequests || businessRejected !== 0) {
        expectedAcceptancesOk = false;
        checkFailures.push(
          `${label}: detail cell accepted=${accepted}/${totalRequests} rejected=${businessRejected}`,
        );
      }
      if (
        typeof c.expectedPresentCount === "number" &&
        inv &&
        inv.presentCount !== c.expectedPresentCount
      ) {
        persistedCountsOk = false;
        checkFailures.push(
          `${label}: detail presentCount=${inv.presentCount} !== expected=${c.expectedPresentCount}`,
        );
      }
    }
  }

  const pickP95 = (kind, concurrency = 100) => {
    const matching = completedCells.filter((c) => c.kind === kind && c.concurrency === concurrency);
    const values = matching
      .filter((c) => hasValidLatencySample(c.serverLatencyMs))
      .map((c) => c.serverLatencyMs.p95);
    const clientValues = matching
      .filter((c) => hasValidLatencySample(c.clientLatencyMs))
      .map((c) => c.clientLatencyMs.p95);
    return {
      count: matching.length,
      allMeasured: matching.length > 0 && values.length === matching.length,
      serverP95:
        values.length === matching.length && values.length > 0
          ? summarizeLatency(values).p50
          : null,
      clientP95:
        clientValues.length === matching.length && clientValues.length > 0
          ? summarizeLatency(clientValues).p50
          : null,
    };
  };

  const primaryKind = suite === "prod" ? "prod_checkin" : "direct_checkin";
  const primary = pickP95(primaryKind, 100);
  const direct =
    suite === "prod"
      ? pickP95("direct_checkin", 100)
      : { count: 0, allMeasured: true, serverP95: null, clientP95: null };
  const detail = pickP95("prod_detail", 100);

  const primaryThreshold =
    suite === "prod"
      ? ATTENDANCE_BENCH_THRESHOLDS.maxProdP95MsAt100Concurrent
      : ATTENDANCE_BENCH_THRESHOLDS.maxP95MsAt100Concurrent;

  const serverP95At100WithinThreshold =
    primary.allMeasured && primary.serverP95 !== null && primary.serverP95 <= primaryThreshold;
  const directServerP95At100WithinThreshold =
    direct.count === 0 ||
    (direct.allMeasured &&
      direct.serverP95 !== null &&
      direct.serverP95 <= ATTENDANCE_BENCH_THRESHOLDS.maxP95MsAt100Concurrent);
  const detailServerP95At100WithinThreshold =
    detail.count === 0 ||
    (detail.allMeasured &&
      detail.serverP95 !== null &&
      detail.serverP95 <= ATTENDANCE_BENCH_THRESHOLDS.maxDetailP95MsAt100Concurrent);

  if (!serverP95At100WithinThreshold) {
    checkFailures.push(
      `primary_latency: server p95@100=${primary.serverP95 ?? "missing"}ms exceeded threshold ${primaryThreshold}ms`,
    );
  }
  if (!directServerP95At100WithinThreshold) {
    checkFailures.push(
      `direct_latency: server p95@100=${direct.serverP95 ?? "missing"}ms exceeded threshold ${ATTENDANCE_BENCH_THRESHOLDS.maxP95MsAt100Concurrent}ms`,
    );
  }
  if (!detailServerP95At100WithinThreshold) {
    checkFailures.push(
      `detail_latency: server p95@100=${detail.serverP95 ?? "missing"}ms exceeded threshold ${ATTENDANCE_BENCH_THRESHOLDS.maxDetailP95MsAt100Concurrent}ms`,
    );
  }

  const cellsAt100 = completedCells.filter((c) => c.concurrency === 100);
  const overloadAt100 = cellsAt100.reduce((acc, c) => acc + (c.httpOverloadErrors ?? 0), 0);
  const nonStressOverloadErrors = completedCells
    .filter((c) => !isStressCell(c))
    .reduce((acc, c) => acc + (c.httpOverloadErrors ?? 0), 0);
  const totalOtherErrors = completedCells.reduce((acc, c) => acc + (c.otherErrors ?? 0), 0);

  const checks = {
    controlsPassed: Boolean(armResult.controls?.allPassed),
    serverLatencyMeasuredOk: serverLatencyMeasuredOk && primary.allMeasured,
    serverP95At100WithinThreshold,
    directServerP95At100WithinThreshold,
    detailServerP95At100WithinThreshold,
    zeroDuplicateConsecutiveEnters:
      duplicateConsecutiveEnters <= ATTENDANCE_BENCH_THRESHOLDS.maxDuplicateConsecutiveEnters,
    zeroInvalidTransitions: invalidTransitions <= ATTENDANCE_BENCH_THRESHOLDS.maxInvalidTransitions,
    zeroInvariantFailures: invariantFailures <= ATTENDANCE_BENCH_THRESHOLDS.maxInvariantFailures,
    zeroOverloadAt100: overloadAt100 <= ATTENDANCE_BENCH_THRESHOLDS.maxOverloadErrorsAt100,
    zeroOverloadNonStressCells: nonStressOverloadErrors === 0,
    zeroOtherErrorsAllCells: totalOtherErrors <= ATTENDANCE_BENCH_THRESHOLDS.maxOtherErrors,
    expectedAcceptancesOk,
    rejectionReasonsOk,
    persistedCountsOk,
    authenticatedResolutionOk,
    duplicateRaceOk,
  };

  return {
    passed: Object.values(checks).every(Boolean),
    serverP95At100Ms: primary.serverP95,
    directServerP95At100Ms: direct.serverP95,
    detailServerP95At100Ms: detail.serverP95,
    clientP95At100Ms: primary.clientP95,
    overloadAt100,
    nonStressOverloadErrors,
    totalOtherErrors,
    duplicateConsecutiveEnters,
    invalidTransitions,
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
    ? ` | stages p95 preload=${cell.stageLatencyMs.preload.p95} checkin=${cell.stageLatencyMs.checkin.p95}ms`
    : "";
  console.log(
    `  -> ${cell.name}: ok=${cell.accepted}/${cell.totalRequests} rej=${cell.businessRejected} 503=${cell.httpOverloadErrors} err=${cell.otherErrors} | client p50/p95=${cell.clientLatencyMs.p50}/${cell.clientLatencyMs.p95}ms | server p50/p95=${cell.serverLatencyMs.p50}/${cell.serverLatencyMs.p95}ms${stageNote} | verify=${cell.verify?.ok ? "OK" : `FAIL(${cell.verify?.failures?.join(", ")})`}`,
  );
}

export async function runAttendanceSuiteAgainstTarget({
  baseUrl,
  token,
  suite = "prod",
  levels = DEFAULT_LEVELS,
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
    `\n=== Attendance regression benchmark "${label}" (suite=${suite}, mode=${mode}) at ${cleanUrl} ===`,
  );

  const controls = await runAttendanceControls(cleanUrl, token, suite);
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
        const suffix = repeats > 1 ? `-r${rep}` : "";
        const cell = await runCellWithRetry(`direct-${level}${suffix}`, () =>
          runDirectCheckinCell(cleanUrl, token, level),
        );
        cells.push(cell);
        logCellSummary(cell);
        if (level >= 100) await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    }
    if (!skipAuxiliary) {
      const raceCell = await runCellWithRetry("duplicate-race-20", () =>
        runDuplicateRaceCell(cleanUrl, token, "default", 20),
      );
      cells.push(raceCell);
      logCellSummary(raceCell);
    }
  } else {
    for (const level of levels) {
      for (let rep = 1; rep <= repeats; rep++) {
        const suffix = repeats > 1 ? `-r${rep}` : "";

        const directCell = await runCellWithRetry(`direct-${level}${suffix}`, () =>
          runDirectCheckinCell(cleanUrl, token, level),
        );
        cells.push(directCell);
        logCellSummary(directCell);

        const prodCell = await runCellWithRetry(`prod-${level}${suffix}`, () =>
          runProdCheckinCell(cleanUrl, token, level),
        );
        cells.push(prodCell);
        logCellSummary(prodCell);

        const detailCell = await runCellWithRetry(`prod-detail-${level}${suffix}`, () =>
          runProdDetailCell(cleanUrl, token, level),
        );
        cells.push(detailCell);
        logCellSummary(detailCell);

        if (level >= 100) await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    }

    if (!skipAuxiliary) {
      const raceCell = await runCellWithRetry("prod-duplicate-race-20", () =>
        runDuplicateRaceCell(cleanUrl, token, "prod", 20),
      );
      cells.push(raceCell);
      logCellSummary(raceCell);
    }
  }

  const armResult = {
    label,
    suite,
    mode,
    capabilities: {
      hasAttendancePreloadFastPath: Boolean(health.data.hasAttendancePreloadFastPath),
      hasEventRoomBinding: Boolean(health.data.hasEventRoomBinding),
    },
    baseUrl: cleanUrl,
    startedAt: new Date().toISOString(),
    sampleSizePerCell: repeats,
    controls,
    cells,
  };
  armResult.verdict = evaluateAttendanceSuiteVerdict(armResult);
  return armResult;
}

function formatSummaryMarkdown(arm) {
  const lines = [
    `## Attendance Benchmark Results: ${arm.label} (suite=${arm.suite}, mode=${arm.mode})`,
    "",
    `- **Verdict**: ${arm.verdict.passed ? "PASS" : "FAIL"} (checkin p95@100=${arm.verdict.serverP95At100Ms ?? "n/a"}ms, direct p95@100=${arm.verdict.directServerP95At100Ms ?? "n/a"}ms, detail p95@100=${arm.verdict.detailServerP95At100Ms ?? "n/a"}ms, dupEnters=${arm.verdict.duplicateConsecutiveEnters}, invalidTransitions=${arm.verdict.invalidTransitions})`,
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
      withQueue: false,
      includeEventRoom: true,
      profile,
      workerEntry: ATTENDANCE_BENCH_WORKER_ENTRY,
      prefix: "date-platform-bench-att-",
    });
    try {
      if (dryRun) {
        console.log("[bench] Attendance dry run succeeded.");
        return;
      }
      arm = await runAttendanceSuiteAgainstTarget({
        baseUrl: deployment.url,
        token: deployment.token,
        suite,
        levels,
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
    arm = await runAttendanceSuiteAgainstTarget({
      baseUrl,
      token,
      suite,
      levels,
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
          instrument: getAttendanceInstrumentMetadata(suite),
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
