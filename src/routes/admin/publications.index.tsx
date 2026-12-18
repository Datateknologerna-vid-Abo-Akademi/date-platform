import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { BookOpen, ExternalLink, Plus, Search } from "lucide-react";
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
import { listPublicationCollectionsAdminPageFn } from "@/features/publications/server-fns";
import type { PublicationAccessMode } from "@/features/publications/validation";

type CollectionListSearch = {
  q?: string;
  access?: PublicationAccessMode;
  active?: "active" | "inactive";
  page?: number;
};

const ACCESS_LABELS: Record<PublicationAccessMode, string> = {
  public: "Public",
  login: "Signed-in members",
  membership_types: "Selected membership types",
  password: "Password protected",
  hidden: "Hidden",
};

const ACCESS_TONES: Record<PublicationAccessMode, "neutral" | "info" | "warning"> = {
  public: "neutral",
  login: "info",
  membership_types: "info",
  password: "warning",
  hidden: "neutral",
};

const ACCESS_MODES: PublicationAccessMode[] = [
  "public",
  "login",
  "membership_types",
  "password",
  "hidden",
];

export const Route = createFileRoute("/admin/publications/")({
  validateSearch: (search: Record<string, unknown>): CollectionListSearch => {
    const out: CollectionListSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (
      typeof search.access === "string" &&
      ACCESS_MODES.includes(search.access as PublicationAccessMode)
    ) {
      out.access = search.access as PublicationAccessMode;
    }
    if (search.active === "active" || search.active === "inactive") out.active = search.active;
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
    access: search.access ?? "all",
    active: search.active ?? "all",
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("publications.collection.view")) return null;
    const directory = await listPublicationCollectionsAdminPageFn({
      data: { ...deps, pageSize: 25 },
    });
    return {
      directory,
      canAddCollection: permissions.has("publications.collection.add"),
    };
  },
  component: AdminPublicationsListPage,
});

