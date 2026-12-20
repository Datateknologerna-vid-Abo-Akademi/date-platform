import { createFileRoute, Link, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowLeft, ExternalLink, ListChecks, Trash2, Users } from "lucide-react";
import * as React from "react";
import { formatAdminDateTime } from "@/components/admin/admin-format";
import {
  AdminDangerZone,
  AdminDeleteAction,
  AdminNotice,
  AdminPageHeader,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import type { AdminLanguage } from "@/components/admin/language-tabs";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { Button } from "@/components/ui/button";
import { translateAdminPhrase } from "@/features/admin/copy";
import {
  type PollDraft,
  PollFields,
  toPollDraft,
  validatePollDraft,
} from "@/features/polls/PollFields";
import {
  deletePollQuestionFn,
  deletePollVoteAdminFn,
  getPollAdminFn,
  updatePollQuestionFn,
  updatePollStatusFn,
} from "@/features/polls/server-fns";
import {
  getPollAdminStatus,
  getPollAdminStatusStyle,
  pollStatusLabel,
  pollUpdateErrorMessage,
} from "@/features/polls/validation";

type PollEntry = NonNullable<Awaited<ReturnType<typeof getPollAdminFn>>>;

type PollDetailData = {
  entry: PollEntry;
  nowMs: number;
  permissions: {
    canChange: boolean;
    canDelete: boolean;
  };
};

export const Route = createFileRoute("/admin/polls/$questionId")({
  remountDeps: ({ params }) => params,
  loader: async ({ params, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("polls.poll.view")) return null;
    const entry = await getPollAdminFn({ data: { questionId: params.questionId } });
    if (!entry) throw notFound();
    return {
      entry,
      nowMs: Date.now(),
      permissions: {
        canChange: permissions.has("polls.poll.change"),
        canDelete: permissions.has("polls.poll.delete"),
      },
    };
  },
  component: AdminPollEditPage,
  notFoundComponent: PollNotFound,
});

function PollNotFound() {
  return (
    <div className="admin-section p-8 text-center">
      <p className="text-sm font-semibold text-stone-900">Poll not found</p>
      <p className="mt-1 text-xs text-stone-500">
        This poll may have been deleted or the link is out of date.
      </p>
      <Link to="/admin/polls" className="admin-secondary-button mt-4">
        <ArrowLeft className="h-4 w-4" /> {translateAdminPhrase("All polls")}
      </Link>
    </div>
  );
}

function AdminPollEditPage() {
  const data = Route.useLoaderData();
  if (!data) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Content"
          icon={<ListChecks className="h-7 w-7" />}
          title="Poll"
          back={
            <Link
              to="/admin/polls"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All polls")}
            </Link>
          }
        />
        <AdminNotice tone="error">You do not have permission to view polls.</AdminNotice>
      </div>
    );
  }
  return <PollDetailView data={data} />;
}

