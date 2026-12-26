import { describe, expect, it } from "vitest";
import {
  evaluateAttendanceSuiteVerdict,
  getAttendanceInstrumentMetadata,
  summarizeAttendanceOutcomes,
} from "../../scripts/bench/run-attendance-bench.mjs";

function makeLatency(p95 = 90) {
  return { count: 100, min: 10, p50: 45, p95, p99: p95 + 10, max: p95 + 20, mean: 50 };
}

function makeCleanProdAttendanceCells(overrides: Record<string, Record<string, unknown>> = {}) {
  const baseVerify = (presentCount: number, totalChanges = presentCount, extra = {}) => ({
    ok: true,
    invariants: {
      fkErrorCount: 0,
      totalChanges,
      presentCount,
      duplicateConsecutiveEnters: 0,
      invalidTransitions: 0,
      ...extra,
    },
    failures: [],
  });

  return [
    {
      name: "direct-100",
      kind: "direct_checkin",
      stopReason: "completed",
      concurrency: 100,
      expectedPresentCount: 100,
      totalRequests: 100,
      accepted: 100,
      businessRejected: 0,
      httpOverloadErrors: 0,
      otherErrors: 0,
      codeCounts: {},
      clientLatencyMs: makeLatency(110),
      serverLatencyMs: makeLatency(75),
      verify: baseVerify(100),
      ...(overrides.direct ?? {}),
    },
    {
      name: "prod-100",
      kind: "prod_checkin",
      stopReason: "completed",
      authMode: "authenticated",
      concurrency: 100,
      expectedPresentCount: 100,
      totalRequests: 100,
      accepted: 100,
      businessRejected: 0,
      httpOverloadErrors: 0,
      otherErrors: 0,
      authenticatedCount: 100,
      codeCounts: {},
      clientLatencyMs: makeLatency(125),
      serverLatencyMs: makeLatency(88),
      verify: baseVerify(100),
      ...(overrides.prod ?? {}),
    },
    {
      name: "prod-detail-100",
      kind: "prod_detail",
      stopReason: "completed",
      authMode: "authenticated",
      concurrency: 100,
      expectedPresentCount: 70,
      totalRequests: 100,
      accepted: 100,
      businessRejected: 0,
      httpOverloadErrors: 0,
      otherErrors: 0,
      authenticatedCount: 100,
      codeCounts: {},
      clientLatencyMs: makeLatency(95),
      serverLatencyMs: makeLatency(62),
      verify: baseVerify(70),
      ...(overrides.detail ?? {}),
    },
    {
      name: "prod-duplicate-race-20",
      kind: "duplicate_checkin_race",
      stopReason: "completed",
      authMode: "authenticated",
      concurrency: 20,
      expectedPresentCount: 1,
      totalRequests: 20,
      accepted: 1,
      businessRejected: 19,
      httpOverloadErrors: 0,
      otherErrors: 0,
      authenticatedCount: 20,
      codeCounts: { already_present: 19 },
      clientLatencyMs: makeLatency(80),
      serverLatencyMs: makeLatency(55),
      verify: baseVerify(1),
      ...(overrides.race ?? {}),
    },
  ];
}

