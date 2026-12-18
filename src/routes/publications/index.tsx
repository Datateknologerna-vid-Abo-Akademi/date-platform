import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { BookOpen, ChevronRight } from "lucide-react";
import { listPublicationCollectionsFn } from "@/features/publications/server-fns";
import { publicationPreview } from "@/features/publications/validation";
import { m } from "@/paraglide/messages";
import { getActiveLocale, pickLocalizedText } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

export const Route = createFileRoute("/publications/")({
  loader: async () => {
    const collections = await listPublicationCollectionsFn().catch(() => []);
    if (collections.length === 1 && collections[0]) {
      throw redirect({
        to: "/publications/$slug",
        params: { slug: collections[0].slug },
        replace: true,
      });
    }
    return collections;
  },
  head: ({ matches }) =>
    buildLocalizedRouteHead({ sv: "Publikationer", en: "Publications", fi: "Julkaisut" }, matches),
  component: PublicationsIndexPage,
});

function PublicationsIndexPage() {
  const collections = Route.useLoaderData();
  const locale = getActiveLocale();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-[var(--border)] pb-3">
        <h1 className="flex items-center gap-2.5 text-2xl font-bold tracking-tight sm:text-3xl">
          <BookOpen className="h-6 w-6 text-[var(--assoc-canvas-link,var(--assoc-link))]" />
          <span>{m.publications_title()}</span>
        </h1>
      </div>

      {collections.length === 0 ? (
        <div className="rounded-md border border-dashed border-[var(--border)] bg-[var(--muted)] py-14 text-center text-sm text-[var(--muted-foreground)]">
          {m.publications_empty()}
        </div>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {collections.map((col) => (
            <Link
              key={col.id}
              to="/publications/$slug"
              params={{ slug: col.slug }}
              className="group flex flex-col justify-between overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--card)] text-[var(--card-foreground)] shadow-xs transition-all hover:scale-[1.01] hover:border-[var(--assoc-link)] hover:shadow-md"
            >
              <div className="flex h-40 items-center justify-center bg-[var(--assoc-primary-mid)] p-6 text-white">
                {col.coverUrl ? (
                  <img
                    src={col.coverUrl}
                    alt={pickLocalizedText(
                      { sv: col.titleSv, en: col.titleEn, fi: col.titleFi },
                      locale,
                    )}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <BookOpen className="h-12 w-12 opacity-60" />
                )}
              </div>
              <div className="flex items-center justify-between gap-2 p-4">
                <div className="min-w-0">
                  <h2 className="truncate text-base font-bold text-[var(--card-foreground)]">
                    {pickLocalizedText(
                      { sv: col.titleSv, en: col.titleEn, fi: col.titleFi },
                      locale,
                    )}
                  </h2>
                  {col.description && (
                    <p className="mt-1 break-words text-sm opacity-75">
                      {publicationPreview(col.description, 22)}
                    </p>
                  )}
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-[var(--muted-foreground)] transition-transform group-hover:translate-x-1 group-hover:text-[var(--assoc-link)]" />
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
