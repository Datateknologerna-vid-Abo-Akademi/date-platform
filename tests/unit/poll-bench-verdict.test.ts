import { describe, expect, it } from "vitest";
import {
  evaluatePollSuiteVerdict,
  summarizePollOutcomes,
} from "../../scripts/bench/run-poll-bench.mjs";

function makeLatency(p95 = 90) {
  return { count: 100, min: 10, p50: 45, p95, p99: p95 + 10, max: p95 + 20, mean: 50 };
}

function makeCleanProdPollCells(overrides: Record<string, Record<string, unknown>> = {}) {
  const baseVerify = (voters: number, choiceVotes: number, extra = {}) => ({
    ok: true,
    invariants: {
      fkErrorCount: 0,
      recordedVoters: voters,
      duplicateVoterRows: 0,
      secrecyViolations: 0,
      totalChoiceVotes: choiceVotes,
      voteCountDrift: 0,
      ...extra,
    },
    failures: [],
  });

  return [
    {
      name: "direct-100",
      kind: "direct_vote",
      stopReason: "completed",
      concurrency: 100,
      choicesPerVote: 1,
      singleVote: true,
      totalRequests: 100,
      accepted: 100,
      businessRejected: 0,
      httpOverloadErrors: 0,
      otherErrors: 0,
      codeCounts: {},
      clientLatencyMs: makeLatency(110),
      serverLatencyMs: makeLatency(75),
      verify: baseVerify(100, 100),
      ...(overrides.direct ?? {}),
    },
    {
      name: "prod-100",
      kind: "prod_vote",
      stopReason: "completed",
      authMode: "authenticated",
      concurrency: 100,
      choicesPerVote: 1,
      singleVote: true,
      totalRequests: 100,
      accepted: 100,
      businessRejected: 0,
      httpOverloadErrors: 0,
      otherErrors: 0,
      authenticatedCount: 100,
      codeCounts: {},
      clientLatencyMs: makeLatency(120),
      serverLatencyMs: makeLatency(85),
      verify: baseVerify(100, 100),
      ...(overrides.prod ?? {}),
    },
    {
      name: "prod-multi-100",
      kind: "prod_multi_vote",
      stopReason: "completed",
      authMode: "authenticated",
      concurrency: 100,
      choicesPerVote: 2,
      singleVote: true,
      totalRequests: 100,
      accepted: 100,
      businessRejected: 0,
      httpOverloadErrors: 0,
      otherErrors: 0,
      authenticatedCount: 100,
      codeCounts: {},
      clientLatencyMs: makeLatency(130),
      serverLatencyMs: makeLatency(95),
      verify: baseVerify(100, 200),
      ...(overrides.multi ?? {}),
    },
    {
      name: "prod-attendance-100",
      kind: "prod_attendance_vote",
      stopReason: "completed",
      authMode: "authenticated",
      concurrency: 100,
      choicesPerVote: 1,
      singleVote: true,
      expectedPresent: 70,
      expectedAbsent: 30,
      totalRequests: 100,
      accepted: 70,
      businessRejected: 30,
      httpOverloadErrors: 0,
      otherErrors: 0,
      authenticatedCount: 100,
      codeCounts: { not_present: 30 },
      clientLatencyMs: makeLatency(125),
      serverLatencyMs: makeLatency(90),
      verify: baseVerify(70, 70),
      ...(overrides.attendance ?? {}),
    },
    {
      name: "prod-anyone-100",
      kind: "prod_anyone_vote",
      stopReason: "completed",
      authMode: "anonymous",
      concurrency: 100,
      choicesPerVote: 1,
      singleVote: false,
      totalRequests: 100,
      accepted: 100,
      businessRejected: 0,
      httpOverloadErrors: 0,
      otherErrors: 0,
      authenticatedCount: 0,
      codeCounts: {},
      clientLatencyMs: makeLatency(125),
      serverLatencyMs: makeLatency(90),
      verify: baseVerify(0, 100),
      ...(overrides.anyone ?? {}),
    },
    {
      name: "prod-detail-100",
      kind: "prod_detail",
      stopReason: "completed",
      authMode: "authenticated",
      concurrency: 100,
      totalRequests: 100,
      accepted: 100,
      businessRejected: 0,
      httpOverloadErrors: 0,
      otherErrors: 0,
      authenticatedCount: 100,
      codeCounts: {},
      clientLatencyMs: makeLatency(95),
      serverLatencyMs: makeLatency(60),
      verify: baseVerify(0, 0),
      ...(overrides.detail ?? {}),
    },
    {
      name: "prod-duplicate-race-20",
      kind: "duplicate_vote_race",
      stopReason: "completed",
      authMode: "authenticated",
      concurrency: 20,
      choicesPerVote: 1,
      singleVote: true,
      totalRequests: 20,
      accepted: 1,
      businessRejected: 19,
      httpOverloadErrors: 0,
      otherErrors: 0,
      authenticatedCount: 20,
      codeCounts: { already_voted: 19 },
      clientLatencyMs: makeLatency(80),
      serverLatencyMs: makeLatency(55),
      verify: baseVerify(1, 1),
      ...(overrides.race ?? {}),
    },
  ];
}

