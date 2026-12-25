import { describe, expect, it } from "vitest";
import { resolveEventRegistrationRateLimits } from "@/features/events/validation";
import {
  evaluateSuiteVerdict,
  summarizeOutcomes,
} from "../../scripts/bench/run-registration-bench.mjs";

function makeLatency(p95 = 85) {
  return { count: 100, min: 10, p50: 40, p95, p99: p95 + 10, max: p95 + 20, mean: 45 };
}

function makeCleanProdCell(overrides: Record<string, unknown> = {}) {
  return {
    name: "prod-100",
    kind: "prod_registration",
    stopReason: "completed",
    authMode: "authenticated",
    initialExisting: 0,
    concurrency: 100,
    totalRequests: 100,
    accepted: 100,
    businessRejected: 0,
    httpOverloadErrors: 0,
    otherErrors: 0,
    authenticatedCount: 100,
    codeCounts: {},
    clientLatencyMs: makeLatency(120),
    serverLatencyMs: makeLatency(80),
    verify: {
      ok: true,
      invariants: {
        totalAttendees: 100,
        childAttendees: 0,
        oversubscribed: false,
        invoiceOutbox: { total: 100, dispatched: 100, pending: 0, failed: 0 },
      },
      outbox: {
        invoiceTotal: 100,
        invoiceDispatched: 100,
        invoicePending: 0,
        invoiceFailed: 0,
      },
      failures: [],
    },
    ...overrides,
  };
}

