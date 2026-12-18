import { createFileRoute, Link, notFound, redirect, useRouter } from "@tanstack/react-router";
import { ArrowLeft, Flag } from "lucide-react";
import * as React from "react";
import { RichHtmlContent } from "@/components/content/RichHtmlContent";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { getCtfFlagFn, submitFlagGuessFn } from "@/features/ctf/server-fns";
import { formatRelativeDuration } from "@/features/events/validation";
import { getActiveLocale, pickLocalizedText } from "@/platform/i18n";
import {
  buildLocalizedRouteHead,
  buildOgMetaTags,
  siteNameFromMatches,
} from "@/platform/seo/og-meta";

export const Route = createFileRoute("/ctf/$slug/$flagSlug")({
  remountDeps: ({ params }) => params,
  loader: async ({ params, location }) => {
    const result = await getCtfFlagFn({
      data: { ctfSlug: params.slug, flagSlug: params.flagSlug },
    });
    if (result.status === "login_required") {
      throw redirect({ to: "/login", search: { redirect: location.pathname } });
    }
    if (result.status !== "ok") {
      throw notFound();
    }
    return result;
  },
  head: ({ loaderData, matches }) => {
    if (!loaderData?.ctf) {
      return buildLocalizedRouteHead(
        { sv: "CTF-utmaning", en: "CTF challenge", fi: "CTF-haaste" },
        matches,
      );
    }
    const ctfTitle = pickLocalizedText(
      {
        sv: loaderData.ctf.titleSv,
        en: loaderData.ctf.titleEn,
        fi: loaderData.ctf.titleFi,
      },
      getActiveLocale(),
    );
    const title = loaderData.flag ? `${loaderData.flag.title} - ${ctfTitle}` : ctfTitle;
    return {
      meta: buildOgMetaTags({
        title,
        siteName: siteNameFromMatches(matches),
        type: "website",
      }),
    };
  },
  component: CtfFlagPage,
});