describe("Polls benchmark verdict evaluation", () => {
  it("passes a clean full prod suite across all 7 cells", () => {
    const verdict = evaluatePollSuiteVerdict({
      suite: "prod",
      controls: { allPassed: true, controls: [] },
      cells: makeCleanProdPollCells(),
    });
    expect(verdict.passed).toBe(true);
    expect(verdict.checkFailures).toEqual([]);
    expect(verdict.serverP95At100Ms).toBe(85);
    expect(verdict.multiServerP95At100Ms).toBe(95);
    expect(verdict.attendanceServerP95At100Ms).toBe(90);
    expect(verdict.detailServerP95At100Ms).toBe(60);
  });

  it("fails on ballot secrecy violations, vote-count drift, or duplicate voter rows", () => {
    const secrecy = evaluatePollSuiteVerdict({
      suite: "prod",
      controls: { allPassed: true, controls: [] },
      cells: makeCleanProdPollCells({
        prod: {
          verify: {
            ok: false,
            invariants: {
              fkErrorCount: 0,
              recordedVoters: 100,
              duplicateVoterRows: 0,
              secrecyViolations: 1,
              totalChoiceVotes: 100,
              voteCountDrift: 0,
            },
            failures: ["ballot secrecy violations: 1"],
          },
        },
      }),
    });
    expect(secrecy.passed).toBe(false);
    expect(secrecy.checks.zeroSecrecyViolations).toBe(false);

    const drift = evaluatePollSuiteVerdict({
      suite: "prod",
      controls: { allPassed: true, controls: [] },
      cells: makeCleanProdPollCells({
        multi: {
          verify: {
            ok: false,
            invariants: {
              fkErrorCount: 0,
              recordedVoters: 100,
              duplicateVoterRows: 0,
              secrecyViolations: 0,
              totalChoiceVotes: 199,
              voteCountDrift: 1,
            },
            failures: ["vote count drift"],
          },
        },
      }),
    });
    expect(drift.passed).toBe(false);
    expect(drift.checks.zeroVoteCountDrift).toBe(false);
    expect(drift.checks.persistedCountsOk).toBe(false);
  });

  it("fails when duplicate-vote race accepts more than 1 vote or silent auth fallback occurs", () => {
    const doubleVote = evaluatePollSuiteVerdict({
      suite: "prod",
      controls: { allPassed: true, controls: [] },
      cells: makeCleanProdPollCells({
        race: { accepted: 2, businessRejected: 18, codeCounts: { already_voted: 18 } },
      }),
    });
    expect(doubleVote.passed).toBe(false);
    expect(doubleVote.checks.duplicateRaceOk).toBe(false);

    const authFallback = evaluatePollSuiteVerdict({
      suite: "prod",
      controls: { allPassed: true, controls: [] },
      cells: makeCleanProdPollCells({
        attendance: { authenticatedCount: 99 },
      }),
    });
    expect(authFallback.passed).toBe(false);
    expect(authFallback.checks.authenticatedResolutionOk).toBe(false);
  });

  it("enforces separate latency thresholds for vote, multi, attendance, direct, and detail cells", () => {
    const slowDetail = evaluatePollSuiteVerdict({
      suite: "prod",
      controls: { allPassed: true, controls: [] },
      cells: makeCleanProdPollCells({
        detail: { serverLatencyMs: makeLatency(300) },
      }),
    });
    expect(slowDetail.passed).toBe(false);
    expect(slowDetail.checks.detailServerP95At100WithinThreshold).toBe(false);

    const slowAttendance = evaluatePollSuiteVerdict({
      suite: "prod",
      controls: { allPassed: true, controls: [] },
      cells: makeCleanProdPollCells({
        attendance: { serverLatencyMs: makeLatency(550) },
      }),
    });
    expect(slowAttendance.passed).toBe(false);
    expect(slowAttendance.checks.attendanceServerP95At100WithinThreshold).toBe(false);
  });

  it("rejects missing, non-numeric, or zero latency sample counts", () => {
    for (const badLatency of [{ p95: 80 }, { p95: 80, count: "bad" }, { p95: 80, count: 0 }]) {
      const verdict = evaluatePollSuiteVerdict({
        suite: "prod",
        controls: { allPassed: true, controls: [] },
        cells: makeCleanProdPollCells({
          prod: { serverLatencyMs: badLatency },
        }),
      });
      expect(verdict.passed).toBe(false);
      expect(verdict.checks.serverLatencyMeasuredOk).toBe(false);
    }
  });

  it("summarizes poll outcomes and stage latencies accurately", () => {
    const summary = summarizePollOutcomes(
      [
        {
          status: 200,
          ok: true,
          clientMs: 40,
          serverMs: 20,
          data: {
            ok: true,
            authenticated: true,
            timingsMs: { preloadMs: 9, rateLimitMs: 0, voteMs: 10 },
          },
          transportError: null,
        },
        {
          status: 200,
          ok: true,
          clientMs: 35,
          serverMs: 18,
          data: {
            ok: false,
            code: "not_present",
            authenticated: true,
            timingsMs: { preloadMs: 10, rateLimitMs: 0, voteMs: 7 },
          },
          transportError: null,
        },
      ],
      100,
    );
    expect(summary.accepted).toBe(1);
    expect(summary.businessRejected).toBe(1);
    expect(summary.authenticatedCount).toBe(2);
    expect(summary.codeCounts).toEqual({ not_present: 1 });
    expect(summary.stageLatencyMs?.preload.p50).toBe(9);
  });
});
