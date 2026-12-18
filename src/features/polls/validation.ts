import { z } from "zod";
import { type AuthActor, canVoteInPoll, type PollRestriction } from "@/platform/permissions";

export interface PollQuestionLike {
  id: string;
  restriction: PollRestriction | string;
  allowMultiple: boolean;
  requiredMultipleChoices: number | null;
  ended: boolean;
  publishedAt: Date | null;
  closesAt: Date | null;
}

export type PollVoteValidationResult =
  | { ok: true; normalizedChoiceIds: string[] }
  | {
      ok: false;
      code:
        | "poll_ended"
        | "no_choice_selected"
        | "multiple_not_allowed"
        | "wrong_choice_count"
        | "invalid_choice"
        | "not_authorized"
        | "already_voted"
        | "not_present";
    };

export const ANYONE_POLL_VOTE_LIMIT = 10;
export const ANYONE_POLL_VOTE_WINDOW_SECONDS = 10 * 60;

export function anyonePollVoteRateLimitKey(
  questionId: string,
  actorId: string | null,
  clientKey: string | null | undefined,
): string {
  if (actorId) {
    return `poll:anyone-vote:${questionId}:user:${actorId}`;
  }
  const normalizedClient = (clientKey ?? "").trim().toLowerCase() || "unknown";
  return `poll:anyone-vote:${questionId}:ip:${normalizedClient}`;
}

export type PollAdminStatus = "Draft" | "Scheduled" | "Open" | "Ended";

export function formatPollRestriction(restriction: string, locale: "sv" | "en" | "fi"): string {
  switch (restriction) {
    case "anyone":
      return locale === "en" ? "Anyone" : locale === "fi" ? "Kaikki" : "Alla";
    case "members":
      return locale === "en" ? "Members" : locale === "fi" ? "Jäsenet" : "Medlemmar";
    case "ordinary_members":
      return locale === "en"
        ? "Ordinary members"
        : locale === "fi"
          ? "Varsinaiset jäsenet"
          : "Ordinarie medlemmar";
    case "voting_members":
      return locale === "en"
        ? "Voting members"
        : locale === "fi"
          ? "Äänioikeutetut jäsenet"
          : "Röstberättigade medlemmar";
    default:
      return restriction;
  }
}

export function pollStatusLabel(
  status: PollAdminStatus | "draft" | "scheduled" | "open" | "ended",
): PollAdminStatus {
  switch (status) {
    case "draft":
    case "Draft":
      return "Draft";
    case "scheduled":
    case "Scheduled":
      return "Scheduled";
    case "open":
    case "Open":
      return "Open";
    case "ended":
    case "Ended":
      return "Ended";
  }
}

export function getPollAdminStatusStyle(status: PollAdminStatus): {
  tone: "success" | "info" | "neutral" | "warning";
  dotClass: string;
} {
  if (status === "Open") return { tone: "success", dotClass: "bg-emerald-500" };
  if (status === "Scheduled") return { tone: "info", dotClass: "bg-sky-500" };
  if (status === "Draft") return { tone: "neutral", dotClass: "bg-stone-400" };
  return { tone: "warning", dotClass: "bg-amber-500" };
}

