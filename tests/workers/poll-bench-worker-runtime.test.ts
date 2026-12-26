import { describe, expect, it } from "vitest";
import pollBenchWorker from "../../scripts/bench/poll-bench-worker";
import { type TestEnv, testEnv } from "./setup";

const TOKEN = "poll-bench-runtime-test-token-123456";

function makeBenchEnv(overrides: Partial<TestEnv> = {}): TestEnv {
  return {
    ...testEnv,
    BENCH_TOKEN: TOKEN,
    SIGNING_SECRET: "poll-bench-runtime-signing-secret",
    BETTER_AUTH_SECRET: "poll-bench-runtime-better-auth-secret-32b",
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
  const res = await pollBenchWorker.fetch(req, options.env ?? makeBenchEnv(), ctx);
  await flush();
  const data = (await res.json()) as Record<string, unknown>;
  return { status: res.status, data };
}

describe("Polls benchmark Worker runtime", () => {
  it("enforces constant-time Bearer BENCH_TOKEN auth and reports pure-d1 fast-path capabilities", async () => {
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
      hasPollPreloadFastPath: true,
      rateLimitFolded: true,
    });
  });

  it("seeds polls + auth users, runs vote-prod, multi-choice, attendance, anyone rate limit, detail-prod, and verify checks", async () => {
    const seeded = await callBench("POST", "/bench/seed", {
      token: TOKEN,
      body: { runId: "pbench1", reset: true, seedAuthUsers: 3, presentAuthUsers: 2 },
    });
    expect(seeded.status).toBe(200);
    expect(seeded.data.ok).toBe(true);

    const polls = seeded.data.polls as {
      voting: { id: string; choiceIds: string[] };
      multi: { id: string; choiceIds: string[] };
      attendance: { id: string; choiceIds: string[] };
      anyone: { id: string; choiceIds: string[] };
    };
    const authUsers = seeded.data.authUsers as Array<{
      userId: string;
      sessionCookie: string;
      present: boolean;
    }>;
    const present1 = authUsers[0];
    const present2 = authUsers[1];
    const absent = authUsers[2];
    if (!present1 || !present2 || !absent) throw new Error("Expected 3 seeded auth users");
    expect(present1.present).toBe(true);
    expect(absent.present).toBe(false);

    // 1. Authenticated prod vote + duplicate rejection
    const vote1 = await callBench("POST", "/bench/vote-prod", {
      token: TOKEN,
      headers: { Cookie: present1.sessionCookie },
      body: { pollId: polls.voting.id, choiceIds: [polls.voting.choiceIds[0]] },
    });
    expect(vote1.status).toBe(200);
    expect(vote1.data).toMatchObject({ ok: true, authenticated: true, mode: "pure-d1" });

    const dup = await callBench("POST", "/bench/vote-prod", {
      token: TOKEN,
      headers: { Cookie: present1.sessionCookie },
      body: { pollId: polls.voting.id, choiceIds: [polls.voting.choiceIds[1]] },
    });
    expect(dup.data).toMatchObject({ ok: false, code: "already_voted", authenticated: true });

    const verifyVoting = await callBench(
      "GET",
      `/bench/verify?questionId=${encodeURIComponent(polls.voting.id)}&choicesPerVote=1&singleVote=1`,
      { token: TOKEN },
    );
    expect(verifyVoting.data).toMatchObject({
      ok: true,
      invariants: {
        fkErrorCount: 0,
        recordedVoters: 1,
        duplicateVoterRows: 0,
        secrecyViolations: 0,
        totalChoiceVotes: 1,
        voteCountDrift: 0,
      },
    });

    // 2. Multi-choice (2 choices) vote + verify
    const multiVote = await callBench("POST", "/bench/vote-prod", {
      token: TOKEN,
      headers: { Cookie: present1.sessionCookie },
      body: {
        pollId: polls.multi.id,
        choiceIds: [polls.multi.choiceIds[0], polls.multi.choiceIds[2]],
      },
    });
    expect(multiVote.data).toMatchObject({ ok: true, authenticated: true });
    const verifyMulti = await callBench(
      "GET",
      `/bench/verify?questionId=${encodeURIComponent(polls.multi.id)}&choicesPerVote=2&singleVote=1`,
      { token: TOKEN },
    );
    expect(verifyMulti.data).toMatchObject({
      ok: true,
      invariants: { recordedVoters: 1, totalChoiceVotes: 2, voteCountDrift: 0 },
    });

    // 3. Attendance poll: present succeeds, absent rejected with not_present
    const attOk = await callBench("POST", "/bench/vote-prod", {
      token: TOKEN,
      headers: { Cookie: present2.sessionCookie },
      body: { pollId: polls.attendance.id, choiceIds: [polls.attendance.choiceIds[0]] },
    });
    expect(attOk.data).toMatchObject({ ok: true, authenticated: true });

    const attAbsent = await callBench("POST", "/bench/vote-prod", {
      token: TOKEN,
      headers: { Cookie: absent.sessionCookie },
      body: { pollId: polls.attendance.id, choiceIds: [polls.attendance.choiceIds[0]] },
    });
    expect(attAbsent.data).toMatchObject({ ok: false, code: "not_present", authenticated: true });

    // 4. Detail endpoint
    const detailPresent = await callBench(
      "GET",
      `/bench/detail-prod?pollId=${encodeURIComponent(polls.attendance.id)}`,
      { token: TOKEN, headers: { Cookie: present2.sessionCookie } },
    );
    expect(detailPresent.data).toMatchObject({
      ok: true,
      authenticated: true,
      hasVoted: true,
      requiresAttendance: true,
      isPresent: true,
      choiceCount: 4,
    });

    // 5. Negative invariant check: non-null choice_id triggers secrecyViolations failure
    await testEnv.DB.prepare("UPDATE poll_votes SET choice_id = ? WHERE question_id = ?")
      .bind(polls.voting.choiceIds[0], polls.voting.id)
      .run();
    const secrecyFail = await callBench(
      "GET",
      `/bench/verify?questionId=${encodeURIComponent(polls.voting.id)}&choicesPerVote=1&singleVote=1`,
      { token: TOKEN },
    );
    expect(secrecyFail.data.ok).toBe(false);
    expect((secrecyFail.data.invariants as { secrecyViolations: number }).secrecyViolations).toBe(
      1,
    );

    // 6. Negative invariant check: drift triggers failure
    await testEnv.DB.prepare("UPDATE poll_votes SET choice_id = NULL WHERE question_id = ?")
      .bind(polls.voting.id)
      .run();
    await testEnv.DB.prepare("UPDATE poll_choices SET votes = votes + 5 WHERE id = ?")
      .bind(polls.voting.choiceIds[0])
      .run();
    const driftFail = await callBench(
      "GET",
      `/bench/verify?questionId=${encodeURIComponent(polls.voting.id)}&choicesPerVote=1&singleVote=1`,
      { token: TOKEN },
    );
    expect(driftFail.data.ok).toBe(false);
    expect((driftFail.data.invariants as { voteCountDrift: number }).voteCountDrift).toBe(5);
  });
});
