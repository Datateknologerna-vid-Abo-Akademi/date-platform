import { makeSignature } from "better-auth/crypto";
import { getTableName } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { z } from "zod";
import { attendanceChanges, attendanceEvents, attendancePolls } from "@/features/attendance/schema";
import { ATTENDANCE_ENTER } from "@/features/attendance/services/shared";
import {
  memberProfiles,
  membershipTypes,
  subscriptionPayments,
  subscriptions,
} from "@/features/members/schema";
import { pollChoices, pollQuestions, pollVotes } from "@/features/polls/schema";
import {
  castPollVote,
  getPollDetailForRequest,
  preloadPollVoteContext,
  resolvePreloadedPollRateLimits,
} from "@/features/polls/service";
import { authRateLimit, session, user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { constantTimeEqualHashedStrings } from "@/platform/security/encoding";

interface BenchEnv extends PlatformEnv {
  BENCH_TOKEN?: string;
}

const BENCH_MODE = "pure-d1" as const;
const MAX_AUTH_USERS_SEED = 500;

const POLL_QUESTIONS_TABLE = getTableName(pollQuestions);
const POLL_CHOICES_TABLE = getTableName(pollChoices);
const POLL_VOTES_TABLE = getTableName(pollVotes);
const ATTENDANCE_POLLS_TABLE = getTableName(attendancePolls);
const ATTENDANCE_CHANGES_TABLE = getTableName(attendanceChanges);
const ATTENDANCE_EVENTS_TABLE = getTableName(attendanceEvents);
const RATE_LIMIT_TABLE = getTableName(authRateLimit);
const USER_TABLE = getTableName(user);
const SESSION_TABLE = getTableName(session);
const MEMBER_PROFILES_TABLE = getTableName(memberProfiles);
const MEMBERSHIP_TYPES_TABLE = getTableName(membershipTypes);
const SUBSCRIPTIONS_TABLE = getTableName(subscriptions);
const SUBSCRIPTION_PAYMENTS_TABLE = getTableName(subscriptionPayments);

const PV = {
  questionId: pollVotes.questionId.name,
  userId: pollVotes.userId.name,
  choiceId: pollVotes.choiceId.name,
} as const;

const PC = {
  questionId: pollChoices.questionId.name,
  votes: pollChoices.votes.name,
} as const;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function isOverloadError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes("overload") ||
    lower.includes("too many requests") ||
    lower.includes("sqlite_busy") ||
    lower.includes("database is locked") ||
    lower.includes("timeout") ||
    lower.includes("timed out") ||
    lower.includes("rate limit") ||
    lower.includes("exceeded")
  );
}

function errorResponse(error: unknown, startedAt: number): Response {
  const serverMs = Number((performance.now() - startedAt).toFixed(2));
  const message = error instanceof Error ? error.message : String(error);
  const overloaded = isOverloadError(message);
  return jsonResponse(
    { ok: false, error: message, overloaded, serverMs, mode: BENCH_MODE },
    overloaded ? 503 : 500,
  );
}

function createBenchPlatformEnv(env: BenchEnv): PlatformEnv {
  const publicSiteUrl = env.PUBLIC_SITE_URL || "https://bench.example.invalid";
  return {
    ...env,
    ASSOCIATION_ID: env.ASSOCIATION_ID || "default",
    ENABLE_LANGUAGE_FEATURES: env.ENABLE_LANGUAGE_FEATURES || "true",
    PUBLIC_SITE_URL: publicSiteUrl,
    BETTER_AUTH_URL: env.BETTER_AUTH_URL || publicSiteUrl,
    BETTER_AUTH_SECRET:
      env.BETTER_AUTH_SECRET || "bench-ephemeral-better-auth-secret-do-not-use-in-prod",
    SIGNING_SECRET: env.SIGNING_SECRET || "bench-ephemeral-signing-secret",
  };
}

function resolveSessionCookieName(platformEnv: PlatformEnv): string {
  const baseUrl = platformEnv.BETTER_AUTH_URL || platformEnv.PUBLIC_SITE_URL;
  return baseUrl.startsWith("https://")
    ? "__Secure-better-auth.session_token"
    : "better-auth.session_token";
}

function getClientRateLimitKey(
  headers: { get(name: string): string | null },
  explicitClientKey?: string,
): string {
  const explicit = explicitClientKey?.trim();
  if (explicit) return explicit;
  const benchHeader = headers.get("x-bench-client-key")?.trim();
  if (benchHeader) return benchHeader;
  const direct = headers.get("cf-connecting-ip")?.trim();
  if (direct) return direct;
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || "unknown";
}

