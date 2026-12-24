import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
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
    JOBS: { send: async () => undefined },
    ...overrides,
  } as unknown as TestEnv;
}

function makeCtx(): ExecutionContext {
  const pending: Promise<unknown>[] = [];
  return {
    waitUntil(promise: Promise<unknown>) {
      pending.push(promise);
    },
    passThroughOnException() {},
    props: {},
  } as unknown as ExecutionContext;
}

async function callBench(
  method: string,
  path: string,
  options: { token?: string; body?: unknown; env?: TestEnv } = {},
) {
  const headers = new Headers();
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
  const res = await benchWorker.fetch(req, options.env ?? makeBenchEnv(), makeCtx());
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
    expect(healthy.data).toEqual({
      ok: true,
      mode: "pure-d1",
      association: testEnv.ASSOCIATION_ID || "default",
    });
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
});
