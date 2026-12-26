import { hashPassword, makeSignature } from "better-auth/crypto";
import { describe, expect, it } from "vitest";
import { attendanceChanges, attendanceEvents, attendancePolls } from "@/features/attendance/schema";
import { ATTENDANCE_ENTER, ATTENDANCE_LEAVE } from "@/features/attendance/services/shared";
import {
  memberProfiles,
  membershipTypes,
  subscriptionPayments,
  subscriptions,
} from "@/features/members/schema";
import { pollChoices, pollQuestions } from "@/features/polls/schema";
import {
  castPollVote,
  getPollDetailForRequest,
  preloadPollVoteContext,
  resolvePreloadedPollRateLimits,
} from "@/features/polls/service";
import { createAuth } from "@/platform/auth";
import { readD1RateLimit } from "@/platform/auth/rate-limit";
import { account, session, user } from "@/platform/auth/schema";
import { getCurrentActor, resolveBetterAuthSessionCookieName } from "@/platform/auth/session";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { testEnv } from "./setup";

const SECRET = "poll-fast-path-better-auth-secret-32-bytes";

function makeEnv(overrides: Partial<PlatformEnv> = {}): PlatformEnv {
  return {
    ...(testEnv as unknown as PlatformEnv),
    BETTER_AUTH_SECRET: SECRET,
    BETTER_AUTH_URL: "https://date.example.org",
    PUBLIC_SITE_URL: "https://date.example.org",
    SIGNING_SECRET: "poll-fast-path-signing-secret",
    ...overrides,
  };
}

async function buildSignedCookieHeader(env: PlatformEnv, token: string): Promise<Headers> {
  const cookieName = resolveBetterAuthSessionCookieName(env);
  const sig = await makeSignature(token, SECRET);
  return new Headers({ cookie: `${cookieName}=${encodeURIComponent(`${token}.${sig}`)}` });
}