describe("Attendance benchmark verdict evaluation", () => {
  it("passes a clean full prod suite across all 4 cells", () => {
    const verdict = evaluateAttendanceSuiteVerdict({
      suite: "prod",
      controls: { allPassed: true, controls: [] },
      cells: makeCleanProdAttendanceCells(),
    });
    expect(verdict.passed).toBe(true);
    expect(verdict.checkFailures).toEqual([]);
    expect(verdict.serverP95At100Ms).toBe(88);
    expect(verdict.directServerP95At100Ms).toBe(75);
    expect(verdict.detailServerP95At100Ms).toBe(62);
    expect(verdict.duplicateConsecutiveEnters).toBe(0);
    expect(verdict.invalidTransitions).toBe(0);
  });

  it("fails on duplicate consecutive ENTERs, invalid transitions, or presentCount mismatch", () => {
    const dupEnter = evaluateAttendanceSuiteVerdict({
      suite: "prod",
      controls: { allPassed: true, controls: [] },
      cells: makeCleanProdAttendanceCells({
        prod: {
          verify: {
            ok: false,
            invariants: {
              fkErrorCount: 0,
              totalChanges: 101,
              presentCount: 100,
              duplicateConsecutiveEnters: 1,
              invalidTransitions: 1,
            },
            failures: ["duplicate consecutive ENTERs: 1"],
          },
        },
      }),
    });
    expect(dupEnter.passed).toBe(false);
    expect(dupEnter.checks.zeroDuplicateConsecutiveEnters).toBe(false);
    expect(dupEnter.checks.zeroInvalidTransitions).toBe(false);

    const countDrift = evaluateAttendanceSuiteVerdict({
      suite: "prod",
      controls: { allPassed: true, controls: [] },
      cells: makeCleanProdAttendanceCells({
        prod: {
          verify: {
            ok: true,
            invariants: {
              fkErrorCount: 0,
              totalChanges: 99,
              presentCount: 99,
              duplicateConsecutiveEnters: 0,
              invalidTransitions: 0,
            },
            failures: [],
          },
        },
      }),
    });
    expect(countDrift.passed).toBe(false);
    expect(countDrift.checks.persistedCountsOk).toBe(false);
  });

  it("fails when duplicate race accepts more than 1 check-in or silent auth fallback occurs", () => {
    const doubleCheckin = evaluateAttendanceSuiteVerdict({
      suite: "prod",
      controls: { allPassed: true, controls: [] },
      cells: makeCleanProdAttendanceCells({
        race: { accepted: 2, businessRejected: 18, codeCounts: { already_present: 18 } },
      }),
    });
    expect(doubleCheckin.passed).toBe(false);
    expect(doubleCheckin.checks.duplicateRaceOk).toBe(false);

    const authFallback = evaluateAttendanceSuiteVerdict({
      suite: "prod",
      controls: { allPassed: true, controls: [] },
      cells: makeCleanProdAttendanceCells({
        prod: { authenticatedCount: 99 },
      }),
    });
    expect(authFallback.passed).toBe(false);
    expect(authFallback.checks.authenticatedResolutionOk).toBe(false);
  });

  it("enforces separate latency thresholds for check-in, direct, and detail cells", () => {
    const slowDetail = evaluateAttendanceSuiteVerdict({
      suite: "prod",
      controls: { allPassed: true, controls: [] },
      cells: makeCleanProdAttendanceCells({
        detail: { serverLatencyMs: makeLatency(300) },
      }),
    });
    expect(slowDetail.passed).toBe(false);
    expect(slowDetail.checks.detailServerP95At100WithinThreshold).toBe(false);

    const slowCheckin = evaluateAttendanceSuiteVerdict({
      suite: "prod",
      controls: { allPassed: true, controls: [] },
      cells: makeCleanProdAttendanceCells({
        prod: { serverLatencyMs: makeLatency(550) },
      }),
    });
    expect(slowCheckin.passed).toBe(false);
    expect(slowCheckin.checks.serverP95At100WithinThreshold).toBe(false);
  });

  it("rejects missing, non-numeric, or zero latency sample counts", () => {
    for (const badLatency of [{ p95: 80 }, { p95: 80, count: "bad" }, { p95: 80, count: 0 }]) {
      const verdict = evaluateAttendanceSuiteVerdict({
        suite: "prod",
        controls: { allPassed: true, controls: [] },
        cells: makeCleanProdAttendanceCells({
          prod: { serverLatencyMs: badLatency },
        }),
      });
      expect(verdict.passed).toBe(false);
      expect(verdict.checks.serverLatencyMeasuredOk).toBe(false);
    }
  });

  it("summarizes attendance outcomes and stage latencies and exposes instrument metadata", () => {
    const summary = summarizeAttendanceOutcomes(
      [
        {
          status: 200,
          ok: true,
          clientMs: 42,
          serverMs: 21,
          data: {
            ok: true,
            authenticated: true,
            timingsMs: { preloadMs: 10, checkinMs: 11 },
          },
          transportError: null,
        },
        {
          status: 200,
          ok: true,
          clientMs: 36,
          serverMs: 18,
          data: {
            ok: false,
            code: "already_present",
            authenticated: true,
            timingsMs: { preloadMs: 9, checkinMs: 8 },
          },
          transportError: null,
        },
      ],
      100,
    );
    expect(summary.accepted).toBe(1);
    expect(summary.businessRejected).toBe(1);
    expect(summary.authenticatedCount).toBe(2);
    expect(summary.codeCounts).toEqual({ already_present: 1 });
    expect(summary.stageLatencyMs?.preload.p50).toBe(9);
    expect(summary.stageLatencyMs?.checkin.p50).toBe(8);

    expect(getAttendanceInstrumentMetadata("prod")).toMatchObject({ suite: "prod" });
    expect(getAttendanceInstrumentMetadata("default")).toMatchObject({ suite: "default" });
  });
});
