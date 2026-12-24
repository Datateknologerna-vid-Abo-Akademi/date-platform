import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { resolveEventRegistrationRateLimits } from "@/features/events/validation";
import type { PlatformEnv } from "@/platform/env";
import benchWorker from "../../scripts/bench/registration-bench-worker";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
  BENCH_TOKEN?: string;
}

const testEnv = env as unknown as TestEnv;
const TOKEN = "bench-runtime-test-token-123456";

function makeBenchEnv(overrides: Partial<TestEnv> = {}): TestEnv {
  return {
    ...testEnv,
    BENCH_TOKEN: TOKEN,
    SIGNING_SECRET: "bench-runtime-signing-secret",
    BETTER_AUTH_SECRET: "bench-runtime-better-auth-secret-32bytes",
    JOBS: { send: async () => undefined },
    ...overrides,
  } as unknown as TestEnv;
}

function makeCtx(): { ctx: ExecutionContext; flush: () => Promise<void> } {
  const pending: Promise<unknown>[] = [];
  const ctx = {
    waitUntil(promise: Promise<unknown>) {
      pending.push(promise);
    },
    passThroughOnException() {},
    props: {},
  } as unknown as ExecutionContext;
  return {
    ctx,
    async flush() {
      await Promise.allSettled(pending);
    },
  };
}

