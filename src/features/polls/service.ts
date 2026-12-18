import { and, asc, count, desc, eq, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { attendanceEvents, attendancePolls } from "@/features/attendance/schema";
import { isMemberPresentAtMeeting } from "@/features/attendance/service";
import { consumeD1RateLimit } from "@/platform/auth/rate-limit";
import { user as authUsers } from "@/platform/auth/schema";
import { PUBLIC_CACHE_TAGS, purgePublicCache } from "@/platform/cache";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import type { AuthActor } from "@/platform/permissions";
import { pollChoices, pollQuestions, pollVotes } from "./schema";
import {
  ANYONE_POLL_VOTE_LIMIT,
  ANYONE_POLL_VOTE_WINDOW_SECONDS,
  anyonePollVoteRateLimitKey,
  isPollClosed,
  PollQuestionInputSchema,
  PollQuestionUpdateSchema,
  planPollChoiceChanges,
  resolveRequiredMultipleChoices,
  validatePollVote,
} from "./validation";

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

export type PollAdminListParams = {
  query?: string;
  status?: "all" | "draft" | "scheduled" | "open" | "ended";
  restriction?: "all" | "anyone" | "members" | "ordinary_members" | "voting_members";
  page?: number;
  pageSize?: number;
};

function assemblePollAdminEntries(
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

export async function deletePollVoteAdmin(
  env: PlatformEnv,
  input: { questionId: string; voteId: string },
): Promise<{ ok: true } | { ok: false; code: "vote_not_found" }> {
  const db = createDb(env.DB);
  const deleted = await db
    .delete(pollVotes)
    .where(and(eq(pollVotes.id, input.voteId), eq(pollVotes.questionId, input.questionId)))
    .returning({ id: pollVotes.id });
  if (deleted.length === 0) {
    return { ok: false, code: "vote_not_found" };
  }
  await purgePublicCache([PUBLIC_CACHE_TAGS.polls]);
  return { ok: true };
}

export async function createPollQuestion(env: PlatformEnv, rawInput: unknown) {
  const association = getAssociationConfig(env);
  if (!association.features.polls) {
    return { ok: false as const, code: "polls_disabled" as const };
  }
  const input = PollQuestionInputSchema.parse(rawInput);
  const requiredMultiple = resolveRequiredMultipleChoices(
    input.allowMultiple,
    input.requiredMultipleChoices,
    input.choices.length,
  );
  if (!requiredMultiple.ok) {
    return { ok: false as const, code: requiredMultiple.code };
  }
  const now = new Date();
  const publishedAt =
    input.publishedAt !== undefined
      ? input.publishedAt
        ? new Date(input.publishedAt)
        : null
      : input.publishImmediately
        ? now
        : null;
  const closesAt = input.closesAt ? new Date(input.closesAt) : null;
  if (publishedAt && closesAt && closesAt.getTime() <= publishedAt.getTime()) {
    return { ok: false as const, code: "close_not_after_publish" as const };
  }
  const db = createDb(env.DB);
  const questionId = crypto.randomUUID();

  await db.batch([
    db.insert(pollQuestions).values({
      id: questionId,
      questionSv: input.questionSv,
      questionEn: input.questionEn || null,
      questionFi: input.questionFi || null,
      restriction: input.restriction,
      allowMultiple: input.allowMultiple,
      requiredMultipleChoices: requiredMultiple.value,
      showResults: false,
      ended: false,
      publishedAt,
      closesAt,
      createdAt: now,
    }),
    ...input.choices.map((choice, index) =>
      db.insert(pollChoices).values({
        id: crypto.randomUUID(),
        questionId,
        labelSv: choice.labelSv,
        labelEn: choice.labelEn || null,
        labelFi: choice.labelFi || null,
        votes: 0,
        sortOrder: index,
      }),
    ),
  ]);

  await purgePublicCache([PUBLIC_CACHE_TAGS.polls]);
  return { ok: true as const, questionId };
}

/**
 * Updates an existing poll question and its choices without resetting vote counts.
 *
 * When the poll already has votes, choice labels and ordering can still change, but the
 * set of choices is frozen: `planPollChoiceChanges` rejects additions and removals so a
 * stored `poll_choices.votes` total is never detached from its label.
 */
export async function updatePollQuestion(env: PlatformEnv, rawInput: unknown) {
  const association = getAssociationConfig(env);
  if (!association.features.polls) {
    return { ok: false as const, code: "polls_disabled" as const };
  }
  const input = PollQuestionUpdateSchema.parse(rawInput);
  const db = createDb(env.DB);

  const question = await db.query.pollQuestions.findFirst({
    where: eq(pollQuestions.id, input.questionId),
  });
  if (!question) {
    return { ok: false as const, code: "poll_not_found" as const };
  }

  const [existingChoices, voterCountRows] = await Promise.all([
    db
      .select({ id: pollChoices.id, votes: pollChoices.votes })
      .from(pollChoices)
      .where(eq(pollChoices.questionId, question.id))
      .orderBy(asc(pollChoices.sortOrder)),
    db.select({ total: count() }).from(pollVotes).where(eq(pollVotes.questionId, question.id)),
  ]);
  const totalVotes = existingChoices.reduce((sum, choice) => sum + choice.votes, 0);
  const recordedVoters = Number(voterCountRows[0]?.total ?? 0);

  const requiredMultiple = resolveRequiredMultipleChoices(
    input.allowMultiple,
    input.requiredMultipleChoices,
    input.choices.length,
  );
  if (!requiredMultiple.ok) {
    return { ok: false as const, code: requiredMultiple.code };
  }

  const nextPublishedAt =
    input.publishedAt !== undefined
      ? input.publishedAt
        ? new Date(input.publishedAt)
        : null
      : question.publishedAt;
  const nextClosesAt =
    input.closesAt !== undefined
      ? input.closesAt
        ? new Date(input.closesAt)
        : null
      : question.closesAt;
  if (nextPublishedAt && nextClosesAt && nextClosesAt.getTime() <= nextPublishedAt.getTime()) {
    return { ok: false as const, code: "close_not_after_publish" as const };
  }

  const plan = planPollChoiceChanges({
    existingChoices,
    requestedChoices: input.choices,
    totalVotes: Math.max(totalVotes, recordedVoters),
  });
  if (!plan.ok) {
    return { ok: false as const, code: plan.code };
  }

  const hasStructuralChange = plan.deleteIds.length > 0 || plan.inserts.length > 0;

  if (hasStructuralChange) {
    const noVotesGuard =
      "NOT EXISTS (SELECT 1 FROM poll_votes WHERE question_id = ?) AND NOT EXISTS (SELECT 1 FROM poll_choices WHERE question_id = ? AND votes > 0)";
    const nextQuestionEn =
      input.questionEn !== undefined ? input.questionEn || null : question.questionEn;
    const nextQuestionFi =
      input.questionFi !== undefined ? input.questionFi || null : question.questionFi;

    const statements: D1PreparedStatement[] = [
      env.DB.prepare(
        `UPDATE poll_questions
         SET question_sv = ?, question_en = ?, question_fi = ?, restriction = ?, allow_multiple = ?, required_multiple_choices = ?, published_at = ?, closes_at = ?
         WHERE id = ? AND ${noVotesGuard}`,
      ).bind(
        input.questionSv,
        nextQuestionEn,
        nextQuestionFi,
        input.restriction,
        input.allowMultiple ? 1 : 0,
        requiredMultiple.value,
        nextPublishedAt ? nextPublishedAt.getTime() : null,
        nextClosesAt ? nextClosesAt.getTime() : null,
        question.id,
        question.id,
        question.id,
      ),
      ...plan.updates.map((choice) =>
        env.DB.prepare(
          `UPDATE poll_choices
           SET label_sv = ?,
               label_en = CASE WHEN ? = 1 THEN ? ELSE label_en END,
               label_fi = CASE WHEN ? = 1 THEN ? ELSE label_fi END,
               sort_order = ?
           WHERE id = ? AND question_id = ? AND ${noVotesGuard}`,
        ).bind(
          choice.labelSv,
          choice.labelEn !== undefined ? 1 : 0,
          choice.labelEn !== undefined ? choice.labelEn || null : null,
          choice.labelFi !== undefined ? 1 : 0,
          choice.labelFi !== undefined ? choice.labelFi || null : null,
          choice.sortOrder,
          choice.id,
          question.id,
          question.id,
          question.id,
        ),
      ),
      ...plan.inserts.map((choice) =>
        env.DB.prepare(
          `INSERT INTO poll_choices (id, question_id, label_sv, label_en, label_fi, votes, sort_order)
           SELECT ?, ?, ?, ?, ?, 0, ?
           WHERE EXISTS (SELECT 1 FROM poll_questions WHERE id = ?) AND ${noVotesGuard}`,
        ).bind(
          crypto.randomUUID(),
          question.id,
          choice.labelSv,
          choice.labelEn || null,
          choice.labelFi || null,
          choice.sortOrder,
          question.id,
          question.id,
          question.id,
        ),
      ),
    ];

    if (plan.deleteIds.length > 0) {
      const deletePlaceholders = plan.deleteIds.map(() => "?").join(", ");
      statements.push(
        env.DB.prepare(
          `DELETE FROM poll_choices
           WHERE question_id = ? AND id IN (${deletePlaceholders}) AND ${noVotesGuard}`,
        ).bind(question.id, ...plan.deleteIds, question.id, question.id),
      );
    }

    const results = await env.DB.batch(statements);
    const questionResult = results[0];
    const insertStart = 1 + plan.updates.length;
    const insertResults = results.slice(insertStart, insertStart + plan.inserts.length);
    const deleteResult = plan.deleteIds.length > 0 ? results[results.length - 1] : null;
    const structuralBlocked =
      (questionResult?.meta.changes ?? 0) === 0 ||
      insertResults.some((result) => (result.meta.changes ?? 0) === 0) ||
      (plan.deleteIds.length > 0 && (deleteResult?.meta.changes ?? 0) < plan.deleteIds.length);
    if (structuralBlocked) {
      return {
        ok: false as const,
        code:
          plan.deleteIds.length > 0
            ? ("choice_removal_with_votes" as const)
            : ("choice_addition_with_votes" as const),
      };
    }
  } else {
    const questionStatement = db
      .update(pollQuestions)
      .set({
        questionSv: input.questionSv,
        ...(input.questionEn !== undefined ? { questionEn: input.questionEn || null } : {}),
        ...(input.questionFi !== undefined ? { questionFi: input.questionFi || null } : {}),
        restriction: input.restriction,
        allowMultiple: input.allowMultiple,
        requiredMultipleChoices: requiredMultiple.value,
        ...(input.publishedAt !== undefined ? { publishedAt: nextPublishedAt } : {}),
        ...(input.closesAt !== undefined ? { closesAt: nextClosesAt } : {}),
      })
      .where(eq(pollQuestions.id, question.id));

    const choiceStatements = plan.updates.map((choice) =>
      db
        .update(pollChoices)
        .set({
          labelSv: choice.labelSv,
          ...(choice.labelEn !== undefined ? { labelEn: choice.labelEn || null } : {}),
          ...(choice.labelFi !== undefined ? { labelFi: choice.labelFi || null } : {}),
          sortOrder: choice.sortOrder,
        })
        .where(and(eq(pollChoices.id, choice.id), eq(pollChoices.questionId, question.id))),
    );

    await db.batch([questionStatement, ...choiceStatements]);
  }

  await purgePublicCache([PUBLIC_CACHE_TAGS.polls]);
  return { ok: true as const, totalVotes };
}

export async function updatePollStatus(
  env: PlatformEnv,
  questionId: string,
  patch: { ended?: boolean; showResults?: boolean; publish?: boolean },
) {
  const updates: Partial<typeof pollQuestions.$inferInsert> = {};
  if (patch.ended !== undefined) updates.ended = patch.ended;
  if (patch.showResults !== undefined) updates.showResults = patch.showResults;
  if (patch.publish === true) updates.publishedAt = new Date();
  else if (patch.publish === false) updates.publishedAt = null;
  if (Object.keys(updates).length === 0) {
    return false;
  }
  const db = createDb(env.DB);
  const updated = await db
    .update(pollQuestions)
    .set(updates)
    .where(eq(pollQuestions.id, questionId))
    .returning({ id: pollQuestions.id });
  if (updated.length > 0) {
    await purgePublicCache([PUBLIC_CACHE_TAGS.polls]);
  }
  return updated.length > 0;
}

export async function deletePollQuestion(env: PlatformEnv, questionId: string) {
  const db = createDb(env.DB);
  const deleted = await db
    .delete(pollQuestions)
    .where(eq(pollQuestions.id, questionId))
    .returning({ id: pollQuestions.id });
  if (deleted.length > 0) {
    await purgePublicCache([PUBLIC_CACHE_TAGS.polls]);
  }
  return deleted.length > 0;
}
