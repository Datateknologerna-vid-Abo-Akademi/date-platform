import { and, asc, count, eq } from "drizzle-orm";
import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { pollChoices, pollQuestions, pollVotes } from "../schema";
import {
  PollQuestionInputSchema,
  PollQuestionUpdateSchema,
  planPollChoiceChanges,
  resolveRequiredMultipleChoices,
} from "../validation";
import { purgePollPublicCache } from "./shared";

export async function deletePollVoteAdmin(
  env: PlatformEnv,
  input: { questionId: string; voteId: string },
): Promise<{ ok: true } | { ok: false; code: "vote_not_found" }> {
  const db = createDb(env.DB);
  const [deleted, questionRows] = await db.batch([
    db
      .delete(pollVotes)
      .where(and(eq(pollVotes.id, input.voteId), eq(pollVotes.questionId, input.questionId)))
      .returning({ id: pollVotes.id }),
    db
      .select({ legacyId: pollQuestions.legacyId })
      .from(pollQuestions)
      .where(eq(pollQuestions.id, input.questionId))
      .limit(1),
  ]);
  if (deleted.length === 0) {
    return { ok: false, code: "vote_not_found" };
  }
  await purgePollPublicCache([input.questionId, questionRows[0]?.legacyId], true);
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

  await purgePollPublicCache([questionId], true);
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

  const [questionRows, existingChoices, voterCountRows] = await db.batch([
    db.select().from(pollQuestions).where(eq(pollQuestions.id, input.questionId)).limit(1),
    db
      .select({ id: pollChoices.id, votes: pollChoices.votes })
      .from(pollChoices)
      .where(eq(pollChoices.questionId, input.questionId))
      .orderBy(asc(pollChoices.sortOrder)),
    db.select({ total: count() }).from(pollVotes).where(eq(pollVotes.questionId, input.questionId)),
  ]);
  const question = questionRows[0];
  if (!question) {
    return { ok: false as const, code: "poll_not_found" as const };
  }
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

  await purgePollPublicCache([question.id, question.legacyId], true);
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
    .returning({ id: pollQuestions.id, legacyId: pollQuestions.legacyId });
  if (updated[0]) {
    await purgePollPublicCache([updated[0].id, updated[0].legacyId], true);
  }
  return updated.length > 0;
}

export async function deletePollQuestion(env: PlatformEnv, questionId: string) {
  const db = createDb(env.DB);
  const deleted = await db
    .delete(pollQuestions)
    .where(eq(pollQuestions.id, questionId))
    .returning({ id: pollQuestions.id, legacyId: pollQuestions.legacyId });
  if (deleted[0]) {
    await purgePollPublicCache([deleted[0].id, deleted[0].legacyId], true);
  }
  return deleted.length > 0;
}