async function authorizeBenchRequest(request: Request, env: BenchEnv): Promise<Response | null> {
  const expectedToken = env.BENCH_TOKEN?.trim();
  if (!expectedToken) {
    return jsonResponse({ ok: false, error: "BENCH_TOKEN is not configured" }, 503);
  }
  const authHeader = request.headers.get("authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) {
    return jsonResponse({ ok: false, error: "Unauthorized" }, 401);
  }
  const candidateToken = authHeader.slice("Bearer ".length).trim();
  if (!candidateToken) {
    return jsonResponse({ ok: false, error: "Unauthorized" }, 401);
  }
  const valid = await constantTimeEqualHashedStrings(candidateToken, expectedToken);
  if (!valid) {
    return jsonResponse({ ok: false, error: "Unauthorized" }, 401);
  }
  return null;
}

interface SeedBody {
  runId?: string;
  reset?: boolean;
  seedAuthUsers?: number;
  presentAuthUsers?: number;
  showResults?: boolean;
}

interface SeededAuthUser {
  userId: string;
  email: string;
  sessionToken: string;
  sessionCookie: string;
  present: boolean;
}

async function seedSyntheticAuthUsers(
  platformEnv: PlatformEnv,
  runId: string,
  count: number,
  attendanceEventId: string,
  presentCount: number,
  now: Date,
): Promise<SeededAuthUser[]> {
  const db = createDb(platformEnv.DB);
  const membershipTypeId = `bench_mtype_${runId}`;
  const subscriptionId = `bench_sub_${runId}`;
  const expiresAt = new Date(now.getTime() + 7 * 86_400_000);
  const subPaidAt = new Date(now.getTime() - 86_400_000);
  const subExpiresAt = new Date(now.getTime() + 365 * 86_400_000);
  const checkinTime = new Date(now.getTime() - 30_000);

  await db.batch([
    db.insert(membershipTypes).values({
      id: membershipTypeId,
      name: `Bench Ordinary ${runId}`,
      permissionProfile: "ordinary",
      createdAt: now,
    }),
    db.insert(subscriptions).values({
      id: subscriptionId,
      name: `Bench Subscription ${runId}`,
      priceCents: 1500,
      doesExpire: true,
      renewalScale: "year",
      renewalPeriod: 1,
    }),
  ]);

  const secret = platformEnv.BETTER_AUTH_SECRET ?? "";
  const cookieName = resolveSessionCookieName(platformEnv);
  const seededUsers: SeededAuthUser[] = [];
  const usersPerBatch = 10;

  for (let offset = 0; offset < count; offset += usersPerBatch) {
    const chunkEnd = Math.min(count, offset + usersPerBatch);
    const batchItems: Array<BatchItem<"sqlite">> = [];
    const chunkMeta: Array<{
      userId: string;
      email: string;
      sessionToken: string;
      present: boolean;
    }> = [];

    for (let idx = offset; idx < chunkEnd; idx++) {
      const userId = `bench_puser_${runId}_${idx}`;
      const sessionId = `bench_psess_${runId}_${idx}`;
      const paymentId = `bench_ppay_${runId}_${idx}`;
      const email = `bench-poll-${runId}-${idx}@bench.invalid`;
      const username = `bench_p_${runId}_${idx}`;
      const sessionToken = `bench_ptok_${runId}_${idx}_${crypto.randomUUID().replace(/-/g, "")}`;
      const present = idx < presentCount;

      chunkMeta.push({ userId, email, sessionToken, present });

      batchItems.push(
        db.insert(user).values({
          id: userId,
          name: `Bench Voter ${idx}`,
          email,
          emailVerified: true,
          username,
          displayUsername: username,
          twoFactorEnabled: false,
          isActive: true,
          isSuperuser: false,
          createdAt: now,
          updatedAt: now,
        }),
        db.insert(session).values({
          id: sessionId,
          expiresAt,
          token: sessionToken,
          createdAt: now,
          updatedAt: now,
          ipAddress: "127.0.0.1",
          userAgent: "date-platform-poll-bench",
          userId,
        }),
        db.insert(memberProfiles).values({
          userId,
          firstName: "Bench",
          lastName: `Voter${idx}`,
          membershipTypeId,
          updatedAt: now,
        }),
        db.insert(subscriptionPayments).values({
          id: paymentId,
          userId,
          subscriptionId,
          datePaid: subPaidAt,
          dateExpires: subExpiresAt,
          amountPaidCents: 1500,
          createdAt: now,
        }),
      );

      if (present) {
        batchItems.push(
          db.insert(attendanceChanges).values({
            id: `bench_attc_${runId}_${idx}`,
            eventId: attendanceEventId,
            userId,
            changeType: ATTENDANCE_ENTER,
            timestamp: checkinTime,
          }),
        );
      }
    }

    const [firstBatchItem, ...restBatchItems] = batchItems;
    if (firstBatchItem) {
      await db.batch([firstBatchItem, ...restBatchItems]);
    }

    const signedChunk = await Promise.all(
      chunkMeta.map(async (item) => {
        const signature = await makeSignature(item.sessionToken, secret);
        const signedValue = encodeURIComponent(`${item.sessionToken}.${signature}`);
        return {
          ...item,
          sessionCookie: `${cookieName}=${signedValue}`,
        };
      }),
    );
    seededUsers.push(...signedChunk);
  }

  return seededUsers;
}

