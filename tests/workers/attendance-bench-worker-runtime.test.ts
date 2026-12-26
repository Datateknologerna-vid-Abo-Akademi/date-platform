import { describe, expect, it } from "vitest";
import { generateAttendanceTotp } from "@/features/attendance/validation";
import attendanceBenchWorker from "../../scripts/bench/attendance-bench-worker";
import { type TestEnv, testEnv } from "./setup";

const TOKEN = "attendance-bench-runtime-test-token-123456";

function makeBenchEnv(overrides: Partial<TestEnv> = {}): TestEnv {
  return {
    ...testEnv,
    BENCH_TOKEN: TOKEN,
    SIGNING_SECRET: "attendance-bench-runtime-signing-secret",
    BETTER_AUTH_SECRET: "attendance-bench-runtime-better-auth-secret-32b",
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
  const res = await attendanceBenchWorker.fetch(req, options.env ?? makeBenchEnv(), ctx);
  await flush();
  const data = (await res.json()) as Record<string, unknown>;
  return { status: res.status, data };
}

describe("Attendance benchmark Worker runtime", () => {
  it("enforces constant-time Bearer BENCH_TOKEN auth and reports fast-path capabilities", async () => {
    expect(
      (
        await callBench("GET", "/bench/health", {
          token: TOKEN,
          env: makeBenchEnv({ BENCH_TOKEN: "" }),
        })
      ).status,
    ).toBe(503);
    expect((await callBench("GET", "/bench/health")).status).toBe(401);
    expect((await callBench("GET", "/bench/health", { token: "wrong" })).status).toBe(401);

    const healthy = await callBench("GET", "/bench/health", { token: TOKEN });
    expect(healthy.status).toBe(200);
    expect(healthy.data).toMatchObject({
      ok: true,
      mode: "pure-d1",
      hasAttendancePreloadFastPath: true,
    });
  });

  it("seeds meeting + users, runs checkin-prod, duplicate rejection, lockout, LEAVE, detail-prod, and verify checks", async () => {
    const seeded = await callBench("POST", "/bench/seed", {
      token: TOKEN,
      body: { runId: "abench1", reset: true, seedAuthUsers: 3, presentAuthUsers: 1 },
    });
    expect(seeded.status).toBe(200);
    expect(seeded.data.ok).toBe(true);

    const event = seeded.data.event as {
      id: string;
      slug: string;
      codeSecret: string;
      codeValiditySeconds: number;
    };
    const authUsers = seeded.data.authUsers as Array<{
      userId: string;
      sessionCookie: string;
      present: boolean;
    }>;
    const preEntered = authUsers[0];
    const member2 = authUsers[1];
    const member3 = authUsers[2];
    if (!preEntered || !member2 || !member3) throw new Error("Expected 3 seeded auth users");
    expect(preEntered.present).toBe(true);
    expect(member2.present).toBe(false);

    const code = await generateAttendanceTotp(event.codeSecret, event.codeValiditySeconds);
    const wrongCode = code === "000000" ? "999999" : "000000";

    // 1. Authenticated prod ENTER + duplicate rejection
    const enterRes = await callBench("POST", "/bench/checkin-prod", {
      token: TOKEN,
      headers: { Cookie: member2.sessionCookie },
      body: { eventSlug: event.slug, code, type: "ENTER" },
    });
    expect(enterRes.status).toBe(200);
    expect(enterRes.data).toMatchObject({ ok: true, authenticated: true, mode: "pure-d1" });

    const dupRes = await callBench("POST", "/bench/checkin-prod", {
      token: TOKEN,
      headers: { Cookie: member2.sessionCookie },
      body: { eventSlug: event.slug, code, type: "ENTER" },
    });
    expect(dupRes.data).toMatchObject({ ok: false, code: "already_present", authenticated: true });

    // 2. Detail endpoint reflects exact presentCount and actor presence
    const detail = await callBench(
      "GET",
      `/bench/detail-prod?slug=${encodeURIComponent(event.slug)}`,
      { token: TOKEN, headers: { Cookie: member2.sessionCookie } },
    );
    expect(detail.data).toMatchObject({
      ok: true,
      authenticated: true,
      isPresent: true,
      presentCount: 2,
      canSeeOverview: false,
    });

    // 3. Invalid TOTP 5-attempt lockout on member3
    for (let i = 0; i < 4; i++) {
      const bad = await callBench("POST", "/bench/checkin-prod", {
        token: TOKEN,
        headers: { Cookie: member3.sessionCookie },
        body: { eventSlug: event.slug, code: wrongCode, type: "ENTER" },
      });
      expect(bad.data).toMatchObject({ ok: false, code: "invalid_code", authenticated: true });
    }
    const lockHit = await callBench("POST", "/bench/checkin-prod", {
      token: TOKEN,
      headers: { Cookie: member3.sessionCookie },
      body: { eventSlug: event.slug, code: wrongCode, type: "ENTER" },
    });
    expect(lockHit.data).toMatchObject({ ok: false, code: "rate_limited", authenticated: true });

    // 4. Valid LEAVE on member2 + verify invariants
    const leaveRes = await callBench("POST", "/bench/checkin-prod", {
      token: TOKEN,
      headers: { Cookie: member2.sessionCookie },
      body: { eventSlug: event.slug, code, type: "LEAVE" },
    });
    expect(leaveRes.data).toMatchObject({ ok: true, authenticated: true });

    const verifyClean = await callBench(
      "GET",
      `/bench/verify?eventId=${encodeURIComponent(event.id)}`,
      { token: TOKEN },
    );
    expect(verifyClean.data).toMatchObject({
      ok: true,
      invariants: {
        fkErrorCount: 0,
        totalChanges: 3,
        presentCount: 1,
        duplicateConsecutiveEnters: 0,
        invalidTransitions: 0,
      },
    });

    // 5. Negative invariant check: synthetic duplicate consecutive ENTER triggers verify failure
    await testEnv.DB.prepare(
      "INSERT INTO attendance_changes (id, event_id, user_id, change_type, timestamp) VALUES (?, ?, ?, 0, ?)",
    )
      .bind("bench_bad_dup_enter", event.id, preEntered.userId, Date.now() + 5_000)
      .run();
    const verifyFail = await callBench(
      "GET",
      `/bench/verify?eventId=${encodeURIComponent(event.id)}`,
      { token: TOKEN },
    );
    expect(verifyFail.data.ok).toBe(false);
    expect(
      (
        verifyFail.data.invariants as {
          duplicateConsecutiveEnters: number;
          invalidTransitions: number;
        }
      ).duplicateConsecutiveEnters,
    ).toBe(1);
    expect((verifyFail.data.invariants as { invalidTransitions: number }).invalidTransitions).toBe(
      1,
    );
  });
});