function toTimestampMs(value: Date | string | null | undefined): number | null {
  if (!value) return null;
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

export function isPollClosed(
  question: { ended: boolean; closesAt?: Date | string | null },
  now: Date = new Date(),
): boolean {
  if (question.ended) return true;
  const closesMs = toTimestampMs(question.closesAt);
  return closesMs !== null && closesMs <= now.getTime();
}

export function getPollAdminStatus(
  question: {
    publishedAt: Date | string | null;
    closesAt?: Date | string | null;
    ended: boolean;
  },
  now: Date = new Date(),
): PollAdminStatus {
  const publishedMs = toTimestampMs(question.publishedAt);
  if (publishedMs === null) return "Draft";
  if (isPollClosed(question, now)) return "Ended";
  if (publishedMs > now.getTime()) return "Scheduled";
  return "Open";
}

/**
 * Enforces the exact Django `polls/vote.py::validate_vote()` validation order:
 * 1. Poll not ended and not past `closesAt`
 * 2. At least one choice selected
 * 3. Single-choice vs exact `requiredMultipleChoices` count
 * 4. Deduplicate choices & verify all choice IDs belong to this question
 * 5. Authorization via `canVoteInPoll` (attendance-linked polls always require authentication)
 * 6. Member has not already voted (enforced unless `restriction === "anyone"` and not attendance-linked)
 * 7. Room-only meeting presence (deliberately last so auth/already-voted errors are not masked)
 */
export function validatePollVote(params: {
  question: PollQuestionLike;
  validChoiceIds: ReadonlySet<string>;
  selectedChoiceIds: string[];
  actor: AuthActor | null;
  hasAlreadyVoted: boolean;
  requiresRoomPresence?: boolean;
  isPresentInRoom?: boolean;
  now?: Date;
}): PollVoteValidationResult {
  const now = params.now ?? new Date();
  const { question } = params;

  if (
    isPollClosed(question, now) ||
    !question.publishedAt ||
    question.publishedAt.getTime() > now.getTime()
  ) {
    return { ok: false, code: "poll_ended" };
  }

  const trimmed = params.selectedChoiceIds.map((id) => id.trim()).filter(Boolean);
  if (trimmed.length === 0) {
    return { ok: false, code: "no_choice_selected" };
  }

  // Reject duplicate choice IDs in the same submission (Django alias/duplicate guard)
  const uniqueIds = Array.from(new Set(trimmed));
  if (uniqueIds.length !== trimmed.length) {
    return { ok: false, code: "invalid_choice" };
  }

  if (!question.allowMultiple && uniqueIds.length > 1) {
    return { ok: false, code: "multiple_not_allowed" };
  }

  if (
    question.allowMultiple &&
    question.requiredMultipleChoices !== null &&
    uniqueIds.length !== question.requiredMultipleChoices
  ) {
    return { ok: false, code: "wrong_choice_count" };
  }

  for (const choiceId of uniqueIds) {
    if (!params.validChoiceIds.has(choiceId)) {
      return { ok: false, code: "invalid_choice" };
    }
  }

  const restriction = (
    question.restriction === "anyone" ||
    question.restriction === "members" ||
    question.restriction === "ordinary_members" ||
    question.restriction === "voting_members"
      ? question.restriction
      : "members"
  ) satisfies PollRestriction;

  const requiresSingleVote = restriction !== "anyone" || Boolean(params.requiresRoomPresence);

  if (!canVoteInPoll(params.actor, restriction) || (params.requiresRoomPresence && !params.actor)) {
    return { ok: false, code: "not_authorized" };
  }

  if (requiresSingleVote && params.hasAlreadyVoted) {
    return { ok: false, code: "already_voted" };
  }

  if (params.requiresRoomPresence && !params.isPresentInRoom) {
    return { ok: false, code: "not_present" };
  }

  return { ok: true, normalizedChoiceIds: uniqueIds };
}

export const PollQuestionInputSchema = z.object({
  questionSv: z.string().trim().min(1).max(200),
  questionEn: z.string().trim().max(200).optional(),
  questionFi: z.string().trim().max(200).optional(),
  restriction: z.enum(["anyone", "members", "ordinary_members", "voting_members"]),
  allowMultiple: z.boolean().default(false),
  requiredMultipleChoices: z.number().int().min(1).max(20).nullable().default(null),
  choices: z
    .array(
      z.object({
        labelSv: z.string().trim().min(1).max(200),
        labelEn: z.string().trim().max(200).optional(),
        labelFi: z.string().trim().max(200).optional(),
      }),
    )
    .min(2)
    .max(20),
  publishImmediately: z.boolean().default(true),
  publishedAt: z.string().datetime().nullable().optional(),
  closesAt: z.string().datetime().nullable().optional(),
});

export const PollQuestionUpdateSchema = z.object({
  questionId: z.string().min(1),
  questionSv: z.string().trim().min(1).max(200),
  questionEn: z.string().trim().max(200).optional(),
  questionFi: z.string().trim().max(200).optional(),
  restriction: z.enum(["anyone", "members", "ordinary_members", "voting_members"]),
  allowMultiple: z.boolean(),
  requiredMultipleChoices: z.number().int().min(1).max(20).nullable().optional(),
  publishedAt: z.string().datetime().nullable().optional(),
  closesAt: z.string().datetime().nullable().optional(),
  choices: z
    .array(
      z.object({
        id: z.string().min(1).nullable().optional(),
        labelSv: z.string().trim().min(1).max(200),
        labelEn: z.string().trim().max(200).optional(),
        labelFi: z.string().trim().max(200).optional(),
      }),
    )
    .min(2)
    .max(20),
});

export type PollQuestionUpdateInput = z.infer<typeof PollQuestionUpdateSchema>;

export function pollUpdateErrorMessage(code: string): string {
  switch (code) {
    case "poll_not_found":
      return "This poll no longer exists.";
    case "polls_disabled":
      return "Polls are disabled for this association.";
    case "unknown_choice":
      return "A choice does not belong to this poll.";
    case "duplicate_choice":
      return "The same choice was submitted twice.";
    case "choice_removal_with_votes":
      return "This poll already has votes, so choices cannot be removed.";
    case "choice_addition_with_votes":
      return "This poll already has votes, so new choices cannot be added.";
    case "required_multiple_out_of_range":
      return "Required selections must be between 1 and the number of choices.";
    case "close_not_after_publish":
      return "Closing time must be after the publish time.";
    default:
      return "Could not save the poll.";
  }
}

/**
 * Normalizes `requiredMultipleChoices` for storage: single-choice polls never keep a
 * required count, and a multiple-choice count must fit the number of choices offered.
 */
export function resolveRequiredMultipleChoices(
  allowMultiple: boolean,
  required: number | null | undefined,
  choiceCount: number,
): { ok: true; value: number | null } | { ok: false; code: "required_multiple_out_of_range" } {
  if (!allowMultiple) {
    return { ok: true, value: null };
  }
  if (required === null || required === undefined) {
    return { ok: true, value: null };
  }
  if (!Number.isInteger(required) || required < 1 || required > choiceCount) {
    return { ok: false, code: "required_multiple_out_of_range" };
  }
  return { ok: true, value: required };
}

export interface PollChoiceChangeInsert {
  labelSv: string;
  labelEn?: string;
  labelFi?: string;
  sortOrder: number;
}

export interface PollChoiceChangeUpdate {
  id: string;
  labelSv: string;
  labelEn?: string;
  labelFi?: string;
  sortOrder: number;
}

export type PollChoiceChangePlan =
  | {
      ok: true;
      inserts: PollChoiceChangeInsert[];
      updates: PollChoiceChangeUpdate[];
      deleteIds: string[];
    }
  | {
      ok: false;
      code:
        | "unknown_choice"
        | "duplicate_choice"
        | "choice_removal_with_votes"
        | "choice_addition_with_votes";
    };

/**
 * Plans the choice-level writes for an edited poll while preserving vote totals.
 *
 * Vote counts live on `poll_choices.votes`, so choices that already carry votes can only
 * have their label and ordering changed. Adding or removing choices is allowed solely
 * while the poll has no votes at all.
 */
export function planPollChoiceChanges(input: {
  existingChoices: readonly { id: string; votes: number }[];
  requestedChoices: readonly {
    id?: string | null;
    labelSv: string;
    labelEn?: string;
    labelFi?: string;
  }[];
  totalVotes: number;
}): PollChoiceChangePlan {
  const existingIds = new Set(input.existingChoices.map((choice) => choice.id));
  const requestedIds = new Set<string>();

  for (const choice of input.requestedChoices) {
    if (!choice.id) continue;
    if (!existingIds.has(choice.id)) {
      return { ok: false, code: "unknown_choice" };
    }
    if (requestedIds.has(choice.id)) {
      return { ok: false, code: "duplicate_choice" };
    }
    requestedIds.add(choice.id);
  }

  const inserts: PollChoiceChangeInsert[] = [];
  const updates: PollChoiceChangeUpdate[] = [];
  input.requestedChoices.forEach((choice, index) => {
    if (choice.id) {
      const update: PollChoiceChangeUpdate = {
        id: choice.id,
        labelSv: choice.labelSv,
        sortOrder: index,
      };
      if (choice.labelEn !== undefined) update.labelEn = choice.labelEn;
      if (choice.labelFi !== undefined) update.labelFi = choice.labelFi;
      updates.push(update);
    } else {
      const insert: PollChoiceChangeInsert = { labelSv: choice.labelSv, sortOrder: index };
      if (choice.labelEn !== undefined) insert.labelEn = choice.labelEn;
      if (choice.labelFi !== undefined) insert.labelFi = choice.labelFi;
      inserts.push(insert);
    }
  });

  const deleteIds = input.existingChoices
    .filter((choice) => !requestedIds.has(choice.id))
    .map((choice) => choice.id);

  if (input.totalVotes > 0) {
    if (deleteIds.length > 0) {
      return { ok: false, code: "choice_removal_with_votes" };
    }
    if (inserts.length > 0) {
      return { ok: false, code: "choice_addition_with_votes" };
    }
  }

  return { ok: true, inserts, updates, deleteIds };
}
