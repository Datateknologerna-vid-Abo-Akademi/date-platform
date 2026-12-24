import { createFileRoute, Link, notFound, useRouter } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { castPollVoteFn, getPollDetailFn } from "@/features/polls/server-fns";
import { formatPollRestriction } from "@/features/polls/validation";
import { m } from "@/paraglide/messages";
import { getActiveLocale, pickLocalizedText } from "@/platform/i18n";
import {
  buildLocalizedRouteHead,
  buildOgMetaTags,
  siteNameFromMatches,
} from "@/platform/seo/og-meta";

function formatPollError(code: string, requiredCount: number, locale: "sv" | "en" | "fi"): string {
  const opts = { locale };
  switch (code) {
    case "not_present":
      return m.polls_err_not_present({}, opts);
    case "wrong_choice_count":
      return m.polls_err_wrong_choice_count({ count: String(requiredCount) }, opts);
    case "already_voted":
      return m.polls_already_voted({}, opts);
    case "poll_ended":
    case "poll_closed":
      return m.polls_err_ended({}, opts);
    case "not_authorized":
      return m.polls_err_not_authorized({}, opts);
    case "rate_limited":
      return m.polls_err_rate_limited({}, opts);
    default:
      return m.polls_err_generic({}, opts);
  }
}

export const Route = createFileRoute("/polls/$pollId")({
  remountDeps: ({ params }) => params,
  loader: async ({ params }) => {
    const detail = await getPollDetailFn({ data: params.pollId });
    if (!detail) {
      throw notFound();
    }
    return detail;
  },
  head: ({ loaderData, matches }) => {
    if (!loaderData?.question) {
      return buildLocalizedRouteHead({ sv: "Omröstning", en: "Poll", fi: "Äänestys" }, matches);
    }
    const title = pickLocalizedText(
      {
        sv: loaderData.question.questionSv,
        en: loaderData.question.questionEn,
        fi: loaderData.question.questionFi,
      },
      getActiveLocale(),
    );
    return {
      meta: buildOgMetaTags({
        title,
        siteName: siteNameFromMatches(matches),
        type: "website",
      }),
    };
  },
  component: PollDetailPage,
});

