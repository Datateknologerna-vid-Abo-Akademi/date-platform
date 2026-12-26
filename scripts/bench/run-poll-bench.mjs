#!/usr/bin/env node
/**
 * Permanent remote EU Cloudflare regression benchmark runner for polls voting and detail reads.
 *
 * Suites (`--suite`):
 *   - `prod` (default): full production path (`POST /bench/vote-prod` + `GET /bench/detail-prod`
 *     with real Better Auth HMAC cookies, single-batch preload, folded D1 rate limiting, and
 *     attendance room-presence enforcement) vs. direct `POST /bench/vote`
 *   - `default`: direct `castPollVote` concurrency ladder + duplicate-vote race burst
 *
 * Usage:
 *   # Ephemeral single run (provisions EU D1 + Worker, runs suite, tears down):
 *   node scripts/bench/run-poll-bench.mjs --ephemeral --suite prod --output /tmp/poll-bench.json
 *
 *   # Direct against an already-deployed poll benchmark Worker:
 *   node scripts/bench/run-poll-bench.mjs --url https://...workers.dev --token <token>
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "../lib/parse-args.mjs";
import { benchRequest, parseIntList, summarizeLatency } from "./bench-utils.mjs";
import { provisionBenchWorker } from "./deploy-bench-worker.mjs";

const BENCH_DIR = path.dirname(fileURLToPath(import.meta.url));
const POLL_BENCH_WORKER_ENTRY = path.join(BENCH_DIR, "poll-bench-worker.ts");

const DEFAULT_LEVELS = [100];
const VALID_SUITES = new Set(["default", "prod"]);

export const POLL_BENCH_THRESHOLDS = {
  maxP95MsAt100Concurrent: 500,
  maxProdP95MsAt100Concurrent: 500,
  maxMultiP95MsAt100Concurrent: 500,
  maxAttendanceP95MsAt100Concurrent: 500,
  maxDetailP95MsAt100Concurrent: 250,
  maxDuplicateVotes: 0,
  maxSecrecyViolations: 0,
  maxVoteCountDrift: 0,
  maxInvariantFailures: 0,
  maxOverloadErrorsAt100: 0,
  maxOtherErrors: 0,
};

export function getPollInstrumentMetadata(suite = "prod") {
  if (suite === "prod") {
    return {
      suite: "prod",
      unitOfAnalysis:
        "One HTTP POST /bench/vote-prod (or GET /bench/detail-prod, paired with direct POST /bench/vote) executing Web Crypto Better Auth cookie verification, single-batch poll/actor/attendance/rate-limit preload, and atomic single-UPDATE voting on an isolated remote EU Worker + EU D1 database.",
      decides:
        "Whether production poll voting (voting_members, multi-choice, attendance-linked meeting polls, anyone rate-limited polls, duplicate-vote race) and authenticated poll detail reads meet latency (< 500 ms vote p95 / < 250 ms detail p95 at 100 concurrent), ballot secrecy, zero duplicate votes, and zero vote-count drift thresholds.",
      doesNotDecide:
        "Browser SSR rendering latency, Cloudflare edge CDN cache hit ratio, or admin poll management pagination latency.",
      thresholds: POLL_BENCH_THRESHOLDS,
    };
  }
  return {
    suite: "default",
    unitOfAnalysis:
      "One HTTP POST /bench/vote request against a freshly seeded synthetic poll in an isolated remote EU Cloudflare Worker + EU D1 database.",
    decides:
      "Whether direct pure-D1 atomic poll voting meets latency (< 500 ms server p95 at 100 concurrent), ballot secrecy, and zero vote-count drift thresholds under real remote EU contention.",
    doesNotDecide:
      "Session cookie verification, browser SSR latency, or edge cache invalidation throughput.",
    thresholds: POLL_BENCH_THRESHOLDS,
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
        reset: options.reset ?? true,
        seedAuthUsers: options.seedAuthUsers ?? 0,
        ...(typeof options.presentAuthUsers === "number"
          ? { presentAuthUsers: options.presentAuthUsers }
          : {}),
        ...(options.showResults ? { showResults: true } : {}),
      }),
    "Seed",
  );
}

async function verifyPollCell(
  baseUrl,
  token,
  { questionId, choicesPerVote = 1, singleVote = true },
) {
  const params = new URLSearchParams({
    questionId,
    choicesPerVote: String(choicesPerVote),
    singleVote: singleVote ? "1" : "0",
  });
  return retryTransient(
    () => benchRequest(baseUrl, token, "GET", `/bench/verify?${params.toString()}`),
    "Verify",
  );
}

export function summarizePollOutcomes(responses, wallMs) {
  const clientLatencies = [];
  const serverLatencies = [];
  const preloadLatencies = [];
  const rateLimitLatencies = [];
  const voteLatencies = [];
  let accepted = 0;
  let businessRejected = 0;
  let httpOverloadErrors = 0;
  let otherErrors = 0;
  let authenticatedCount = 0;
  const codeCounts = {};
  const rateLimitPaths = new Set();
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
      if (typeof res.data.timingsMs.voteMs === "number") {
        voteLatencies.push(res.data.timingsMs.voteMs);
      }
    }
    if (res.status === 200 && res.data?.authenticated === true) authenticatedCount++;
    if (typeof res.data?.rateLimitPath === "string") rateLimitPaths.add(res.data.rateLimitPath);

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
            vote: summarizeLatency(voteLatencies),
          },
        }
      : {}),
  };
}

async function runPollControls(baseUrl, token, suite) {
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
    reset: true,
    seedAuthUsers: 2,
    presentAuthUsers: 1,
  });
  const presentUser = seed.authUsers[0];
  const absentUser = seed.authUsers[1];
  const votingPoll = seed.polls.voting;
  const attendancePoll = seed.polls.attendance;
  const anyonePoll = seed.polls.anyone;

  const endpoint = suite === "prod" ? "/bench/vote-prod" : "/bench/vote";
  const positiveBody =
    suite === "prod"
      ? { pollId: votingPoll.id, choiceIds: [votingPoll.choiceIds[0]] }
      : {
          pollId: votingPoll.id,
          choiceIds: [votingPoll.choiceIds[0]],
          actorId: presentUser.userId,
        };
  const positiveHeaders = suite === "prod" ? { Cookie: presentUser.sessionCookie } : null;

  const firstVote = await benchRequest(baseUrl, token, "POST", endpoint, positiveBody, {
    extraHeaders: positiveHeaders,
  });
  const firstVerify = await verifyPollCell(baseUrl, token, {
    questionId: votingPoll.id,
    choicesPerVote: 1,
    singleVote: true,
  });
  controls.push({
    name: "single_vote_positive",
    kind: "positive",
    passed:
      firstVote.status === 200 &&
      firstVote.data?.ok === true &&
      (suite !== "prod" || firstVote.data?.authenticated === true) &&
      firstVerify.ok === true &&
      firstVerify.invariants.recordedVoters === 1 &&
      firstVerify.invariants.totalChoiceVotes === 1 &&
      firstVerify.invariants.secrecyViolations === 0,
    detail: `ok=${firstVote.data?.ok}, auth=${firstVote.data?.authenticated ?? "n/a"}, voters=${firstVerify.invariants.recordedVoters}, serverMs=${firstVote.serverMs}`,
  });

  const dupVote = await benchRequest(baseUrl, token, "POST", endpoint, positiveBody, {
    extraHeaders: positiveHeaders,
  });
  controls.push({
    name: "duplicate_vote_negative",
    kind: "negative",
    passed:
      dupVote.status === 200 &&
      dupVote.data?.ok === false &&
      dupVote.data?.code === "already_voted",
    detail: `code=${dupVote.data?.code}`,
  });

  const unauthVote = await benchRequest(baseUrl, token, "POST", endpoint, {
    pollId: votingPoll.id,
    choiceIds: [votingPoll.choiceIds[0]],
    ...(suite === "prod" ? {} : { actorId: null }),
  });
  controls.push({
    name: "unauthenticated_restricted_poll_negative",
    kind: "negative",
    passed:
      unauthVote.status === 200 &&
      unauthVote.data?.ok === false &&
      unauthVote.data?.code === "not_authorized",
    detail: `code=${unauthVote.data?.code}`,
  });

  const absentVote = await benchRequest(
    baseUrl,
    token,
    "POST",
    endpoint,
    suite === "prod"
      ? { pollId: attendancePoll.id, choiceIds: [attendancePoll.choiceIds[0]] }
      : {
          pollId: attendancePoll.id,
          choiceIds: [attendancePoll.choiceIds[0]],
          actorId: absentUser.userId,
        },
    { extraHeaders: suite === "prod" ? { Cookie: absentUser.sessionCookie } : null },
  );
  controls.push({
    name: "attendance_absent_member_negative",
    kind: "negative",
    passed:
      absentVote.status === 200 &&
      absentVote.data?.ok === false &&
      absentVote.data?.code === "not_present",
    detail: `code=${absentVote.data?.code}`,
  });

  // Negative control: 11th vote from the same anonymous IP on an `anyone` poll must be rate_limited.
  const rlKey = `ctrl-rl-${crypto.randomBytes(3).toString("hex")}`;
  let tenthOk = true;
  for (let i = 0; i < 10; i++) {
    const res = await benchRequest(baseUrl, token, "POST", endpoint, {
      pollId: anyonePoll.id,
      choiceIds: [anyonePoll.choiceIds[i % anyonePoll.choiceIds.length]],
      clientKey: rlKey,
      ...(suite === "prod" ? {} : { actorId: null }),
    });
    if (res.status !== 200 || res.data?.ok !== true) {
      tenthOk = false;
      break;
    }
  }
  const eleventh = await benchRequest(baseUrl, token, "POST", endpoint, {
    pollId: anyonePoll.id,
    choiceIds: [anyonePoll.choiceIds[0]],
    clientKey: rlKey,
    ...(suite === "prod" ? {} : { actorId: null }),
  });
  controls.push({
    name: "anyone_rate_limit_negative",
    kind: "negative",
    passed:
      tenthOk &&
      eleventh.status === 200 &&
      eleventh.data?.ok === false &&
      eleventh.data?.code === "rate_limited",
    detail: `first10Ok=${tenthOk}, 11thCode=${eleventh.data?.code}`,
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

async function runDirectVoteCell(baseUrl, token, concurrency) {
  const runId = `dv${concurrency}_${crypto.randomBytes(2).toString("hex")}`;
  const seed = await seedCell(baseUrl, token, {
    runId,
    reset: true,
    seedAuthUsers: concurrency,
  });
  const poll = seed.polls.voting;
  const startedAt = performance.now();
  const responses = await Promise.all(
    seed.authUsers.map((authUser, idx) =>
      benchRequest(baseUrl, token, "POST", "/bench/vote", {
        pollId: poll.id,
        choiceIds: [poll.choiceIds[idx % poll.choiceIds.length]],
        actorId: authUser.userId,
      }),
    ),
  );
  const wallMs = performance.now() - startedAt;
  const summary = summarizePollOutcomes(responses, wallMs);
  const verify = await verifyPollCell(baseUrl, token, {
    questionId: poll.id,
    choicesPerVote: 1,
    singleVote: true,
  });
  return {
    kind: "direct_vote",
    concurrency,
    choicesPerVote: 1,
    singleVote: true,
    ...summary,
    verify,
  };
}

async function runProdVoteCell(baseUrl, token, concurrency, variant) {
  const runId = `pv${variant}_${concurrency}_${crypto.randomBytes(2).toString("hex")}`;
  const isAttendance = variant === "attendance";
  const isMulti = variant === "multi";
  const isAnyone = variant === "anyone";
  const presentTarget = isAttendance ? Math.floor(concurrency * 0.7) : concurrency;

  const seed = await seedCell(baseUrl, token, {
    runId,
    reset: true,
    seedAuthUsers: isAnyone ? 0 : concurrency,
    presentAuthUsers: isAnyone ? 0 : presentTarget,
  });

  const poll = isAttendance
    ? seed.polls.attendance
    : isMulti
      ? seed.polls.multi
      : isAnyone
        ? seed.polls.anyone
        : seed.polls.voting;
  const choicesPerVote = isMulti ? 2 : 1;

  const startedAt = performance.now();
  const responses = isAnyone
    ? await Promise.all(
        Array.from({ length: concurrency }, (_, idx) =>
          benchRequest(baseUrl, token, "POST", "/bench/vote-prod", {
            pollId: poll.id,
            choiceIds: [poll.choiceIds[idx % poll.choiceIds.length]],
            clientKey: `bench-anon-ip-${runId}-${idx}`,
          }),
        ),
      )
    : await Promise.all(
        seed.authUsers.map((authUser, idx) => {
          const selectedChoices = isMulti
            ? [
                poll.choiceIds[idx % poll.choiceIds.length],
                poll.choiceIds[(idx + 1) % poll.choiceIds.length],
              ]
            : [poll.choiceIds[idx % poll.choiceIds.length]];
          return benchRequest(
            baseUrl,
            token,
            "POST",
            "/bench/vote-prod",
            {
              pollId: poll.id,
              choiceIds: selectedChoices,
              clientKey: `bench-auth-ip-${runId}-${idx}`,
            },
            { extraHeaders: { Cookie: authUser.sessionCookie } },
          );
        }),
      );

  const wallMs = performance.now() - startedAt;
  const summary = summarizePollOutcomes(responses, wallMs);
  const verify = await verifyPollCell(baseUrl, token, {
    questionId: poll.id,
    choicesPerVote,
    singleVote: !isAnyone,
  });

  const kind = isAttendance
    ? "prod_attendance_vote"
    : isMulti
      ? "prod_multi_vote"
      : isAnyone
        ? "prod_anyone_vote"
        : "prod_vote";

  return {
    kind,
    authMode: isAnyone ? "anonymous" : "authenticated",
    concurrency,
    choicesPerVote,
    singleVote: !isAnyone,
    ...(isAttendance
      ? { expectedPresent: presentTarget, expectedAbsent: concurrency - presentTarget }
      : {}),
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
  });
  const authUser = seed.authUsers[0];
  const poll = seed.polls.voting;
  const endpoint = suite === "prod" ? "/bench/vote-prod" : "/bench/vote";

  const startedAt = performance.now();
  const responses = await Promise.all(
    Array.from({ length: concurrency }, (_, idx) =>
      benchRequest(
        baseUrl,
        token,
        "POST",
        endpoint,
        suite === "prod"
          ? {
              pollId: poll.id,
              choiceIds: [poll.choiceIds[idx % poll.choiceIds.length]],
            }
          : {
              pollId: poll.id,
              choiceIds: [poll.choiceIds[idx % poll.choiceIds.length]],
              actorId: authUser.userId,
            },
        { extraHeaders: suite === "prod" ? { Cookie: authUser.sessionCookie } : null },
      ),
    ),
  );
  const wallMs = performance.now() - startedAt;
  const summary = summarizePollOutcomes(responses, wallMs);
  const verify = await verifyPollCell(baseUrl, token, {
    questionId: poll.id,
    choicesPerVote: 1,
    singleVote: true,
  });

  return {
    kind: "duplicate_vote_race",
    authMode: suite === "prod" ? "authenticated" : "direct",
    concurrency,
    choicesPerVote: 1,
    singleVote: true,
    ...summary,
    verify,
  };
}

async function runProdDetailCell(baseUrl, token, concurrency) {
  const runId = `det${concurrency}_${crypto.randomBytes(2).toString("hex")}`;
  const seed = await seedCell(baseUrl, token, {
    runId,
    reset: true,
    seedAuthUsers: concurrency,
    presentAuthUsers: Math.floor(concurrency * 0.7),
    showResults: true,
  });
  const poll = seed.polls.attendance;
  const startedAt = performance.now();
  const responses = await Promise.all(
    seed.authUsers.map((authUser) =>
      benchRequest(
        baseUrl,
        token,
        "GET",
        `/bench/detail-prod?pollId=${encodeURIComponent(poll.id)}`,
        undefined,
        { extraHeaders: { Cookie: authUser.sessionCookie } },
      ),
    ),
  );
  const wallMs = performance.now() - startedAt;
  const summary = summarizePollOutcomes(responses, wallMs);
  return {
    kind: "prod_detail",
    authMode: "authenticated",
    concurrency,
    ...summary,
    verify: {
      ok: true,
      invariants: {
        fkErrorCount: 0,
        recordedVoters: 0,
        duplicateVoterRows: 0,
        secrecyViolations: 0,
        totalChoiceVotes: 0,
        voteCountDrift: 0,
      },
      failures: [],
    },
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

export function evaluatePollSuiteVerdict(armResult) {
  const cells = armResult.cells ?? [];
  const suite = armResult.suite ?? "prod";
  const checkFailures = [];

  let duplicateVotes = 0;
  let secrecyViolations = 0;
  let voteCountDrift = 0;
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
      duplicateVotes += Number(inv.duplicateVoterRows ?? 0);
      secrecyViolations += Number(inv.secrecyViolations ?? 0);
      voteCountDrift += Number(inv.voteCountDrift ?? 0);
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
    if (
      c.kind === "direct_vote" ||
      c.kind === "prod_vote" ||
      c.kind === "prod_multi_vote" ||
      c.kind === "prod_anyone_vote"
    ) {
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
      const choicesPerVote = c.choicesPerVote ?? 1;
      const expectedChoiceVotes = accepted * choicesPerVote;
      if (c.singleVote) {
        if (inv?.recordedVoters !== accepted || inv?.totalChoiceVotes !== expectedChoiceVotes) {
          persistedCountsOk = false;
          checkFailures.push(
            `${label}: persisted voters=${inv?.recordedVoters} choiceVotes=${inv?.totalChoiceVotes} expected voters=${accepted} choiceVotes=${expectedChoiceVotes}`,
          );
        }
      } else if (inv?.totalChoiceVotes !== expectedChoiceVotes) {
        persistedCountsOk = false;
        checkFailures.push(
          `${label}: persisted choiceVotes=${inv?.totalChoiceVotes} expected=${expectedChoiceVotes}`,
        );
      }
    } else if (c.kind === "prod_attendance_vote") {
      const expectedPresent = c.expectedPresent ?? 0;
      const expectedAbsent = c.expectedAbsent ?? 0;
      if (accepted !== expectedPresent || businessRejected !== expectedAbsent) {
        expectedAcceptancesOk = false;
        checkFailures.push(
          `${label}: expected accepted=${expectedPresent} rejected=${expectedAbsent}, got accepted=${accepted} rejected=${businessRejected}`,
        );
      }
      const unexpectedCodes = rejectedCodes.filter((code) => code !== "not_present");
      if (unexpectedCodes.length > 0 || totalCodedRejections !== businessRejected) {
        rejectionReasonsOk = false;
        checkFailures.push(
          `${label}: unexpected attendance rejection codes (${JSON.stringify(codeCounts)})`,
        );
      }
      if (inv?.recordedVoters !== expectedPresent || inv?.totalChoiceVotes !== expectedPresent) {
        persistedCountsOk = false;
        checkFailures.push(
          `${label}: attendance persisted voters=${inv?.recordedVoters} choiceVotes=${inv?.totalChoiceVotes} expected=${expectedPresent}`,
        );
      }
    } else if (c.kind === "duplicate_vote_race") {
      const expectedRejected = Math.max(0, totalRequests - 1);
      const unexpectedCodes = rejectedCodes.filter((code) => code !== "already_voted");
      const racePassed =
        accepted === 1 &&
        businessRejected === expectedRejected &&
        unexpectedCodes.length === 0 &&
        totalCodedRejections === businessRejected &&
        inv?.recordedVoters === 1 &&
        inv?.totalChoiceVotes === 1;
      if (!racePassed) {
        duplicateRaceOk = false;
        checkFailures.push(
          `${label}: duplicate race failed (accepted=${accepted}, rejected=${businessRejected}, codes=${JSON.stringify(codeCounts)}, voters=${inv?.recordedVoters}, choiceVotes=${inv?.totalChoiceVotes})`,
        );
      }
    } else if (c.kind === "prod_detail") {
      if (totalRequests <= 0 || accepted !== totalRequests || businessRejected !== 0) {
        expectedAcceptancesOk = false;
        checkFailures.push(
          `${label}: detail cell accepted=${accepted}/${totalRequests} rejected=${businessRejected}`,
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

  const primaryKind = suite === "prod" ? "prod_vote" : "direct_vote";
  const primary = pickP95(primaryKind, 100);
  const multi = pickP95("prod_multi_vote", 100);
  const attendance = pickP95("prod_attendance_vote", 100);
  const direct =
    suite === "prod"
      ? pickP95("direct_vote", 100)
      : { count: 0, allMeasured: true, serverP95: null, clientP95: null };
  const detail = pickP95("prod_detail", 100);

  const primaryThreshold =
    suite === "prod"
      ? POLL_BENCH_THRESHOLDS.maxProdP95MsAt100Concurrent
      : POLL_BENCH_THRESHOLDS.maxP95MsAt100Concurrent;

  const serverP95At100WithinThreshold =
    primary.allMeasured && primary.serverP95 !== null && primary.serverP95 <= primaryThreshold;
  const multiServerP95At100WithinThreshold =
    multi.count === 0 ||
    (multi.allMeasured &&
      multi.serverP95 !== null &&
      multi.serverP95 <= POLL_BENCH_THRESHOLDS.maxMultiP95MsAt100Concurrent);
  const attendanceServerP95At100WithinThreshold =
    attendance.count === 0 ||
    (attendance.allMeasured &&
      attendance.serverP95 !== null &&
      attendance.serverP95 <= POLL_BENCH_THRESHOLDS.maxAttendanceP95MsAt100Concurrent);
  const directServerP95At100WithinThreshold =
    direct.count === 0 ||
    (direct.allMeasured &&
      direct.serverP95 !== null &&
      direct.serverP95 <= POLL_BENCH_THRESHOLDS.maxP95MsAt100Concurrent);
  const detailServerP95At100WithinThreshold =
    detail.count === 0 ||
    (detail.allMeasured &&
      detail.serverP95 !== null &&
      detail.serverP95 <= POLL_BENCH_THRESHOLDS.maxDetailP95MsAt100Concurrent);

  if (!serverP95At100WithinThreshold) {
    checkFailures.push(
      `primary_latency: server p95@100=${primary.serverP95 ?? "missing"}ms exceeded threshold ${primaryThreshold}ms`,
    );
  }
  if (!multiServerP95At100WithinThreshold) {
    checkFailures.push(
      `multi_latency: server p95@100=${multi.serverP95 ?? "missing"}ms exceeded threshold ${POLL_BENCH_THRESHOLDS.maxMultiP95MsAt100Concurrent}ms`,
    );
  }
  if (!attendanceServerP95At100WithinThreshold) {
    checkFailures.push(
      `attendance_latency: server p95@100=${attendance.serverP95 ?? "missing"}ms exceeded threshold ${POLL_BENCH_THRESHOLDS.maxAttendanceP95MsAt100Concurrent}ms`,
    );
  }
  if (!directServerP95At100WithinThreshold) {
    checkFailures.push(
      `direct_latency: server p95@100=${direct.serverP95 ?? "missing"}ms exceeded threshold ${POLL_BENCH_THRESHOLDS.maxP95MsAt100Concurrent}ms`,
    );
  }
  if (!detailServerP95At100WithinThreshold) {
    checkFailures.push(
      `detail_latency: server p95@100=${detail.serverP95 ?? "missing"}ms exceeded threshold ${POLL_BENCH_THRESHOLDS.maxDetailP95MsAt100Concurrent}ms`,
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
    multiServerP95At100WithinThreshold,
    attendanceServerP95At100WithinThreshold,
    directServerP95At100WithinThreshold,
    detailServerP95At100WithinThreshold,
    zeroDuplicateVotes: duplicateVotes <= POLL_BENCH_THRESHOLDS.maxDuplicateVotes,
    zeroSecrecyViolations: secrecyViolations <= POLL_BENCH_THRESHOLDS.maxSecrecyViolations,
    zeroVoteCountDrift: voteCountDrift <= POLL_BENCH_THRESHOLDS.maxVoteCountDrift,
    zeroInvariantFailures: invariantFailures <= POLL_BENCH_THRESHOLDS.maxInvariantFailures,
    zeroOverloadAt100: overloadAt100 <= POLL_BENCH_THRESHOLDS.maxOverloadErrorsAt100,
    zeroOverloadNonStressCells: nonStressOverloadErrors === 0,
    zeroOtherErrorsAllCells: totalOtherErrors <= POLL_BENCH_THRESHOLDS.maxOtherErrors,
    expectedAcceptancesOk,
    rejectionReasonsOk,
    persistedCountsOk,
    authenticatedResolutionOk,
    duplicateRaceOk,
  };

  return {
    passed: Object.values(checks).every(Boolean),
    serverP95At100Ms: primary.serverP95,
    multiServerP95At100Ms: multi.serverP95,
    attendanceServerP95At100Ms: attendance.serverP95,
    directServerP95At100Ms: direct.serverP95,
    detailServerP95At100Ms: detail.serverP95,
    clientP95At100Ms: primary.clientP95,
    overloadAt100,
    nonStressOverloadErrors,
    totalOtherErrors,
    duplicateVotes,
    secrecyViolations,
    voteCountDrift,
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
    ? ` | stages p95 preload=${cell.stageLatencyMs.preload.p95} vote=${cell.stageLatencyMs.vote.p95}ms`
    : "";
  console.log(
    `  -> ${cell.name}: ok=${cell.accepted}/${cell.totalRequests} rej=${cell.businessRejected} 503=${cell.httpOverloadErrors} err=${cell.otherErrors} | client p50/p95=${cell.clientLatencyMs.p50}/${cell.clientLatencyMs.p95}ms | server p50/p95=${cell.serverLatencyMs.p50}/${cell.serverLatencyMs.p95}ms${stageNote} | verify=${cell.verify?.ok ? "OK" : `FAIL(${cell.verify?.failures?.join(", ")})`}`,
  );
}

export async function runPollSuiteAgainstTarget({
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
    `\n=== Polls regression benchmark "${label}" (suite=${suite}, mode=${mode}) at ${cleanUrl} ===`,
  );

  const controls = await runPollControls(cleanUrl, token, suite);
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
          runDirectVoteCell(cleanUrl, token, level),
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
          runDirectVoteCell(cleanUrl, token, level),
        );
        cells.push(directCell);
        logCellSummary(directCell);

        const prodCell = await runCellWithRetry(`prod-${level}${suffix}`, () =>
          runProdVoteCell(cleanUrl, token, level, "voting"),
        );
        cells.push(prodCell);
        logCellSummary(prodCell);

        const multiCell = await runCellWithRetry(`prod-multi-${level}${suffix}`, () =>
          runProdVoteCell(cleanUrl, token, level, "multi"),
        );
        cells.push(multiCell);
        logCellSummary(multiCell);

        const attCell = await runCellWithRetry(`prod-attendance-${level}${suffix}`, () =>
          runProdVoteCell(cleanUrl, token, level, "attendance"),
        );
        cells.push(attCell);
        logCellSummary(attCell);

        const anyoneCell = await runCellWithRetry(`prod-anyone-${level}${suffix}`, () =>
          runProdVoteCell(cleanUrl, token, level, "anyone"),
        );
        cells.push(anyoneCell);
        logCellSummary(anyoneCell);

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
      hasPollPreloadFastPath: Boolean(health.data.hasPollPreloadFastPath),
      rateLimitFolded: Boolean(health.data.rateLimitFolded),
    },
    baseUrl: cleanUrl,
    startedAt: new Date().toISOString(),
    sampleSizePerCell: repeats,
    controls,
    cells,
  };
  armResult.verdict = evaluatePollSuiteVerdict(armResult);
  return armResult;
}

function formatSummaryMarkdown(arm) {
  const lines = [
    `## Polls Benchmark Results: ${arm.label} (suite=${arm.suite}, mode=${arm.mode})`,
    "",
    `- **Verdict**: ${arm.verdict.passed ? "PASS" : "FAIL"} (vote p95@100=${arm.verdict.serverP95At100Ms ?? "n/a"}ms, multi p95@100=${arm.verdict.multiServerP95At100Ms ?? "n/a"}ms, attendance p95@100=${arm.verdict.attendanceServerP95At100Ms ?? "n/a"}ms, detail p95@100=${arm.verdict.detailServerP95At100Ms ?? "n/a"}ms, duplicateVotes=${arm.verdict.duplicateVotes}, secrecyViolations=${arm.verdict.secrecyViolations}, drift=${arm.verdict.voteCountDrift})`,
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
      includeEventRoom: false,
      profile,
      workerEntry: POLL_BENCH_WORKER_ENTRY,
      prefix: "date-platform-bench-poll-",
    });
    try {
      if (dryRun) {
        console.log("[bench] Polls dry run succeeded.");
        return;
      }
      arm = await runPollSuiteAgainstTarget({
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
    arm = await runPollSuiteAgainstTarget({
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
          instrument: getPollInstrumentMetadata(suite),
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