describe("Polls two-round-trip voting and single-batch detail fast path", () => {
  it("matches getCurrentActor on a real Better Auth signInEmail Set-Cookie", async () => {
    const env = makeEnv();
    const db = createDb(env.DB);
    const now = new Date();
    const runId = crypto.randomUUID().slice(0, 8);
    const email = `poll-signin-${runId}@example.org`;
    const password = "PollSignInTestPassword123!";
    const passwordHash = await hashPassword(password);
    const userId = `pfp_live_${runId}`;
    const mtypeId = `pfp_mtype_live_${runId}`;
    const subId = `pfp_sub_live_${runId}`;
    const pollId = `pfp_poll_live_${runId}`;

    await db.batch([
      db.insert(membershipTypes).values({
        id: mtypeId,
        name: `Ordinary Live ${runId}`,
        permissionProfile: "ordinary",
        createdAt: now,
      }),
      db.insert(subscriptions).values({
        id: subId,
        name: `Sub Live ${runId}`,
        priceCents: 1500,
        doesExpire: true,
        renewalScale: "year",
        renewalPeriod: 1,
      }),
      db.insert(user).values({
        id: userId,
        name: "Live Poll Member",
        email,
        emailVerified: true,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(account).values({
        id: `pfp_acc_${runId}`,
        accountId: userId,
        providerId: "credential",
        userId,
        password: passwordHash,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(memberProfiles).values({
        userId,
        firstName: "Live",
        lastName: "Member",
        membershipTypeId: mtypeId,
        updatedAt: now,
      }),
      db.insert(subscriptionPayments).values({
        id: `pfp_pay_${runId}`,
        userId,
        subscriptionId: subId,
        datePaid: new Date(now.getTime() - 60_000),
        dateExpires: new Date(now.getTime() + 86_400_000),
        createdAt: now,
      }),
      db.insert(pollQuestions).values({
        id: pollId,
        questionSv: "Live Cookie Poll?",
        restriction: "voting_members",
        allowMultiple: false,
        showResults: true,
        ended: false,
        publishedAt: new Date(now.getTime() - 60_000),
        createdAt: now,
      }),
      db.insert(pollChoices).values([
        { id: `${pollId}_c1`, questionId: pollId, labelSv: "Ja", votes: 0, sortOrder: 0 },
        { id: `${pollId}_c2`, questionId: pollId, labelSv: "Nej", votes: 0, sortOrder: 1 },
      ]),
    ]);

    const auth = createAuth(env);
    const signInResponse = await auth.api.signInEmail({
      body: { email, password },
      asResponse: true,
    });
    expect(signInResponse.ok).toBe(true);
    const rawSetCookie = signInResponse.headers.get("set-cookie");
    expect(rawSetCookie).toBeTruthy();
    const cookiePair = rawSetCookie?.split(";")[0] ?? "";
    const reqHeaders = new Headers({ cookie: cookiePair });

    const fullCurrent = await getCurrentActor(env, reqHeaders);
    const preloaded = await preloadPollVoteContext(env, reqHeaders, pollId, {
      clientKey: "127.0.0.1",
    });

    expect(fullCurrent?.actor.id).toBe(userId);
    expect(preloaded.actor).toEqual({
      id: userId,
      isActive: true,
      permissionProfile: "ordinary",
      hasActiveSubscription: true,
    });

    const voteRes = await castPollVote(env, pollId, [`${pollId}_c1`], preloaded.actor, {
      prefetchedContext: preloaded.prefetched,
      now: new Date(preloaded.evaluatedAtMs),
    });
    expect(voteRes).toEqual({ ok: true });

    const detail = await getPollDetailForRequest(env, reqHeaders, pollId);
    expect(detail?.hasVoted).toBe(true);
    expect(detail?.attendanceRequirement.isLoggedIn).toBe(true);
    expect(detail?.totalVotes).toBe(1);
    expect(detail?.recordedVoters).toBe(1);
  });

  it("enforces live session expiry, inactive users, subscription state, and membership profiles in one batch", async () => {
    const env = makeEnv();
    const db = createDb(env.DB);
    const now = new Date();
    const runId = crypto.randomUUID().slice(0, 8);

    const ordTypeId = `pfp_mt_ord_${runId}`;
    const gulisTypeId = `pfp_mt_gulis_${runId}`;
    const subId = `pfp_sub_m_${runId}`;
    const pollVoting = `pfp_p_voting_${runId}`;
    const pollOrdinary = `pfp_p_ord_${runId}`;

    const users = [
      {
        id: `pfp_u_active_${runId}`,
        token: `pfp_t_active_${runId}`,
        type: ordTypeId,
        active: true,
        sub: "active",
        expiredSession: false,
      },
      {
        id: `pfp_u_lifetime_${runId}`,
        token: `pfp_t_lifetime_${runId}`,
        type: ordTypeId,
        active: true,
        sub: "lifetime",
        expiredSession: false,
      },
      {
        id: `pfp_u_expsub_${runId}`,
        token: `pfp_t_expsub_${runId}`,
        type: ordTypeId,
        active: true,
        sub: "expired",
        expiredSession: false,
      },
      {
        id: `pfp_u_gulis_${runId}`,
        token: `pfp_t_gulis_${runId}`,
        type: gulisTypeId,
        active: true,
        sub: "active",
        expiredSession: false,
      },
      {
        id: `pfp_u_inactive_${runId}`,
        token: `pfp_t_inactive_${runId}`,
        type: ordTypeId,
        active: false,
        sub: "active",
        expiredSession: false,
      },
      {
        id: `pfp_u_expsess_${runId}`,
        token: `pfp_t_expsess_${runId}`,
        type: ordTypeId,
        active: true,
        sub: "active",
        expiredSession: true,
      },
    ] as const;

    await db.batch([
      db.insert(membershipTypes).values([
        { id: ordTypeId, name: `Ord ${runId}`, permissionProfile: "ordinary", createdAt: now },
        { id: gulisTypeId, name: `Gulis ${runId}`, permissionProfile: "freshman", createdAt: now },
      ]),
      db.insert(subscriptions).values({
        id: subId,
        name: `Sub ${runId}`,
        priceCents: 1000,
        doesExpire: true,
        renewalScale: "year",
        renewalPeriod: 1,
      }),
      db.insert(user).values(
        users.map((u) => ({
          id: u.id,
          name: u.id,
          email: `${u.id}@example.org`,
          isActive: u.active,
          createdAt: now,
          updatedAt: now,
        })),
      ),
      db.insert(memberProfiles).values(
        users.map((u) => ({
          userId: u.id,
          firstName: "Test",
          lastName: u.id,
          membershipTypeId: u.type,
          updatedAt: now,
        })),
      ),
      db.insert(session).values(
        users.map((u) => ({
          id: `s_${u.id}`,
          token: u.token,
          userId: u.id,
          expiresAt: new Date(now.getTime() + (u.expiredSession ? -10_000 : 60_000)),
          createdAt: now,
          updatedAt: now,
        })),
      ),
      db.insert(subscriptionPayments).values(
        users.map((u) => ({
          id: `p_${u.id}`,
          userId: u.id,
          subscriptionId: subId,
          datePaid: new Date(now.getTime() - 86_400_000),
          dateExpires:
            u.sub === "lifetime"
              ? null
              : u.sub === "active"
                ? new Date(now.getTime() + 86_400_000)
                : new Date(now.getTime() - 10_000),
          createdAt: now,
        })),
      ),
      db.insert(pollQuestions).values([
        {
          id: pollVoting,
          questionSv: "Voting Members Only?",
          restriction: "voting_members",
          allowMultiple: false,
          showResults: false,
          ended: false,
          publishedAt: new Date(now.getTime() - 60_000),
          createdAt: now,
        },
        {
          id: pollOrdinary,
          questionSv: "Ordinary Members Only?",
          restriction: "ordinary_members",
          allowMultiple: false,
          showResults: false,
          ended: false,
          publishedAt: new Date(now.getTime() - 60_000),
          createdAt: now,
        },
      ]),
      db.insert(pollChoices).values([
        { id: `${pollVoting}_c1`, questionId: pollVoting, labelSv: "A", votes: 0, sortOrder: 0 },
        { id: `${pollVoting}_c2`, questionId: pollVoting, labelSv: "B", votes: 0, sortOrder: 1 },
        {
          id: `${pollOrdinary}_c1`,
          questionId: pollOrdinary,
          labelSv: "A",
          votes: 0,
          sortOrder: 0,
        },
        {
          id: `${pollOrdinary}_c2`,
          questionId: pollOrdinary,
          labelSv: "B",
          votes: 0,
          sortOrder: 1,
        },
      ]),
    ]);

    const castAs = async (token: string, pollId: string) => {
      const headers = await buildSignedCookieHeader(env, token);
      const preloaded = await preloadPollVoteContext(env, headers, pollId);
      return castPollVote(env, pollId, [`${pollId}_c1`], preloaded.actor, {
        prefetchedContext: preloaded.prefetched,
        now: new Date(preloaded.evaluatedAtMs),
      });
    };

    // Active ordinary + lifetime ordinary succeed on voting_members
    expect(await castAs(users[0].token, pollVoting)).toEqual({ ok: true });
    expect(await castAs(users[1].token, pollVoting)).toEqual({ ok: true });

    // Expired subscription fails voting_members, succeeds ordinary_members
    expect(await castAs(users[2].token, pollVoting)).toEqual({
      ok: false,
      code: "not_authorized",
    });
    expect(await castAs(users[2].token, pollOrdinary)).toEqual({ ok: true });

    // Freshman (gulis) fails ordinary_members and voting_members
    expect(await castAs(users[3].token, pollVoting)).toEqual({
      ok: false,
      code: "not_authorized",
    });
    expect(await castAs(users[3].token, pollOrdinary)).toEqual({
      ok: false,
      code: "not_authorized",
    });

    // Inactive user & expired session resolve to null actor -> not_authorized
    expect(await castAs(users[4].token, pollVoting)).toEqual({
      ok: false,
      code: "not_authorized",
    });
    expect(await castAs(users[5].token, pollVoting)).toEqual({
      ok: false,
      code: "not_authorized",
    });
  });

  it("enforces single-batch attendance room presence, tie-breaking, future-timestamp exclusion, and already_voted precedence", async () => {
    const env = makeEnv();
    const db = createDb(env.DB);
    const now = new Date();
    const runId = crypto.randomUUID().slice(0, 8);
    const meetingId = `pfp_meet_${runId}`;
    const pollId = `pfp_att_poll_${runId}`;
    const mtypeId = `pfp_att_mt_${runId}`;
    const uPresent = `pfp_att_u1_${runId}`;
    const uLeft = `pfp_att_u2_${runId}`;
    const uFuture = `pfp_att_u3_${runId}`;
    const tokPresent = `pfp_att_t1_${runId}`;
    const tokLeft = `pfp_att_t2_${runId}`;
    const tokFuture = `pfp_att_t3_${runId}`;
    const tieTs = new Date(now.getTime() - 10_000);

    await db.batch([
      db.insert(membershipTypes).values({
        id: mtypeId,
        name: `Att Ord ${runId}`,
        permissionProfile: "ordinary",
        createdAt: now,
      }),
      db.insert(user).values([
        {
          id: uPresent,
          name: "Present",
          email: `${uPresent}@example.org`,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: uLeft,
          name: "Left",
          email: `${uLeft}@example.org`,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: uFuture,
          name: "Future",
          email: `${uFuture}@example.org`,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
      ]),
      db.insert(memberProfiles).values([
        {
          userId: uPresent,
          firstName: "P",
          lastName: "1",
          membershipTypeId: mtypeId,
          updatedAt: now,
        },
        { userId: uLeft, firstName: "L", lastName: "2", membershipTypeId: mtypeId, updatedAt: now },
        {
          userId: uFuture,
          firstName: "F",
          lastName: "3",
          membershipTypeId: mtypeId,
          updatedAt: now,
        },
      ]),
      db.insert(session).values([
        {
          id: `s_${uPresent}`,
          token: tokPresent,
          userId: uPresent,
          expiresAt: new Date(now.getTime() + 60_000),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: `s_${uLeft}`,
          token: tokLeft,
          userId: uLeft,
          expiresAt: new Date(now.getTime() + 60_000),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: `s_${uFuture}`,
          token: tokFuture,
          userId: uFuture,
          expiresAt: new Date(now.getTime() + 60_000),
          createdAt: now,
          updatedAt: now,
        },
      ]),
      db.insert(attendanceEvents).values({
        id: meetingId,
        slug: `meeting-${runId}`,
        title: "Annual Meeting",
        description: "",
        startAt: new Date(now.getTime() - 3600_000),
        endAt: new Date(now.getTime() + 3600_000),
        allowNonMembers: false,
        codeSecret: "JBSWY3DPEHPK3PXP",
        codeValiditySeconds: 30,
        createdAt: now,
      }),
      db.insert(pollQuestions).values({
        id: pollId,
        legacyId: Number.parseInt(runId.replace(/\D/g, "").slice(0, 6) || "9001", 10) + 100_000,
        questionSv: "Meeting Poll?",
        restriction: "anyone",
        allowMultiple: false,
        showResults: false,
        ended: false,
        publishedAt: new Date(now.getTime() - 60_000),
        createdAt: now,
      }),
      db.insert(pollChoices).values([
        { id: `${pollId}_c1`, questionId: pollId, labelSv: "Ja", votes: 0, sortOrder: 0 },
        { id: `${pollId}_c2`, questionId: pollId, labelSv: "Nej", votes: 0, sortOrder: 1 },
      ]),
      db.insert(attendancePolls).values({
        id: `pfp_ap_${runId}`,
        questionId: pollId,
        eventId: meetingId,
      }),
      db.insert(attendanceChanges).values([
        // Tie-breaker test: same timestamp, higher id (`z_enter`) wins over `a_leave`
        {
          id: `a_leave_${runId}`,
          eventId: meetingId,
          userId: uPresent,
          changeType: ATTENDANCE_LEAVE,
          timestamp: tieTs,
        },
        {
          id: `z_enter_${runId}`,
          eventId: meetingId,
          userId: uPresent,
          changeType: ATTENDANCE_ENTER,
          timestamp: tieTs,
        },
        // Left the room after entering
        {
          id: `l1_${runId}`,
          eventId: meetingId,
          userId: uLeft,
          changeType: ATTENDANCE_ENTER,
          timestamp: new Date(now.getTime() - 20_000),
        },
        {
          id: `l2_${runId}`,
          eventId: meetingId,
          userId: uLeft,
          changeType: ATTENDANCE_LEAVE,
          timestamp: new Date(now.getTime() - 5_000),
        },
        // Future-dated ENTER must be ignored
        {
          id: `f1_${runId}`,
          eventId: meetingId,
          userId: uFuture,
          changeType: ATTENDANCE_ENTER,
          timestamp: new Date(now.getTime() + 60_000),
        },
      ]),
    ]);

    // Anonymous fails with not_authorized even when restriction is "anyone" on an attendance-linked poll
    const anonPreload = await preloadPollVoteContext(env, new Headers(), pollId);
    expect(anonPreload.prefetched.requiresRoomPresence).toBe(true);
    expect(
      await castPollVote(env, pollId, [`${pollId}_c1`], anonPreload.actor, {
        prefetchedContext: anonPreload.prefetched,
        now: new Date(anonPreload.evaluatedAtMs),
      }),
    ).toEqual({ ok: false, code: "not_authorized" });

    // User who left and user with future-dated ENTER fail with not_present
    const leftHeaders = await buildSignedCookieHeader(env, tokLeft);
    const leftPreload = await preloadPollVoteContext(env, leftHeaders, pollId);
    expect(leftPreload.prefetched.isPresentInRoom).toBe(false);
    expect(
      await castPollVote(env, pollId, [`${pollId}_c1`], leftPreload.actor, {
        prefetchedContext: leftPreload.prefetched,
        now: new Date(leftPreload.evaluatedAtMs),
      }),
    ).toEqual({ ok: false, code: "not_present" });

    const futureHeaders = await buildSignedCookieHeader(env, tokFuture);
    const futurePreload = await preloadPollVoteContext(env, futureHeaders, pollId);
    expect(futurePreload.prefetched.isPresentInRoom).toBe(false);
    expect(
      await castPollVote(env, pollId, [`${pollId}_c1`], futurePreload.actor, {
        prefetchedContext: futurePreload.prefetched,
        now: new Date(futurePreload.evaluatedAtMs),
      }),
    ).toEqual({ ok: false, code: "not_present" });

    // Present user votes successfully, and detail reflects presence & legacyId lookup in 1 batch
    const presentHeaders = await buildSignedCookieHeader(env, tokPresent);
    const presentDetailBefore = await getPollDetailForRequest(env, presentHeaders, pollId);
    expect(presentDetailBefore?.attendanceRequirement).toMatchObject({
      required: true,
      eventSlug: `meeting-${runId}`,
      isPresent: true,
      isLoggedIn: true,
    });
    expect(presentDetailBefore?.hasVoted).toBe(false);

    const presentPreload = await preloadPollVoteContext(env, presentHeaders, pollId);
    expect(presentPreload.prefetched.isPresentInRoom).toBe(true);
    expect(
      await castPollVote(env, pollId, [`${pollId}_c1`], presentPreload.actor, {
        prefetchedContext: presentPreload.prefetched,
        now: new Date(presentPreload.evaluatedAtMs),
      }),
    ).toEqual({ ok: true });

    // After voting and leaving the room, already_voted MUST take precedence over not_present
    await db.insert(attendanceChanges).values({
      id: `zz_leave_after_${runId}`,
      eventId: meetingId,
      userId: uPresent,
      changeType: ATTENDANCE_LEAVE,
      timestamp: new Date(Date.now() - 1),
    });
    const afterLeavePreload = await preloadPollVoteContext(env, presentHeaders, pollId);
    expect(afterLeavePreload.prefetched.hasAlreadyVoted).toBe(true);
    expect(afterLeavePreload.prefetched.isPresentInRoom).toBe(false);
    expect(
      await castPollVote(env, pollId, [`${pollId}_c2`], afterLeavePreload.actor, {
        prefetchedContext: afterLeavePreload.prefetched,
        now: new Date(afterLeavePreload.evaluatedAtMs),
      }),
    ).toEqual({ ok: false, code: "already_voted" });
  });

  it("handles concurrent multi-choice duplicate-vote races with atomic single-UPDATE increments and ballot secrecy", async () => {
    const env = makeEnv();
    const db = createDb(env.DB);
    const now = new Date();
    const runId = crypto.randomUUID().slice(0, 8);
    const pollId = `pfp_multi_${runId}`;
    const userId = `pfp_multi_u_${runId}`;
    const token = `pfp_multi_t_${runId}`;

    await db.batch([
      db.insert(user).values({
        id: userId,
        name: "Racer",
        email: `${userId}@example.org`,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(session).values({
        id: `s_${userId}`,
        token,
        userId,
        expiresAt: new Date(now.getTime() + 60_000),
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(pollQuestions).values({
        id: pollId,
        questionSv: "Pick 2",
        restriction: "members",
        allowMultiple: true,
        requiredMultipleChoices: 2,
        showResults: true,
        ended: false,
        publishedAt: new Date(now.getTime() - 60_000),
        createdAt: now,
      }),
      db.insert(pollChoices).values([
        { id: `${pollId}_c1`, questionId: pollId, labelSv: "C1", votes: 0, sortOrder: 0 },
        { id: `${pollId}_c2`, questionId: pollId, labelSv: "C2", votes: 0, sortOrder: 1 },
        { id: `${pollId}_c3`, questionId: pollId, labelSv: "C3", votes: 0, sortOrder: 2 },
      ]),
    ]);

    const headers = await buildSignedCookieHeader(env, token);
    const results = await Promise.all(
      Array.from({ length: 10 }, async () => {
        const preloaded = await preloadPollVoteContext(env, headers, pollId);
        return castPollVote(env, pollId, [`${pollId}_c1`, `${pollId}_c3`], preloaded.actor, {
          prefetchedContext: preloaded.prefetched,
          now: new Date(preloaded.evaluatedAtMs),
        });
      }),
    );

    const accepted = results.filter((r) => r.ok);
    const rejected = results.filter((r) => !r.ok);
    expect(accepted).toHaveLength(1);
    expect(rejected).toHaveLength(9);
    expect(rejected.every((r) => !r.ok && r.code === "already_voted")).toBe(true);

    const voteRows = await env.DB.prepare(
      "SELECT id, choice_id FROM poll_votes WHERE question_id = ?",
    )
      .bind(pollId)
      .all<{ id: string; choice_id: string | null }>();
    expect(voteRows.results).toHaveLength(1);
    expect(voteRows.results[0]?.choice_id).toBeNull();

    const choiceRows = await env.DB.prepare(
      "SELECT id, votes FROM poll_choices WHERE question_id = ? ORDER BY sort_order ASC",
    )
      .bind(pollId)
      .all<{ id: string; votes: number }>();
    expect(choiceRows.results).toEqual([
      { id: `${pollId}_c1`, votes: 1 },
      { id: `${pollId}_c2`, votes: 0 },
      { id: `${pollId}_c3`, votes: 1 },
    ]);
  });

  it("folds anyone-poll D1 rate limits into Batch 2 and pre-rejects exhausted callers in Batch 1 with zero D1 writes", async () => {
    const env = makeEnv();
    const db = createDb(env.DB);
    const now = new Date();
    const runId = crypto.randomUUID().slice(0, 8);
    const pollId = `pfp_anyone_${runId}`;
    const clientIp = `203.0.113.${Math.floor(Math.random() * 200) + 1}`;

    await db.batch([
      db.insert(pollQuestions).values({
        id: pollId,
        questionSv: "Open Anyone Poll",
        restriction: "anyone",
        allowMultiple: false,
        showResults: true,
        ended: false,
        publishedAt: new Date(now.getTime() - 60_000),
        createdAt: now,
      }),
      db.insert(pollChoices).values([
        { id: `${pollId}_c1`, questionId: pollId, labelSv: "Yes", votes: 0, sortOrder: 0 },
        { id: `${pollId}_c2`, questionId: pollId, labelSv: "No", votes: 0, sortOrder: 1 },
      ]),
    ]);

    // Concurrent burst of 15 votes from the same IP: exact 10 accepted, 5 rate_limited
    const burst = await Promise.all(
      Array.from({ length: 15 }, async () => {
        const preloaded = await preloadPollVoteContext(env, new Headers(), pollId, {
          clientKey: clientIp,
        });
        const { rules, alreadyRateLimited } = resolvePreloadedPollRateLimits(
          pollId,
          preloaded,
          clientIp,
        );
        return castPollVote(env, pollId, [`${pollId}_c1`], preloaded.actor, {
          clientKey: clientIp,
          prefetchedContext: preloaded.prefetched,
          atomicRateLimitRules: rules,
          alreadyRateLimited,
          now: new Date(preloaded.evaluatedAtMs),
        });
      }),
    );

    expect(burst.filter((r) => r.ok)).toHaveLength(10);
    expect(burst.filter((r) => !r.ok && r.code === "rate_limited")).toHaveLength(5);

    const bucketKey = `poll:anyone-vote:${pollId}:ip:${clientIp}`;
    const bucketBefore = await readD1RateLimit(env, bucketKey);
    expect(bucketBefore).not.toBeNull();
    const countBefore = bucketBefore?.count ?? 0;

    // Subsequent attempt must be pre-rejected in Batch 1 with zero D1 writes (counter unchanged)
    const preloadedBlocked = await preloadPollVoteContext(env, new Headers(), pollId, {
      clientKey: clientIp,
    });
    const resolvedBlocked = resolvePreloadedPollRateLimits(pollId, preloadedBlocked, clientIp);
    expect(resolvedBlocked.alreadyRateLimited).toBe(true);

    const blockedRes = await castPollVote(env, pollId, [`${pollId}_c1`], preloadedBlocked.actor, {
      clientKey: clientIp,
      prefetchedContext: preloadedBlocked.prefetched,
      atomicRateLimitRules: resolvedBlocked.rules,
      alreadyRateLimited: resolvedBlocked.alreadyRateLimited,
      now: new Date(preloadedBlocked.evaluatedAtMs),
    });
    expect(blockedRes).toEqual({ ok: false, code: "rate_limited" });

    const bucketAfter = await readD1RateLimit(env, bucketKey);
    expect(bucketAfter?.count).toBe(countBefore);

    // Total votes persisted must equal exact 10
    const choiceRow = await env.DB.prepare("SELECT votes FROM poll_choices WHERE id = ?")
      .bind(`${pollId}_c1`)
      .first<{ votes: number }>();
    expect(choiceRow?.votes).toBe(10);
  });
});
