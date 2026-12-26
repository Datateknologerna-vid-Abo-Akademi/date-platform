import { and, eq, getTableName, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { attendanceChanges, attendanceEvents, attendancePolls } from "@/features/attendance/schema";
import { ATTENDANCE_ENTER } from "@/features/attendance/services/shared";
import {
  buildD1RateLimitUpsertStatement,
  type D1RateLimitConsumeOptions,
  parseD1RateLimitRow,
} from "@/platform/auth/rate-limit";
import { authRateLimit } from "@/platform/auth/schema";
import type { PollVoteActor } from "@/platform/auth/session";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import type { AuthActor } from "@/platform/permissions";
import { pollChoices, pollQuestions, pollVotes } from "../schema";
import {
  ANYONE_POLL_VOTE_LIMIT,
  ANYONE_POLL_VOTE_WINDOW_SECONDS,
  anyonePollVoteRateLimitKey,
  validatePollVote,
} from "../validation";
import { purgePollPublicCache } from "./shared";
import type { PrefetchedPollVoteContext } from "./voting-preload";

const POLL_QUESTIONS_TABLE = getTableName(pollQuestions);
const POLL_CHOICES_TABLE = getTableName(pollChoices);
const POLL_VOTES_TABLE = getTableName(pollVotes);
const RATE_LIMIT_TABLE = getTableName(authRateLimit);

const PQ = {
  id: pollQuestions.id.name,
  ended: pollQuestions.ended.name,
  publishedAt: pollQuestions.publishedAt.name,
  closesAt: pollQuestions.closesAt.name,
  restriction: pollQuestions.restriction.name,
} as const;

const PC = {
  id: pollChoices.id.name,
  questionId: pollChoices.questionId.name,
  votes: pollChoices.votes.name,
} as const;

const PV = {
  id: pollVotes.id.name,
  questionId: pollVotes.questionId.name,
  choiceId: pollVotes.choiceId.name,
  userId: pollVotes.userId.name,
  createdAt: pollVotes.createdAt.name,
} as const;

const RL = {
  key: authRateLimit.key.name,
  count: authRateLimit.count.name,
} as const;

export type PollVoteCallerActor = AuthActor | PollVoteActor;

/**
 * Casts a validated vote using an atomic D1 batch:
 * - Batch 1 (preloaded via `preloadPollVoteContext` or fetched here in a single
 *   `db.batch`) resolves question, choices, existing vote, and meeting presence.
 * - Batch 2 atomically inserts the secret-ballot `poll_votes` guard row (with
 *   `choice_id = NULL` for single-vote polls) or folds `anyone` D1 rate-limit
 *   upserts, and increments all selected `poll_choices` in a single conditional
 *   `UPDATE`.
 * - Post-commit cache purge runs via `waitUntil` (only when `showResults` is true)
 *   targeting the per-poll cache tag so `/polls` stays cached during voting bursts.
 */
export async function castPollVote(
  env: PlatformEnv,
  questionId: string,
  selectedChoiceIds: string[],
  actor: PollVoteCallerActor | null,
  options?: {
    requiresRoomPresence?: boolean;
    isPresentInRoom?: boolean;
    clientKey?: string | null;
    clientIp?: string | null;
    prefetchedContext?: PrefetchedPollVoteContext;
    atomicRateLimitRules?: readonly D1RateLimitConsumeOptions[];
    alreadyRateLimited?: boolean;
    now?: Date;
    waitUntil?: ((promise: Promise<unknown>) => void) | null;
  },
) {
  const association = getAssociationConfig(env);
  if (!association.features.polls) {
    return { ok: false as const, code: "poll_not_found" as const };
  }

  const now = options?.now ?? new Date();
  const nowMs = now.getTime();

  let question: typeof pollQuestions.$inferSelect | null;
  let validChoiceIds: Set<string>;
  let hasAlreadyVoted: boolean;
  let requiresRoomPresence = options?.requiresRoomPresence;
  let isPresentInRoom = options?.isPresentInRoom;

  if (options?.prefetchedContext !== undefined) {
    question = options.prefetchedContext.question;
    validChoiceIds = new Set(options.prefetchedContext.choiceIds);
    hasAlreadyVoted = options.prefetchedContext.hasAlreadyVoted;
    if (requiresRoomPresence === undefined) {
      requiresRoomPresence = options.prefetchedContext.requiresRoomPresence;
    }
    if (isPresentInRoom === undefined) {
      isPresentInRoom = options.prefetchedContext.isPresentInRoom;
    }
  } else {
    const db = createDb(env.DB);
    const questionQuery = db
      .select()
      .from(pollQuestions)
      .where(eq(pollQuestions.id, questionId))
      .limit(1);
    const choicesQuery = db
      .select({ id: pollChoices.id })
      .from(pollChoices)
      .where(eq(pollChoices.questionId, questionId));

    const batchItems: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
      questionQuery,
      choicesQuery,
    ];

    let existingVoteIdx: number | null = null;
    if (actor) {
      existingVoteIdx = batchItems.length;
      batchItems.push(
        db
          .select({ id: pollVotes.id })
          .from(pollVotes)
          .where(and(eq(pollVotes.questionId, questionId), eq(pollVotes.userId, actor.id)))
          .limit(1),
      );
    }

    let attendanceIdx: number | null = null;
    if (requiresRoomPresence === undefined && association.features.attendance) {
      attendanceIdx = batchItems.length;
      batchItems.push(
        db
          .select({
            eventId: sql<string>`${attendanceEvents.id}`.as("poll_att_event_id"),
            latestChangeType: actor
              ? sql<number | null>`(
                  SELECT ${attendanceChanges.changeType}
                  FROM ${attendanceChanges}
                  WHERE ${attendanceChanges.eventId} = ${attendanceEvents.id}
                    AND ${attendanceChanges.userId} = ${actor.id}
                    AND ${attendanceChanges.timestamp} <= ${nowMs}
                  ORDER BY ${attendanceChanges.timestamp} DESC, ${attendanceChanges.id} DESC
                  LIMIT 1
                )`.as("poll_att_latest_change_type")
              : sql<number | null>`NULL`.as("poll_att_latest_change_type"),
          })
          .from(attendancePolls)
          .innerJoin(attendanceEvents, eq(attendanceEvents.id, attendancePolls.eventId))
          .where(eq(attendancePolls.questionId, questionId))
          .limit(1),
      );
    }

    const batchResults = await db.batch(batchItems);
    question = (batchResults[0] as Array<typeof pollQuestions.$inferSelect>)[0] ?? null;
    validChoiceIds = new Set((batchResults[1] as Array<{ id: string }>).map((row) => row.id));
    hasAlreadyVoted =
      existingVoteIdx !== null &&
      (batchResults[existingVoteIdx] as Array<{ id: string }>).length > 0;

    if (attendanceIdx !== null) {
      const attRow = (
        batchResults[attendanceIdx] as Array<{
          eventId: string;
          latestChangeType: number | null;
        }>
      )[0];
      if (attRow?.eventId) {
        requiresRoomPresence = true;
        if (isPresentInRoom === undefined) {
          isPresentInRoom =
            actor !== null &&
            attRow.latestChangeType !== null &&
            attRow.latestChangeType !== undefined &&
            Number(attRow.latestChangeType) === ATTENDANCE_ENTER;
        }
      }
    }
  }

  if (!question?.publishedAt || question.publishedAt.getTime() > nowMs) {
    return { ok: false as const, code: "poll_not_found" as const };
  }

  const validation = validatePollVote({
    question,
    validChoiceIds,
    selectedChoiceIds,
    actor,
    hasAlreadyVoted,
    requiresRoomPresence,
    isPresentInRoom,
    now,
  });

  if (!validation.ok) {
    return validation;
  }

  const requiresSingleVote = question.restriction !== "anyone" || Boolean(requiresRoomPresence);
  const isAnyoneRateLimited = question.restriction === "anyone" && !requiresSingleVote;

  if (isAnyoneRateLimited && options?.alreadyRateLimited) {
    return { ok: false as const, code: "rate_limited" as const };
  }

  let effectiveRateLimitRules: readonly D1RateLimitConsumeOptions[] = [];
  if (isAnyoneRateLimited) {
    if (options?.atomicRateLimitRules && options.atomicRateLimitRules.length > 0) {
      effectiveRateLimitRules = options.atomicRateLimitRules;
    } else {
      const clientIdentifier = options?.clientKey ?? options?.clientIp;
      const primaryKey = anyonePollVoteRateLimitKey(
        question.id,
        actor?.id ?? null,
        clientIdentifier,
      );
      const ipKey = anyonePollVoteRateLimitKey(question.id, null, clientIdentifier);
      const keysToConsume = primaryKey === ipKey ? [primaryKey] : [primaryKey, ipKey];
      effectiveRateLimitRules = keysToConsume.map((key) => ({
        key,
        limit: ANYONE_POLL_VOTE_LIMIT,
        windowSeconds: ANYONE_POLL_VOTE_WINDOW_SECONDS,
        now: nowMs,
      }));
    }
  }

  const choiceCount = validation.normalizedChoiceIds.length;
  const choicePlaceholders = validation.normalizedChoiceIds.map(() => "?").join(", ");
  const openPollGuard = `EXISTS (
    SELECT 1 FROM ${POLL_QUESTIONS_TABLE}
    WHERE ${PQ.id} = ?
      AND ${PQ.ended} = 0
      AND ${PQ.publishedAt} IS NOT NULL
      AND ${PQ.publishedAt} <= ?
      AND (${PQ.closesAt} IS NULL OR ${PQ.closesAt} > ?)
      AND ${PQ.restriction} = ?
  )`;
  const validChoicesGuard = `(
    SELECT COUNT(*) FROM ${POLL_CHOICES_TABLE}
    WHERE ${PC.questionId} = ? AND ${PC.id} IN (${choicePlaceholders})
  ) = ?`;

  if (requiresSingleVote && actor) {
    // Ballot secrecy: store choice_id as NULL so a member's identity is never linked
    // to a specific option while still enforcing one-vote-per-member via poll_votes.
    const insertVoteStmt = env.DB.prepare(
      `INSERT INTO ${POLL_VOTES_TABLE} (${PV.id}, ${PV.questionId}, ${PV.choiceId}, ${PV.userId}, ${PV.createdAt})
       SELECT ?, ?, NULL, ?, ?
       WHERE ${openPollGuard}
         AND ${validChoicesGuard}`,
    ).bind(
      crypto.randomUUID(),
      question.id,
      actor.id,
      nowMs,
      question.id,
      nowMs,
      nowMs,
      question.restriction,
      question.id,
      ...validation.normalizedChoiceIds,
      choiceCount,
    );

    const updateChoicesStmt = env.DB.prepare(
      `UPDATE ${POLL_CHOICES_TABLE}
       SET ${PC.votes} = ${PC.votes} + 1
       WHERE ${PC.questionId} = ?
         AND ${PC.id} IN (${choicePlaceholders})
         AND ${openPollGuard}
         AND ${validChoicesGuard}`,
    ).bind(
      question.id,
      ...validation.normalizedChoiceIds,
      question.id,
      nowMs,
      nowMs,
      question.restriction,
      question.id,
      ...validation.normalizedChoiceIds,
      choiceCount,
    );

    try {
      const [insertResult, updateResult] = await env.DB.batch([insertVoteStmt, updateChoicesStmt]);
      if (
        (insertResult?.meta.changes ?? 0) === 0 ||
        (updateResult?.meta.changes ?? 0) !== choiceCount
      ) {
        return { ok: false as const, code: "poll_closed" as const };
      }
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        return { ok: false as const, code: "already_voted" as const };
      }
      throw error;
    }
  } else if (choiceCount > 0) {
    const preparedRateLimits = effectiveRateLimitRules.map((rule) =>
      buildD1RateLimitUpsertStatement(env, rule, nowMs),
    );
    const rateLimitPredicate =
      preparedRateLimits.length > 0
        ? preparedRateLimits
            .map(() => `(SELECT ${RL.count} FROM ${RATE_LIMIT_TABLE} WHERE ${RL.key} = ?) <= ?`)
            .join(" AND ")
        : "1 = 1";
    const rateLimitBindings: Array<string | number> = [];
    for (const item of preparedRateLimits) {
      rateLimitBindings.push(item.rule.key, item.rule.limit);
    }

    const updateChoicesStmt = env.DB.prepare(
      `UPDATE ${POLL_CHOICES_TABLE}
       SET ${PC.votes} = ${PC.votes} + 1
       WHERE ${PC.questionId} = ?
         AND ${PC.id} IN (${choicePlaceholders})
         AND ${openPollGuard}
         AND ${validChoicesGuard}
         AND (${rateLimitPredicate})`,
    ).bind(
      question.id,
      ...validation.normalizedChoiceIds,
      question.id,
      nowMs,
      nowMs,
      question.restriction,
      question.id,
      ...validation.normalizedChoiceIds,
      choiceCount,
      ...rateLimitBindings,
    );

    const statements: D1PreparedStatement[] = [
      ...preparedRateLimits.map((item) => item.stmt),
      updateChoicesStmt,
    ];
    const results = await env.DB.batch(statements);
    const rlOffset = preparedRateLimits.length;

    if (rlOffset > 0) {
      const rateLimited = preparedRateLimits.some((item, idx) => {
        const row = (results[idx]?.results?.[0] ?? null) as {
          count: number;
          reset_at: number;
        } | null;
        return !parseD1RateLimitRow(row, item.rule, item.currentMs, item.resetAt).allowed;
      });
      if (rateLimited) {
        return { ok: false as const, code: "rate_limited" as const };
      }
    }

    const updateResult = results[rlOffset];
    if ((updateResult?.meta.changes ?? 0) !== choiceCount) {
      return { ok: false as const, code: "poll_closed" as const };
    }
  }

  // Post-commit cache purge: anonymous cached poll pages hide all vote totals
  // when `showResults` is false, so only purge when live results are public.
  // Purge per-poll tags only (`includeList = false`) so `/polls` stays cached
  // during bursts, and run off the critical response path via `waitUntil`.
  if (question.showResults) {
    const purgeTargets = [question.id, question.legacyId];
    const purgeWork = async () => {
      try {
        await purgePollPublicCache(purgeTargets, false);
      } catch (purgeError) {
        console.warn(
          JSON.stringify({
            level: "warn",
            event: "polls.post_commit_cache_purge_failed",
            questionId: question.id,
            error: purgeError instanceof Error ? purgeError.message : String(purgeError),
          }),
        );
      }
    };
    if (options?.waitUntil) {
      options.waitUntil(purgeWork());
    } else {
      await purgeWork();
    }
  }

  return { ok: true as const };
}
