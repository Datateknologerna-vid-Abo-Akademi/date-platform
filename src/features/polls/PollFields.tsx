import { Plus, X } from "lucide-react";
import { toAdminDateTimeInput } from "@/components/admin/admin-format";
import { type AdminLanguage, LanguageTabs } from "@/components/admin/language-tabs";
import { DateTimePicker } from "@/components/forms/date-time-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { helsinkiLocalToIso } from "@/platform/i18n/helsinki-time";
import type { getPollAdminFn } from "./server-fns";
import { type PollQuestionUpdateInput, pollUpdateErrorMessage } from "./validation";

type PollRestriction = PollQuestionUpdateInput["restriction"];
type PollEntry = NonNullable<Awaited<ReturnType<typeof getPollAdminFn>>>;

export type PollChoiceDraft = {
  id: string | null;
  labelSv: string;
  labelEn: string;
  labelFi: string;
  votes?: number;
};

export type PollDraft = {
  questionSv: string;
  questionEn: string;
  questionFi: string;
  restriction: PollRestriction;
  allowMultiple: boolean;
  requiredMultipleChoices: string;
  publishedAt: string;
  closesAt: string;
  choices: PollChoiceDraft[];
};

export const POLL_RESTRICTIONS: readonly { value: PollRestriction; label: string }[] = [
  { value: "anyone", label: "Anyone" },
  { value: "members", label: "Members" },
  { value: "ordinary_members", label: "Ordinary members" },
  { value: "voting_members", label: "Voting members" },
];

const RESTRICTION_HELP: Record<PollRestriction, string> = {
  anyone: "Anyone who opens the poll can vote.",
  members: "Signed-in members can vote.",
  ordinary_members: "Members with an ordinary membership can vote.",
  voting_members: "Members with voting rights can vote.",
};

const QUESTION_BY_LANGUAGE: Record<AdminLanguage, "questionSv" | "questionEn" | "questionFi"> = {
  sv: "questionSv",
  en: "questionEn",
  fi: "questionFi",
};

const CHOICE_BY_LANGUAGE: Record<AdminLanguage, "labelSv" | "labelEn" | "labelFi"> = {
  sv: "labelSv",
  en: "labelEn",
  fi: "labelFi",
};

const LANGUAGE_LABEL: Record<AdminLanguage, string> = { sv: "SV", en: "EN", fi: "FI" };

export function toRestriction(value: string): PollRestriction {
  return POLL_RESTRICTIONS.some((restriction) => restriction.value === value)
    ? (value as PollRestriction)
    : "members";
}

export function toPollDraft(entry: PollEntry): PollDraft {
  return {
    questionSv: entry.question.questionSv,
    questionEn: entry.question.questionEn ?? "",
    questionFi: entry.question.questionFi ?? "",
    restriction: toRestriction(entry.question.restriction),
    allowMultiple: entry.question.allowMultiple,
    requiredMultipleChoices:
      entry.question.requiredMultipleChoices === null
        ? ""
        : String(entry.question.requiredMultipleChoices),
    publishedAt: entry.question.publishedAt ? toAdminDateTimeInput(entry.question.publishedAt) : "",
    closesAt: entry.question.closesAt ? toAdminDateTimeInput(entry.question.closesAt) : "",
    choices: entry.choices.map((choice) => ({
      id: choice.id,
      labelSv: choice.labelSv,
      labelEn: choice.labelEn ?? "",
      labelFi: choice.labelFi ?? "",
      votes: choice.votes,
    })),
  };
}

export function emptyPollDraft(): PollDraft {
  return {
    questionSv: "",
    questionEn: "",
    questionFi: "",
    restriction: "members",
    allowMultiple: false,
    requiredMultipleChoices: "",
    publishedAt: "",
    closesAt: "",
    choices: [
      { id: null, labelSv: "", labelEn: "", labelFi: "" },
      { id: null, labelSv: "", labelEn: "", labelFi: "" },
    ],
  };
}

export function parseRequiredMultiple(value: string): number | null | "invalid" {
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  const parsed = Number.parseInt(trimmed, 10);
  if (Number.isNaN(parsed)) return "invalid";
  return parsed;
}

