import { and, asc, count, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { user as authUsers } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { runBatchedPaginatedQuery } from "@/platform/database/pagination";
import type { PlatformEnv } from "@/platform/env";
import { pollChoices, pollQuestions, pollVotes } from "../schema";
import { assemblePollAdminEntries } from "./shared";

export type PollAdminListParams = {
  query?: string;
  status?: "all" | "draft" | "scheduled" | "open" | "ended";
  restriction?: "all" | "anyone" | "members" | "ordinary_members" | "voting_members";
  page?: number;
  pageSize?: number;
};

export async function listPollsAdminPage(env: PlatformEnv, params: PollAdminListParams = {}) {
  const db = createDb(env.DB);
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

  const buildQuestionsQuery = (limit: number, offset: number) =>
    db
      .select()
      .from(pollQuestions)
      .where(whereClause)
      .orderBy(desc(pollQuestions.createdAt))
      .limit(limit)
      .offset(offset);

  const paged = await runBatchedPaginatedQuery({
    ...params,
    fetchInitial: async ({ limit, offset }) => {
      const [countRows, items] = await db.batch([
        db.select({ total: count() }).from(pollQuestions).where(whereClause),
        buildQuestionsQuery(limit, offset),
      ]);
      return { totalCount: Number(countRows[0]?.total ?? 0), items };
    },
    fetchPage: ({ limit, offset }) => buildQuestionsQuery(limit, offset),
  });

  const questions = paged.items;
  if (questions.length === 0) {
    return { ...paged, items: [] };
  }

  const questionIds = questions.map((question) => question.id);
  const questionIdChunks: string[][] = [];
  for (let i = 0; i < questionIds.length; i += 45) {
    questionIdChunks.push(questionIds.slice(i, i + 45));
  }
  const batchQueries: Array<BatchItem<"sqlite">> = [
    ...questionIdChunks.map((chunk) =>
      db
        .select()
        .from(pollChoices)
        .where(inArray(pollChoices.questionId, chunk))
        .orderBy(asc(pollChoices.sortOrder)),
    ),
    ...questionIdChunks.map((chunk) =>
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
  ];
  const [firstQuery, ...restQueries] = batchQueries;
  if (!firstQuery) return { ...paged, items: [] };
  const results = await db.batch([firstQuery, ...restQueries]);
  const chunkCount = questionIdChunks.length;
  const choiceBatches = results.slice(0, chunkCount).flat() as Array<
    typeof pollChoices.$inferSelect
  >;
  const voterStatBatches = results.slice(chunkCount).flat() as Array<{
    questionId: string;
    recordedVoters: unknown;
    legacyVoterLocks: unknown;
  }>;
  return {
    ...paged,
    items: assemblePollAdminEntries(questions, choiceBatches, voterStatBatches),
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
  const [questionRows, choices, voterStats, voterRows] = await db.batch([
    db.select().from(pollQuestions).where(eq(pollQuestions.id, questionId)).limit(1),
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
    // Explicit aliases prevent column-name collisions across LEFT JOIN in db.batch.
    db
      .select({
        id: sql<string>`${pollVotes.id}`.as("poll_vote_id"),
        userId: sql<string>`${pollVotes.userId}`.as("poll_vote_user_id"),
        userName: sql<string | null>`${authUsers.name}`.as("poll_voter_name"),
        username: sql<string | null>`${authUsers.username}`.as("poll_voter_username"),
        votedAt: pollVotes.createdAt,
      })
      .from(pollVotes)
      .leftJoin(authUsers, eq(pollVotes.userId, authUsers.id))
      .where(eq(pollVotes.questionId, questionId))
      .orderBy(desc(pollVotes.createdAt), asc(pollVotes.id))
      .limit(1000),
  ]);
  const question = questionRows[0];
  if (!question) return null;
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
