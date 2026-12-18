import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { pollChoices, pollQuestions, pollVotes } from "@/features/polls/schema";
import {
  createPollQuestion,
  deletePollVoteAdmin,
  getPollAdmin,
  listPollsAdminPage,
  updatePollQuestion,
  updatePollStatus,
} from "@/features/polls/service";
import { user as authUsers } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

describe("Polls admin list and change data", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    const now = Date.now();
    const day = 86_400_000;
    await db.insert(pollQuestions).values([
      {
        id: "poll_open",
        questionSv: "Open poll?",
        questionEn: "Open poll EN?",
        restriction: "members",
        allowMultiple: false,
        showResults: false,
        ended: false,
        publishedAt: new Date(now - day),
        createdAt: new Date(now - day),
      },
      {
        id: "poll_draft",
        questionSv: "Draft poll?",
        restriction: "anyone",
        allowMultiple: false,
        showResults: false,
        ended: false,
        publishedAt: null,
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "poll_ended",
        questionSv: "Ended poll?",
        restriction: "ordinary_members",
        allowMultiple: false,
        showResults: true,
        ended: true,
        publishedAt: new Date(now - 3 * day),
        createdAt: new Date(now - 3 * day),
      },
      {
        id: "poll_voting",
        questionSv: "Voting poll?",
        restriction: "voting_members",
        allowMultiple: true,
        requiredMultipleChoices: 2,
        showResults: false,
        ended: false,
        publishedAt: new Date(now - 4 * day),
        createdAt: new Date(now - 4 * day),
      },
    ]);
    await db.insert(pollChoices).values([
      {
        id: "choice_open_1",
        questionId: "poll_open",
        labelSv: "First option",
        labelEn: "First option EN",
        votes: 3,
        sortOrder: 0,
      },
      {
        id: "choice_open_2",
        questionId: "poll_open",
        labelSv: "Second option",
        labelEn: "Second option EN",
        votes: 1,
        sortOrder: 1,
      },
      {
        id: "choice_draft_1",
        questionId: "poll_draft",
        labelSv: "Draft A",
        votes: 0,
        sortOrder: 0,
      },
      {
        id: "choice_draft_2",
        questionId: "poll_draft",
        labelSv: "Draft B",
        votes: 0,
        sortOrder: 1,
      },
      {
        id: "choice_ended_1",
        questionId: "poll_ended",
        labelSv: "Ended A",
        votes: 2,
        sortOrder: 0,
      },
      {
        id: "choice_ended_2",
        questionId: "poll_ended",
        labelSv: "Ended B",
        votes: 0,
        sortOrder: 1,
      },
      {
        id: "choice_voting_1",
        questionId: "poll_voting",
        labelSv: "Voting A",
        votes: 0,
        sortOrder: 0,
      },
      {
        id: "choice_voting_2",
        questionId: "poll_voting",
        labelSv: "Voting B",
        votes: 0,
        sortOrder: 1,
      },
    ]);
  });

  it("pages, searches, and filters polls and totals votes per page", async () => {
    const page = await listPollsAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.question.id)).toEqual(["poll_open", "poll_draft"]);
    expect(page.items[0]?.totalVotes).toBe(4);
    expect(page.items[0]?.choices).toHaveLength(2);

    const secondPage = await listPollsAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.question.id)).toEqual(["poll_ended", "poll_voting"]);
    expect(secondPage.items[0]?.totalVotes).toBe(2);
    expect(secondPage.items[1]?.question.allowMultiple).toBe(true);

    const byEnglish = await listPollsAdminPage(testEnv, { query: "OPen poll en" });
    expect(byEnglish.items.map((item) => item.question.id)).toEqual(["poll_open"]);

    const byQuestion = await listPollsAdminPage(testEnv, { query: "voting" });
    expect(byQuestion.items.map((item) => item.question.id)).toEqual(["poll_voting"]);

    const drafts = await listPollsAdminPage(testEnv, { status: "draft" });
    expect(drafts.items.map((item) => item.question.id)).toEqual(["poll_draft"]);

    const open = await listPollsAdminPage(testEnv, { status: "open" });
    expect(open.items.map((item) => item.question.id)).toEqual(["poll_open", "poll_voting"]);

    const ended = await listPollsAdminPage(testEnv, { status: "ended" });
    expect(ended.items.map((item) => item.question.id)).toEqual(["poll_ended"]);

    const byRestriction = await listPollsAdminPage(testEnv, { restriction: "anyone" });
    expect(byRestriction.items.map((item) => item.question.id)).toEqual(["poll_draft"]);

    const clamped = await listPollsAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);
  });

  it("loads one poll with choices and updates multilingual labels while preserving votes", async () => {
    const entry = await getPollAdmin(testEnv, "poll_open");
    expect(entry?.question.questionSv).toBe("Open poll?");
    expect(entry?.choices.map((choice) => choice.id)).toEqual(["choice_open_1", "choice_open_2"]);
    expect(entry?.totalVotes).toBe(4);
    expect(entry?.recordedVoters).toBe(0);
    expect(await getPollAdmin(testEnv, "missing-poll")).toBeNull();

    const updated = await updatePollQuestion(testEnv, {
      questionId: "poll_open",
      questionSv: "Open poll?",
      questionEn: "Updated English question?",
      questionFi: "Päivitetty kysymys?",
      restriction: "members",
      allowMultiple: false,
      requiredMultipleChoices: null,
      choices: [
        {
          id: "choice_open_1",
          labelSv: "First option",
          labelEn: "First EN",
          labelFi: "Ensimmäinen",
        },
        { id: "choice_open_2", labelSv: "Second option", labelEn: "Second EN", labelFi: "Toinen" },
      ],
    });
    expect(updated.ok).toBe(true);
    const after = await getPollAdmin(testEnv, "poll_open");
    expect(after?.question.questionEn).toBe("Updated English question?");
    expect(after?.question.questionFi).toBe("Päivitetty kysymys?");
    expect(after?.choices[0]?.labelEn).toBe("First EN");
    expect(after?.choices[0]?.labelFi).toBe("Ensimmäinen");
    expect(after?.choices[1]?.labelEn).toBe("Second EN");
    expect(after?.choices[1]?.labelFi).toBe("Toinen");
    expect(after?.totalVotes).toBe(4);
  });

  it("supports scheduled publish/close times, unpublishing, voter list without choiceId, and superuser vote deletion", async () => {
    const db = createDb(testEnv.DB);
    const futurePublish = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const futureClose = new Date(Date.now() + 4 * 86_400_000).toISOString();
    const invalidClose = new Date(Date.now() + 86_400_000).toISOString();

    const rejected = await createPollQuestion(testEnv, {
      questionSv: "Bad schedule?",
      restriction: "members",
      allowMultiple: false,
      requiredMultipleChoices: null,
      publishImmediately: false,
      publishedAt: futurePublish,
      closesAt: invalidClose,
      choices: [{ labelSv: "A" }, { labelSv: "B" }],
    });
    expect(rejected).toEqual({ ok: false, code: "close_not_after_publish" });

    const created = await createPollQuestion(testEnv, {
      questionSv: "Scheduled poll?",
      restriction: "members",
      allowMultiple: false,
      requiredMultipleChoices: null,
      publishImmediately: false,
      publishedAt: futurePublish,
      closesAt: futureClose,
      choices: [{ labelSv: "Option 1" }, { labelSv: "Option 2" }],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const scheduledEntry = await getPollAdmin(testEnv, created.questionId);
    expect(scheduledEntry?.question.publishedAt?.toISOString()).toBe(futurePublish);
    expect(scheduledEntry?.question.closesAt?.toISOString()).toBe(futureClose);
    expect(scheduledEntry?.voters).toEqual([]);

    const laterClose = new Date(Date.now() + 6 * 86_400_000).toISOString();
    const updatedSchedule = await updatePollQuestion(testEnv, {
      questionId: created.questionId,
      questionSv: "Scheduled poll updated?",
      restriction: "members",
      allowMultiple: false,
      requiredMultipleChoices: null,
      publishedAt: futurePublish,
      closesAt: laterClose,
      choices: [
        { id: scheduledEntry?.choices[0]?.id ?? null, labelSv: "Option 1" },
        { id: scheduledEntry?.choices[1]?.id ?? null, labelSv: "Option 2" },
        { id: null, labelSv: "Option 3" },
      ],
    });
    expect(updatedSchedule.ok).toBe(true);

    const afterUpdate = await getPollAdmin(testEnv, created.questionId);
    expect(afterUpdate?.question.closesAt?.toISOString()).toBe(laterClose);
    expect(afterUpdate?.choices).toHaveLength(3);

    // Unpublish clears publishedAt back to draft
    expect(await updatePollStatus(testEnv, created.questionId, { publish: false })).toBe(true);
    const afterUnpublish = await getPollAdmin(testEnv, created.questionId);
    expect(afterUnpublish?.question.publishedAt).toBeNull();

    // Voter list returns voter names without exposing choiceId, and deletePollVoteAdmin removes a vote row
    const votedAt = new Date("2026-06-15T12:00:00.000Z");
    await db.insert(authUsers).values({
      id: "poll_voter_user",
      name: "Voter Alice",
      email: "voter-alice@example.invalid",
      username: "voter_alice",
      isActive: true,
      createdAt: votedAt,
      updatedAt: votedAt,
    });
    await db.insert(pollVotes).values({
      id: "poll_vote_row_1",
      questionId: created.questionId,
      choiceId: afterUpdate?.choices[0]?.id ?? null,
      userId: "poll_voter_user",
      createdAt: votedAt,
    });

    const withVoters = await getPollAdmin(testEnv, created.questionId);
    expect(withVoters?.voters).toHaveLength(1);
    expect(withVoters?.voters[0]).toEqual({
      id: "poll_vote_row_1",
      userId: "poll_voter_user",
      voterName: "Voter Alice",
      votedAt,
    });
    expect("choiceId" in (withVoters?.voters[0] ?? {})).toBe(false);

    // Wrong questionId is rejected cleanly
    expect(
      await deletePollVoteAdmin(testEnv, {
        questionId: "poll_open",
        voteId: "poll_vote_row_1",
      }),
    ).toEqual({ ok: false, code: "vote_not_found" });

    // Correct questionId removes the recorded vote
    expect(
      await deletePollVoteAdmin(testEnv, {
        questionId: created.questionId,
        voteId: "poll_vote_row_1",
      }),
    ).toEqual({ ok: true });
    const afterDeleteVote = await getPollAdmin(testEnv, created.questionId);
    expect(afterDeleteVote?.voters).toEqual([]);
  });
});
