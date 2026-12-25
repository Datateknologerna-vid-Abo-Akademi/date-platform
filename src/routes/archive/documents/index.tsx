import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { FileText, LogIn, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { type DocumentSearch, parseDocumentSearch } from "@/features/archive/document-search";
import { listArchiveCollectionsFn } from "@/features/archive/server-fns";
import { m } from "@/paraglide/messages";
import { getActiveLocale, pickLocalizedText } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

export const Route = createFileRoute("/archive/documents/")({
  validateSearch: (search: Record<string, unknown>): DocumentSearch => parseDocumentSearch(search),
  loaderDeps: ({ search }) => search,
  loader: async ({ deps }) => {
    const result = await listArchiveCollectionsFn({ data: deps });
    if (!result) throw notFound();
    return result;
  },
  head: ({ matches }) =>
    buildLocalizedRouteHead(
      { sv: "Dokumentarkiv", en: "Document archive", fi: "Asiakirja-arkisto" },
      matches,
    ),
  component: ArchiveDocumentsPage,
});

function ArchiveDocumentsPage() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const locale = getActiveLocale();

  if (!data.allowed) {
    const { authenticated } = data;
    return (
      <Card className="mx-auto max-w-lg">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <FileText className="h-5 w-5" />
            {m.archive_documents_title()}
          </CardTitle>
          <CardDescription>{authenticated ? m.doc_access() : m.doc_signin()}</CardDescription>
        </CardHeader>
        {authenticated ? null : (
          <CardContent>
            <Link
              to="/login"
              search={{ redirect: "/archive/documents" }}
              className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--assoc-link)] hover:underline"
            >
              <LogIn className="h-4 w-4" />
              {m.nav_login()}
            </Link>
          </CardContent>
        )}
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-[var(--border)] pb-3">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <FileText className="h-6 w-6 shrink-0" />
          {m.archive_documents_title()}
        </h1>
        {data.canUpload ? (
          <Link
            to="/admin/archive"
            className="inline-flex items-center gap-1.5 rounded-md border border-current/25 px-3 py-1.5 text-sm font-medium hover:bg-current/10"
          >
            <Upload className="h-4 w-4" />
            {m.doc_upload()}
          </Link>
        ) : null}
      </div>

      <Card>
        <CardContent className="pt-5">
          <form
            key={JSON.stringify(search)}
            className="flex flex-wrap items-end gap-3"
            onSubmit={async (event) => {
              event.preventDefault();
              const values = new FormData(event.currentTarget);
              await navigate({
                search: {
                  sort: search.sort,
                  title__contains: String(values.get("title")).trim() || undefined,
                  collection: String(values.get("collection")) || undefined,
                },
              });
            }}
          >
            <label htmlFor="doc-title" className="min-w-44 flex-1 space-y-1 text-sm font-medium">
              <span>{m.doc_title()}</span>
              <Input
                id="doc-title"
                name="title"
                defaultValue={search.title__contains}
                maxLength={150}
              />
            </label>
            <label className="min-w-44 flex-1 space-y-1 text-sm font-medium">
              <span>{m.doc_collection()}</span>
              <select
                name="collection"
                className="block h-9 w-full rounded-md border border-[var(--border)] bg-[var(--card)] px-2.5 text-sm text-[var(--card-foreground)]"
                defaultValue={
                  data.collections.find(
                    (c) => c.slug === search.collection || String(c.legacyId) === search.collection,
                  )?.slug ?? ""
                }
              >
                <option value="">{m.common_all()}</option>
                {data.collections.map((c) => (
                  <option key={c.id} value={c.slug}>
                    {pickLocalizedText({ sv: c.titleSv, en: c.titleEn, fi: c.titleFi }, locale)}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex items-center gap-3">
              <Button type="submit">{m.doc_search()}</Button>
              <Link
                to="/archive/documents"
                search={{}}
                className="text-sm font-medium text-[var(--assoc-link)] hover:underline"
              >
                {m.doc_clear()}
              </Link>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          {data.documents.length === 0 ? (
            <p className="py-12 text-center text-sm text-[var(--muted-foreground)]">
              {m.doc_empty()}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border)] text-xs font-semibold text-[var(--muted-foreground)]">
                    {(["collection", "title", "date"] as const).map((field) => {
                      const sort = search.sort ?? "-date";
                      const active = sort.endsWith(field);
                      return (
                        <th
                          className="px-4 py-3"
                          key={field}
                          aria-sort={!active ? "none" : sort === field ? "ascending" : "descending"}
                        >
                          <Link
                            to="/archive/documents"
                            search={{
                              ...search,
                              page: 1,
                              sort: sort === field ? `-${field}` : field,
                            }}
                            className="hover:underline"
                          >
                            {field === "title"
                              ? m.doc_title()
                              : field === "date"
                                ? m.booking_date()
                                : m.doc_collection()}{" "}
                            {active ? (sort === field ? "↑" : "↓") : ""}
                          </Link>
                        </th>
                      );
                    })}
                    <th className="px-4 py-3 text-right">{m.doc_download()}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {data.documents.map((row) => (
                    <tr key={row.id} className="transition-colors hover:bg-[var(--muted)]/40">
                      <td className="px-4 py-3">
                        <Link
                          className="font-medium text-[var(--assoc-link)] hover:underline"
                          to="/archive/documents/$slug"
                          params={{ slug: row.slug }}
                        >
                          {pickLocalizedText(row, locale)}
                        </Link>
                      </td>
                      <td className="px-4 py-3 break-words font-medium">{row.title}</td>
                      <td className="px-4 py-3 tabular-nums text-[var(--muted-foreground)]">
                        {new Date(row.createdAt).toLocaleDateString(locale, {
                          timeZone: "Europe/Helsinki",
                        })}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {row.url ? (
                          <a
                            className="font-semibold text-[var(--assoc-link)] hover:underline"
                            href={row.url}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            {m.doc_download()}
                          </a>
                        ) : (
                          <span className="text-xs text-[var(--muted-foreground)]">
                            {m.doc_unavailable()}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      {data.pages > 1 ? (
        <nav className="flex items-center justify-center gap-4 text-sm">
          {data.page > 1 ? (
            <Link
              to="/archive/documents"
              search={{ ...search, page: data.page - 1 }}
              className="font-semibold text-[var(--assoc-canvas-link,var(--assoc-link))] hover:underline"
            >
              {m.common_previous()}
            </Link>
          ) : null}
          <span className="tabular-nums">
            {data.page} / {data.pages}
          </span>
          {data.page < data.pages ? (
            <Link
              to="/archive/documents"
              search={{ ...search, page: data.page + 1 }}
              className="font-semibold text-[var(--assoc-canvas-link,var(--assoc-link))] hover:underline"
            >
              {m.common_next()}
            </Link>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}
