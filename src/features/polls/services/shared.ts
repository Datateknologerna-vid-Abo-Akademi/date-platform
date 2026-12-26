import { eq } from "drizzle-orm";
import { attendanceEvents, attendancePolls } from "@/features/attendance/schema";
import { PUBLIC_CACHE_TAGS, pollCacheTag, purgePublicCache } from "@/platform/cache";
import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import type { pollChoices, pollQuestions } from "../schema";

export async function purgePollPublicCache(
  pollIds: ReadonlyArray<string | number | null | undefined>,
  includeList = true,
): Promise<void> {
  const tags = new Set<string>();
  if (includeList) tags.add(PUBLIC_CACHE_TAGS.polls);
  for (const id of pollIds) {
    if (id !== null && id !== undefined && String(id).trim().length > 0) {
      tags.add(pollCacheTag(String(id)));
    }
  }
  if (tags.size > 0) {
    await purgePublicCache([...tags]);
  }
}

export async function getPollAttendanceRequirement(
  env: PlatformEnv,
  questionId: string,
): Promise<{
  required: boolean;
  eventId: string | null;
  eventSlug: string | null;
  eventTitle: string | null;
}> {
  const association = getAssociationConfig(env);
  if (!association.features.attendance) {
    return { required: false, eventId: null, eventSlug: null, eventTitle: null };
  }
  const db = createDb(env.DB);
  const rows = await db
    .select({
      eventId: attendanceEvents.id,
      eventSlug: attendanceEvents.slug,
      eventTitle: attendanceEvents.title,
    })
    .from(attendancePolls)
    .innerJoin(attendanceEvents, eq(attendanceEvents.id, attendancePolls.eventId))
    .where(eq(attendancePolls.questionId, questionId))
    .limit(1);

  if (!rows[0]) {
    return { required: false, eventId: null, eventSlug: null, eventTitle: null };
  }
  return {
    required: true,
    eventId: rows[0].eventId,
    eventSlug: rows[0].eventSlug,
    eventTitle: rows[0].eventTitle,
  };
}

export function assemblePollAdminEntries(
  questions: (typeof pollQuestions.$inferSelect)[],
  choices: (typeof pollChoices.$inferSelect)[],
  voterStats: Array<{
    questionId: string;
    recordedVoters: unknown;
    legacyVoterLocks: unknown;
  }>,
) {
  const byQuestion = new Map<string, typeof choices>();
  for (const choice of choices) {
    const list = byQuestion.get(choice.questionId) ?? [];
    list.push(choice);
    byQuestion.set(choice.questionId, list);
  }
  const voterMap = new Map(
    voterStats.map((row) => [
      row.questionId,
      {
        recordedVoters: Number(row.recordedVoters ?? 0),
        legacyVoterLocks: Number(row.legacyVoterLocks ?? 0),
      },
    ]),
  );
  return questions.map((question) => {
    const qChoices = byQuestion.get(question.id) ?? [];
    const totalVotes = qChoices.reduce((sum, choice) => sum + choice.votes, 0);
    const stats = voterMap.get(question.id) ?? { recordedVoters: 0, legacyVoterLocks: 0 };
    return {
      question,
      choices: qChoices,
      totalVotes,
      recordedVoters: stats.recordedVoters,
      legacyVoterLocks: stats.legacyVoterLocks,
    };
  });
}