export function validatePollDraft(draft: PollDraft): {
  ok: boolean;
  error?: string;
  required: number | null;
  publishedAtIso: string | null;
  closesAtIso: string | null;
} {
  if (!draft.questionSv.trim()) {
    return {
      ok: false,
      error: "Enter the Swedish question before saving.",
      required: null,
      publishedAtIso: null,
      closesAtIso: null,
    };
  }
  if (draft.choices.length < 2 || draft.choices.length > 20) {
    return {
      ok: false,
      error: "A poll needs between 2 and 20 choices.",
      required: null,
      publishedAtIso: null,
      closesAtIso: null,
    };
  }
  if (draft.choices.some((choice) => !choice.labelSv.trim())) {
    return {
      ok: false,
      error: "Every choice needs a Swedish label.",
      required: null,
      publishedAtIso: null,
      closesAtIso: null,
    };
  }
  const required = draft.allowMultiple
    ? parseRequiredMultiple(draft.requiredMultipleChoices)
    : null;
  if (required === "invalid") {
    return {
      ok: false,
      error: pollUpdateErrorMessage("required_multiple_out_of_range"),
      required: null,
      publishedAtIso: null,
      closesAtIso: null,
    };
  }
  if (required !== null && (required < 1 || required > draft.choices.length)) {
    return {
      ok: false,
      error: pollUpdateErrorMessage("required_multiple_out_of_range"),
      required: null,
      publishedAtIso: null,
      closesAtIso: null,
    };
  }
  let publishedAtIso: string | null = null;
  if (draft.publishedAt.trim()) {
    const converted = helsinkiLocalToIso(draft.publishedAt);
    if (!converted) {
      return {
        ok: false,
        error: "Choose a valid publish date and time.",
        required,
        publishedAtIso: null,
        closesAtIso: null,
      };
    }
    publishedAtIso = converted;
  }
  let closesAtIso: string | null = null;
  if (draft.closesAt.trim()) {
    const converted = helsinkiLocalToIso(draft.closesAt);
    if (!converted) {
      return {
        ok: false,
        error: "Choose a valid closing date and time.",
        required,
        publishedAtIso,
        closesAtIso: null,
      };
    }
    closesAtIso = converted;
  }
  if (
    publishedAtIso &&
    closesAtIso &&
    new Date(closesAtIso).getTime() <= new Date(publishedAtIso).getTime()
  ) {
    return {
      ok: false,
      error: pollUpdateErrorMessage("close_not_after_publish"),
      required,
      publishedAtIso,
      closesAtIso,
    };
  }
  return { ok: true, required, publishedAtIso, closesAtIso };
}