function PollDetailView({ data }: { data: PollDetailData }) {
  const { entry, nowMs, permissions } = data;
  const { question, choices } = entry;
  const router = useRouter();
  const navigate = useNavigate();
  const [draft, setDraft] = React.useState<PollDraft>(() => toPollDraft(entry));
  const [activeLanguage, setActiveLanguage] = React.useState<AdminLanguage>("sv");
  const { notice, setNotice, error, setError, busy, clearMessages, run } = useAdminFormAction();
  const [statusBusy, setStatusBusy] = React.useState(false);
  const [confirmingVoteId, setConfirmingVoteId] = React.useState<string | null>(null);
  const [deletingVoteId, setDeletingVoteId] = React.useState<string | null>(null);
  const syncDraftOnEntryChange = React.useRef(false);
  const status = getPollAdminStatus(question, new Date(nowMs));
  const statusStyle = getPollAdminStatusStyle(status);
  const isPubliclyVisible = status === "Open" || status === "Ended";
  const votesLocked = entry.totalVotes > 0;

  React.useEffect(() => {
    if (syncDraftOnEntryChange.current) {
      syncDraftOnEntryChange.current = false;
      setDraft(toPollDraft(entry));
    }
  }, [entry]);

  function patchDraft(patch: Partial<PollDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    clearMessages();
    const validation = validatePollDraft(draft);
    if (!validation.ok) {
      setActiveLanguage("sv");
      setError(validation.error ?? "Check the poll fields.");
      return;
    }
    await run(
      async () => {
        const result = await updatePollQuestionFn({
          data: {
            questionId: question.id,
            questionSv: draft.questionSv,
            questionEn: draft.questionEn.trim(),
            questionFi: draft.questionFi.trim(),
            restriction: draft.restriction,
            allowMultiple: draft.allowMultiple,
            requiredMultipleChoices: validation.required,
            publishedAt: validation.publishedAtIso,
            closesAt: validation.closesAtIso,
            choices: draft.choices.map((choice) => ({
              id: choice.id,
              labelSv: choice.labelSv,
              labelEn: choice.labelEn.trim(),
              labelFi: choice.labelFi.trim(),
            })),
          },
        });
        if (!result.ok) {
          setError(pollUpdateErrorMessage(result.code));
          return false;
        }
        syncDraftOnEntryChange.current = true;
        await router.invalidate();
        return true;
      },
      {
        successMessage: (saved) => (saved ? "Poll saved." : null),
        errorMessage: "Could not save the poll. Check the question and choices.",
      },
    );
  }

  async function toggleStatus(patch: {
    ended?: boolean;
    showResults?: boolean;
    publish?: boolean;
  }) {
    await run(
      async () => {
        const result = await updatePollStatusFn({
          data: { questionId: question.id, ...patch },
        });
        if (!result.ok) {
          setNotice({ tone: "error", message: "Could not update the poll status." });
          return null;
        }
        syncDraftOnEntryChange.current = true;
        await router.invalidate();
        return patch.publish !== undefined
          ? patch.publish
            ? "Poll published."
            : "Poll unpublished."
          : patch.ended !== undefined
            ? patch.ended
              ? "Poll ended."
              : "Poll reopened."
            : patch.showResults
              ? "Results shown."
              : "Results hidden.";
      },
      {
        trackBusy: false,
        onBefore: () => setStatusBusy(true),
        onAfter: () => setStatusBusy(false),
        errorTarget: "notice",
        errorMessage: "Could not update the poll status.",
        successMessage: (message) => message,
      },
    );
  }

  async function deleteRecordedVote(voteId: string) {
    await run(
      async () => {
        const result = await deletePollVoteAdminFn({
          data: { questionId: question.id, voteId },
        });
        if (!result.ok) {
          setNotice({ tone: "error", message: "Could not find that recorded vote." });
          return false;
        }
        setConfirmingVoteId(null);
        await router.invalidate();
        return true;
      },
      {
        trackBusy: false,
        onBefore: () => setDeletingVoteId(voteId),
        onAfter: () => setDeletingVoteId(null),
        errorTarget: "notice",
        errorMessage: "Could not remove the recorded vote.",
        successMessage: (removed) => (removed ? "Recorded voter entry removed." : null),
      },
    );
  }

  async function deletePoll() {
    await run(
      async () => {
        const result = await deletePollQuestionFn({ data: { questionId: question.id } });
        if (!result.ok) {
          setNotice({ tone: "error", message: "Could not delete the poll." });
          return;
        }
        await navigate({ to: "/admin/polls" });
      },
      {
        trackBusy: false,
        errorTarget: "notice",
        errorMessage: "Could not delete the poll.",
      },
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<ListChecks className="h-7 w-7" />}
        title={question.questionSv}
        badge={
          <AdminStatusBadge tone={statusStyle.tone}>
            <span className={`h-1.5 w-1.5 rounded-full ${statusStyle.dotClass}`} />
            {pollStatusLabel(status)}
          </AdminStatusBadge>
        }
        description={`Created ${formatAdminDateTime(question.createdAt)} · ${entry.totalVotes} ${entry.totalVotes === 1 ? "vote" : "votes"} · ${entry.recordedVoters} recorded ${entry.recordedVoters === 1 ? "voter" : "voters"}${entry.legacyVoterLocks > 0 ? ` · ${entry.legacyVoterLocks} imported voter locks` : ""}`}
        back={
          <Link
            to="/admin/polls"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All polls")}
          </Link>
        }
        actions={
          <>
            {isPubliclyVisible ? (
              <Link
                to="/polls/$pollId"
                params={{ pollId: question.id }}
                target="_blank"
                className="admin-secondary-button"
              >
                <ExternalLink className="h-4 w-4" /> View public poll
              </Link>
            ) : null}
            {permissions.canChange ? (
              <>
                {!question.publishedAt || status === "Scheduled" ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={statusBusy}
                    onClick={() => void toggleStatus({ publish: true })}
                  >
                    {!question.publishedAt ? "Publish poll" : "Publish now"}
                  </Button>
                ) : null}
                {question.publishedAt ? (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={statusBusy}
                      onClick={() => void toggleStatus({ publish: false })}
                    >
                      Unpublish / Hide
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={statusBusy}
                      onClick={() => void toggleStatus({ ended: !question.ended })}
                    >
                      {question.ended ? "Reopen poll" : "End poll"}
                    </Button>
                  </>
                ) : null}
                <Button
                  type="button"
                  variant="outline"
                  disabled={statusBusy}
                  onClick={() => void toggleStatus({ showResults: !question.showResults })}
                >
                  {question.showResults ? "Hide results" : "Show results"}
                </Button>
              </>
            ) : null}
          </>
        }
      />

      {notice ? (
        <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.message}
        </AdminNotice>
      ) : null}
      {error ? (
        <AdminNotice tone="error" onDismiss={() => setError(null)}>
          {error}
        </AdminNotice>
      ) : null}
      {!permissions.canChange ? (
        <AdminNotice tone="info">
          You have view access only. Ask a staff member with poll change permission to edit this
          poll.
        </AdminNotice>
      ) : null}

      <form onSubmit={save}>
        <AdminSection
          icon={<ListChecks className="h-4 w-4" />}
          title="Poll details"
          description="Question, voting rules, answer choices, and vote counts."
          footer={
            <div className="ml-auto flex gap-2">
              <Link to="/admin/polls" className="admin-secondary-button">
                {permissions.canChange ? "Cancel" : "Back to polls"}
              </Link>
              {permissions.canChange ? (
                <Button type="submit" disabled={busy || statusBusy}>
                  {busy ? "Saving..." : "Save poll"}
                </Button>
              ) : null}
            </div>
          }
        >
          <fieldset disabled={!permissions.canChange} className="min-w-0">
            <PollFields
              value={draft}
              onChange={patchDraft}
              activeLanguage={activeLanguage}
              onLanguageChange={setActiveLanguage}
              votesLocked={votesLocked}
              idPrefix={`poll-${question.id}`}
            />
          </fieldset>
          {choices.length > 0 ? (
            <p className="mt-4 border-t border-[var(--border)] pt-3 text-xs text-stone-500">
              Voting on this poll is restricted to {question.restriction.replaceAll("_", " ")}.
              {question.showResults
                ? " Results are visible to voters."
                : " Results are hidden from voters."}
            </p>
          ) : null}
        </AdminSection>
      </form>

      <AdminSection
        icon={<Users className="h-4 w-4" />}
        title="Recorded voters"
        description="Members recorded as having voted in this poll. Choices are never linked to voters to preserve ballot secrecy."
      >
        {entry.voters.length === 0 ? (
          <p className="text-sm text-stone-500">No recorded voters yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--border)] text-xs text-stone-500">
                  <th className="px-3 py-2 font-medium">Voter</th>
                  <th className="px-3 py-2 font-medium">Recorded at (Helsinki)</th>
                  {entry.canDeleteVotes ? (
                    <th className="px-3 py-2 text-right font-medium">Actions</th>
                  ) : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {entry.voters.map((voter) => (
                  <tr key={voter.id}>
                    <td className="px-3 py-2 font-medium">{voter.voterName}</td>
                    <td className="px-3 py-2 text-xs tabular-nums text-stone-600">
                      {formatAdminDateTime(voter.votedAt)}
                    </td>
                    {entry.canDeleteVotes ? (
                      <td className="px-3 py-2 text-right">
                        {confirmingVoteId === voter.id ? (
                          <div className="inline-flex items-center gap-1">
                            <Button
                              type="button"
                              size="sm"
                              variant="destructive"
                              disabled={deletingVoteId === voter.id}
                              onClick={() => void deleteRecordedVote(voter.id)}
                            >
                              Confirm remove
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={deletingVoteId === voter.id}
                              onClick={() => setConfirmingVoteId(null)}
                            >
                              Cancel
                            </Button>
                          </div>
                        ) : (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={deletingVoteId === voter.id}
                            onClick={() => setConfirmingVoteId(voter.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Remove
                          </Button>
                        )}
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </AdminSection>

      {permissions.canDelete ? (
        <AdminDangerZone
          description="Deleting a poll removes its question, choices, and votes. This cannot be undone."
          action={
            <AdminDeleteAction
              label="Delete poll"
              confirmLabel="Delete poll"
              prompt="Permanently delete this poll and all its votes? This cannot be undone."
              onConfirm={deletePoll}
            />
          }
        />
      ) : null}
    </div>
  );
}
