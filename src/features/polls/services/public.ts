import { and, asc, count, desc, eq, isNotNull, lte } from "drizzle-orm";
import { isMemberPresentAtMeeting } from "@/features/attendance/service";
import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import type { AuthActor } from "@/platform/permissions";
import { pollChoices, pollQuestions, pollVotes } from "../schema";
import { isPollClosed } from "../validation";
import { getPollAttendanceRequirement } from "./shared";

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

export async function getPollDetail(env: PlatformEnv, questionId: string, actor: AuthActor | null) {
  if (!getAssociationConfig(env).features.polls) {
    return null;
  }
  const db = createDb(env.DB);
  let question = await db.query.pollQuestions.findFirst({
    where: eq(pollQuestions.id, questionId),
  });
  if (!question && /^\d+$/.test(questionId)) {
    const legacyId = Number.parseInt(questionId, 10);
    if (Number.isSafeInteger(legacyId)) {
      question = await db.query.pollQuestions.findFirst({
        where: eq(pollQuestions.legacyId, legacyId),
      });
    }
  }
  const now = new Date();
  if (!question?.publishedAt || question.publishedAt.getTime() > now.getTime()) {
    return null;
  }

  const [choices, existingVote, voterCounts, attendanceReq] = await Promise.all([
    db
      .select()
      .from(pollChoices)
      .where(eq(pollChoices.questionId, question.id))
      .orderBy(asc(pollChoices.sortOrder)),
    actor
      ? db
          .select({ id: pollVotes.id })
          .from(pollVotes)
          .where(and(eq(pollVotes.questionId, question.id), eq(pollVotes.userId, actor.id)))
          .limit(1)
      : Promise.resolve([]),
    db
      .select({
        totalVoters: count(),
      })
      .from(pollVotes)
      .where(eq(pollVotes.questionId, question.id)),
    getPollAttendanceRequirement(env, question.id),
  ]);

  const isPresent =
    attendanceReq.required && attendanceReq.eventId && actor
      ? await isMemberPresentAtMeeting(env, attendanceReq.eventId, actor.id)
      : false;

  const resultsVisible = Boolean(question.showResults);
  const rawTotalVotes = choices.reduce((sum, c) => sum + c.votes, 0);
  const rawRecordedVoters = Number(voterCounts[0]?.totalVoters ?? 0);

  return {
    question,
    isClosed: isPollClosed(question, now),
    resultsVisible,
    hasVoted: existingVote.length > 0,
    recordedVoters: resultsVisible ? rawRecordedVoters : 0,
    totalVotes: resultsVisible ? rawTotalVotes : 0,
    attendanceRequirement: {
      required: attendanceReq.required,
      eventSlug: attendanceReq.eventSlug,
      eventTitle: attendanceReq.eventTitle,
      isPresent,
      isLoggedIn: Boolean(actor),
    },
    choices: choices.map((c) => ({
      ...c,
      votes: resultsVisible ? c.votes : 0,
      percentage:
        resultsVisible && rawTotalVotes > 0 ? Math.round((c.votes / rawTotalVotes) * 100) : 0,
    })),
  };
}