describe("benchmark verdict evaluation", () => {
  it("fails when an uncapped prod cell receives 100 rate_limited responses and 0 accepted (reviewer regression)", () => {
    const verdict = evaluateSuiteVerdict({
      suite: "prod",
      controls: { allPassed: true, controls: [] },
      cells: [
        makeCleanProdCell({
          accepted: 0,
          businessRejected: 100,
          codeCounts: { rate_limited: 100 },
          verify: {
            ok: true,
            invariants: {
              totalAttendees: 0,
              childAttendees: 0,
              oversubscribed: false,
            },
            failures: [],
          },
        }),
      ],
    });

    expect(verdict.passed).toBe(false);
    expect(verdict.checks.expectedAcceptancesOk).toBe(false);
    expect(verdict.checks.rejectionReasonsOk).toBe(false);
    expect(verdict.checks.persistedCountsOk).toBe(false);
    expect(verdict.checkFailures.length).toBeGreaterThan(0);
  });

  it("fails authenticatedResolutionOk when an authenticated prod cell silently falls back to anonymous", () => {
    const verdict = evaluateSuiteVerdict({
      suite: "prod",
      controls: { allPassed: true, controls: [] },
      cells: [
        makeCleanProdCell({
          authenticatedCount: 99,
        }),
      ],
    });

    expect(verdict.passed).toBe(false);
    expect(verdict.checks.authenticatedResolutionOk).toBe(false);
    expect(verdict.checks.expectedAcceptancesOk).toBe(true);
    expect(verdict.checks.rejectionReasonsOk).toBe(true);
    expect(verdict.checks.persistedCountsOk).toBe(true);
  });

  it("fails authenticatedResolutionOk on prod_child_hard_cap when authenticatedCount < totalRequests", () => {
    const verdict = evaluateSuiteVerdict({
      suite: "prod",
      controls: { allPassed: true, controls: [] },
      cells: [
        makeCleanProdCell(),
        {
          name: "prod-child-cap30-100",
          kind: "prod_child_hard_cap",
          stopReason: "completed",
          authMode: "authenticated",
          initialExisting: 0,
          concurrency: 100,
          maxChild: 30,
          totalRequests: 100,
          accepted: 30,
          businessRejected: 70,
          httpOverloadErrors: 0,
          otherErrors: 0,
          authenticatedCount: 0,
          codeCounts: { child_event_full: 70 },
          clientLatencyMs: makeLatency(110),
          serverLatencyMs: makeLatency(75),
          verify: {
            ok: true,
            invariants: {
              totalAttendees: 30,
              childAttendees: 30,
              maxChild: 30,
              oversubscribed: false,
            },
            failures: [],
          },
        },
      ],
    });

    expect(verdict.passed).toBe(false);
    expect(verdict.checks.authenticatedResolutionOk).toBe(false);
  });

  it("fails rejectionReasonsOk when a hard-capped child cell has unexpected rejection codes like rate_limited", () => {
    const verdict = evaluateSuiteVerdict({
      suite: "default",
      controls: { allPassed: true, controls: [] },
      cells: [
        {
          name: "child-cap30-100",
          kind: "child_hard_cap",
          stopReason: "completed",
          initialExisting: 0,
          includesAvec: true,
          concurrency: 100,
          maxChild: 30,
          totalRequests: 100,
          accepted: 24,
          businessRejected: 76,
          httpOverloadErrors: 0,
          otherErrors: 0,
          codeCounts: { child_event_full: 70, rate_limited: 6 },
          clientLatencyMs: makeLatency(120),
          serverLatencyMs: makeLatency(80),
          verify: {
            ok: true,
            invariants: {
              totalAttendees: 30,
              childAttendees: 30,
              maxChild: 30,
              oversubscribed: false,
            },
            failures: [],
          },
        },
      ],
    });

    expect(verdict.passed).toBe(false);
    expect(verdict.checks.rejectionReasonsOk).toBe(false);
  });

  it("fails expectedAcceptancesOk and persistedCountsOk when a hard-capped child cell accepts 0 requests", () => {
    const verdict = evaluateSuiteVerdict({
      suite: "prod",
      controls: { allPassed: true, controls: [] },
      cells: [
        makeCleanProdCell(),
        {
          name: "prod-child-cap30-100",
          kind: "prod_child_hard_cap",
          stopReason: "completed",
          authMode: "authenticated",
          initialExisting: 0,
          concurrency: 100,
          maxChild: 30,
          totalRequests: 100,
          accepted: 0,
          businessRejected: 100,
          httpOverloadErrors: 0,
          otherErrors: 0,
          authenticatedCount: 100,
          codeCounts: { rate_limited: 100 },
          clientLatencyMs: makeLatency(100),
          serverLatencyMs: makeLatency(60),
          verify: {
            ok: true,
            invariants: {
              totalAttendees: 0,
              childAttendees: 0,
              maxChild: 30,
              oversubscribed: false,
            },
            failures: [],
          },
        },
      ],
    });

    expect(verdict.passed).toBe(false);
    expect(verdict.checks.expectedAcceptancesOk).toBe(false);
    expect(verdict.checks.rejectionReasonsOk).toBe(false);
    expect(verdict.checks.persistedCountsOk).toBe(false);
  });

  it("fails persistedCountsOk when a billing-enabled cell has missing invoice outbox rows", () => {
    const verdict = evaluateSuiteVerdict({
      suite: "prod",
      controls: { allPassed: true, controls: [] },
      cells: [
        makeCleanProdCell({
          name: "prod-billing-100",
          billingEnabled: true,
          verify: {
            ok: true,
            invariants: {
              totalAttendees: 100,
              childAttendees: 0,
              oversubscribed: false,
              invoiceOutbox: { total: 0, dispatched: 0, pending: 0, failed: 0 },
            },
            outbox: {
              invoiceTotal: 0,
              invoiceDispatched: 0,
              invoicePending: 0,
              invoiceFailed: 0,
            },
            failures: [],
          },
        }),
      ],
    });

    expect(verdict.passed).toBe(false);
    expect(verdict.checks.persistedCountsOk).toBe(false);
  });

  it("fails when serverLatencyMs is missing or zero on primary cells (reviewer regression)", () => {
    const missingServerLatency = evaluateSuiteVerdict({
      suite: "prod",
      controls: { allPassed: true, controls: [] },
      cells: [
        makeCleanProdCell({
          serverLatencyMs: { count: 0, min: 0, p50: 0, p95: 0, p99: 0, max: 0, mean: 0 },
        }),
      ],
    });

    expect(missingServerLatency.passed).toBe(false);
    expect(missingServerLatency.serverP95At100Ms).toBeNull();
    expect(missingServerLatency.checks.serverLatencyMeasuredOk).toBe(false);
    expect(missingServerLatency.checks.serverP95At100WithinThreshold).toBe(false);
    expect(missingServerLatency.checkFailures.length).toBeGreaterThan(0);

    const noPrimaryCell = evaluateSuiteVerdict({
      suite: "prod",
      controls: { allPassed: true, controls: [] },
      cells: [
        makeCleanProdCell({
          name: "prod-10",
          concurrency: 10,
          totalRequests: 10,
          accepted: 10,
          authenticatedCount: 10,
          verify: {
            ok: true,
            invariants: { totalAttendees: 10, childAttendees: 0, oversubscribed: false },
            failures: [],
          },
        }),
      ],
    });

    expect(noPrimaryCell.passed).toBe(false);
    expect(noPrimaryCell.checks.serverLatencyMeasuredOk).toBe(false);
    expect(noPrimaryCell.checks.serverP95At100WithinThreshold).toBe(false);
  });

  it("fails persistedCountsOk when billing jobs remain pending or have duplicate outbox rows (reviewer regression)", () => {
    const allPending = evaluateSuiteVerdict({
      suite: "prod",
      controls: { allPassed: true, controls: [] },
      cells: [
        makeCleanProdCell({
          name: "prod-billing-100",
          billingEnabled: true,
          verify: {
            ok: true,
            invariants: {
              totalAttendees: 100,
              childAttendees: 0,
              oversubscribed: false,
              invoiceOutbox: { total: 100, dispatched: 0, pending: 100, failed: 0 },
            },
            outbox: {
              invoiceTotal: 100,
              invoiceDispatched: 0,
              invoicePending: 100,
              invoiceFailed: 0,
            },
            failures: [],
          },
        }),
      ],
    });

    expect(allPending.passed).toBe(false);
    expect(allPending.checks.persistedCountsOk).toBe(false);
    expect(allPending.checkFailures.some((f) => f.includes("not fully dispatched"))).toBe(true);

    const duplicateOutbox = evaluateSuiteVerdict({
      suite: "prod",
      controls: { allPassed: true, controls: [] },
      cells: [
        makeCleanProdCell({
          name: "prod-billing-100",
          billingEnabled: true,
          verify: {
            ok: true,
            invariants: {
              totalAttendees: 100,
              childAttendees: 0,
              oversubscribed: false,
              invoiceOutbox: { total: 101, dispatched: 101, pending: 0, failed: 0 },
            },
            outbox: {
              invoiceTotal: 101,
              invoiceDispatched: 101,
              invoicePending: 0,
              invoiceFailed: 0,
            },
            failures: [],
          },
        }),
      ],
    });

    expect(duplicateOutbox.passed).toBe(false);
    expect(duplicateOutbox.checks.persistedCountsOk).toBe(false);
    expect(duplicateOutbox.checkFailures.some((f) => f.includes("invoiceTotal=101"))).toBe(true);
  });

  it("fails when a non-primary non-stress child cell has 30 accepted and 70 HTTP 503 overload errors (reviewer regression)", () => {
    const verdict = evaluateSuiteVerdict({
      suite: "prod",
      controls: { allPassed: true, controls: [] },
      cells: [
        makeCleanProdCell(),
        {
          name: "prod-child-cap30-100",
          kind: "prod_child_hard_cap",
          stopReason: "completed",
          authMode: "authenticated",
          initialExisting: 0,
          concurrency: 100,
          maxChild: 30,
          totalRequests: 100,
          accepted: 30,
          businessRejected: 0,
          httpOverloadErrors: 70,
          otherErrors: 0,
          authenticatedCount: 100,
          codeCounts: {},
          clientLatencyMs: makeLatency(120),
          serverLatencyMs: makeLatency(90),
          verify: {
            ok: true,
            invariants: {
              totalAttendees: 30,
              childAttendees: 30,
              maxChild: 30,
              oversubscribed: false,
            },
            failures: [],
          },
        },
      ],
    });

    expect(verdict.passed).toBe(false);
    expect(verdict.nonStressOverloadErrors).toBe(70);
    expect(verdict.checks.zeroOverloadNonStressCells).toBe(false);
    expect(verdict.checks.rejectionReasonsOk).toBe(false);
    expect(verdict.checkFailures.length).toBeGreaterThan(0);
  });

  it("allows expected HTTP 503 overload errors on stress cells (N > 100) while keeping non-stress checks strict", () => {
    const verdict = evaluateSuiteVerdict({
      suite: "default",
      controls: { allPassed: true, controls: [] },
      cells: [
        {
          name: "standalone-100",
          kind: "standalone_concurrency",
          stopReason: "completed",
          initialExisting: 0,
          concurrency: 100,
          totalRequests: 100,
          accepted: 100,
          businessRejected: 0,
          httpOverloadErrors: 0,
          otherErrors: 0,
          codeCounts: {},
          clientLatencyMs: makeLatency(110),
          serverLatencyMs: makeLatency(80),
          verify: {
            ok: true,
            invariants: { totalAttendees: 100, childAttendees: 0, oversubscribed: false },
            failures: [],
          },
        },
        {
          name: "standalone-1000",
          kind: "standalone_concurrency",
          stopReason: "completed",
          initialExisting: 0,
          concurrency: 1000,
          totalRequests: 1000,
          accepted: 935,
          businessRejected: 0,
          httpOverloadErrors: 65,
          otherErrors: 0,
          codeCounts: {},
          clientLatencyMs: makeLatency(4000),
          serverLatencyMs: makeLatency(3700),
          verify: {
            ok: true,
            invariants: { totalAttendees: 935, childAttendees: 0, oversubscribed: false },
            failures: [],
          },
        },
      ],
    });

    expect(verdict.passed).toBe(true);
    expect(verdict.nonStressOverloadErrors).toBe(0);
    expect(verdict.checks.zeroOverloadNonStressCells).toBe(true);
    expect(verdict.checks.expectedAcceptancesOk).toBe(true);
  });

  it("enforces separate latency thresholds for both ordinary and billing registration paths (reviewer regression)", () => {
    const bothFast = evaluateSuiteVerdict({
      suite: "prod",
      controls: { allPassed: true, controls: [] },
      cells: [
        makeCleanProdCell({ name: "prod-100", serverLatencyMs: makeLatency(80) }),
        makeCleanProdCell({
          name: "prod-billing-100",
          billingEnabled: true,
          serverLatencyMs: makeLatency(80),
        }),
      ],
    });
    expect(bothFast.passed).toBe(true);
    expect(bothFast.serverP95At100Ms).toBe(80);
    expect(bothFast.billingServerP95At100Ms).toBe(80);
    expect(bothFast.checks.serverP95At100WithinThreshold).toBe(true);
    expect(bothFast.checks.billingServerP95At100WithinThreshold).toBe(true);

    const slowBilling = evaluateSuiteVerdict({
      suite: "prod",
      controls: { allPassed: true, controls: [] },
      cells: [
        makeCleanProdCell({ name: "prod-100", serverLatencyMs: makeLatency(80) }),
        makeCleanProdCell({
          name: "prod-billing-100",
          billingEnabled: true,
          serverLatencyMs: makeLatency(550),
        }),
      ],
    });
    expect(slowBilling.passed).toBe(false);
    expect(slowBilling.serverP95At100Ms).toBe(80);
    expect(slowBilling.billingServerP95At100Ms).toBe(550);
    expect(slowBilling.checks.serverP95At100WithinThreshold).toBe(true);
    expect(slowBilling.checks.billingServerP95At100WithinThreshold).toBe(false);
    expect(slowBilling.checkFailures.some((f) => f.includes("billing_latency"))).toBe(true);

    const slowNormal = evaluateSuiteVerdict({
      suite: "prod",
      controls: { allPassed: true, controls: [] },
      cells: [
        makeCleanProdCell({ name: "prod-100", serverLatencyMs: makeLatency(550) }),
        makeCleanProdCell({
          name: "prod-billing-100",
          billingEnabled: true,
          serverLatencyMs: makeLatency(80),
        }),
      ],
    });
    expect(slowNormal.passed).toBe(false);
    expect(slowNormal.serverP95At100Ms).toBe(550);
    expect(slowNormal.billingServerP95At100Ms).toBe(80);
    expect(slowNormal.checks.serverP95At100WithinThreshold).toBe(false);
    expect(slowNormal.checks.billingServerP95At100WithinThreshold).toBe(true);
    expect(slowNormal.checkFailures.some((f) => f.includes("primary_latency"))).toBe(true);

    const slowDirect = evaluateSuiteVerdict({
      suite: "prod",
      controls: { allPassed: true, controls: [] },
      cells: [
        {
          name: "direct-100",
          kind: "standalone_concurrency",
          stopReason: "completed",
          initialExisting: 0,
          concurrency: 100,
          totalRequests: 100,
          accepted: 100,
          businessRejected: 0,
          httpOverloadErrors: 0,
          otherErrors: 0,
          codeCounts: {},
          clientLatencyMs: makeLatency(600),
          serverLatencyMs: makeLatency(550),
          verify: {
            ok: true,
            invariants: { totalAttendees: 100, childAttendees: 0, oversubscribed: false },
            failures: [],
          },
        },
        makeCleanProdCell({ name: "prod-100", serverLatencyMs: makeLatency(80) }),
        makeCleanProdCell({
          name: "prod-billing-100",
          billingEnabled: true,
          serverLatencyMs: makeLatency(80),
        }),
      ],
    });
    expect(slowDirect.passed).toBe(false);
    expect(slowDirect.directServerP95At100Ms).toBe(550);
    expect(slowDirect.checks.serverP95At100WithinThreshold).toBe(true);
    expect(slowDirect.checks.billingServerP95At100WithinThreshold).toBe(true);
    expect(slowDirect.checks.directServerP95At100WithinThreshold).toBe(false);
    expect(slowDirect.checkFailures.some((f) => f.includes("direct_latency"))).toBe(true);
  });

  it("passes a clean suite across uncapped, billing-enabled, child hard-cap, mixed cancel, and idempotency cells", () => {
    const prodVerdict = evaluateSuiteVerdict({
      suite: "prod",
      controls: { allPassed: true, controls: [] },
      cells: [
        {
          name: "direct-100",
          kind: "standalone_concurrency",
          stopReason: "completed",
          initialExisting: 0,
          concurrency: 100,
          totalRequests: 100,
          accepted: 100,
          businessRejected: 0,
          httpOverloadErrors: 0,
          otherErrors: 0,
          codeCounts: {},
          clientLatencyMs: makeLatency(110),
          serverLatencyMs: makeLatency(70),
          verify: {
            ok: true,
            invariants: { totalAttendees: 100, childAttendees: 0, oversubscribed: false },
            failures: [],
          },
        },
        makeCleanProdCell({ name: "prod-100", kind: "prod_concurrency" }),
        makeCleanProdCell({
          name: "prod-billing-100",
          kind: "prod_concurrency",
          billingEnabled: true,
        }),
        {
          name: "prod-child-cap30-100",
          kind: "prod_child_hard_cap",
          stopReason: "completed",
          authMode: "authenticated",
          initialExisting: 0,
          concurrency: 100,
          maxChild: 30,
          totalRequests: 100,
          accepted: 30,
          businessRejected: 70,
          httpOverloadErrors: 0,
          otherErrors: 0,
          authenticatedCount: 100,
          codeCounts: { child_event_full: 70 },
          clientLatencyMs: makeLatency(115),
          serverLatencyMs: makeLatency(75),
          verify: {
            ok: true,
            invariants: {
              totalAttendees: 30,
              childAttendees: 30,
              maxChild: 30,
              oversubscribed: false,
            },
            failures: [],
          },
        },
      ],
    });

    expect(prodVerdict.passed).toBe(true);
    expect(prodVerdict.checks).toMatchObject({
      controlsPassed: true,
      serverP95At100WithinThreshold: true,
      zeroOversubscriptions: true,
      zeroInvariantFailures: true,
      zeroOverloadAt100: true,
      zeroOtherErrorsAt100: true,
      zeroOtherErrorsAllCells: true,
      idempotencyOk: true,
      expectedAcceptancesOk: true,
      rejectionReasonsOk: true,
      persistedCountsOk: true,
      authenticatedResolutionOk: true,
    });
    expect(prodVerdict.checkFailures).toEqual([]);

    const defaultVerdict = evaluateSuiteVerdict({
      suite: "default",
      controls: { allPassed: true, controls: [] },
      cells: [
        {
          name: "standalone-100",
          kind: "standalone_concurrency",
          stopReason: "completed",
          initialExisting: 0,
          concurrency: 100,
          totalRequests: 100,
          accepted: 100,
          businessRejected: 0,
          httpOverloadErrors: 0,
          otherErrors: 0,
          codeCounts: {},
          clientLatencyMs: makeLatency(100),
          serverLatencyMs: makeLatency(65),
          verify: {
            ok: true,
            invariants: { totalAttendees: 100, childAttendees: 0, oversubscribed: false },
            failures: [],
          },
        },
        {
          name: "child-cap30-100",
          kind: "child_hard_cap",
          stopReason: "completed",
          initialExisting: 0,
          includesAvec: true,
          concurrency: 100,
          maxChild: 30,
          totalRequests: 100,
          accepted: 24,
          businessRejected: 76,
          httpOverloadErrors: 0,
          otherErrors: 0,
          codeCounts: { child_event_full: 76 },
          clientLatencyMs: makeLatency(105),
          serverLatencyMs: makeLatency(70),
          verify: {
            ok: true,
            invariants: {
              totalAttendees: 30,
              childAttendees: 30,
              maxChild: 30,
              oversubscribed: false,
            },
            failures: [],
          },
        },
        {
          name: "mixed-register-cancel",
          kind: "mixed_register_cancel",
          stopReason: "completed",
          concurrency: 85,
          maxChild: 30,
          initialSeeded: 25,
          cancellations: { accepted: 25, httpOverloadErrors: 0, otherErrors: 0 },
          totalRequests: 60,
          accepted: 30,
          businessRejected: 30,
          httpOverloadErrors: 0,
          otherErrors: 0,
          codeCounts: { child_event_full: 30 },
          clientLatencyMs: makeLatency(90),
          serverLatencyMs: makeLatency(60),
          verify: {
            ok: true,
            invariants: {
              totalAttendees: 30,
              childAttendees: 30,
              maxChild: 30,
              oversubscribed: false,
            },
            failures: [],
          },
        },
        {
          name: "idempotency-burst-20",
          kind: "idempotency_burst",
          stopReason: "completed",
          concurrency: 20,
          totalRequests: 20,
          accepted: 20,
          businessRejected: 0,
          httpOverloadErrors: 0,
          otherErrors: 0,
          codeCounts: {},
          idempotencyPassed: true,
          clientLatencyMs: makeLatency(50),
          serverLatencyMs: makeLatency(30),
          verify: {
            ok: true,
            invariants: { totalAttendees: 1, childAttendees: 0, oversubscribed: false },
            failures: [],
          },
        },
      ],
    });

    expect(defaultVerdict.passed).toBe(true);
    expect(defaultVerdict.checkFailures).toEqual([]);
  });

  it("counts authenticatedCount in summarizeOutcomes only for HTTP 200 responses with authenticated=true", () => {
    const summary = summarizeOutcomes(
      [
        {
          status: 200,
          ok: true,
          clientMs: 20,
          serverMs: 10,
          data: { ok: true, authenticated: true },
          transportError: null,
        },
        {
          status: 200,
          ok: true,
          clientMs: 25,
          serverMs: 12,
          data: { ok: false, code: "child_event_full", authenticated: true },
          transportError: null,
        },
        {
          status: 200,
          ok: true,
          clientMs: 30,
          serverMs: 15,
          data: { ok: true, authenticated: false },
          transportError: null,
        },
        {
          status: 500,
          ok: false,
          clientMs: 35,
          serverMs: 18,
          data: { ok: false, authenticated: true, error: "boom" },
          transportError: null,
        },
      ],
      100,
    );

    expect(summary.totalRequests).toBe(4);
    expect(summary.accepted).toBe(2);
    expect(summary.businessRejected).toBe(1);
    expect(summary.otherErrors).toBe(1);
    expect(summary.authenticatedCount).toBe(2);
  });

  it("resolves shared event registration rate limits for auth, anonymous, and CAPTCHA modes", () => {
    expect(
      resolveEventRegistrationRateLimits({
        isAuthenticated: true,
        isPublished: true,
        captchaRequired: false,
      }),
    ).toEqual({ eventLimit: 30, globalLimit: 60, windowSeconds: 600 });

    expect(
      resolveEventRegistrationRateLimits({
        isAuthenticated: true,
        isPublished: true,
        captchaRequired: true,
      }),
    ).toEqual({ eventLimit: 30, globalLimit: 60, windowSeconds: 600 });

    expect(
      resolveEventRegistrationRateLimits({
        isAuthenticated: false,
        isPublished: true,
        captchaRequired: false,
      }),
    ).toEqual({ eventLimit: 60, globalLimit: 120, windowSeconds: 600 });

    expect(
      resolveEventRegistrationRateLimits({
        isAuthenticated: false,
        isPublished: true,
        captchaRequired: true,
      }),
    ).toEqual({ eventLimit: 120, globalLimit: 240, windowSeconds: 600 });

    expect(
      resolveEventRegistrationRateLimits({
        isAuthenticated: false,
        isPublished: false,
        captchaRequired: true,
      }),
    ).toEqual({ eventLimit: 60, globalLimit: 120, windowSeconds: 600 });
  });
});
