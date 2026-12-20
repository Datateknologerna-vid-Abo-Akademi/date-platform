import { and, asc, count, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { user as authUsers } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { pollChoices, pollQuestions, pollVotes } from "../schema";
import { assemblePollAdminEntries } from "./shared";

export async function listPollsAdmin(env: PlatformEnv, limit = 100) {
  const db = createDb(env.DB);
  const [questions, choices, voterStats] = await Promise.all([
    db.select().from(pollQuestions).orderBy(desc(pollQuestions.createdAt)).limit(limit),
    db.select().from(pollChoices).orderBy(asc(pollChoices.sortOrder)),
    db
      .select({
        questionId: pollVotes.questionId,
        recordedVoters: count(),
        legacyVoterLocks: sql<number>`sum(case when ${pollVotes.choiceId} is null then 1 else 0 end)`,
      })
      .from(pollVotes)
      .groupBy(pollVotes.questionId),
  ]);
  return assemblePollAdminEntries(questions, choices, voterStats);
}

export type PollAdminListParams = {
  query?: string;
  status?: "all" | "draft" | "scheduled" | "open" | "ended";
  restriction?: "all" | "anyone" | "members" | "ordinary_members" | "voting_members";
  page?: number;
  pageSize?: number;
};

export async function listPollsAdminPage(env: PlatformEnv, params: PollAdminListParams = {}) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];

  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${pollQuestions.questionSv}) LIKE ${pattern} OR LOWER(COALESCE(${pollQuestions.questionEn}, '')) LIKE ${pattern} OR LOWER(COALESCE(${pollQuestions.questionFi}, '')) LIKE ${pattern})`,
    );
  }
  if (params.restriction && params.restriction !== "all") {
    conditions.push(eq(pollQuestions.restriction, params.restriction));
  }
  const nowMs = Date.now();
  if (params.status === "draft") {
    conditions.push(isNull(pollQuestions.publishedAt));
  } else if (params.status === "scheduled") {
    conditions.push(
      sql`(${pollQuestions.publishedAt} IS NOT NULL AND ${pollQuestions.publishedAt} > ${nowMs} AND ${pollQuestions.ended} = 0 AND (${pollQuestions.closesAt} IS NULL OR ${pollQuestions.closesAt} > ${nowMs}))`,
    );
  } else if (params.status === "open") {
    conditions.push(
      sql`(${pollQuestions.publishedAt} IS NOT NULL AND ${pollQuestions.publishedAt} <= ${nowMs} AND ${pollQuestions.ended} = 0 AND (${pollQuestions.closesAt} IS NULL OR ${pollQuestions.closesAt} > ${nowMs}))`,
    );
  } else if (params.status === "ended") {
    conditions.push(
      sql`(${pollQuestions.publishedAt} IS NOT NULL AND (${pollQuestions.ended} = 1 OR (${pollQuestions.closesAt} IS NOT NULL AND ${pollQuestions.closesAt} <= ${nowMs})))`,
    );
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [countRow] = await db.select({ total: count() }).from(pollQuestions).where(whereClause);
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;

  const questions = await db
    .select()
    .from(pollQuestions)
    .where(whereClause)
    .orderBy(desc(pollQuestions.createdAt))
    .limit(pageSize)
    .offset(offset);
  if (questions.length === 0) {
    return { items: [], totalCount, page, pageSize, totalPages };
  }
  const questionIds = questions.map((question) => question.id);
  const questionIdChunks: string[][] = [];
  for (let i = 0; i < questionIds.length; i += 45) {
    questionIdChunks.push(questionIds.slice(i, i + 45));
  }
  const [choiceBatches, voterStatBatches] = await Promise.all([
    Promise.all(
      questionIdChunks.map((chunk) =>
        db
          .select()
          .from(pollChoices)
          .where(inArray(pollChoices.questionId, chunk))
          .orderBy(asc(pollChoices.sortOrder)),
      ),
    ),
    Promise.all(
      questionIdChunks.map((chunk) =>
        db
          .select({
            questionId: pollVotes.questionId,
            recordedVoters: count(),
            legacyVoterLocks: sql<number>`sum(case when ${pollVotes.choiceId} is null then 1 else 0 end)`,
          })
          .from(pollVotes)
          .where(inArray(pollVotes.questionId, chunk))
          .groupBy(pollVotes.questionId),
      ),
    ),
  ]);
  const choices = choiceBatches.flat();
  const voterStats = voterStatBatches.flat();
  return {
    items: assemblePollAdminEntries(questions, choices, voterStats),
    totalCount,
    page,
    pageSize,
    totalPages,
  };
}

export interface PollAdminVoter {
  id: string;
  userId: string;
  voterName: string;
  votedAt: Date;
}

export async function getPollAdmin(env: PlatformEnv, questionId: string) {
  const db = createDb(env.DB);
  const question = await db.query.pollQuestions.findFirst({
    where: eq(pollQuestions.id, questionId),
  });
  if (!question) return null;
  const [choices, voterStats, voterRows] = await Promise.all([
    db
      .select()
      .from(pollChoices)
      .where(eq(pollChoices.questionId, questionId))
      .orderBy(asc(pollChoices.sortOrder)),
    db
      .select({
        questionId: pollVotes.questionId,
        recordedVoters: count(),
        legacyVoterLocks: sql<number>`sum(case when ${pollVotes.choiceId} is null then 1 else 0 end)`,
      })
      .from(pollVotes)
      .where(eq(pollVotes.questionId, questionId))
      .groupBy(pollVotes.questionId),
    // Ballot secrecy: never select or expose choiceId on the voter list.
    db
      .select({
        id: pollVotes.id,
        userId: pollVotes.userId,
        userName: authUsers.name,
        username: authUsers.username,
        votedAt: pollVotes.createdAt,
      })
      .from(pollVotes)
      .leftJoin(authUsers, eq(pollVotes.userId, authUsers.id))
      .where(eq(pollVotes.questionId, questionId))
      .orderBy(desc(pollVotes.createdAt), asc(pollVotes.id))
      .limit(1000),
  ]);
  const entry = assemblePollAdminEntries([question], choices, voterStats)[0];
  if (!entry) return null;
  const voters: PollAdminVoter[] = voterRows.map((row) => ({
    id: row.id,
    userId: row.userId,
    voterName: row.userName?.trim() || row.username?.trim() || row.userId,
    votedAt: row.votedAt,
  }));
  return {
    ...entry,
    voters,
  };
}
