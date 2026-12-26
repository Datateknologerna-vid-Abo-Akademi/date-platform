import { and, asc, count, desc, eq, isNotNull, lte, or, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { attendanceChanges, attendanceEvents, attendancePolls } from "@/features/attendance/schema";
import { ATTENDANCE_ENTER } from "@/features/attendance/services/shared";
import { session, user } from "@/platform/auth/schema";
import {
  buildActiveSessionUserIdSubquery,
  verifyBetterAuthSessionCookieToken,
} from "@/platform/auth/session";
import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import type { AuthActor } from "@/platform/permissions";
import { pollChoices, pollQuestions, pollVotes } from "../schema";
import { isPollClosed } from "../validation";

export async function listPublishedPolls(env: PlatformEnv, limit = 10) {
  if (!getAssociationConfig(env).features.polls) {
    return [];
  }
  const db = createDb(env.DB);
  const now = new Date();
  return db
    .select()
    .from(pollQuestions)
    .where(and(isNotNull(pollQuestions.publishedAt), lte(pollQuestions.publishedAt, now)))
    .orderBy(desc(pollQuestions.publishedAt))
    .limit(limit);
}

function parseLegacyQuestionId(questionId: string): number | null {
  if (!/^\d+$/.test(questionId)) return null;
  const legacyId = Number.parseInt(questionId, 10);
  return Number.isSafeInteger(legacyId) ? legacyId : null;
}

async function loadPollDetailSingleBatch(
  env: PlatformEnv,
  questionId: string,
  options: {
    actorUserId?: string | null;
    sessionToken?: string | null;
    now?: Date;
  },
) {
  const association = getAssociationConfig(env);
  if (!association.features.polls) {
    return null;
  }

  const now = options.now ?? new Date();
  const nowMs = now.getTime();
  const db = createDb(env.DB);
  const legacyId = parseLegacyQuestionId(questionId);
  const resolvedQuestionIdExpr =
    legacyId !== null
      ? sql`COALESCE(
          (SELECT ${pollQuestions.id} FROM ${pollQuestions} WHERE ${pollQuestions.id} = ${questionId} LIMIT 1),
          (SELECT ${pollQuestions.id} FROM ${pollQuestions} WHERE ${pollQuestions.legacyId} = ${legacyId} LIMIT 1)
        )`
      : null;

  const questionQuery =
    legacyId !== null
      ? db
          .select()
          .from(pollQuestions)
          .where(or(eq(pollQuestions.id, questionId), eq(pollQuestions.legacyId, legacyId)))
          .orderBy(sql`CASE WHEN ${pollQuestions.id} = ${questionId} THEN 0 ELSE 1 END`)
          .limit(1)
      : db.select().from(pollQuestions).where(eq(pollQuestions.id, questionId)).limit(1);

  const choicesQuery = db
    .select()
    .from(pollChoices)
    .where(
      resolvedQuestionIdExpr
        ? eq(pollChoices.questionId, resolvedQuestionIdExpr)
        : eq(pollChoices.questionId, questionId),
    )
    .orderBy(asc(pollChoices.sortOrder));

  const voterCountQuery = db
    .select({
      totalVoters: count(),
    })
    .from(pollVotes)
    .where(
      and(
        resolvedQuestionIdExpr
          ? eq(pollVotes.questionId, resolvedQuestionIdExpr)
          : eq(pollVotes.questionId, questionId),
        sql`EXISTS (
          SELECT 1
          FROM ${pollQuestions}
          WHERE ${pollQuestions.id} = ${resolvedQuestionIdExpr ?? questionId}
            AND ${pollQuestions.showResults} = 1
        )`,
      ),
    );

  const batchItems: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
    questionQuery,
    choicesQuery,
    voterCountQuery,
  ];

  const sessionToken = options.sessionToken ?? null;
  const activeSessionUserSubquery = sessionToken
    ? buildActiveSessionUserIdSubquery(sessionToken, now)
    : null;
  const userIdValue = options.actorUserId ?? null;

  let sessionUserIdx: number | null = null;
  if (sessionToken) {
    sessionUserIdx = batchItems.length;
    batchItems.push(
      db
        .select({ userId: sql<string>`${user.id}`.as("poll_detail_user_id") })
        .from(session)
        .innerJoin(user, eq(user.id, session.userId))
        .where(
          and(
            eq(session.token, sessionToken),
            sql`${session.expiresAt} >= ${nowMs}`,
            eq(user.isActive, true),
          ),
        )
        .limit(1),
    );
  }

  let existingVoteIdx: number | null = null;
  if (userIdValue || activeSessionUserSubquery) {
    existingVoteIdx = batchItems.length;
    batchItems.push(
      db
        .select({ id: pollVotes.id })
        .from(pollVotes)
        .where(
          and(
            resolvedQuestionIdExpr
              ? eq(pollVotes.questionId, resolvedQuestionIdExpr)
              : eq(pollVotes.questionId, questionId),
            userIdValue
              ? eq(pollVotes.userId, userIdValue)
              : eq(pollVotes.userId, sql`${activeSessionUserSubquery}`),
          ),
        )
        .limit(1),
    );
  }

  let attendanceIdx: number | null = null;
  if (association.features.attendance) {
    attendanceIdx = batchItems.length;
    const hasActorLookup = Boolean(userIdValue || activeSessionUserSubquery);
    batchItems.push(
      db
        .select({
          eventId: sql<string>`${attendanceEvents.id}`.as("poll_detail_att_event_id"),
          eventSlug: sql<string>`${attendanceEvents.slug}`.as("poll_detail_att_event_slug"),
          eventTitle: sql<string>`${attendanceEvents.title}`.as("poll_detail_att_event_title"),
          latestChangeType: hasActorLookup
            ? sql<number | null>`(
                SELECT ${attendanceChanges.changeType}
                FROM ${attendanceChanges}
                WHERE ${attendanceChanges.eventId} = ${attendanceEvents.id}
                  AND ${attendanceChanges.userId} = ${userIdValue ?? activeSessionUserSubquery}
                  AND ${attendanceChanges.timestamp} <= ${nowMs}
                ORDER BY ${attendanceChanges.timestamp} DESC, ${attendanceChanges.id} DESC
                LIMIT 1
              )`.as("poll_detail_att_latest_change_type")
            : sql<number | null>`NULL`.as("poll_detail_att_latest_change_type"),
        })
        .from(attendancePolls)
        .innerJoin(attendanceEvents, eq(attendanceEvents.id, attendancePolls.eventId))
        .where(
          resolvedQuestionIdExpr
            ? eq(attendancePolls.questionId, resolvedQuestionIdExpr)
            : eq(attendancePolls.questionId, questionId),
        )
        .limit(1),
    );
  }

  const batchResults = await db.batch(batchItems);
  const question = (batchResults[0] as Array<typeof pollQuestions.$inferSelect>)[0] ?? null;
  if (!question?.publishedAt || question.publishedAt.getTime() > nowMs) {
    return null;
  }

  const choices = batchResults[1] as Array<typeof pollChoices.$inferSelect>;
  const voterCounts = batchResults[2] as Array<{ totalVoters: number }>;

  const isLoggedIn = userIdValue
    ? true
    : sessionUserIdx !== null &&
      (batchResults[sessionUserIdx] as Array<{ userId: string }>).length > 0;

  const hasVoted =
    isLoggedIn &&
    existingVoteIdx !== null &&
    (batchResults[existingVoteIdx] as Array<{ id: string }>).length > 0;

  const attRow =
    attendanceIdx !== null
      ? (
          batchResults[attendanceIdx] as Array<{
            eventId: string;
            eventSlug: string;
            eventTitle: string;
            latestChangeType: number | null;
          }>
        )[0]
      : undefined;

  const isPresent = Boolean(
    attRow?.eventId &&
      isLoggedIn &&
      attRow.latestChangeType !== null &&
      attRow.latestChangeType !== undefined &&
      Number(attRow.latestChangeType) === ATTENDANCE_ENTER,
  );

  const resultsVisible = Boolean(question.showResults);
  const rawTotalVotes = choices.reduce((sum, c) => sum + c.votes, 0);
  const rawRecordedVoters = resultsVisible ? Number(voterCounts[0]?.totalVoters ?? 0) : 0;

  return {
    question,
    isClosed: isPollClosed(question, now),
    resultsVisible,
    hasVoted,
    recordedVoters: rawRecordedVoters,
    totalVotes: resultsVisible ? rawTotalVotes : 0,
    attendanceRequirement: {
      required: Boolean(attRow?.eventId),
      eventSlug: attRow?.eventSlug ?? null,
      eventTitle: attRow?.eventTitle ?? null,
      isPresent,
      isLoggedIn,
    },
    choices: choices.map((c) => ({
      ...c,
      votes: resultsVisible ? c.votes : 0,
      percentage:
        resultsVisible && rawTotalVotes > 0 ? Math.round((c.votes / rawTotalVotes) * 100) : 0,
    })),
  };
}

export async function getPollDetail(env: PlatformEnv, questionId: string, actor: AuthActor | null) {
  return loadPollDetailSingleBatch(env, questionId, {
    actorUserId: actor?.id ?? null,
  });
}

/**
 * Loads public poll detail in a single D1 `db.batch([...])` round trip by
 * verifying the Better Auth session cookie locally via Web Crypto and checking
 * live session validity, existing vote, and attendance presence inside the same
 * batch as the poll question and choices.
 */
export async function getPollDetailForRequest(
  env: PlatformEnv,
  headers: Headers,
  questionId: string,
  options?: { now?: Date },
) {
  if (!getAssociationConfig(env).features.polls) {
    return null;
  }
  const sessionToken = await verifyBetterAuthSessionCookieToken(env, headers);
  return loadPollDetailSingleBatch(env, questionId, {
    sessionToken,
    now: options?.now,
  });
}
