import { eq, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { attendanceChanges, attendancePolls } from "@/features/attendance/schema";
import { ATTENDANCE_ENTER } from "@/features/attendance/services/shared";
import type { D1RateLimitConsumeOptions } from "@/platform/auth/rate-limit";
import {
  buildPollActorBatchQuery,
  buildPollRateLimitReadQuery,
  type PollVoteActor,
  parsePollActorBatchResult,
  verifyBetterAuthSessionCookieToken,
} from "@/platform/auth/session";
import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { pollChoices, pollQuestions, pollVotes } from "../schema";
import {
  ANYONE_POLL_VOTE_LIMIT,
  ANYONE_POLL_VOTE_WINDOW_SECONDS,
  anyonePollVoteRateLimitKey,
} from "../validation";

export interface PrefetchedPollVoteContext {
  question: typeof pollQuestions.$inferSelect | null;
  choiceIds: string[];
  hasAlreadyVoted: boolean;
  requiresRoomPresence: boolean;
  isPresentInRoom: boolean;
}

export interface PreloadedPollVoteRequest {
  actor: PollVoteActor | null;
  prefetched: PrefetchedPollVoteContext;
  rateLimitBuckets: Map<string, { count: number; resetAtMs: number }>;
  evaluatedAtMs: number;
}

export interface ResolvedPollVoteRateLimits {
  rules: D1RateLimitConsumeOptions[];
  alreadyRateLimited: boolean;
  isAuthenticated: boolean;
}

/**
 * Resolves the D1 rate-limit rules for `anyone` (non-attendance-linked) polls
 * and checks whether Batch 1 already observed an active exhausted bucket so
 * already-limited callers can be rejected with zero D1 writes.
 */
export function resolvePreloadedPollRateLimits(
  questionId: string,
  preloaded: PreloadedPollVoteRequest,
  clientKey: string | null | undefined,
): ResolvedPollVoteRateLimits {
  const isAuthenticated = Boolean(preloaded.actor?.id);
  const question = preloaded.prefetched.question;
  const appliesAnyoneLimit =
    question?.restriction === "anyone" && !preloaded.prefetched.requiresRoomPresence;

  if (!appliesAnyoneLimit) {
    return { rules: [], alreadyRateLimited: false, isAuthenticated };
  }

  const primaryKey = anyonePollVoteRateLimitKey(questionId, preloaded.actor?.id ?? null, clientKey);
  const ipKey = anyonePollVoteRateLimitKey(questionId, null, clientKey);
  const keys = primaryKey === ipKey ? [primaryKey] : [primaryKey, ipKey];
  const rules: D1RateLimitConsumeOptions[] = keys.map((key) => ({
    key,
    limit: ANYONE_POLL_VOTE_LIMIT,
    windowSeconds: ANYONE_POLL_VOTE_WINDOW_SECONDS,
    now: preloaded.evaluatedAtMs,
  }));

  const alreadyRateLimited = rules.some((rule) => {
    const bucket = preloaded.rateLimitBuckets.get(rule.key);
    return (
      bucket !== undefined &&
      bucket.resetAtMs > preloaded.evaluatedAtMs &&
      bucket.count >= rule.limit
    );
  });

  return { rules, alreadyRateLimited, isAuthenticated };
}

/**
 * Preloads the authenticated poll voter actor, question, choices, existing vote,
 * optional attendance meeting requirement + live room presence, and `anyone`
 * rate-limit buckets in a single D1 `db.batch([...])` round trip after locally
 * verifying the Better Auth cookie signature via Web Crypto.
 *
 * Existing-vote and attendance-presence checks are folded directly onto the
 * single `session INNER JOIN user` row so `session` is only queried once per
 * request, and `auth_rate_limits` short-circuits on non-`anyone` polls.
 */
export async function preloadPollVoteContext(
  env: PlatformEnv,
  headers: Headers,
  questionId: string,
  options?: { now?: Date; clientKey?: string },
): Promise<PreloadedPollVoteRequest> {
  const now = options?.now ?? new Date();
  const nowMs = now.getTime();
  const association = getAssociationConfig(env);

  if (!association.features.polls) {
    return {
      actor: null,
      prefetched: {
        question: null,
        choiceIds: [],
        hasAlreadyVoted: false,
        requiresRoomPresence: false,
        isPresentInRoom: false,
      },
      rateLimitBuckets: new Map(),
      evaluatedAtMs: nowMs,
    };
  }

  const sessionToken = await verifyBetterAuthSessionCookieToken(env, headers);
  const db = createDb(env.DB);
  const attendanceEnabled = association.features.attendance;

  const questionQuery = db
    .select({
      id: pollQuestions.id,
      legacyId: pollQuestions.legacyId,
      questionSv: pollQuestions.questionSv,
      questionEn: pollQuestions.questionEn,
      questionFi: pollQuestions.questionFi,
      restriction: pollQuestions.restriction,
      allowMultiple: pollQuestions.allowMultiple,
      requiredMultipleChoices: pollQuestions.requiredMultipleChoices,
      showResults: pollQuestions.showResults,
      ended: pollQuestions.ended,
      publishedAt: pollQuestions.publishedAt,
      closesAt: pollQuestions.closesAt,
      createdAt: pollQuestions.createdAt,
      attendanceEventId: attendanceEnabled
        ? sql<string | null>`(
            SELECT ${attendancePolls.eventId}
            FROM ${attendancePolls}
            WHERE ${attendancePolls.questionId} = ${questionId}
            LIMIT 1
          )`.as("poll_att_event_id")
        : sql<string | null>`NULL`.as("poll_att_event_id"),
    })
    .from(pollQuestions)
    .where(eq(pollQuestions.id, questionId))
    .limit(1);

  const choicesQuery = db
    .select({ id: pollChoices.id })
    .from(pollChoices)
    .where(eq(pollChoices.questionId, questionId));

  const batchItems: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [questionQuery, choicesQuery];

  let actorIdx: number | null = null;
  if (sessionToken) {
    actorIdx = batchItems.length;
    batchItems.push(
      buildPollActorBatchQuery(db, sessionToken, now, {
        hasVotedExpr: (userIdCol) =>
          sql<number>`EXISTS (
            SELECT 1
            FROM ${pollVotes}
            WHERE ${pollVotes.questionId} = ${questionId}
              AND ${pollVotes.userId} = ${userIdCol}
          )`.as("poll_actor_has_voted"),
        latestAttendanceChangeExpr: attendanceEnabled
          ? (userIdCol) =>
              sql<number | null>`(
                SELECT ${attendanceChanges.changeType}
                FROM ${attendanceChanges}
                WHERE ${attendanceChanges.eventId} = (
                    SELECT ${attendancePolls.eventId}
                    FROM ${attendancePolls}
                    WHERE ${attendancePolls.questionId} = ${questionId}
                    LIMIT 1
                  )
                  AND ${attendanceChanges.userId} = ${userIdCol}
                  AND ${attendanceChanges.timestamp} <= ${nowMs}
                ORDER BY ${attendanceChanges.timestamp} DESC, ${attendanceChanges.id} DESC
                LIMIT 1
              )`.as("poll_actor_latest_att_change")
          : undefined,
      }),
    );
  }

  let rateLimitIdx: number | null = null;
  if (options?.clientKey) {
    rateLimitIdx = batchItems.length;
    const isAnyonePollCondition = sql`EXISTS (
      SELECT 1
      FROM ${pollQuestions}
      WHERE ${pollQuestions.id} = ${questionId}
        AND ${pollQuestions.restriction} = 'anyone'
    )`;
    batchItems.push(
      buildPollRateLimitReadQuery(
        db,
        questionId,
        options.clientKey,
        sessionToken,
        now,
        isAnyonePollCondition,
      ),
    );
  }

  const batchResults = await db.batch(batchItems);
  const rawQuestionRow =
    (
      batchResults[0] as Array<
        typeof pollQuestions.$inferSelect & { attendanceEventId: string | null }
      >
    )[0] ?? null;

  let question: typeof pollQuestions.$inferSelect | null = null;
  let requiresRoomPresence = false;
  if (rawQuestionRow) {
    const { attendanceEventId, ...questionFields } = rawQuestionRow;
    question = questionFields;
    requiresRoomPresence = Boolean(attendanceEventId);
  }
  const choiceRows = batchResults[1] as Array<{ id: string }>;

  let actor: PollVoteActor | null = null;
  let hasAlreadyVoted = false;
  let isPresentInRoom = false;
  if (actorIdx !== null) {
    const actorRows = batchResults[actorIdx] as Array<{
      userId: string;
      permissionProfile: string | null;
      hasActiveSubscription: number | boolean;
      hasVoted: number | boolean;
      latestAttendanceChangeType: number | null;
    }>;
    actor = parsePollActorBatchResult(actorRows);
    const firstActorRow = actorRows[0];
    if (actor && firstActorRow) {
      hasAlreadyVoted = Boolean(firstActorRow.hasVoted);
      isPresentInRoom =
        requiresRoomPresence &&
        firstActorRow.latestAttendanceChangeType !== null &&
        firstActorRow.latestAttendanceChangeType !== undefined &&
        Number(firstActorRow.latestAttendanceChangeType) === ATTENDANCE_ENTER;
    }
  }

  const rateLimitBuckets = new Map<string, { count: number; resetAtMs: number }>();
  if (rateLimitIdx !== null) {
    const rlRows = batchResults[rateLimitIdx] as Array<{
      key: string;
      count: number;
      resetAt: number;
    }>;
    for (const row of rlRows) {
      rateLimitBuckets.set(row.key, {
        count: Number(row.count),
        resetAtMs: Number(row.resetAt),
      });
    }
  }

  return {
    actor,
    prefetched: {
      question,
      choiceIds: choiceRows.map((row) => row.id),
      hasAlreadyVoted,
      requiresRoomPresence,
      isPresentInRoom,
    },
    rateLimitBuckets,
    evaluatedAtMs: nowMs,
  };
}
