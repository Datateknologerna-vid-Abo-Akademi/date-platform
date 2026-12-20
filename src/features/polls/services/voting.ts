import { and, eq } from "drizzle-orm";
import { isMemberPresentAtMeeting } from "@/features/attendance/service";
import { consumeD1RateLimit } from "@/platform/auth/rate-limit";
import { PUBLIC_CACHE_TAGS, purgePublicCache } from "@/platform/cache";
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
import { getPollAttendanceRequirement } from "./shared";

/**
 * Casts a validated vote using an atomic D1 batch: inserts the member's `poll_votes`
 * uniqueness guard row (when authenticated) and increments each selected choice counter
 * scoped to `(question_id, id)`.
 */
export async function castPollVote(
  env: PlatformEnv,
  questionId: string,
  selectedChoiceIds: string[],
  actor: AuthActor | null,
  options?: {
    requiresRoomPresence?: boolean;
    isPresentInRoom?: boolean;
    clientKey?: string | null;
    clientIp?: string | null;
  },
) {
  if (!getAssociationConfig(env).features.polls) {
    return { ok: false as const, code: "poll_not_found" as const };
  }
  const db = createDb(env.DB);
  const question = await db.query.pollQuestions.findFirst({
    where: eq(pollQuestions.id, questionId),
  });
  if (!question?.publishedAt || question.publishedAt.getTime() > Date.now()) {
    return { ok: false as const, code: "poll_not_found" as const };
  }

  const [choices, existingVote] = await Promise.all([
    db
      .select({ id: pollChoices.id })
      .from(pollChoices)
      .where(eq(pollChoices.questionId, question.id)),
    actor
      ? db
          .select({ id: pollVotes.id })
          .from(pollVotes)
          .where(and(eq(pollVotes.questionId, question.id), eq(pollVotes.userId, actor.id)))
          .limit(1)
      : Promise.resolve([]),
  ]);

  let requiresRoomPresence = options?.requiresRoomPresence;
  let isPresentInRoom = options?.isPresentInRoom;

  if (requiresRoomPresence === undefined) {
    const req = await getPollAttendanceRequirement(env, question.id);
    if (req.required && req.eventId) {
      requiresRoomPresence = true;
      isPresentInRoom = actor ? await isMemberPresentAtMeeting(env, req.eventId, actor.id) : false;
    }
  }

  const now = new Date();
  const validation = validatePollVote({
    question,
    validChoiceIds: new Set(choices.map((c) => c.id)),
    selectedChoiceIds,
    actor,
    hasAlreadyVoted: existingVote.length > 0,
    requiresRoomPresence,
    isPresentInRoom,
    now,
  });

  if (!validation.ok) {
    return validation;
  }

  const requiresSingleVote = question.restriction !== "anyone" || Boolean(requiresRoomPresence);

  if (question.restriction === "anyone" && !requiresSingleVote) {
    const clientIdentifier = options?.clientKey ?? options?.clientIp;
    const primaryKey = anyonePollVoteRateLimitKey(question.id, actor?.id ?? null, clientIdentifier);
    const ipKey = anyonePollVoteRateLimitKey(question.id, null, clientIdentifier);
    const keysToConsume = primaryKey === ipKey ? [primaryKey] : [primaryKey, ipKey];
    const results = await Promise.all(
      keysToConsume.map((key) =>
        consumeD1RateLimit(env, {
          key,
          limit: ANYONE_POLL_VOTE_LIMIT,
          windowSeconds: ANYONE_POLL_VOTE_WINDOW_SECONDS,
        }),
      ),
    );
    if (results.some((result) => !result.allowed)) {
      return { ok: false as const, code: "rate_limited" as const };
    }
  }

  const nowMs = now.getTime();
  const openPollGuard = `EXISTS (
    SELECT 1 FROM poll_questions
    WHERE id = ?
      AND ended = 0
      AND published_at IS NOT NULL
      AND published_at <= ?
      AND (closes_at IS NULL OR closes_at > ?)
      AND restriction = ?
  )`;

  const incrementStatements = validation.normalizedChoiceIds.map((choiceId) =>
    env.DB.prepare(
      `UPDATE poll_choices
       SET votes = votes + 1
       WHERE id = ?
         AND question_id = ?
         AND ${openPollGuard}`,
    ).bind(choiceId, question.id, question.id, nowMs, nowMs, question.restriction),
  );

  if (requiresSingleVote && actor) {
    const choicePlaceholders = validation.normalizedChoiceIds.map(() => "?").join(", ");
    // Ballot secrecy: store choice_id as NULL so a member's identity is never linked
    // to a specific option while still enforcing one-vote-per-member via poll_votes.
    const insertVoteStmt = env.DB.prepare(
      `INSERT INTO poll_votes (id, question_id, choice_id, user_id, created_at)
       SELECT ?, ?, NULL, ?, ?
       WHERE ${openPollGuard}
         AND (
           SELECT COUNT(*) FROM poll_choices
           WHERE question_id = ? AND id IN (${choicePlaceholders})
         ) = ?`,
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
      validation.normalizedChoiceIds.length,
    );
    try {
      const results = await env.DB.batch([insertVoteStmt, ...incrementStatements]);
      const [insertResult, ...updateResults] = results;
      if (
        (insertResult?.meta.changes ?? 0) === 0 ||
        updateResults.some((result) => (result.meta.changes ?? 0) === 0)
      ) {
        return { ok: false as const, code: "poll_closed" as const };
      }
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        return { ok: false as const, code: "already_voted" as const };
      }
      throw error;
    }
  } else if (incrementStatements.length > 0) {
    const results = await env.DB.batch(incrementStatements);
    if (results.some((result) => (result.meta.changes ?? 0) === 0)) {
      return { ok: false as const, code: "poll_closed" as const };
    }
  }

  await purgePublicCache([PUBLIC_CACHE_TAGS.polls]);
  return { ok: true as const };
}
