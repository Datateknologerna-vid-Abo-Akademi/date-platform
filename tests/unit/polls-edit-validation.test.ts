import { describe, expect, it } from "vitest";
import {
  planPollChoiceChanges,
  pollUpdateErrorMessage,
  resolveRequiredMultipleChoices,
} from "@/features/polls/validation";

describe("Poll editing helpers", () => {
  describe("planPollChoiceChanges", () => {
    it("allows adding, removing and renaming choices while the poll has no votes", () => {
      const plan = planPollChoiceChanges({
        existingChoices: [
          { id: "choice-a", votes: 0 },
          { id: "choice-b", votes: 0 },
        ],
        requestedChoices: [
          { id: "choice-a", labelSv: "Renamed" },
          { id: null, labelSv: "New choice" },
        ],
        totalVotes: 0,
      });

      expect(plan.ok).toBe(true);
      if (!plan.ok) return;
      expect(plan.updates).toEqual([{ id: "choice-a", labelSv: "Renamed", sortOrder: 0 }]);
      expect(plan.inserts).toEqual([{ labelSv: "New choice", sortOrder: 1 }]);
      expect(plan.deleteIds).toEqual(["choice-b"]);
    });

    it("only relabels existing choices and keeps their position when votes exist", () => {
      const plan = planPollChoiceChanges({
        existingChoices: [
          { id: "choice-a", votes: 3 },
          { id: "choice-b", votes: 1 },
        ],
        requestedChoices: [
          { id: "choice-b", labelSv: "Second" },
          { id: "choice-a", labelSv: "First" },
        ],
        totalVotes: 4,
      });

      expect(plan.ok).toBe(true);
      if (!plan.ok) return;
      expect(plan.inserts).toEqual([]);
      expect(plan.deleteIds).toEqual([]);
      expect(plan.updates).toEqual([
        { id: "choice-b", labelSv: "Second", sortOrder: 0 },
        { id: "choice-a", labelSv: "First", sortOrder: 1 },
      ]);
    });

    it("rejects removing a choice once votes exist", () => {
      const plan = planPollChoiceChanges({
        existingChoices: [
          { id: "choice-a", votes: 2 },
          { id: "choice-b", votes: 0 },
        ],
        requestedChoices: [{ id: "choice-a", labelSv: "First" }],
        totalVotes: 2,
      });

      expect(plan).toEqual({ ok: false, code: "choice_removal_with_votes" });
    });

    it("rejects adding a choice once votes exist", () => {
      const plan = planPollChoiceChanges({
        existingChoices: [{ id: "choice-a", votes: 2 }],
        requestedChoices: [
          { id: "choice-a", labelSv: "First" },
          { id: null, labelSv: "Late addition" },
        ],
        totalVotes: 2,
      });

      expect(plan).toEqual({ ok: false, code: "choice_addition_with_votes" });
    });

    it("rejects a choice that belongs to another poll", () => {
      const plan = planPollChoiceChanges({
        existingChoices: [{ id: "choice-a", votes: 0 }],
        requestedChoices: [
          { id: "choice-a", labelSv: "First" },
          { id: "foreign-choice", labelSv: "Forged" },
        ],
        totalVotes: 0,
      });

      expect(plan).toEqual({ ok: false, code: "unknown_choice" });
    });

    it("rejects the same existing choice twice", () => {
      const plan = planPollChoiceChanges({
        existingChoices: [
          { id: "choice-a", votes: 0 },
          { id: "choice-b", votes: 0 },
        ],
        requestedChoices: [
          { id: "choice-a", labelSv: "First" },
          { id: "choice-a", labelSv: "First again" },
        ],
        totalVotes: 0,
      });

      expect(plan).toEqual({ ok: false, code: "duplicate_choice" });
    });
  });

  describe("resolveRequiredMultipleChoices", () => {
    it("clears the requirement for single-choice polls", () => {
      expect(resolveRequiredMultipleChoices(false, 3, 4)).toEqual({ ok: true, value: null });
    });

    it("keeps an optional count for multiple-choice polls", () => {
      expect(resolveRequiredMultipleChoices(true, null, 4)).toEqual({ ok: true, value: null });
      expect(resolveRequiredMultipleChoices(true, undefined, 4)).toEqual({ ok: true, value: null });
    });

    it("accepts a count within the number of choices", () => {
      expect(resolveRequiredMultipleChoices(true, 2, 4)).toEqual({ ok: true, value: 2 });
      expect(resolveRequiredMultipleChoices(true, 4, 4)).toEqual({ ok: true, value: 4 });
    });

    it("rejects counts outside the number of choices", () => {
      expect(resolveRequiredMultipleChoices(true, 5, 4)).toEqual({
        ok: false,
        code: "required_multiple_out_of_range",
      });
      expect(resolveRequiredMultipleChoices(true, 0, 4)).toEqual({
        ok: false,
        code: "required_multiple_out_of_range",
      });
    });
  });

  it("maps poll update error codes to admin-facing messages", () => {
    expect(pollUpdateErrorMessage("choice_removal_with_votes")).toContain("cannot be removed");
    expect(pollUpdateErrorMessage("choice_addition_with_votes")).toContain("cannot be added");
    expect(pollUpdateErrorMessage("duplicate_choice")).toContain("twice");
    expect(pollUpdateErrorMessage("required_multiple_out_of_range")).toContain("between 1");
    expect(pollUpdateErrorMessage("close_not_after_publish")).toContain("after the publish time");
    expect(pollUpdateErrorMessage("unexpected_code")).toBe("Could not save the poll.");
  });
});
