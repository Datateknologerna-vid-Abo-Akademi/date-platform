import { createFileRoute, Link, notFound, redirect } from "@tanstack/react-router";
import { ArrowLeft, CheckCircle2, Trophy } from "lucide-react";
import { RichHtmlContent } from "@/components/content/RichHtmlContent";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getPostMortemFn } from "@/features/ctf/server-fns";
import { formatRelativeDuration } from "@/features/events/validation";
import { getActiveLocale, pickLocalizedText } from "@/platform/i18n";
import {
  buildLocalizedRouteHead,
  buildOgMetaTags,
  siteNameFromMatches,
} from "@/platform/seo/og-meta";

export const Route = createFileRoute("/ctf/post-mortem/$slug")({
  loader: async ({ params, location }) => {
    const result = await getPostMortemFn({ data: params.slug });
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
        { sv: "CTF-postmortem", en: "CTF post-mortem", fi: "CTF-postmortem" },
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
    return {
      meta: buildOgMetaTags({
        title: `${ctfTitle} - Post-mortem`,
        description: loaderData.postMortem.overview || undefined,
        siteName: siteNameFromMatches(matches),
        type: "article",
      }),
    };
  },
  component: PostMortemDetailPage,
});

function PostMortemDetailPage() {
  const { ctf, postMortem, flags, totalGuesses } = Route.useLoaderData();
  const locale = getActiveLocale();
  const ctfTitle = pickLocalizedText({ sv: ctf.titleSv, en: ctf.titleEn, fi: ctf.titleFi }, locale);

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <Link
        to="/ctf/post-mortem"
        className="inline-flex items-center gap-1 text-sm font-medium text-[var(--assoc-canvas-link,var(--assoc-link))] hover:underline"
      >
        <ArrowLeft className="h-4 w-4" />
        {locale === "en"
          ? "All post-mortems"
          : locale === "fi"
            ? "Kaikki post-mortemit"
            : "Alla post-mortems"}
      </Link>

      <div className="border-b-2 border-[var(--border)] pb-3">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <Trophy className="h-6 w-6" />
          {ctfTitle}
        </h1>
        <p className="mt-1 text-sm text-[var(--assoc-canvas-muted,var(--muted-foreground))]">
          {locale === "en"
            ? `${totalGuesses} total guesses`
            : locale === "fi"
              ? `Yhteensä ${totalGuesses} arvausta`
              : `Totalt ${totalGuesses} gissningar`}
        </p>
      </div>

      {postMortem.overview ? (
        <Card>
          <CardContent className="pt-5 text-sm">
            <RichHtmlContent html={postMortem.overview} />
          </CardContent>
        </Card>
      ) : null}

      <div className="space-y-4">
        {flags.map((challenge) => {
          const solveDuration =
            challenge.solvedAt && ctf.startDate
              ? formatRelativeDuration(
                  new Date(challenge.solvedAt).getTime() - new Date(ctf.startDate).getTime(),
                  locale,
                )
              : null;

          return (
            <Card key={challenge.id}>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-base">{challenge.title}</CardTitle>
                  {challenge.solverId ? (
                    <Badge variant="secondary" className="gap-1">
                      <CheckCircle2 className="h-3 w-3" />
                      {locale === "en" ? "Solved" : locale === "fi" ? "Ratkaistu" : "Löst"}
                    </Badge>
                  ) : (
                    <Badge variant="outline">
                      {locale === "en" ? "Unsolved" : locale === "fi" ? "Ratkaisematta" : "Olöst"}
                    </Badge>
                  )}
                </div>
                <CardDescription>
                  {locale === "en"
                    ? `${challenge.guessCount} guesses`
                    : locale === "fi"
                      ? `${challenge.guessCount} arvausta`
                      : `${challenge.guessCount} gissningar`}
                  {challenge.solverName
                    ? locale === "en"
                      ? ` · First blood: ${challenge.solverName}`
                      : locale === "fi"
                        ? ` · Ratkaisija: ${challenge.solverName}`
                        : ` · Löst av: ${challenge.solverName}`
                    : ""}
                  {solveDuration ? ` · ${solveDuration}` : ""}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <p>
                  <span className="font-semibold">
                    {locale === "en" ? "Flag:" : locale === "fi" ? "Lippu:" : "Flagga:"}
                  </span>{" "}
                  <code className="rounded bg-[var(--muted)] px-1.5 py-0.5">
                    {challenge.flagValue}
                  </code>
                </p>

                {challenge.clues ? (
                  <div>
                    <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-[var(--muted-foreground)]">
                      {locale === "en" ? "Clues" : locale === "fi" ? "Vihjeet" : "Ledtrådar"}
                    </p>
                    <RichHtmlContent html={challenge.clues} />
                  </div>
                ) : null}

                <details className="rounded-md border border-[var(--border)] p-3">
                  <summary className="cursor-pointer font-medium">
                    {locale === "en"
                      ? "Show solution"
                      : locale === "fi"
                        ? "Näytä ratkaisu"
                        : "Visa lösning"}
                  </summary>
                  <div className="mt-3">
                    {challenge.solution ? (
                      <RichHtmlContent html={challenge.solution} />
                    ) : (
                      <p className="text-[var(--muted-foreground)]">
                        {locale === "en"
                          ? "No written solution was published for this challenge."
                          : locale === "fi"
                            ? "Tälle haasteelle ei ole julkaistu ratkaisua."
                            : "Ingen lösning publicerad för denna utmaning."}
                      </p>
                    )}
                  </div>
                </details>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
