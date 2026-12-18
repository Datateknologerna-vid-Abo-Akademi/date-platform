import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { RichHtmlContent } from "@/components/content/RichHtmlContent";
import { getEqualityPlanFn } from "@/features/pages/server-fns";
import { getActiveLocale } from "@/platform/i18n";
import {
  buildLocalizedRouteHead,
  buildOgMetaTags,
  siteNameFromMatches,
} from "@/platform/seo/og-meta";

export const Route = createFileRoute("/equality-plan")({
  loader: async () => {
    const doc = await getEqualityPlanFn();
    if (!doc.enabled) {
      throw notFound();
    }
    return doc;
  },
  head: ({ loaderData, matches }) => {
    if (!loaderData?.title) {
      return buildLocalizedRouteHead(
        {
          sv: "Jämlikhetsplan",
          en: "Equality plan",
          fi: "Yhdenvertaisuussuunnitelma",
        },
        matches,
      );
    }
    return {
      meta: buildOgMetaTags({
        title: loaderData.title,
        description: loaderData.html,
        siteName: siteNameFromMatches(matches),
        type: "website",
      }),
    };
  },
  component: EqualityPlanPage,
});

function EqualityPlanPage() {
  const doc = Route.useLoaderData();
  const locale = getActiveLocale();
  const backLabel = locale === "en" ? "Back" : locale === "fi" ? "Takaisin" : "Tillbaka";
  const githubLabel =
    locale === "en"
      ? "Open original document on GitHub"
      : locale === "fi"
        ? "Avaa alkuperäinen asiakirja GitHubissa"
        : "Öppna originaldokumentet på GitHub";

  return (
    <div className="mx-auto max-w-[50rem]">
      <Link
        to="/"
        className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--assoc-canvas-link,var(--assoc-link))] hover:underline"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        {backLabel}
      </Link>
      <article className="mt-4 rounded-md border border-[var(--border)] bg-[var(--assoc-surface)] p-5 text-[var(--foreground)] sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-bold sm:text-3xl">{doc.title}</h1>
          <a
            href={doc.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--assoc-link)] hover:underline"
          >
            {githubLabel}
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
        <div className="mt-4">
          <RichHtmlContent html={doc.html.replace(/^\s*<h1>.*?<\/h1>/i, "")} />
        </div>
      </article>
    </div>
  );
}
