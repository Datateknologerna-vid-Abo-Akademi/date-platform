import { describe, expect, it } from "vitest";
import {
  allocateStep10AttendeeNumbers,
  evaluateEventCapacity,
  getRegistrationCancelDeadline,
  getRegistrationChangeDeadline,
  isRegistrationOpen,
  validateDynamicRegistrationAnswers,
} from "@/features/events/validation";
import { validatePollVote } from "@/features/polls/validation";
import type { AuthActor } from "@/platform/permissions";

const ordinaryMember: AuthActor = {
  id: "u-ord",
  isActive: true,
  isSuperuser: false,
  staffGroups: [],
  permissionProfile: "ordinary",
  hasActiveSubscription: true,
  archiveAccessEligible: true,
  twoFactorVerified: false,
};

const nonVotingMember: AuthActor = {
  ...ordinaryMember,
  id: "u-nonvote",
  permissionProfile: "non_voting",
};

const freshmanMember: AuthActor = {
  ...ordinaryMember,
  id: "u-gulis",
  permissionProfile: "freshman",
};

describe("Polls parity (7-step validation order, forged choices, eligibility, room presence)", () => {
  const now = new Date("2026-11-15T12:00:00Z");
  const baseQuestion = {
    id: "q-1",
    restriction: "ordinary_members",
    allowMultiple: false,
    requiredMultipleChoices: null,
    ended: false,
    publishedAt: new Date("2026-11-15T10:00:00Z"),
    closesAt: new Date("2026-11-15T18:00:00Z"),
  };
  const validChoices = new Set(["c-1", "c-2", "c-3"]);

  it("rejects forged choice IDs from another poll and duplicate choice IDs", () => {
    expect(
      validatePollVote({
        question: baseQuestion,
        validChoiceIds: validChoices,
        selectedChoiceIds: ["c-other-poll"],
        actor: ordinaryMember,
        hasAlreadyVoted: false,
        now,
      }),
    ).toEqual({ ok: false, code: "invalid_choice" });

    expect(
      validatePollVote({
        question: { ...baseQuestion, allowMultiple: true, requiredMultipleChoices: 2 },
        validChoiceIds: validChoices,
        selectedChoiceIds: ["c-1", "c-1"],
        actor: ordinaryMember,
        hasAlreadyVoted: false,
        now,
      }),
    ).toEqual({ ok: false, code: "invalid_choice" });
  });

  it("enforces exact requiredMultipleChoices and single-choice constraints", () => {
    expect(
      validatePollVote({
        question: baseQuestion,
        validChoiceIds: validChoices,
        selectedChoiceIds: ["c-1", "c-2"],
        actor: ordinaryMember,
        hasAlreadyVoted: false,
        now,
      }),
    ).toEqual({ ok: false, code: "multiple_not_allowed" });

    const multiQuestion = { ...baseQuestion, allowMultiple: true, requiredMultipleChoices: 2 };
    expect(
      validatePollVote({
        question: multiQuestion,
        validChoiceIds: validChoices,
        selectedChoiceIds: ["c-1"],
        actor: ordinaryMember,
        hasAlreadyVoted: false,
        now,
      }),
    ).toEqual({ ok: false, code: "wrong_choice_count" });

    expect(
      validatePollVote({
        question: multiQuestion,
        validChoiceIds: validChoices,
        selectedChoiceIds: ["c-1", "c-3"],
        actor: ordinaryMember,
        hasAlreadyVoted: false,
        now,
      }),
    ).toEqual({ ok: true, normalizedChoiceIds: ["c-1", "c-3"] });
  });

  it("excludes non_voting and freshman from ordinary_members polls, but allows them in members polls", () => {
    expect(
      validatePollVote({
        question: baseQuestion,
        validChoiceIds: validChoices,
        selectedChoiceIds: ["c-1"],
        actor: nonVotingMember,
        hasAlreadyVoted: false,
        now,
      }),
    ).toEqual({ ok: false, code: "not_authorized" });

    expect(
      validatePollVote({
        question: baseQuestion,
        validChoiceIds: validChoices,
        selectedChoiceIds: ["c-1"],
        actor: freshmanMember,
        hasAlreadyVoted: false,
        now,
      }),
    ).toEqual({ ok: false, code: "not_authorized" });

    expect(
      validatePollVote({
        question: { ...baseQuestion, restriction: "members" },
        validChoiceIds: validChoices,
        selectedChoiceIds: ["c-1"],
        actor: nonVotingMember,
        hasAlreadyVoted: false,
        now,
      }),
    ).toEqual({ ok: true, normalizedChoiceIds: ["c-1"] });

    // Senior profile can vote in members polls, but not ordinary_members or voting_members polls
    const seniorMember: AuthActor = {
      ...ordinaryMember,
      id: "u-senior",
      permissionProfile: "senior",
    };
    expect(
      validatePollVote({
        question: { ...baseQuestion, restriction: "members" },
        validChoiceIds: validChoices,
        selectedChoiceIds: ["c-1"],
        actor: { ...seniorMember, hasActiveSubscription: false },
        hasAlreadyVoted: false,
        now,
      }),
    ).toEqual({ ok: true, normalizedChoiceIds: ["c-1"] });

    expect(
      validatePollVote({
        question: baseQuestion,
        validChoiceIds: validChoices,
        selectedChoiceIds: ["c-1"],
        actor: seniorMember,
        hasAlreadyVoted: false,
        now,
      }),
    ).toEqual({ ok: false, code: "not_authorized" });

    // Active subscription is required only for voting_members, not ordinary_members
    const unpaidOrdinary: AuthActor = { ...ordinaryMember, hasActiveSubscription: false };
    expect(
      validatePollVote({
        question: { ...baseQuestion, restriction: "ordinary_members" },
        validChoiceIds: validChoices,
        selectedChoiceIds: ["c-1"],
        actor: unpaidOrdinary,
        hasAlreadyVoted: false,
        now,
      }),
    ).toEqual({ ok: true, normalizedChoiceIds: ["c-1"] });

    expect(
      validatePollVote({
        question: { ...baseQuestion, restriction: "voting_members" },
        validChoiceIds: validChoices,
        selectedChoiceIds: ["c-1"],
        actor: unpaidOrdinary,
        hasAlreadyVoted: false,
        now,
      }),
    ).toEqual({ ok: false, code: "not_authorized" });
  });

  it("evaluates room presence strictly AFTER authorization and already-voted checks", () => {
    // Unauthorized user gets not_authorized (NOT not_present)
    expect(
      validatePollVote({
        question: baseQuestion,
        validChoiceIds: validChoices,
        selectedChoiceIds: ["c-1"],
        actor: freshmanMember,
        hasAlreadyVoted: false,
        requiresRoomPresence: true,
        isPresentInRoom: false,
        now,
      }),
    ).toEqual({ ok: false, code: "not_authorized" });

    // User who already voted gets already_voted (NOT not_present)
    expect(
      validatePollVote({
        question: baseQuestion,
        validChoiceIds: validChoices,
        selectedChoiceIds: ["c-1"],
        actor: ordinaryMember,
        hasAlreadyVoted: true,
        requiresRoomPresence: true,
        isPresentInRoom: false,
        now,
      }),
    ).toEqual({ ok: false, code: "already_voted" });

    // Authorized user who hasn't voted and is not in room gets not_present
    expect(
      validatePollVote({
        question: baseQuestion,
        validChoiceIds: validChoices,
        selectedChoiceIds: ["c-1"],
        actor: ordinaryMember,
        hasAlreadyVoted: false,
        requiresRoomPresence: true,
        isPresentInRoom: false,
        now,
      }),
    ).toEqual({ ok: false, code: "not_present" });
  });
});

