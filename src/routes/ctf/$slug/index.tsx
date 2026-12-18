import { createFileRoute, Link, notFound, redirect } from "@tanstack/react-router";
import { ArrowLeft, CheckCircle2, Flag, Trophy } from "lucide-react";
import { RichHtmlContent } from "@/components/content/RichHtmlContent";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getCtfFn } from "@/features/ctf/server-fns";
import { getActiveLocale, pickLocalizedText } from "@/platform/i18n";
import {
  buildLocalizedRouteHead,
  buildOgMetaTags,
  siteNameFromMatches,
} from "@/platform/seo/og-meta";

export const Route = createFileRoute("/ctf/$slug/")({
  loader: async ({ params, location }) => {
    const result = await getCtfFn({ data: params.slug });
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
      return buildLocalizedRouteHead({ sv: "CTF", en: "CTF", fi: "CTF" }, matches);
    }
    const locale = getActiveLocale();
    const title = pickLocalizedText(
      {
        sv: loaderData.ctf.titleSv,
        en: loaderData.ctf.titleEn,
        fi: loaderData.ctf.titleFi,
      },
      locale,
    );
    const description = pickLocalizedText(
      {
        sv: loaderData.ctf.contentSv,
        en: loaderData.ctf.contentEn,
        fi: loaderData.ctf.contentFi,
      },
      locale,
    );
    return {
      meta: buildOgMetaTags({
        title,
        description,
        siteName: siteNameFromMatches(matches),
        type: "website",
      }),
    };
  },
  component: CtfDetailPage,
});

function CtfDetailPage() {
  const { ctf, flags, isOpen, isEnded, hasVisiblePostMortem } = Route.useLoaderData();
  const locale = getActiveLocale();
  const title = pickLocalizedText({ sv: ctf.titleSv, en: ctf.titleEn, fi: ctf.titleFi }, locale);
  const content = pickLocalizedText(
    { sv: ctf.contentSv, en: ctf.contentEn, fi: ctf.contentFi },
    locale,
  );

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <Link
        to="/ctf"
        className="inline-flex items-center gap-1 text-sm font-medium text-[var(--assoc-canvas-link,var(--assoc-link))] hover:underline"
      >
        <ArrowLeft className="h-4 w-4" />
        {locale === "en"
          ? "All CTF events"
          : locale === "fi"
            ? "Kaikki CTF-tapahtumat"
            : "Alla CTF-evenemang"}
      </Link>

      <div className="border-b-2 border-[var(--border)] pb-3">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <Flag className="h-6 w-6" />
          {title}
        </h1>
        <p className="text-sm text-[var(--muted-foreground)]">
          {new Date(ctf.startDate).toLocaleString("sv-SE", { timeZone: "Europe/Helsinki" })} -{" "}
          {new Date(ctf.endDate).toLocaleString("sv-SE", { timeZone: "Europe/Helsinki" })}
        </p>
      </div>

      {hasVisiblePostMortem ? (
        <Card>
          <CardContent className="flex items-center justify-between gap-3 py-4">
            <span className="flex items-center gap-2 text-sm font-medium">
              <Trophy className="h-4 w-4" />
              {locale === "en"
                ? "Post-mortem & solutions are available"
                : locale === "fi"
                  ? "Post-mortem ja ratkaisut ovat julkaistu"
                  : "Post-mortem och lösningar finns tillgängliga"}
            </span>
            <Link
              to="/ctf/post-mortem/$slug"
              params={{ slug: ctf.slug }}
              className="text-sm font-semibold text-[var(--assoc-link)] hover:underline"
            >
              {locale === "en"
                ? "Read post-mortem"
                : locale === "fi"
                  ? "Lue post-mortem"
                  : "Läs post-mortem"}
            </Link>
          </CardContent>
        </Card>
      ) : null}

      {content ? (
        <Card>
          <CardContent className="pt-5">
            <RichHtmlContent html={content} />
          </CardContent>
        </Card>
      ) : null}

      {!isOpen ? (
        <Card>
          <CardContent className="py-8 text-center text-sm font-medium text-[var(--muted-foreground)]">
            {locale === "en"
              ? "This CTF has not opened yet."
              : locale === "fi"
                ? "CTF ei ole vielä avautunut."
                : "CTF:n har inte öppnat än."}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {isEnded ? (
            <p className="rounded-md border border-[var(--border)] bg-[var(--muted)]/50 px-4 py-2.5 text-sm font-medium">
              {locale === "en"
                ? "This CTF has ended. You can still view challenges and practice submitting flags."
                : locale === "fi"
                  ? "CTF on päättynyt. Voit edelleen tarkastella haasteita ja harjoitella."
                  : "CTF:n är avslutad."}
            </p>
          ) : null}

          {flags.length === 0 ? (
            <p className="rounded-md border border-dashed p-6 text-center text-sm text-[var(--muted-foreground)]">
              {locale === "en"
                ? "No challenges published yet."
                : locale === "fi"
                  ? "Ei vielä julkaistuja haasteita."
                  : "Inga utmaningar publicerade ännu."}
            </p>
          ) : (
            flags.map((challenge) => (
              <Link
                key={challenge.id}
                to="/ctf/$slug/$flagSlug"
                params={{ slug: ctf.slug, flagSlug: challenge.slug }}
                className="block"
              >
                <Card className="transition-colors hover:border-[var(--assoc-link)]">
                  <CardHeader className="flex-row items-center justify-between gap-3">
                    <CardTitle className="text-base">{challenge.title}</CardTitle>
                    {challenge.solverId ? (
                      <Badge variant="secondary" className="gap-1">
                        <CheckCircle2 className="h-3 w-3" />
                        {locale === "en" ? "Solved" : locale === "fi" ? "Ratkaistu" : "Löst"}
                      </Badge>
                    ) : (
                      <Badge variant="outline">
                        {locale === "en" ? "Open" : locale === "fi" ? "Avoin" : "Öppen"}
                      </Badge>
                    )}
                  </CardHeader>
                </Card>
              </Link>
            ))
          )}
        </div>
      )}
    </div>
  );
}
