import { createFileRoute, Link, notFound, redirect } from "@tanstack/react-router";
import { ArrowLeft, Download, FileText } from "lucide-react";
import { getArchiveCollectionFn } from "@/features/archive/server-fns";
import { m } from "@/paraglide/messages";
import { getActiveLocale, pickLocalizedText } from "@/platform/i18n";
import {
  buildLocalizedRouteHead,
  buildOgMetaTags,
  siteNameFromMatches,
} from "@/platform/seo/og-meta";

export const Route = createFileRoute("/archive/documents/$slug")({
  loader: async ({ params }) => {
    const result = await getArchiveCollectionFn({ data: params.slug });
    if (!result) {
      throw notFound();
    }
    if (result.login)
      throw redirect({
        to: "/login",
        search: { redirect: `/archive/documents/${encodeURIComponent(params.slug)}` },
      });
    return result;
  },
  head: ({ loaderData, matches }) => {
    if (!loaderData?.collection) {
      return buildLocalizedRouteHead(
        { sv: "Dokumentarkiv", en: "Document archive", fi: "Asiakirja-arkisto" },
        matches,
      );
    }
    const title = pickLocalizedText(
      {
        sv: loaderData.collection.titleSv,
        en: loaderData.collection.titleEn,
        fi: loaderData.collection.titleFi,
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
  component: ArchiveCollectionPage,
});

function ArchiveCollectionPage() {
  const { collection, documents } = Route.useLoaderData();

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <Link
        to="/archive/documents"
        className="inline-flex items-center gap-1 text-sm font-medium text-[var(--assoc-canvas-link,var(--assoc-link))] hover:underline"
      >
        <ArrowLeft className="h-4 w-4" />
        {m.archive_documents_title()}
      </Link>

      <div className="border-b-2 border-[var(--border)] pb-3">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <FileText className="h-6 w-6" />
          {pickLocalizedText(
            { sv: collection.titleSv, en: collection.titleEn, fi: collection.titleFi },
            getActiveLocale(),
          )}
        </h1>
      </div>

      {documents.length === 0 ? (
        <p className="rounded-md border border-dashed border-[var(--border)] bg-[var(--muted)] py-10 text-center text-sm text-[var(--muted-foreground)]">
          {m.doc_empty()}
        </p>
      ) : (
        <ul className="divide-y divide-[var(--border)] rounded-md border border-[var(--border)] bg-[var(--card)] text-[var(--card-foreground)]">
          {documents.map((document) => (
            <li key={document.id} className="flex items-center justify-between gap-3 p-4">
              <span className="min-w-0 break-words text-sm font-medium">{document.title}</span>
              {document.url ? (
                <a
                  href={document.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold text-[var(--assoc-link)] hover:underline"
                >
                  <Download className="h-4 w-4" />
                  {m.doc_download()}
                </a>
              ) : (
                <span className="shrink-0 text-xs text-[var(--muted-foreground)]">
                  {m.doc_unavailable()}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