function AdminPublicationsListPage() {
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
        <p className="text-sm text-stone-600">You do not have permission to view publications.</p>
      </div>
    );
  }

  const { directory, canAddCollection } = data;

  function updateSearch(patch: Partial<CollectionListSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: CollectionListSearch = { ...prev, ...patch };
        if (resetPage) delete next.page;
        if (!next.q) delete next.q;
        if (!next.access) delete next.access;
        if (!next.active) delete next.active;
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
            label: `Search: ${search.q}`,
            onRemove: () => {
              setQueryInput("");
              updateSearch({ q: undefined });
            },
          },
        ]
      : []),
    ...(search.access
      ? [
          {
            key: "access",
            label: `Access: ${ACCESS_LABELS[search.access]}`,
            onRemove: () => updateSearch({ access: undefined }),
          },
        ]
      : []),
    ...(search.active
      ? [
          {
            key: "active",
            label: `Status: ${search.active === "active" ? "Active" : "Inactive"}`,
            onRemove: () => updateSearch({ active: undefined }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<BookOpen className="h-7 w-7" />}
        title="Publications"
        description="Publish collections of issues with access rules, covers, and downloadable files."
        actions={
          canAddCollection ? (
            <Link to="/admin/publications/new" className="admin-primary-button">
              <Plus className="h-4 w-4" /> {translateAdminPhrase("New collection")}
            </Link>
          ) : null
        }
      />

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="publication-list-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="publication-list-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder={translateAdminPhrase("Search collection title or slug")}
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "collection" : "collections"}`}
        filters={
          <>
            <label className="admin-label" htmlFor="publication-list-access">
              {translateAdminPhrase("Access")}
              <select
                id="publication-list-access"
                className="admin-input h-9 py-0"
                value={search.access ?? "all"}
                onChange={(event) =>
                  updateSearch({
                    access:
                      event.target.value === "all"
                        ? undefined
                        : (event.target.value as PublicationAccessMode),
                  })
                }
              >
                <option value="all">All access modes</option>
                {ACCESS_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {ACCESS_LABELS[mode]}
                  </option>
                ))}
              </select>
            </label>
            <label className="admin-label" htmlFor="publication-list-active">
              {translateAdminPhrase("Status")}
              <select
                id="publication-list-active"
                className="admin-input h-9 py-0"
                value={search.active ?? "all"}
                onChange={(event) =>
                  updateSearch({
                    active:
                      event.target.value === "active" || event.target.value === "inactive"
                        ? event.target.value
                        : undefined,
                  })
                }
              >
                <option value="all">{translateAdminPhrase("All statuses")}</option>
                <option value="active">{translateAdminPhrase("Active")}</option>
                <option value="inactive">{translateAdminPhrase("Inactive")}</option>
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
            Open a collection to edit its access rules and manage its issues.
          </p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<BookOpen className="h-5 w-5" />}
            title={
              activeFilters.length > 0
                ? "No collections match these filters"
                : "No publication collections yet"
            }
            description={
              activeFilters.length > 0
                ? "Try a different search or clear the filters."
                : "Create a collection, then add issues inside it."
            }
            action={
              activeFilters.length > 0 ? (
                <AdminClearFiltersButton onClick={clearFilters} />
              ) : canAddCollection ? (
                <Link to="/admin/publications/new" className="admin-primary-button">
                  <Plus className="h-4 w-4" /> {translateAdminPhrase("New collection")}
                </Link>
              ) : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm md:min-w-[820px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-5 py-3">
                    {translateAdminPhrase("Collection")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Issues")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Access")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Status")}
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    {translateAdminPhrase("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((collection) => {
                  const mode = collection.accessMode as PublicationAccessMode;
                  const publicVisible = collection.isActive && collection.accessMode !== "hidden";
                  return (
                    <tr
                      key={collection.id}
                      className="cursor-pointer hover:bg-stone-50/80"
                      onClick={(event) =>
                        onAdminRowClick(event, () => {
                          void navigate({
                            to: "/admin/publications/$collectionId",
                            params: { collectionId: collection.id },
                          });
                        })
                      }
                    >
                      <td className="px-5 py-4">
                        <Link
                          to="/admin/publications/$collectionId"
                          params={{ collectionId: collection.id }}
                          className="font-semibold text-stone-900 hover:underline"
                        >
                          {collection.titleSv}
                        </Link>
                        <p className="mt-0.5 font-mono text-[11px] text-stone-400">
                          /publications/{collection.slug}
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-stone-500 md:hidden">
                          <AdminStatusBadge tone={collection.isActive ? "success" : "neutral"}>
                            {collection.isActive ? "Active" : "Inactive"}
                          </AdminStatusBadge>
                          <span>{ACCESS_LABELS[mode] ?? mode}</span>
                          <Link
                            to="/admin/publications/$collectionId"
                            params={{ collectionId: collection.id }}
                            className={ADMIN_COUNT_LINK_CLASS}
                          >
                            {collection.itemCount} {collection.itemCount === 1 ? "issue" : "issues"}
                          </Link>
                        </div>
                      </td>
                      <td className="hidden px-4 py-4 text-stone-600 md:table-cell">
                        <Link
                          to="/admin/publications/$collectionId"
                          params={{ collectionId: collection.id }}
                          className={ADMIN_COUNT_LINK_CLASS}
                          title={`Open issues in ${collection.titleSv}`}
                        >
                          {collection.itemCount} {collection.itemCount === 1 ? "issue" : "issues"}
                        </Link>
                      </td>
                      <td className="hidden px-4 py-4 md:table-cell">
                        <AdminStatusBadge tone={ACCESS_TONES[mode] ?? "neutral"}>
                          {ACCESS_LABELS[mode] ?? mode}
                        </AdminStatusBadge>
                      </td>
                      <td className="hidden px-4 py-4 md:table-cell">
                        <AdminStatusBadge tone={collection.isActive ? "success" : "neutral"}>
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              collection.isActive ? "bg-emerald-500" : "bg-stone-400"
                            }`}
                          />
                          {collection.isActive ? "Active" : "Inactive"}
                        </AdminStatusBadge>
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex items-center justify-end gap-1">
                          <Link
                            to="/admin/publications/$collectionId"
                            params={{ collectionId: collection.id }}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                          >
                            {translateAdminPhrase("Edit")}
                          </Link>
                          {publicVisible ? (
                            <Link
                              to="/publications/$slug"
                              params={{ slug: collection.slug }}
                              target="_blank"
                              aria-label={`View public page for ${collection.titleSv}`}
                              className="inline-flex h-8 items-center rounded-lg px-2 text-stone-500 hover:bg-stone-200 hover:text-stone-900"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                            </Link>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <AdminPagination
          page={directory.page}
          totalPages={directory.totalPages}
          totalCount={directory.totalCount}
          itemLabel="collections"
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