function CtfFlagPage() {
  const { ctf, flag, isOpen, isEnded } = Route.useLoaderData();
  const router = useRouter();
  const locale = getActiveLocale();
  const [guess, setGuess] = React.useState("");
  const [message, setMessage] = React.useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = React.useState(false);

  const ctfTitle = pickLocalizedText({ sv: ctf.titleSv, en: ctf.titleEn, fi: ctf.titleFi }, locale);

  if (!isOpen || !flag) {
    return (
      <div className="mx-auto max-w-2xl space-y-5">
        <Link
          to="/ctf/$slug"
          params={{ slug: ctf.slug }}
          className="inline-flex items-center gap-1 text-sm font-medium text-[var(--assoc-canvas-link,var(--assoc-link))] hover:underline"
        >
          <ArrowLeft className="h-4 w-4" />
          {ctfTitle}
        </Link>
        <Card>
          <CardContent className="py-8 text-center text-sm font-medium text-[var(--muted-foreground)]">
            {locale === "en"
              ? "This CTF has not opened yet."
              : locale === "fi"
                ? "CTF ei ole vielä avautunut."
                : "CTF:n har inte öppnat än."}
          </CardContent>
        </Card>
      </div>
    );
  }

  const solveDuration =
    flag.solvedAt && ctf.startDate
      ? formatRelativeDuration(
          new Date(flag.solvedAt).getTime() - new Date(ctf.startDate).getTime(),
          locale,
        )
      : null;

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!flag) return;
    setMessage(null);
    setBusy(true);
    try {
      const result = await submitFlagGuessFn({
        data: { ctfSlug: ctf.slug, flagSlug: flag.slug, guess },
      });
      if (!result.ok) {
        setMessage({
          kind: "error",
          text:
            result.code === "rate_limited"
              ? locale === "en"
                ? "Too many attempts. Please wait a few minutes and try again."
                : locale === "fi"
                  ? "Liian monta yritystä. Odota muutama minuutti ja yritä uudelleen."
                  : "För många försök. Vänta några minuter och försök igen."
              : result.code === "ctf_not_open"
                ? locale === "en"
                  ? "This CTF is not open."
                  : locale === "fi"
                    ? "CTF ei ole avoinna."
                    : "CTF:n har inte öppnat än."
                : locale === "en"
                  ? "Could not submit the guess."
                  : locale === "fi"
                    ? "Arvausta ei voitu lähettää."
                    : "Kunde inte skicka in gissningen.",
        });
        return;
      }
      if (result.correct) {
        setMessage({
          kind: "ok",
          text: result.awardedFirstBlood
            ? locale === "en"
              ? "Correct, first blood!"
              : locale === "fi"
                ? "Oikein, ensimmäinen ratkaisija!"
                : "Rätt, först att lösa!"
            : locale === "en"
              ? "Correct!"
              : locale === "fi"
                ? "Oikein!"
                : "Rätt!",
        });
        setGuess("");
        await router.invalidate();
      } else {
        setMessage({
          kind: "error",
          text:
            locale === "en"
              ? "Incorrect flag. Try again."
              : locale === "fi"
                ? "Väärä lippu. Yritä uudelleen."
                : "Fel flagga. Försök igen.",
        });
      }
    } catch {
      setMessage({
        kind: "error",
        text:
          locale === "en"
            ? "Could not submit the guess. Please try again."
            : locale === "fi"
              ? "Arvausta ei voitu lähettää. Yritä uudelleen."
              : "Kunde inte skicka in gissningen. Försök igen.",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <Link
        to="/ctf/$slug"
        params={{ slug: ctf.slug }}
        className="inline-flex items-center gap-1 text-sm font-medium text-[var(--assoc-canvas-link,var(--assoc-link))] hover:underline"
      >
        <ArrowLeft className="h-4 w-4" />
        {ctfTitle}
      </Link>

      <div className="border-b-2 border-[var(--border)] pb-3">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <Flag className="h-6 w-6" />
          {flag.title}
        </h1>
        {flag.solverId ? (
          <p className="mt-1 text-sm text-[var(--muted-foreground)]">
            {locale === "en" ? "Solved" : locale === "fi" ? "Ratkaistu" : "Löst"}
            {flag.solverName
              ? locale === "en"
                ? ` by ${flag.solverName}`
                : locale === "fi"
                  ? ` ratkaisija: ${flag.solverName}`
                  : ` av: ${flag.solverName}`
              : ""}
            {solveDuration
              ? locale === "en"
                ? ` · time: ${solveDuration}`
                : locale === "fi"
                  ? ` · aika: ${solveDuration}`
                  : ` · tid: ${solveDuration}`
              : ""}
          </p>
        ) : null}
      </div>

      {isEnded ? (
        <p className="rounded-md border border-[var(--border)] bg-[var(--muted)]/50 px-4 py-2.5 text-sm font-medium">
          {locale === "en"
            ? "This CTF has ended."
            : locale === "fi"
              ? "CTF on päättynyt."
              : "CTF:n är avslutad."}
        </p>
      ) : null}

      {flag.clues ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {locale === "en" ? "Clue" : locale === "fi" ? "Vihje" : "Ledtråd"}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-sm">
            <RichHtmlContent html={flag.clues} />
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            {locale === "en"
              ? "Submit flag"
              : locale === "fi"
                ? "Lähetä lippu"
                : "Skicka in flagga"}
          </CardTitle>
          <CardDescription>
            {flag.solverId
              ? locale === "en"
                ? "This challenge has already been solved, but you can still submit the flag."
                : locale === "fi"
                  ? "Tämä haaste on jo ratkaistu, mutta voit silti lähettää lipun."
                  : "Utmaningen är redan löst, men du kan fortfarande testa din flagga."
              : locale === "en"
                ? "Enter the flag you found."
                : locale === "fi"
                  ? "Syötä löytämäsi lippu."
                  : "Ange flaggan du hittade."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
            <div className="min-w-48 flex-1 space-y-1.5">
              <label htmlFor="ctf-flag" className="text-sm font-medium">
                {locale === "en" ? "Flag" : locale === "fi" ? "Lippu" : "Flagga"}
              </label>
              <Input
                id="ctf-flag"
                required
                maxLength={200}
                value={guess}
                onChange={(event) => setGuess(event.target.value)}
              />
            </div>
            <Button type="submit" disabled={busy}>
              {busy ? "..." : locale === "en" ? "Submit" : locale === "fi" ? "Lähetä" : "Skicka"}
            </Button>
          </form>
          {message ? (
            <p
              role="status"
              className={`mt-3 text-sm font-medium ${
                message.kind === "ok" ? "text-[var(--success)]" : "text-[var(--destructive)]"
              }`}
            >
              {message.text}
            </p>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
