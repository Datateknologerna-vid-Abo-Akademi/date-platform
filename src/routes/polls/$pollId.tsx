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
  switch (code) {
    case "not_present":
      return locale === "en"
        ? "You must be checked in at the meeting to vote in this poll."
        : locale === "fi"
          ? "Sinun täytyy olla kirjautuneena kokoukseen voidaksesi äänestää."
          : "Du måste vara incheckad på mötet för att rösta i denna omröstning.";
    case "wrong_choice_count":
      return locale === "en"
        ? `Please select exactly ${requiredCount} options.`
        : locale === "fi"
          ? `Valitse täsmälleen ${requiredCount} vaihtoehtoa.`
          : `Välj exakt ${requiredCount} alternativ.`;
    case "already_voted":
      return locale === "en"
        ? "You have already voted in this poll."
        : locale === "fi"
          ? "Olet jo äänestänyt tässä äänestyksessä."
          : "Du har redan röstat i denna omröstning.";
    case "poll_ended":
    case "poll_closed":
      return locale === "en"
        ? "This poll has ended."
        : locale === "fi"
          ? "Äänestys on päättynyt."
          : "Omröstningen är avslutad.";
    case "not_authorized":
      return locale === "en"
        ? "You are not eligible to vote in this poll."
        : locale === "fi"
          ? "Sinulla ei ole äänioikeutta tässä äänestyksessä."
          : "Du har inte rösträtt i denna omröstning.";
    case "rate_limited":
      return locale === "en"
        ? "Too many votes right now. Please try again later."
        : locale === "fi"
          ? "Liian monta ääntä juuri nyt. Yritä myöhemmin uudelleen."
          : "För många röster just nu. Försök igen senare.";
    default:
      return locale === "en"
        ? "Your vote could not be recorded."
        : locale === "fi"
          ? "Ääntäsi ei voitu tallentaa."
          : "Din röst kunde inte registreras.";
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
          text:
            locale === "en"
              ? "Your vote has been recorded."
              : locale === "fi"
                ? "Äänesi on tallennettu."
                : "Din röst har registrerats.",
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
                {locale === "en"
                  ? `${totalVotes} ${totalVotes === 1 ? "vote" : "votes"}`
                  : locale === "fi"
                    ? `${totalVotes} ${totalVotes === 1 ? "ääni" : "ääntä"}`
                    : `${totalVotes} ${totalVotes === 1 ? "röst" : "röster"}`}
                {recordedVoters > 0
                  ? locale === "en"
                    ? ` · ${recordedVoters} ${recordedVoters === 1 ? "voter" : "voters"}`
                    : locale === "fi"
                      ? ` · ${recordedVoters} ${recordedVoters === 1 ? "äänestäjä" : "äänestäjää"}`
                      : ` · ${recordedVoters} röstande`
                  : ""}
              </>
            ) : null}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {resultsVisible && (isClosed || hasVoted || question.showResults) ? (
            <div className="space-y-2">
              {hasVoted ? (
                <p className="text-xs text-[var(--muted-foreground)]">
                  {locale === "en"
                    ? "You have already voted in this poll."
                    : locale === "fi"
                      ? "Olet jo äänestänyt tässä äänestyksessä."
                      : "Du har redan röstat i denna omröstning."}
                </p>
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
              {hasVoted ? (
                <p>
                  {locale === "en"
                    ? "You have already voted in this poll."
                    : locale === "fi"
                      ? "Olet jo äänestänyt tässä äänestyksessä."
                      : "Du har redan röstat i denna omröstning."}
                </p>
              ) : null}
              <p>
                {locale === "en"
                  ? "Results are hidden for this poll."
                  : locale === "fi"
                    ? "Tämän äänestyksen tulokset on piilotettu."
                    : "Resultaten är gömda för denna omröstning."}
              </p>
            </div>
          ) : null}

          {!isClosed && !hasVoted ? (
            blockedByAttendance ? (
              <div className="space-y-2 rounded-md border border-[var(--border)] bg-[var(--muted)]/40 p-4 text-sm">
                <p className="font-medium">
                  {locale === "en"
                    ? `This poll requires room check-in${attendanceRequirement.eventTitle ? ` (${attendanceRequirement.eventTitle})` : ""}.`
                    : locale === "fi"
                      ? `Tämä äänestys vaatii läsnäolokirjautumisen${attendanceRequirement.eventTitle ? ` (${attendanceRequirement.eventTitle})` : ""}.`
                      : `Denna omröstning kräver närvaroincheckning${attendanceRequirement.eventTitle ? ` (${attendanceRequirement.eventTitle})` : ""}.`}
                </p>
                {!attendanceRequirement.isLoggedIn ? (
                  <Link
                    to="/login"
                    search={{ redirect: `/polls/${question.id}` }}
                    className="inline-block font-semibold text-[var(--assoc-link)] hover:underline"
                  >
                    {locale === "en"
                      ? "Log in to check in and vote"
                      : locale === "fi"
                        ? "Kirjaudu sisään äänestääksesi"
                        : "Logga in för att checka in och rösta"}
                  </Link>
                ) : attendanceRequirement.eventSlug ? (
                  <Link
                    to="/attendance/$slug"
                    params={{ slug: attendanceRequirement.eventSlug }}
                    search={{ next: `/polls/${encodeURIComponent(question.id)}` }}
                    className="inline-block font-semibold text-[var(--assoc-link)] hover:underline"
                  >
                    {locale === "en"
                      ? "Check in at the meeting"
                      : locale === "fi"
                        ? "Kirjaudu kokoukseen"
                        : "Checka in på mötet"}
                  </Link>
                ) : null}
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-3">
                {question.allowMultiple && requiredChoiceCount > 0 ? (
                  <p className="text-xs font-medium text-[var(--muted-foreground)]">
                    {locale === "en"
                      ? `Select exactly ${requiredChoiceCount} options (${selected.length} / ${requiredChoiceCount} selected).`
                      : locale === "fi"
                        ? `Valitse täsmälleen ${requiredChoiceCount} vaihtoehtoa (${selected.length} / ${requiredChoiceCount} valittu).`
                        : `Välj exakt ${requiredChoiceCount} alternativ (${selected.length} / ${requiredChoiceCount} valda).`}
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
                  {busy
                    ? "..."
                    : locale === "en"
                      ? "Cast vote"
                      : locale === "fi"
                        ? "Äänestä"
                        : "Rösta"}
                </Button>
              </form>
            )
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
