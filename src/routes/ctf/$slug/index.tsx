import { createFileRoute, Link, notFound, redirect } from "@tanstack/react-router";
import { ArrowLeft, CheckCircle2, Flag, Trophy } from "lucide-react";
import { RichHtmlContent } from "@/components/content/RichHtmlContent";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getCtfFn } from "@/features/ctf/server-fns";
import { m } from "@/paraglide/messages";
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
        {m.ctf_all_events()}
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
              {m.ctf_post_mortem_available()}
            </span>
            <Link
              to="/ctf/post-mortem/$slug"
              params={{ slug: ctf.slug }}
              className="text-sm font-semibold text-[var(--assoc-link)] hover:underline"
            >
              {m.ctf_read_post_mortem()}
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
            {m.ctf_not_open_yet()}
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {isEnded ? (
            <p className="rounded-md border border-[var(--border)] bg-[var(--muted)]/50 px-4 py-2.5 text-sm font-medium">
              {m.ctf_ended_practice()}
            </p>
          ) : null}

          {flags.length === 0 ? (
            <p className="rounded-md border border-dashed p-6 text-center text-sm text-[var(--muted-foreground)]">
              {m.ctf_no_challenges()}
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
                        {m.ctf_solved()}
                      </Badge>
                    ) : (
                      <Badge variant="outline">{m.ctf_open()}</Badge>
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
