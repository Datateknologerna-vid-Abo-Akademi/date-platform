import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Archive, ExternalLink, Plus, Search } from "lucide-react";
import * as React from "react";
import {
  ADMIN_COUNT_LINK_CLASS,
  AdminClearFiltersButton,
  AdminEmptyState,
  AdminFilterBar,
  AdminPageHeader,
  AdminPagination,
  AdminSearchButton,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { onAdminRowClick } from "@/components/admin/clickable-row";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { listArchiveCollectionsAdminPageFn } from "@/features/archive/server-fns";

type ArchiveListSearch = {
  q?: string;
  type?: "documents" | "public_files";
  freshmen?: "hidden" | "visible";
  page?: number;
};

const TYPES = ["documents", "public_files"] as const;

export const Route = createFileRoute("/admin/archive/")({
  validateSearch: (search: Record<string, unknown>): ArchiveListSearch => {
    const out: ArchiveListSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (typeof search.type === "string" && TYPES.includes(search.type as (typeof TYPES)[number])) {
      out.type = search.type as ArchiveListSearch["type"];
    }
    if (search.freshmen === "hidden" || search.freshmen === "visible") {
      out.freshmen = search.freshmen;
    }
    const rawPage =
      typeof search.page === "number"
        ? search.page
        : typeof search.page === "string"
          ? Number.parseInt(search.page, 10)
          : Number.NaN;
    if (Number.isFinite(rawPage) && rawPage >= 2) out.page = Math.floor(rawPage);
    return out;
  },
  loaderDeps: ({ search }) => ({
    query: search.q,
    type: search.type ?? "all",
    freshmen: search.freshmen ?? "all",
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("archive.collection.view")) return null;
    const directory = await listArchiveCollectionsAdminPageFn({
      data: { ...deps, pageSize: 25 },
    });
    return {
      directory,
      canAddCollection: permissions.has("archive.collection.add"),
    };
  },
  component: AdminArchiveListPage,
});

function AdminArchiveListPage() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const [queryInput, setQueryInput] = React.useState(search.q ?? "");

  React.useEffect(() => {
    setQueryInput(search.q ?? "");
  }, [search.q]);

  if (!data) {
    return (
      <div className="admin-section p-5">
        <p className="text-sm text-stone-600">
          {translateAdminPhrase("You do not have permission to view the archive.")}
        </p>
      </div>
    );
  }

  const { directory, canAddCollection } = data;

  function updateSearch(patch: Partial<ArchiveListSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: ArchiveListSearch = { ...prev, ...patch };
        if (resetPage) delete next.page;
        if (!next.q) delete next.q;
        if (!next.type) delete next.type;
        if (!next.freshmen) delete next.freshmen;
        if (!next.page || next.page <= 1) delete next.page;
        return next;
      },
    });
  }

  function submitSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    updateSearch({ q: queryInput.trim() || undefined });
  }

  function clearFilters() {
    setQueryInput("");
    void navigate({ search: () => ({}) });
  }

  const activeFilters = [
    ...(search.q
      ? [
          {
            key: "q",
            label: translateAdminPhrase("Search: {query}").replace("{query}", search.q),
            onRemove: () => {
              setQueryInput("");
              updateSearch({ q: undefined });
            },
          },
        ]
      : []),
    ...(search.type
      ? [
          {
            key: "type",
            label: translateAdminPhrase("Type: {type}").replace(
              "{type}",
              translateAdminPhrase(search.type === "documents" ? "Documents" : "Public files"),
            ),
            onRemove: () => updateSearch({ type: undefined }),
          },
        ]
      : []),
    ...(search.freshmen
      ? [
          {
            key: "freshmen",
            label: translateAdminPhrase("Freshmen: {value}").replace(
              "{value}",
              translateAdminPhrase(search.freshmen === "hidden" ? "Hidden" : "Visible"),
            ),
            onRemove: () => updateSearch({ freshmen: undefined }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<Archive className="h-7 w-7" />}
        title="Archive"
        description="Organize member documents and public archive files into collections."
        actions={
          canAddCollection ? (
            <Link to="/admin/archive/new" className="admin-primary-button">
              <Plus className="h-4 w-4" /> {translateAdminPhrase("New collection")}
            </Link>
          ) : null
        }
      />

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="archive-list-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="archive-list-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder={translateAdminPhrase("Search collection title or slug")}
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={translateAdminPhrase(
          directory.totalCount === 1 ? "{count} collection" : "{count} collections",
        ).replace("{count}", String(directory.totalCount))}
        filters={
          <>
            <label className="admin-label" htmlFor="archive-list-type">
              {translateAdminPhrase("Type")}
              <select
                id="archive-list-type"
                className="admin-input h-9 py-0"
                value={search.type ?? "all"}
                onChange={(event) =>
                  updateSearch({
                    type:
                      event.target.value === "all"
                        ? undefined
                        : (event.target.value as ArchiveListSearch["type"]),
                  })
                }
              >
                <option value="all">{translateAdminPhrase("All types")}</option>
                <option value="documents">{translateAdminPhrase("Documents")}</option>
                <option value="public_files">{translateAdminPhrase("Public files")}</option>
              </select>
            </label>
            <label className="admin-label" htmlFor="archive-list-freshmen">
              {translateAdminPhrase("Freshmen")}
              <select
                id="archive-list-freshmen"
                className="admin-input h-9 py-0"
                value={search.freshmen ?? "all"}
                onChange={(event) =>
                  updateSearch({
                    freshmen:
                      event.target.value === "hidden" || event.target.value === "visible"
                        ? event.target.value
                        : undefined,
                  })
                }
              >
                <option value="all">{translateAdminPhrase("Any freshman access")}</option>
                <option value="hidden">{translateAdminPhrase("Hidden from freshmen")}</option>
                <option value="visible">{translateAdminPhrase("Visible to freshmen")}</option>
              </select>
            </label>
          </>
        }
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      <section className="admin-section overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-sm font-semibold text-stone-900">
            {translateAdminPhrase("All collections")}
          </h2>
          <p className="text-xs text-stone-500">
            {translateAdminPhrase(
              "Open a collection to edit its details or manage uploaded documents.",
            )}
          </p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<Archive className="h-5 w-5" />}
            title={
              activeFilters.length > 0
                ? "No collections match these filters"
                : "No archive collections yet"
            }
            description={
              activeFilters.length > 0
                ? "Try a different search or clear the filters."
                : "Create a collection, then upload documents into it."
            }
            action={
              activeFilters.length > 0 ? (
                <AdminClearFiltersButton onClick={clearFilters} />
              ) : canAddCollection ? (
                <Link to="/admin/archive/new" className="admin-primary-button">
                  <Plus className="h-4 w-4" /> {translateAdminPhrase("New collection")}
                </Link>
              ) : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm md:min-w-[780px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-5 py-3">
                    {translateAdminPhrase("Collection")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Type")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Documents")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Freshmen")}
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    {translateAdminPhrase("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((collection) => (
                  <tr
                    key={collection.id}
                    className="cursor-pointer hover:bg-stone-50/80"
                    onClick={(event) =>
                      onAdminRowClick(event, () => {
                        void navigate({
                          to: "/admin/archive/$collectionId",
                          params: { collectionId: collection.id },
                        });
                      })
                    }
                  >
                    <td className="px-5 py-4">
                      <Link
                        to="/admin/archive/$collectionId"
                        params={{ collectionId: collection.id }}
                        className="font-semibold text-stone-900 hover:underline"
                      >
                        {collection.titleSv}
                      </Link>
                      <p className="mt-0.5 font-mono text-[11px] text-stone-400">
                        /archive/documents/{collection.slug}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-stone-500 md:hidden">
                        <AdminStatusBadge
                          tone={collection.collectionType === "documents" ? "info" : "neutral"}
                        >
                          {translateAdminPhrase(
                            collection.collectionType === "documents"
                              ? "Documents"
                              : "Public files",
                          )}
                        </AdminStatusBadge>
                        <Link
                          to="/admin/archive/$collectionId"
                          params={{ collectionId: collection.id }}
                          className={ADMIN_COUNT_LINK_CLASS}
                        >
                          {translateAdminPhrase(
                            collection.documentCount === 1
                              ? "{count} document"
                              : "{count} documents",
                          ).replace("{count}", String(collection.documentCount))}
                        </Link>
                        <span>
                          {translateAdminPhrase(
                            collection.hideForGulis
                              ? "Hidden from freshmen"
                              : "Visible to freshmen",
                          )}
                        </span>
                      </div>
                    </td>
                    <td className="hidden px-4 py-4 md:table-cell">
                      <AdminStatusBadge
                        tone={collection.collectionType === "documents" ? "info" : "neutral"}
                      >
                        {translateAdminPhrase(
                          collection.collectionType === "documents" ? "Documents" : "Public files",
                        )}
                      </AdminStatusBadge>
                    </td>
                    <td className="hidden px-4 py-4 text-stone-600 md:table-cell">
                      <Link
                        to="/admin/archive/$collectionId"
                        params={{ collectionId: collection.id }}
                        className={ADMIN_COUNT_LINK_CLASS}
                        title={`Open documents in ${collection.titleSv}`}
                      >
                        {collection.documentCount}
                      </Link>
                    </td>
                    <td className="hidden px-4 py-4 md:table-cell">
                      <AdminStatusBadge tone={collection.hideForGulis ? "warning" : "neutral"}>
                        {translateAdminPhrase(collection.hideForGulis ? "Hidden" : "Visible")}
                      </AdminStatusBadge>
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex items-center justify-end gap-1">
                        <Link
                          to="/admin/archive/$collectionId"
                          params={{ collectionId: collection.id }}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                        >
                          {translateAdminPhrase("Edit")}
                        </Link>
                        {collection.collectionType === "documents" ? (
                          <Link
                            to="/archive/documents/$slug"
                            params={{ slug: collection.slug }}
                            target="_blank"
                            aria-label={translateAdminPhrase(
                              "View public page for {title}",
                            ).replace("{title}", collection.titleSv)}
                            className="inline-flex h-8 items-center rounded-lg px-2 text-stone-500 hover:bg-stone-200 hover:text-stone-900"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </Link>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <AdminPagination
          page={directory.page}
          totalPages={directory.totalPages}
          totalCount={directory.totalCount}
          itemLabel={translateAdminPhrase("collections")}
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
