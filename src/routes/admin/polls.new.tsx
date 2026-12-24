import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ListChecks } from "lucide-react";
import * as React from "react";
import { AdminAccessDenied, AdminBackLink } from "@/components/admin/admin-chrome";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import type { AdminLanguage } from "@/components/admin/language-tabs";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import {
  emptyPollDraft,
  type PollDraft,
  PollFields,
  validatePollDraft,
} from "@/features/polls/PollFields";
import { createPollQuestionFn } from "@/features/polls/server-fns";
import { pollUpdateErrorMessage } from "@/features/polls/validation";

export const Route = createFileRoute("/admin/polls/new")({
  loader: ({ context }) => ({
    canAdd: context.adminAccess.permissions.includes("polls.poll.add"),
  }),
  component: AdminPollNewPage,
});

function AdminPollNewPage() {
  const { canAdd } = Route.useLoaderData();
  const navigate = useNavigate();
  const [draft, setDraft] = React.useState<PollDraft>(emptyPollDraft);
  const [activeLanguage, setActiveLanguage] = React.useState<AdminLanguage>("sv");
  const [publishImmediately, setPublishImmediately] = React.useState(true);
  const { error, setError, busy, clearMessages, run } = useAdminFormAction();

  function patchDraft(patch: Partial<PollDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  }

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    clearMessages();
    const validation = validatePollDraft(draft);
    if (!validation.ok) {
      setActiveLanguage("sv");
      setError(validation.error ?? "Check the poll fields.");
      return;
    }
    const hasScheduledPublish = Boolean(validation.publishedAtIso);
    await run(
      async () => {
        const result = await createPollQuestionFn({
          data: {
            questionSv: draft.questionSv,
            questionEn: draft.questionEn.trim() || undefined,
            questionFi: draft.questionFi.trim() || undefined,
            restriction: draft.restriction,
            allowMultiple: draft.allowMultiple,
            requiredMultipleChoices: validation.required,
            publishImmediately: hasScheduledPublish ? false : publishImmediately,
            ...(hasScheduledPublish ? { publishedAt: validation.publishedAtIso } : {}),
            closesAt: validation.closesAtIso,
            choices: draft.choices.map((choice) => ({
              labelSv: choice.labelSv,
              labelEn: choice.labelEn.trim() || undefined,
              labelFi: choice.labelFi.trim() || undefined,
            })),
          },
        });
        if (!result.ok) {
          setError(
            result.code === "required_multiple_out_of_range" ||
              result.code === "close_not_after_publish"
              ? pollUpdateErrorMessage(result.code)
              : "Could not create the poll.",
          );
          return;
        }
        await navigate({
          to: "/admin/polls/$questionId",
          params: { questionId: result.questionId },
        });
      },
      { errorMessage: "Could not create the poll. Check the question and choices." },
    );
  }

  if (!canAdd) {
    return (
      <AdminAccessDenied
        eyebrow="Content"
        icon={<ListChecks className="h-7 w-7" />}
        title="New poll"
        back={<AdminBackLink to="/admin/polls" label="All polls" />}
        message="You do not have permission to create polls."
      />
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<ListChecks className="h-7 w-7" />}
        title="New poll"
        description="Write the question, choose who can vote, and add at least two choices."
        back={<AdminBackLink to="/admin/polls" label="All polls" />}
      />

      <form onSubmit={create}>
        <AdminSection
          icon={<ListChecks className="h-4 w-4" />}
          title="Poll details"
          description="Question, voting rules, and answer choices."
          footer={
            <div className="ml-auto flex gap-2">
              <Link to="/admin/polls" className="admin-secondary-button">
                {adminCancelLabel()}
              </Link>
              <Button type="submit" disabled={busy}>
                {busy ? "Creating..." : "Create poll"}
              </Button>
            </div>
          }
        >
          {error ? (
            <div className="mb-4">
              <AdminNotice tone="error">{error}</AdminNotice>
            </div>
          ) : null}
          <PollFields
            value={draft}
            onChange={patchDraft}
            activeLanguage={activeLanguage}
            onLanguageChange={setActiveLanguage}
            idPrefix="new-poll"
          />
          <div className="mt-5 border-t border-[var(--border)] pt-4">
            <label className="flex items-center gap-2 text-sm text-stone-700">
              <input
                type="checkbox"
                disabled={Boolean(draft.publishedAt.trim())}
                checked={draft.publishedAt.trim() ? false : publishImmediately}
                onChange={(event) => setPublishImmediately(event.target.checked)}
              />

              {translateAdminPhrase("Publish immediately")}
            </label>
            <p className="admin-help">
              {draft.publishedAt.trim()
                ? "A publish time is set above, so the poll will follow that schedule."
                : "Leave unchecked to keep the poll as a draft until you open it."}
            </p>
          </div>
        </AdminSection>
      </form>
    </div>
  );
}