async function handleSeed(request: Request, env: BenchEnv): Promise<Response> {
  const body = (await request.json().catch(() => ({}))) as SeedBody;
  const runId = (body.runId?.trim() || crypto.randomUUID().slice(0, 8)).replace(
    /[^a-zA-Z0-9_-]/g,
    "",
  );
  const showResults = body.showResults === true;

  if (body.reset) {
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM ${POLL_VOTES_TABLE} WHERE question_id LIKE 'bench_%'`),
      env.DB.prepare(`DELETE FROM ${ATTENDANCE_POLLS_TABLE} WHERE id LIKE 'bench_%'`),
      env.DB.prepare(`DELETE FROM ${ATTENDANCE_CHANGES_TABLE} WHERE id LIKE 'bench_%'`),
      env.DB.prepare(`DELETE FROM ${ATTENDANCE_EVENTS_TABLE} WHERE id LIKE 'bench_%'`),
      env.DB.prepare(`DELETE FROM ${POLL_CHOICES_TABLE} WHERE question_id LIKE 'bench_%'`),
      env.DB.prepare(`DELETE FROM ${POLL_QUESTIONS_TABLE} WHERE id LIKE 'bench_%'`),
      env.DB.prepare(`DELETE FROM ${RATE_LIMIT_TABLE} WHERE key LIKE 'poll:anyone-vote:bench_%'`),
      env.DB.prepare(`DELETE FROM ${SUBSCRIPTION_PAYMENTS_TABLE} WHERE id LIKE 'bench_%'`),
      env.DB.prepare(`DELETE FROM ${MEMBER_PROFILES_TABLE} WHERE user_id LIKE 'bench_%'`),
      env.DB.prepare(`DELETE FROM ${SESSION_TABLE} WHERE id LIKE 'bench_%'`),
      env.DB.prepare(`DELETE FROM ${USER_TABLE} WHERE id LIKE 'bench_%'`),
      env.DB.prepare(`DELETE FROM ${SUBSCRIPTIONS_TABLE} WHERE id LIKE 'bench_%'`),
      env.DB.prepare(`DELETE FROM ${MEMBERSHIP_TYPES_TABLE} WHERE id LIKE 'bench_%'`),
    ]);
  }

  const platformEnv = createBenchPlatformEnv(env);
  const db = createDb(platformEnv.DB);
  const now = new Date();
  const publishedAt = new Date(now.getTime() - 60_000);
  const closesAt = new Date(now.getTime() + 7 * 86_400_000);

  const votingPollId = `bench_${runId}_voting`;
  const multiPollId = `bench_${runId}_multi`;
  const attendancePollId = `bench_${runId}_attendance`;
  const anyonePollId = `bench_${runId}_anyone`;
  const meetingId = `bench_${runId}_meeting`;
  const meetingSlug = `bench-meeting-${runId}`;

  const makeChoices = (questionId: string, count: number) =>
    Array.from({ length: count }, (_, idx) => ({
      id: `${questionId}_c${idx + 1}`,
      questionId,
      labelSv: `Alternativ ${idx + 1}`,
      labelEn: `Option ${idx + 1}`,
      votes: 0,
      sortOrder: idx,
    }));

  const votingChoices = makeChoices(votingPollId, 4);
  const multiChoices = makeChoices(multiPollId, 5);
  const attendanceChoices = makeChoices(attendancePollId, 4);
  const anyoneChoices = makeChoices(anyonePollId, 4);

  await db.batch([
    db.insert(pollQuestions).values([
      {
        id: votingPollId,
        questionSv: `Bench Voting Poll ${runId}`,
        questionEn: `Bench Voting Poll ${runId}`,
        restriction: "voting_members",
        allowMultiple: false,
        requiredMultipleChoices: null,
        showResults,
        ended: false,
        publishedAt,
        closesAt,
        createdAt: now,
      },
      {
        id: multiPollId,
        questionSv: `Bench Multi-Choice Poll ${runId}`,
        questionEn: `Bench Multi-Choice Poll ${runId}`,
        restriction: "voting_members",
        allowMultiple: true,
        requiredMultipleChoices: 2,
        showResults,
        ended: false,
        publishedAt,
        closesAt,
        createdAt: now,
      },
      {
        id: attendancePollId,
        questionSv: `Bench Attendance Meeting Poll ${runId}`,
        questionEn: `Bench Attendance Meeting Poll ${runId}`,
        restriction: "voting_members",
        allowMultiple: false,
        requiredMultipleChoices: null,
        showResults,
        ended: false,
        publishedAt,
        closesAt,
        createdAt: now,
      },
      {
        id: anyonePollId,
        questionSv: `Bench Anyone Poll ${runId}`,
        questionEn: `Bench Anyone Poll ${runId}`,
        restriction: "anyone",
        allowMultiple: false,
        requiredMultipleChoices: null,
        showResults: true,
        ended: false,
        publishedAt,
        closesAt,
        createdAt: now,
      },
    ]),
    db.insert(pollChoices).values(votingChoices),
    db.insert(pollChoices).values(multiChoices),
    db.insert(pollChoices).values(attendanceChoices),
    db.insert(pollChoices).values(anyoneChoices),
    db.insert(attendanceEvents).values({
      id: meetingId,
      slug: meetingSlug,
      title: `Bench Annual Meeting ${runId}`,
      description: "Synthetic benchmark meeting",
      startAt: publishedAt,
      endAt: closesAt,
      allowNonMembers: false,
      codeSecret: "JBSWY3DPEHPK3PXP",
      codeValiditySeconds: 30,
      createdAt: now,
    }),
    db.insert(attendancePolls).values({
      id: `bench_attp_${runId}`,
      questionId: attendancePollId,
      eventId: meetingId,
    }),
  ]);

  const requestedAuthCount =
    typeof body.seedAuthUsers === "number" && Number.isFinite(body.seedAuthUsers)
      ? Math.min(MAX_AUTH_USERS_SEED, Math.max(0, Math.floor(body.seedAuthUsers)))
      : 0;
  const presentAuthUsers =
    typeof body.presentAuthUsers === "number" && Number.isFinite(body.presentAuthUsers)
      ? Math.min(requestedAuthCount, Math.max(0, Math.floor(body.presentAuthUsers)))
      : requestedAuthCount;

  const authUsers =
    requestedAuthCount > 0
      ? await seedSyntheticAuthUsers(
          platformEnv,
          runId,
          requestedAuthCount,
          meetingId,
          presentAuthUsers,
          now,
        )
      : [];

  return jsonResponse({
    ok: true,
    mode: BENCH_MODE,
    runId,
    polls: {
      voting: { id: votingPollId, choiceIds: votingChoices.map((c) => c.id) },
      multi: { id: multiPollId, choiceIds: multiChoices.map((c) => c.id), requiredChoices: 2 },
      attendance: {
        id: attendancePollId,
        choiceIds: attendanceChoices.map((c) => c.id),
        meetingId,
        meetingSlug,
      },
      anyone: { id: anyonePollId, choiceIds: anyoneChoices.map((c) => c.id) },
    },
    presentAuthUsers,
    authUsers,
  });
}

const DirectVoteBodySchema = z.object({
  pollId: z.string().min(1),
  choiceIds: z.array(z.string().min(1)),
  actorId: z.string().min(1).nullable().optional(),
  clientKey: z.string().optional(),
});

async function handleVoteDirect(
  request: Request,
  env: BenchEnv,
  ctx: ExecutionContext,
): Promise<Response> {
  const startedAt = performance.now();
  try {
    const body = DirectVoteBodySchema.parse(await request.json());
    const platformEnv = createBenchPlatformEnv(env);
    const actor = body.actorId
      ? {
          id: body.actorId,
          isActive: true,
          permissionProfile: "ordinary" as const,
          hasActiveSubscription: true,
        }
      : null;
    const result = await castPollVote(platformEnv, body.pollId, body.choiceIds, actor, {
      clientKey: body.clientKey ?? null,
      waitUntil: (promise) => ctx.waitUntil(promise),
    });
    const serverMs = Number((performance.now() - startedAt).toFixed(2));
    return jsonResponse({ ...result, serverMs, mode: BENCH_MODE });
  } catch (error) {
    return errorResponse(error, startedAt);
  }
}

const ProdVoteBodySchema = z.object({
  pollId: z.string().min(1),
  choiceIds: z.array(z.string().min(1)),
  sessionCookie: z.string().optional(),
  clientKey: z.string().optional(),
});

async function handleVoteProd(
  request: Request,
  env: BenchEnv,
  ctx: ExecutionContext,
): Promise<Response> {
  const startedAt = performance.now();
  try {
    const body = ProdVoteBodySchema.parse(await request.json());
    const platformEnv = createBenchPlatformEnv(env);
    const effectiveHeaders = new Headers(request.headers);
    if (body.sessionCookie && !effectiveHeaders.has("cookie")) {
      effectiveHeaders.set("cookie", body.sessionCookie);
    }

    const clientKey = getClientRateLimitKey(effectiveHeaders, body.clientKey);

    const preloadStart = performance.now();
    const preloaded = await preloadPollVoteContext(platformEnv, effectiveHeaders, body.pollId, {
      clientKey,
    });
    const preloadMs = Number((performance.now() - preloadStart).toFixed(2));

    const { rules, alreadyRateLimited, isAuthenticated } = resolvePreloadedPollRateLimits(
      body.pollId,
      preloaded,
      clientKey,
    );

    const voteStart = performance.now();
    const result = await castPollVote(platformEnv, body.pollId, body.choiceIds, preloaded.actor, {
      clientKey,
      prefetchedContext: preloaded.prefetched,
      atomicRateLimitRules: rules,
      alreadyRateLimited,
      now: new Date(preloaded.evaluatedAtMs),
      waitUntil: (promise) => ctx.waitUntil(promise),
    });
    const voteMs = Number((performance.now() - voteStart).toFixed(2));
    const serverMs = Number((performance.now() - startedAt).toFixed(2));

    return jsonResponse({
      ...result,
      authenticated: isAuthenticated,
      rateLimitPath: rules.length > 0 ? "folded" : "none",
      timingsMs: { preloadMs, rateLimitMs: 0, voteMs },
      serverMs,
      mode: BENCH_MODE,
    });
  } catch (error) {
    return errorResponse(error, startedAt);
  }
}

async function handleDetailProd(request: Request, url: URL, env: BenchEnv): Promise<Response> {
  const startedAt = performance.now();
  try {
    const pollId = url.searchParams.get("pollId")?.trim();
    if (!pollId) {
      return jsonResponse({ ok: false, error: "pollId query param is required" }, 400);
    }
    const platformEnv = createBenchPlatformEnv(env);
    const detail = await getPollDetailForRequest(platformEnv, request.headers, pollId);
    const serverMs = Number((performance.now() - startedAt).toFixed(2));
    if (!detail) {
      return jsonResponse({ ok: false, code: "poll_not_found", serverMs, mode: BENCH_MODE });
    }
    return jsonResponse({
      ok: true,
      authenticated: detail.attendanceRequirement.isLoggedIn,
      hasVoted: detail.hasVoted,
      requiresAttendance: detail.attendanceRequirement.required,
      isPresent: detail.attendanceRequirement.isPresent,
      choiceCount: detail.choices.length,
      serverMs,
      mode: BENCH_MODE,
    });
  } catch (error) {
    return errorResponse(error, startedAt);
  }
}

async function handleVerify(url: URL, env: BenchEnv): Promise<Response> {
  const questionId = url.searchParams.get("questionId")?.trim();
  if (!questionId) {
    return jsonResponse({ ok: false, error: "questionId query param is required" }, 400);
  }
  const choicesPerVoteRaw = Number.parseInt(url.searchParams.get("choicesPerVote") ?? "1", 10);
  const choicesPerVote =
    Number.isFinite(choicesPerVoteRaw) && choicesPerVoteRaw >= 1 ? choicesPerVoteRaw : 1;
  const singleVoteParam = url.searchParams.get("singleVote");
  const singleVote = singleVoteParam !== "0" && singleVoteParam !== "false";

  const [fkResult, voterCountResult, dupVoterResult, secrecyResult, choiceVotesResult] =
    await env.DB.batch([
      env.DB.prepare("PRAGMA foreign_key_check"),
      env.DB.prepare(
        `SELECT COUNT(*) AS recorded_voters FROM ${POLL_VOTES_TABLE} WHERE ${PV.questionId} = ?`,
      ).bind(questionId),
      env.DB.prepare(
        `SELECT COUNT(*) AS dup_count FROM (
           SELECT ${PV.userId} FROM ${POLL_VOTES_TABLE}
           WHERE ${PV.questionId} = ?
           GROUP BY ${PV.userId}
           HAVING COUNT(*) > 1
         )`,
      ).bind(questionId),
      env.DB.prepare(
        `SELECT COUNT(*) AS non_null_choice_count
         FROM ${POLL_VOTES_TABLE}
         WHERE ${PV.questionId} = ? AND ${PV.choiceId} IS NOT NULL`,
      ).bind(questionId),
      env.DB.prepare(
        `SELECT COALESCE(SUM(${PC.votes}), 0) AS total_choice_votes
         FROM ${POLL_CHOICES_TABLE}
         WHERE ${PC.questionId} = ?`,
      ).bind(questionId),
    ]);

  const fkErrorCount = (fkResult?.results ?? []).length;
  const recordedVoters = Number(
    ((voterCountResult?.results?.[0] ?? {}) as { recorded_voters?: number }).recorded_voters ?? 0,
  );
  const duplicateVoterRows = Number(
    ((dupVoterResult?.results?.[0] ?? {}) as { dup_count?: number }).dup_count ?? 0,
  );
  const secrecyViolations = Number(
    ((secrecyResult?.results?.[0] ?? {}) as { non_null_choice_count?: number })
      .non_null_choice_count ?? 0,
  );
  const totalChoiceVotes = Number(
    ((choiceVotesResult?.results?.[0] ?? {}) as { total_choice_votes?: number })
      .total_choice_votes ?? 0,
  );

  const expectedChoiceVotes = singleVote ? recordedVoters * choicesPerVote : totalChoiceVotes;
  const voteCountDrift = Math.abs(totalChoiceVotes - expectedChoiceVotes);

  const failures: string[] = [];
  if (fkErrorCount > 0) failures.push(`foreign_key_check returned ${fkErrorCount} errors`);
  if (duplicateVoterRows > 0) failures.push(`duplicate voter rows: ${duplicateVoterRows}`);
  if (secrecyViolations > 0) {
    failures.push(`ballot secrecy violations (non-null choice_id): ${secrecyViolations}`);
  }
  if (voteCountDrift > 0) {
    failures.push(
      `vote count drift: totalChoiceVotes=${totalChoiceVotes} !== expected=${expectedChoiceVotes} (recordedVoters=${recordedVoters}, choicesPerVote=${choicesPerVote})`,
    );
  }

  return jsonResponse({
    ok: failures.length === 0,
    mode: BENCH_MODE,
    invariants: {
      fkErrorCount,
      recordedVoters,
      duplicateVoterRows,
      secrecyViolations,
      totalChoiceVotes,
      choicesPerVote,
      singleVote,
      voteCountDrift,
    },
    failures,
  });
}

export default {
  async fetch(request: Request, env: BenchEnv, ctx: ExecutionContext): Promise<Response> {
    const authError = await authorizeBenchRequest(request, env);
    if (authError) return authError;

    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/bench/health") {
      return jsonResponse({
        ok: true,
        mode: BENCH_MODE,
        association: env.ASSOCIATION_ID || "default",
        hasPollPreloadFastPath: true,
        rateLimitFolded: true,
      });
    }
    if (request.method === "POST" && url.pathname === "/bench/seed") {
      return handleSeed(request, env);
    }
    if (request.method === "POST" && url.pathname === "/bench/vote") {
      return handleVoteDirect(request, env, ctx);
    }
    if (request.method === "POST" && url.pathname === "/bench/vote-prod") {
      return handleVoteProd(request, env, ctx);
    }
    if (request.method === "GET" && url.pathname === "/bench/detail-prod") {
      return handleDetailProd(request, url, env);
    }
    if (request.method === "GET" && url.pathname === "/bench/verify") {
      return handleVerify(url, env);
    }
    return jsonResponse({ ok: false, error: "Not found" }, 404);
  },
};