async function callBench(
  method: string,
  path: string,
  options: { token?: string; body?: unknown; env?: TestEnv; headers?: Record<string, string> } = {},
) {
  const headers = new Headers(options.headers);
  if (options.token !== undefined) {
    headers.set("Authorization", `Bearer ${options.token}`);
  }
  if (options.body !== undefined) {
    headers.set("Content-Type", "application/json");
  }
  const req = new Request(`https://bench.example.invalid${path}`, {
    method,
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  const { ctx, flush } = makeCtx();
  const res = await benchWorker.fetch(req, options.env ?? makeBenchEnv(), ctx);
  await flush();
  const data = (await res.json()) as Record<string, unknown>;
  return { status: res.status, data };
}

describe("Registration benchmark Worker runtime", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  });

  it("enforces constant-time Bearer BENCH_TOKEN auth and reports pure-d1 mode", async () => {
    const unconfigured = await callBench("GET", "/bench/health", {
      token: TOKEN,
      env: makeBenchEnv({ BENCH_TOKEN: "" }),
    });
    expect(unconfigured.status).toBe(503);

    const missing = await callBench("GET", "/bench/health");
    expect(missing.status).toBe(401);

    const wrong = await callBench("GET", "/bench/health", { token: "wrong-token" });
    expect(wrong.status).toBe(401);

    const healthy = await callBench("GET", "/bench/health", { token: TOKEN });
    expect(healthy.status).toBe(200);
    expect(healthy.data).toMatchObject({
      ok: true,
      mode: "pure-d1",
      association: testEnv.ASSOCIATION_ID || "default",
      hasRealQueueBinding: true,
    });
    expect(typeof healthy.data.rateLimitBatchSupported).toBe("boolean");
  });

  it("supports seed, register, cancel, and full D1 invariant verification end-to-end", async () => {
    const seeded = await callBench("POST", "/bench/seed", {
      token: TOKEN,
      body: { runId: "smoke1", standaloneMax: 2, childMax: 2, reset: true },
    });
    expect(seeded.status).toBe(200);
    expect(seeded.data.ok).toBe(true);

    const parent = seeded.data.parent as { id: string; slug: string };
    const child = seeded.data.child as { id: string; slug: string };

    // Register a paired avec (2 seats) on a cap=2 child event.
    const avecReg = await callBench("POST", "/bench/register", {
      token: TOKEN,
      body: {
        eventSlug: child.slug,
        firstName: "Primary",
        lastName: "One",
        email: "bench-primary@example.org",
        anonymous: false,
        preferences: {},
        avec: {
          firstName: "Avec",
          lastName: "One",
          email: "bench-avec@example.org",
          anonymous: false,
          preferences: {},
        },
      },
    });
    expect(avecReg.status).toBe(200);
    expect(avecReg.data).toMatchObject({
      ok: true,
      attendeeNr: 10,
      avecAttendeeNr: 20,
      mode: "pure-d1",
    });

    // Next signup on cap=2 child event must be rejected.
    const overflow = await callBench("POST", "/bench/register", {
      token: TOKEN,
      body: {
        eventSlug: child.slug,
        firstName: "Late",
        lastName: "User",
        email: "bench-late@example.org",
        anonymous: false,
        preferences: {},
      },
    });
    expect(overflow.status).toBe(200);
    expect(overflow.data).toMatchObject({ ok: false, code: "child_event_full" });

    // Verify invariants before cancel.
    const verifyBefore = await callBench(
      "GET",
      `/bench/verify?storageEventId=${encodeURIComponent(parent.id)}&childEventId=${encodeURIComponent(child.id)}&maxChild=2`,
      { token: TOKEN },
    );
    expect(verifyBefore.status).toBe(200);
    expect(verifyBefore.data.ok).toBe(true);
    expect(verifyBefore.data.invariants).toMatchObject({
      fkErrorCount: 0,
      totalAttendees: 2,
      childAttendees: 2,
      oversubscribed: false,
      duplicateEmails: 0,
      duplicateAttendeeNrs: 0,
      step10Violations: 0,
      avecPairingViolations: 0,
      counterConsistent: true,
    });

    // Cancel primary (cascades to avec) and verify 0 attendees remain.
    const cancelled = await callBench("POST", "/bench/cancel", {
      token: TOKEN,
      body: {
        eventSlug: child.slug,
        eventId: child.id,
        attendeeId: avecReg.data.attendeeId,
        email: "bench-primary@example.org",
      },
    });
    expect(cancelled.status).toBe(200);
    expect(cancelled.data).toMatchObject({ ok: true, mode: "pure-d1" });

    const verifyAfter = await callBench(
      "GET",
      `/bench/verify?storageEventId=${encodeURIComponent(parent.id)}&childEventId=${encodeURIComponent(child.id)}&maxChild=2`,
      { token: TOKEN },
    );
    expect(verifyAfter.status).toBe(200);
    expect(verifyAfter.data.ok).toBe(true);
    expect(verifyAfter.data.invariants).toMatchObject({
      totalAttendees: 0,
      childAttendees: 0,
      oversubscribed: false,
    });
  });

  it("exercises full production path via /bench/register-prod with seeded auth session, D1 rate limiting, and simulated queue delay", async () => {
    expect(
      resolveEventRegistrationRateLimits({
        isAuthenticated: true,
        isPublished: true,
        captchaRequired: false,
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

    const seeded = await callBench("POST", "/bench/seed", {
      token: TOKEN,
      body: { runId: "prod1", standaloneMax: 10, childMax: 5, reset: true, seedAuthUsers: 2 },
    });
    expect(seeded.status).toBe(200);
    expect(seeded.data.ok).toBe(true);

    const standalone = seeded.data.standalone as { id: string; slug: string };
    const authUsers = seeded.data.authUsers as Array<{
      userId: string;
      email: string;
      sessionToken: string;
      sessionCookie: string;
    }>;
    const authUser = authUsers[0];
    const rlAuthUser = authUsers[1];
    if (!authUser || !rlAuthUser) {
      throw new Error("Expected two seeded auth users");
    }
    expect(authUser.sessionCookie).toContain("better-auth.session_token=");
    expect(rlAuthUser.sessionCookie).toContain("better-auth.session_token=");

    // Authenticated registration through Cookie header + simulated queue latency.
    const authReg = await callBench("POST", "/bench/register-prod", {
      token: TOKEN,
      headers: { Cookie: authUser.sessionCookie },
      body: {
        eventSlug: standalone.slug,
        firstName: "Auth",
        lastName: "Member",
        email: "prod-auth@example.org",
        anonymous: false,
        preferences: {},
        simulateQueueMs: 5,
      },
    });
    expect(authReg.status).toBe(200);
    expect(authReg.data).toMatchObject({
      ok: true,
      attendeeNr: 10,
      authenticated: true,
      queueMode: "simulated",
      mode: "pure-d1",
    });
    expect(["batch", "parallel"]).toContain(authReg.data.rateLimitPath);
    const timings = authReg.data.timingsMs as {
      preloadMs: number;
      rateLimitMs: number;
      registerMs: number;
    };
    expect(typeof timings.preloadMs).toBe("number");
    expect(typeof timings.rateLimitMs).toBe("number");
    expect(typeof timings.registerMs).toBe("number");

    // Exhaust the 30-request per-event D1 rate limit for an authenticated user and confirm 31st is rejected.
    for (let i = 0; i < 30; i++) {
      const attempt = await callBench("POST", "/bench/register-prod", {
        token: TOKEN,
        headers: { Cookie: rlAuthUser.sessionCookie },
        body: {
          eventSlug: standalone.slug,
          firstName: "Auth",
          lastName: `Probe${i}`,
          email: "prod-auth@example.org",
          anonymous: false,
          preferences: {},
        },
      });
      expect(attempt.status).toBe(200);
      expect(attempt.data.code).toBe("duplicate_email");
      expect(attempt.data.authenticated).toBe(true);
    }

    const authRateLimited = await callBench("POST", "/bench/register-prod", {
      token: TOKEN,
      headers: { Cookie: rlAuthUser.sessionCookie },
      body: {
        eventSlug: standalone.slug,
        firstName: "Auth",
        lastName: "Blocked",
        email: "prod-auth-rl-blocked@example.org",
        anonymous: false,
        preferences: {},
      },
    });
    expect(authRateLimited.status).toBe(200);
    expect(authRateLimited.data).toMatchObject({
      ok: false,
      code: "rate_limited",
      authenticated: true,
      mode: "pure-d1",
    });

    // Exhaust the 60-request per-event D1 rate limit for an anonymous no-CAPTCHA clientKey and confirm 61st is rejected.
    for (let i = 0; i < 60; i++) {
      const attempt = await callBench("POST", "/bench/register-prod", {
        token: TOKEN,
        body: {
          eventSlug: standalone.slug,
          firstName: "Anon",
          lastName: `Probe${i}`,
          email: "prod-auth@example.org",
          anonymous: false,
          preferences: {},
          clientKey: "bench-rl-test-ip",
        },
      });
      expect(attempt.status).toBe(200);
      expect(attempt.data.code).toBe("duplicate_email");
    }

    const rateLimited = await callBench("POST", "/bench/register-prod", {
      token: TOKEN,
      body: {
        eventSlug: standalone.slug,
        firstName: "Anon",
        lastName: "Blocked",
        email: "prod-rl-blocked@example.org",
        anonymous: false,
        preferences: {},
        clientKey: "bench-rl-test-ip",
      },
    });
    expect(rateLimited.status).toBe(200);
    expect(rateLimited.data).toMatchObject({
      ok: false,
      code: "rate_limited",
      authenticated: false,
      mode: "pure-d1",
    });

    const verified = await callBench(
      "GET",
      `/bench/verify?storageEventId=${encodeURIComponent(standalone.id)}`,
      { token: TOKEN },
    );
    expect(verified.status).toBe(200);
    expect(verified.data.ok).toBe(true);
    expect(verified.data.invariants).toMatchObject({
      totalAttendees: 1,
      fkErrorCount: 0,
      counterConsistent: true,
    });
  });

  it("seeds active billing configurations and verifies billing.create_event_invoice outbox dispatch when enableBilling is true", async () => {
    const seeded = await callBench("POST", "/bench/seed", {
      token: TOKEN,
      body: {
        runId: "bill1",
        standaloneMax: 20,
        childMax: 10,
        reset: true,
        enableBilling: true,
        seedAuthUser: true,
      },
    });
    expect(seeded.status).toBe(200);
    expect(seeded.data).toMatchObject({
      ok: true,
      billingEnabled: true,
    });

    const standalone = seeded.data.standalone as { id: string; slug: string };
    const authUser = seeded.data.authUser as { sessionCookie: string };

    const billingConfigs = await testEnv.DB.prepare(
      "SELECT id, event_id, integration_type, base_price_cents, currency FROM event_billing_configurations WHERE id LIKE 'bench_bill_bill1_%'",
    ).all();
    expect(billingConfigs.results.length).toBe(3);
    for (const row of billingConfigs.results as Array<Record<string, unknown>>) {
      expect(row.integration_type).toBe("invoice");
      expect(row.base_price_cents).toBe(1500);
      expect(row.currency).toBe("EUR");
    }

    const billingEnv = makeBenchEnv({ ASSOCIATION_ID: "default" });
    const reg = await callBench("POST", "/bench/register-prod", {
      token: TOKEN,
      env: billingEnv,
      headers: { Cookie: authUser.sessionCookie },
      body: {
        eventSlug: standalone.slug,
        firstName: "Billed",
        lastName: "Attendee",
        email: "billed-attendee@example.org",
        anonymous: false,
        preferences: {},
      },
    });
    expect(reg.status).toBe(200);
    expect(reg.data).toMatchObject({
      ok: true,
      authenticated: true,
      attendeeNr: 10,
    });

    const verified = await callBench(
      "GET",
      `/bench/verify?storageEventId=${encodeURIComponent(standalone.id)}&expectBillingOutbox=1&expectBillingDispatched=1`,
      { token: TOKEN },
    );
    expect(verified.status).toBe(200);
    expect(verified.data.ok).toBe(true);
    expect(verified.data.invariants).toMatchObject({
      totalAttendees: 1,
      expectBillingOutbox: true,
      expectBillingDispatched: true,
      billingOutboxOk: true,
      invoiceOutbox: {
        total: 1,
        dispatched: 1,
        pending: 0,
        failed: 0,
      },
    });
    expect(verified.data.outbox).toMatchObject({
      invoiceTotal: 1,
      invoiceDispatched: 1,
      invoicePending: 0,
      invoiceFailed: 0,
    });

    // Negative check: pending outbox row fails expectBillingDispatched=1 verification.
    await testEnv.DB.prepare(
      "UPDATE job_outbox SET status = 'pending' WHERE job_type = 'billing.create_event_invoice'",
    ).run();
    const pendingOutbox = await callBench(
      "GET",
      `/bench/verify?storageEventId=${encodeURIComponent(standalone.id)}&expectBillingOutbox=1&expectBillingDispatched=1`,
      { token: TOKEN },
    );
    expect(pendingOutbox.status).toBe(200);
    expect(pendingOutbox.data.ok).toBe(false);
    expect(pendingOutbox.data.invariants).toMatchObject({
      billingOutboxOk: false,
      invoiceOutbox: { total: 1, dispatched: 0, pending: 1, failed: 0 },
    });

    // Negative check: extra duplicate outbox row fails exact count verification.
    await testEnv.DB.prepare(
      "UPDATE job_outbox SET status = 'dispatched' WHERE job_type = 'billing.create_event_invoice'",
    ).run();
    await testEnv.DB.prepare(
      "INSERT INTO job_outbox (id, job_type, payload_json, status, attempts, next_attempt_at, created_at, updated_at) VALUES ('bench_extra_outbox', 'billing.create_event_invoice', '{}', 'dispatched', 1, 1, 1, 1)",
    ).run();
    const extraOutbox = await callBench(
      "GET",
      `/bench/verify?storageEventId=${encodeURIComponent(standalone.id)}&expectBillingOutbox=1&expectBillingDispatched=1`,
      { token: TOKEN },
    );
    expect(extraOutbox.status).toBe(200);
    expect(extraOutbox.data.ok).toBe(false);
    expect(extraOutbox.data.invariants).toMatchObject({
      billingOutboxOk: false,
      invoiceOutbox: { total: 2, dispatched: 2, pending: 0, failed: 0 },
    });

    // Negative check: deleting outbox rows causes expectBillingOutbox=1 verification to fail.
    await testEnv.DB.prepare("DELETE FROM job_outbox").run();
    const missingOutbox = await callBench(
      "GET",
      `/bench/verify?storageEventId=${encodeURIComponent(standalone.id)}&expectBillingOutbox=1`,
      { token: TOKEN },
    );
    expect(missingOutbox.status).toBe(200);
    expect(missingOutbox.data.ok).toBe(false);
    expect(missingOutbox.data.invariants).toMatchObject({
      billingOutboxOk: false,
    });

    // Resetting seed without billing cleans up synthetic event_billing_configurations rows.
    const resetSeed = await callBench("POST", "/bench/seed", {
      token: TOKEN,
      body: { runId: "bill2", standaloneMax: 10, reset: true },
    });
    expect(resetSeed.status).toBe(200);
    expect(resetSeed.data.billingEnabled).toBe(false);
    const remainingConfigs = await testEnv.DB.prepare(
      "SELECT COUNT(*) AS cnt FROM event_billing_configurations WHERE id LIKE 'bench_%'",
    ).first<{ cnt: number }>();
    expect(Number(remainingConfigs?.cnt ?? 0)).toBe(0);
  });

  it("bulk-populates attendees in D1-safe batches and toggles composite index with EXPLAIN QUERY PLAN inspection", async () => {
    const seeded = await callBench("POST", "/bench/seed", {
      token: TOKEN,
      body: { runId: "pop1", standaloneMax: 200, parentMax: 500, childMax: 120, reset: true },
    });
    expect(seeded.status).toBe(200);

    const parent = seeded.data.parent as { id: string; slug: string };
    const child = seeded.data.child as { id: string; slug: string };

    // Reject out-of-range populate count.
    const invalidPop = await callBench("POST", "/bench/populate", {
      token: TOKEN,
      body: { eventId: child.id, count: 6000 },
    });
    expect(invalidPop.status).toBe(400);

    // Bulk-populate 115 rows into child event (spans multiple 50-row batches).
    const populated = await callBench("POST", "/bench/populate", {
      token: TOKEN,
      body: { eventId: child.id, count: 115 },
    });
    expect(populated.status).toBe(200);
    expect(populated.data).toMatchObject({
      ok: true,
      eventId: child.id,
      storageEventId: parent.id,
      originalEventId: child.id,
      inserted: 115,
      finalCounter: 1150,
      batchesExecuted: 3,
    });

    // Register one more attendee after populate and confirm monotonic attendee_nr = 1160.
    const nextSignup = await callBench("POST", "/bench/register", {
      token: TOKEN,
      body: {
        eventSlug: child.slug,
        firstName: "After",
        lastName: "Populate",
        email: "after-populate@example.org",
        anonymous: false,
        preferences: {},
      },
    });
    expect(nextSignup.status).toBe(200);
    expect(nextSignup.data).toMatchObject({ ok: true, attendeeNr: 1160 });

    const verified = await callBench(
      "GET",
      `/bench/verify?storageEventId=${encodeURIComponent(parent.id)}&childEventId=${encodeURIComponent(child.id)}&maxChild=120`,
      { token: TOKEN },
    );
    expect(verified.status).toBe(200);
    expect(verified.data.ok).toBe(true);
    expect(verified.data.invariants).toMatchObject({
      totalAttendees: 116,
      childAttendees: 116,
      maxAttendeeNr: 1160,
      persistedCounter: 1160,
      oversubscribed: false,
      step10Violations: 0,
      counterConsistent: true,
    });

    // Toggle composite index OFF and inspect EXPLAIN QUERY PLAN.
    const toggledOff = await callBench("POST", "/bench/index-toggle", {
      token: TOKEN,
      body: { enabled: false },
    });
    expect(toggledOff.status).toBe(200);
    expect(toggledOff.data).toMatchObject({
      ok: true,
      indexName: "idx_event_attendees_event_original",
      enabled: false,
    });

    const planOff = await callBench(
      "GET",
      `/bench/query-plan?storageEventId=${encodeURIComponent(parent.id)}&childEventId=${encodeURIComponent(child.id)}`,
      { token: TOKEN },
    );
    expect(planOff.status).toBe(200);
    expect(planOff.data.hasCompositeIndex).toBe(false);
    const plansOff = planOff.data.plans as {
      childCapCount: Array<{ detail?: string }>;
      postInsertChildAggregate: Array<{ detail?: string }>;
    };
    expect(plansOff.childCapCount.length).toBeGreaterThan(0);
    expect(plansOff.postInsertChildAggregate.length).toBeGreaterThan(0);

    // Toggle composite index ON and verify SQLite switches to covering index.
    const toggledOn = await callBench("POST", "/bench/index-toggle", {
      token: TOKEN,
      body: { enabled: true },
    });
    expect(toggledOn.status).toBe(200);
    expect(toggledOn.data).toMatchObject({
      ok: true,
      indexName: "idx_event_attendees_event_original",
      enabled: true,
    });

    const planOn = await callBench(
      "GET",
      `/bench/query-plan?storageEventId=${encodeURIComponent(parent.id)}&childEventId=${encodeURIComponent(child.id)}`,
      { token: TOKEN },
    );
    expect(planOn.status).toBe(200);
    expect(planOn.data.hasCompositeIndex).toBe(true);
    const plansOn = planOn.data.plans as {
      childCapCount: Array<{ detail?: string }>;
      postInsertChildAggregate: Array<{ detail?: string }>;
    };
    const capPlanText = plansOn.childCapCount.map((r) => r.detail ?? "").join(" ");
    const aggPlanText = plansOn.postInsertChildAggregate.map((r) => r.detail ?? "").join(" ");
    expect(capPlanText).toContain("idx_event_attendees_event_original");
    expect(aggPlanText).toContain("idx_event_attendees_event_original");

    // Clean up index state back to disabled.
    const cleanupToggle = await callBench("POST", "/bench/index-toggle", {
      token: TOKEN,
      body: { enabled: false },
    });
    expect(cleanupToggle.status).toBe(200);
    expect(cleanupToggle.data.enabled).toBe(false);
  });
});