describe("Events parity (windows, deadlines, dynamic registration form builder, step-10 numbering)", () => {
  it("computes change and cancel deadlines with eventDateEnd capping", () => {
    const eventEnd = new Date("2026-12-01T22:00:00Z");
    const earlierDeadline = new Date("2026-11-28T20:00:00Z");
    const laterDeadline = new Date("2026-12-05T20:00:00Z");

    expect(
      getRegistrationChangeDeadline({ signUpDeadline: earlierDeadline, eventDateEnd: eventEnd }),
    ).toEqual(earlierDeadline);
    expect(
      getRegistrationChangeDeadline({ signUpDeadline: laterDeadline, eventDateEnd: eventEnd }),
    ).toEqual(eventEnd);
    expect(
      getRegistrationCancelDeadline({
        signUpCancelling: false,
        signUpCancellingDeadline: earlierDeadline,
        signUpDeadline: earlierDeadline,
        eventDateEnd: eventEnd,
      }),
    ).toBeNull();
    expect(
      getRegistrationCancelDeadline({
        signUpCancelling: true,
        signUpCancellingDeadline: null,
        signUpDeadline: earlierDeadline,
        eventDateEnd: eventEnd,
      }),
    ).toEqual(earlierDeadline);
  });

  it("opens member registration earlier than public registration and enforces child caps vs reserve overflow", () => {
    const baseEvent = {
      publishedAt: new Date("2026-11-01T00:00:00Z"),
      eventDateEnd: new Date("2026-12-01T22:00:00Z"),
      signUpEnabled: true,
      signUpMembersOnly: false,
      signUpOpenMembers: new Date("2026-11-10T10:00:00Z"),
      signUpOpenOthers: new Date("2026-11-12T10:00:00Z"),
      signUpDeadline: new Date("2026-11-25T20:00:00Z"),
      signUpCancelling: true,
      signUpCancellingDeadline: null,
      signUpMaxParticipants: 50,
      parentEventId: null,
    };

    const memberWindowNow = new Date("2026-11-11T10:00:00Z");
    expect(isRegistrationOpen(baseEvent, { isMember: true, now: memberWindowNow })).toBe(true);
    expect(isRegistrationOpen(baseEvent, { isMember: false, now: memberWindowNow })).toBe(false);

    // Parent/standalone overflows onto reserve list; child event hard-blocks
    expect(
      evaluateEventCapacity({ signUpMaxParticipants: 10, parentEventId: null }, 10, 1),
    ).toEqual({
      allowed: true,
      isReserveOverflow: true,
      remainingSpots: 0,
    });
    expect(
      evaluateEventCapacity({ signUpMaxParticipants: 10, parentEventId: "parent-1" }, 10, 1),
    ).toEqual({
      allowed: false,
      reason: "child_event_full",
      remainingSpots: 0,
    });

    // Step-10 numbering handles manual legacy non-step-10 numbers cleanly
    expect(allocateStep10AttendeeNumbers(20, 27, 2)).toEqual({
      nextCounter: 40,
      assignedNumbers: [30, 40],
    });
  });

  it("validates dynamic event form fields (required, select allowlist, checkbox, number, maxLength)", () => {
    const fields = [
      {
        name: "diet",
        fieldType: "select",
        required: true,
        choices: ["Normal", "Vegan", "Gluten-free"],
      },
      { name: "song_wish", fieldType: "text", required: false, maxLength: 40 },
      { name: "age", fieldType: "number", required: true },
      { name: "photo_consent", fieldType: "checkbox", required: true },
    ];

    expect(
      validateDynamicRegistrationAnswers(fields, {
        diet: "Vegan",
        song_wish: "Helan går",
        age: "23",
        photo_consent: true,
      }),
    ).toEqual({
      ok: true,
      cleaned: { diet: "Vegan", song_wish: "Helan går", age: 23, photo_consent: true },
    });

    expect(
      validateDynamicRegistrationAnswers(fields, {
        diet: "Forged Option",
        age: "23",
        photo_consent: true,
      }),
    ).toEqual({ ok: false, code: "invalid_choice", field: "diet" });

    expect(
      validateDynamicRegistrationAnswers(fields, {
        diet: "Normal",
        age: "not-a-number",
        photo_consent: true,
      }),
    ).toEqual({ ok: false, code: "invalid_number", field: "age" });

    expect(
      validateDynamicRegistrationAnswers(fields, {
        diet: "Normal",
        age: "21",
        photo_consent: false,
      }),
    ).toEqual({ ok: false, code: "missing_required_field", field: "photo_consent" });
  });
});