function PollDetailPage() {
  const {
    question,
    isClosed,
    choices,
    resultsVisible,
    hasVoted,
    recordedVoters,
    totalVotes,
    attendanceRequirement,
  } = Route.useLoaderData();
  const router = useRouter();
  const locale = getActiveLocale();
  const [selected, setSelected] = React.useState<string[]>([]);
  const [message, setMessage] = React.useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = React.useState(false);

  const title = pickLocalizedText(
    { sv: question.questionSv, en: question.questionEn, fi: question.questionFi },
    locale,
  );
  const requiredChoiceCount = question.allowMultiple ? (question.requiredMultipleChoices ?? 0) : 1;
  const blockedByAttendance = attendanceRequirement.required && !attendanceRequirement.isPresent;

  function toggleChoice(choiceId: string) {
    if (question.allowMultiple) {
      setSelected((prev) =>
        prev.includes(choiceId) ? prev.filter((id) => id !== choiceId) : [...prev, choiceId],
      );
    } else {
      setSelected([choiceId]);
    }
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setMessage(null);
    setBusy(true);
    try {
      const res = await castPollVoteFn({ data: { pollId: question.id, choiceIds: selected } });
      if (res.ok) {
        setMessage({
          kind: "ok",
          text: m.polls_vote_recorded(),
        });
        await router.invalidate();
      } else {
        setMessage({
          kind: "error",
          text: formatPollError(res.code, requiredChoiceCount, locale),
        });
      }
    } catch {
      setMessage({
        kind: "error",
        text: formatPollError("unknown", requiredChoiceCount, locale),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <Link
        to="/polls"
        className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--assoc-canvas-link,var(--assoc-link))] hover:underline"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        {m.nav_polls()}
      </Link>

      <Card>
        <CardHeader>
          <h1 className="text-lg font-semibold leading-none tracking-tight">{title}</h1>
          <CardDescription>
            {m.polls_eligibility({
              restriction: formatPollRestriction(question.restriction, locale),
            })}
            {resultsVisible ? (
              <>
                {" · "}
                {totalVotes === 1
                  ? m.polls_votes_one()
                  : m.polls_votes_other({ count: String(totalVotes) })}
                {recordedVoters > 0
                  ? recordedVoters === 1
                    ? m.polls_voters_one()
                    : m.polls_voters_other({ count: String(recordedVoters) })
                  : ""}
              </>
            ) : null}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {resultsVisible && (isClosed || hasVoted || question.showResults) ? (
            <div className="space-y-2">
              {hasVoted ? (
                <p className="text-xs text-[var(--muted-foreground)]">{m.polls_already_voted()}</p>
              ) : null}
              {choices.map((choice) => (
                <div
                  key={choice.id}
                  className="space-y-1 rounded border border-[var(--border)] px-3 py-2 text-sm"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span>
                      {pickLocalizedText(
                        { sv: choice.labelSv, en: choice.labelEn, fi: choice.labelFi },
                        locale,
                      )}
                    </span>
                    <span className="font-mono text-xs text-[var(--muted-foreground)]">
                      {choice.votes} ({choice.percentage}%)
                    </span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-[var(--muted)]">
                    <div
                      className="h-full rounded-full bg-[var(--assoc-button-bg)]"
                      style={{ width: `${choice.percentage}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          ) : !resultsVisible && (isClosed || hasVoted) ? (
            <div className="space-y-1 text-sm text-[var(--muted-foreground)]">
              {hasVoted ? <p>{m.polls_already_voted()}</p> : null}
              <p>{m.polls_results_hidden()}</p>
            </div>
          ) : null}

          {!isClosed && !hasVoted ? (
            blockedByAttendance ? (
              <div className="space-y-2 rounded-md border border-[var(--border)] bg-[var(--muted)]/40 p-4 text-sm">
                <p className="font-medium">
                  {m.polls_requires_checkin({
                    event: attendanceRequirement.eventTitle
                      ? ` (${attendanceRequirement.eventTitle})`
                      : "",
                  })}
                </p>
                {!attendanceRequirement.isLoggedIn ? (
                  <Link
                    to="/login"
                    search={{ redirect: `/polls/${question.id}` }}
                    className="inline-block font-semibold text-[var(--assoc-link)] hover:underline"
                  >
                    {m.polls_login_to_checkin()}
                  </Link>
                ) : attendanceRequirement.eventSlug ? (
                  <Link
                    to="/attendance/$slug"
                    params={{ slug: attendanceRequirement.eventSlug }}
                    search={{ next: `/polls/${encodeURIComponent(question.id)}` }}
                    className="inline-block font-semibold text-[var(--assoc-link)] hover:underline"
                  >
                    {m.polls_checkin_at_meeting()}
                  </Link>
                ) : null}
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-3">
                {question.allowMultiple && requiredChoiceCount > 0 ? (
                  <p className="text-xs font-medium text-[var(--muted-foreground)]">
                    {m.polls_select_exact_progress({
                      required: String(requiredChoiceCount),
                      selected: String(selected.length),
                    })}
                  </p>
                ) : null}
                <fieldset className="space-y-2">
                  <legend className="sr-only">{title}</legend>
                  {choices.map((choice) => (
                    <label
                      key={choice.id}
                      className="flex cursor-pointer items-center gap-3 rounded border border-[var(--border)] p-3 text-sm hover:bg-[var(--muted)]/40"
                    >
                      <input
                        type={question.allowMultiple ? "checkbox" : "radio"}
                        name="poll-choice"
                        checked={selected.includes(choice.id)}
                        onChange={() => toggleChoice(choice.id)}
                      />
                      <span>
                        {pickLocalizedText(
                          { sv: choice.labelSv, en: choice.labelEn, fi: choice.labelFi },
                          locale,
                        )}
                      </span>
                    </label>
                  ))}
                </fieldset>

                {message ? (
                  <p
                    role="status"
                    className={`text-sm font-medium ${
                      message.kind === "error"
                        ? "text-[var(--destructive)]"
                        : "text-[var(--success)]"
                    }`}
                  >
                    {message.text}
                  </p>
                ) : null}

                <Button
                  type="submit"
                  disabled={
                    busy ||
                    selected.length === 0 ||
                    (question.allowMultiple &&
                      requiredChoiceCount > 0 &&
                      selected.length !== requiredChoiceCount)
                  }
                >
                  {busy ? "..." : m.polls_cast_vote()}
                </Button>
              </form>
            )
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