export function PollFields({
  value,
  onChange,
  activeLanguage,
  onLanguageChange,
  votesLocked = false,
  idPrefix = "poll",
}: {
  value: PollDraft;
  onChange: (patch: Partial<PollDraft>) => void;
  activeLanguage: AdminLanguage;
  onLanguageChange: (language: AdminLanguage) => void;
  votesLocked?: boolean;
  idPrefix?: string;
}) {
  const questionField = QUESTION_BY_LANGUAGE[activeLanguage];
  const choiceField = CHOICE_BY_LANGUAGE[activeLanguage];
  const questionId = `${idPrefix}-question-${activeLanguage}`;

  function setChoiceLabel(index: number, label: string) {
    onChange({
      choices: value.choices.map((choice, choiceIndex) =>
        choiceIndex === index ? { ...choice, [choiceField]: label } : choice,
      ),
    });
  }

  function addChoice() {
    if (votesLocked || value.choices.length >= 20) return;
    onChange({
      choices: [...value.choices, { id: null, labelSv: "", labelEn: "", labelFi: "" }],
    });
  }

  function removeChoice(index: number) {
    if (votesLocked || value.choices.length <= 2) return;
    onChange({
      choices: value.choices.filter((_choice, choiceIndex) => choiceIndex !== index),
    });
  }

  return (
    <div className="space-y-5">
      <div>
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
          <label className="text-xs font-semibold text-[var(--foreground)]" htmlFor={questionId}>
            Question ({LANGUAGE_LABEL[activeLanguage]})
          </label>
          <LanguageTabs
            label="Poll content language"
            languages={["sv", "en", "fi"]}
            active={activeLanguage}
            onChange={onLanguageChange}
            filled={{
              sv: Boolean(value.questionSv.trim()),
              en: Boolean(value.questionEn.trim()),
              fi: Boolean(value.questionFi.trim()),
            }}
          />
        </div>
        <Input
          id={questionId}
          required={activeLanguage === "sv"}
          maxLength={200}
          value={value[questionField]}
          onChange={(event) => onChange({ [questionField]: event.target.value })}
        />
        <p className="admin-help">
          Switch language with the tabs. Swedish is required; English and Finnish are optional.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="admin-label" htmlFor={`${idPrefix}-restriction`}>
          Who can vote
          <select
            id={`${idPrefix}-restriction`}
            className="admin-input"
            value={value.restriction}
            onChange={(event) => onChange({ restriction: event.target.value as PollRestriction })}
          >
            {POLL_RESTRICTIONS.map((restriction) => (
              <option key={restriction.value} value={restriction.value}>
                {restriction.label}
              </option>
            ))}
          </select>
          <span className="admin-help">{RESTRICTION_HELP[value.restriction]}</span>
        </label>
        <div>
          <span className="admin-label">Voting rules</span>
          <div className="flex flex-wrap items-center gap-4 pt-1.5 text-sm text-stone-700">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={value.allowMultiple}
                onChange={(event) => onChange({ allowMultiple: event.target.checked })}
              />
              Allow multiple choices
            </label>
            {value.allowMultiple ? (
              <label className="flex items-center gap-2" htmlFor={`${idPrefix}-required`}>
                Required
                <Input
                  id={`${idPrefix}-required`}
                  type="number"
                  min={1}
                  max={20}
                  placeholder="Optional"
                  className="h-8 w-24"
                  value={value.requiredMultipleChoices}
                  onChange={(event) => onChange({ requiredMultipleChoices: event.target.value })}
                />
              </label>
            ) : null}
          </div>
          <p className="admin-help">
            {value.allowMultiple
              ? "Voters can select multiple choices. Leave Required blank to accept any number."
              : "Each voter can select exactly one choice."}
          </p>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="admin-label" htmlFor={`${idPrefix}-published-at`}>
          Publish time (optional)
          <DateTimePicker
            variant="admin"
            id={`${idPrefix}-published-at`}
            value={value.publishedAt}
            onChange={(nextValue) => onChange({ publishedAt: nextValue })}
          />
          <span className="admin-help">
            Helsinki time. Set a future time to schedule publication, or leave blank for a draft.
          </span>
        </label>
        <label className="admin-label" htmlFor={`${idPrefix}-closes-at`}>
          Closing time (optional)
          <DateTimePicker
            variant="admin"
            id={`${idPrefix}-closes-at`}
            value={value.closesAt}
            onChange={(nextValue) => onChange({ closesAt: nextValue })}
          />
          <span className="admin-help">
            Helsinki time. Voting closes automatically once this time passes.
          </span>
        </label>
      </div>

      <fieldset className="rounded-xl border border-[var(--border)] p-4">
        <legend className="px-1 text-xs font-semibold text-stone-600">
          Choices ({LANGUAGE_LABEL[activeLanguage]})
        </legend>
        <p className="admin-help">
          Enter at least two choices. Labels can differ for each language. Choice order follows the
          list below.
        </p>
        <div className="mt-3 space-y-2">
          {value.choices.map((choice, index) => (
            <div key={choice.id ?? `new-${index}`} className="flex items-center gap-2">
              <span className="w-5 shrink-0 text-right text-xs text-stone-400">{index + 1}</span>
              <Input
                aria-label={`Choice ${index + 1}`}
                required={activeLanguage === "sv"}
                maxLength={200}
                value={choice[choiceField]}
                onChange={(event) => setChoiceLabel(index, event.target.value)}
              />
              {choice.votes !== undefined ? (
                <span className="shrink-0 rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-medium text-stone-500">
                  {choice.votes} {choice.votes === 1 ? "vote" : "votes"}
                </span>
              ) : null}
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-label={`Remove choice ${index + 1}`}
                disabled={votesLocked || value.choices.length <= 2}
                onClick={() => removeChoice(index)}
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </div>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={votesLocked || value.choices.length >= 20}
            onClick={addChoice}
          >
            <Plus className="h-3.5 w-3.5" /> Add choice
          </Button>
          {votesLocked ? (
            <p className="text-xs text-stone-500">
              This poll already has votes. Labels can change, but choices cannot be added or
              removed.
            </p>
          ) : null}
        </div>
      </fieldset>
    </div>
  );
}
