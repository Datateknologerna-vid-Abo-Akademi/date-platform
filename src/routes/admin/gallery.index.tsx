import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ExternalLink, Images, Pencil, Plus, Search } from "lucide-react";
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
import {
  listGalleryAlbumsAdminPageFn,
  listGalleryYearsAdminFn,
} from "@/features/gallery/server-fns";

type GalleryListSearch = {
  q?: string;
  status?: "published" | "draft";
  year?: number;
  page?: number;
};

export const Route = createFileRoute("/admin/gallery/")({
  validateSearch: (search: Record<string, unknown>): GalleryListSearch => {
    const out: GalleryListSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (search.status === "published" || search.status === "draft") out.status = search.status;
    const rawYear =
      typeof search.year === "number"
        ? search.year
        : typeof search.year === "string"
          ? Number.parseInt(search.year, 10)
          : Number.NaN;
    if (Number.isFinite(rawYear) && rawYear >= 1900 && rawYear <= 3000) {
      out.year = Math.floor(rawYear);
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
    status: search.status ?? "all",
    year: search.year,
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("gallery.album.view")) return null;
    const [directory, years] = await Promise.all([
      listGalleryAlbumsAdminPageFn({ data: { ...deps, pageSize: 25 } }).catch(() => ({
        items: [],
        totalCount: 0,
        page: 1,
        pageSize: 25,
        totalPages: 1,
      })),
      listGalleryYearsAdminFn().catch(() => []),
    ]);
    return {
      directory,
      years,
      canAddAlbum: permissions.has("gallery.album.add"),
    };
  },
  component: AdminGalleryListPage,
});

function AdminGalleryListPage() {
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
        <p className="text-sm text-stone-600">You do not have permission to view gallery albums.</p>
      </div>
    );
  }

  const { directory, years, canAddAlbum } = data;

  function updateSearch(patch: Partial<GalleryListSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: GalleryListSearch = { ...prev, ...patch };
        if (resetPage) delete next.page;
        if (!next.q) delete next.q;
        if (!next.status) delete next.status;
        if (next.year === undefined) delete next.year;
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
    ...(search.status
      ? [
          {
            key: "status",
            label: `Status: ${search.status === "published" ? "Published" : "Draft"}`,
            onRemove: () => updateSearch({ status: undefined }),
          },
        ]
      : []),
    ...(search.year !== undefined
      ? [
          {
            key: "year",
            label: `Year: ${search.year}`,
            onRemove: () => updateSearch({ year: undefined }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<Images className="h-7 w-7" />}
        title="Gallery"
        description="Organise photos into albums for the public gallery."
        actions={
          canAddAlbum ? (
            <Link to="/admin/gallery/new" className="admin-primary-button">
              <Plus className="h-4 w-4" /> {translateAdminPhrase("New album")}
            </Link>
          ) : null
        }
      />

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="gallery-list-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="gallery-list-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder="Search album title or slug"
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "album" : "albums"}`}
        filters={
          <>
            <label className="admin-label" htmlFor="gallery-list-status">
              {translateAdminPhrase("Status")}
              <select
                id="gallery-list-status"
                className="admin-input h-9 py-0"
                value={search.status ?? "all"}
                onChange={(event) =>
                  updateSearch({
                    status:
                      event.target.value === "published" || event.target.value === "draft"
                        ? event.target.value
                        : undefined,
                  })
                }
              >
                <option value="all">{translateAdminPhrase("All statuses")}</option>
                <option value="published">{translateAdminPhrase("Published")}</option>
                <option value="draft">{translateAdminPhrase("Draft")}</option>
              </select>
            </label>
            <label className="admin-label" htmlFor="gallery-list-year">
              {translateAdminPhrase("Year")}
              <select
                id="gallery-list-year"
                className="admin-input h-9 py-0"
                value={search.year === undefined ? "all" : String(search.year)}
                onChange={(event) =>
                  updateSearch({
                    year:
                      event.target.value === "all"
                        ? undefined
                        : Number.parseInt(event.target.value, 10),
                  })
                }
              >
                <option value="all">All years</option>
                {years.map((year) => (
                  <option key={year} value={year}>
                    {year}
                  </option>
                ))}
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
            {translateAdminPhrase("All albums")}
          </h2>
          <p className="text-xs text-stone-500">
            Open an album to edit its details and upload photos.
          </p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<Images className="h-5 w-5" />}
            title={activeFilters.length > 0 ? "No albums match these filters" : "No albums yet"}
            description={
              activeFilters.length > 0
                ? "Try a different search or clear the filters."
                : "Create an album, then upload photos on the album page."
            }
            action={
              activeFilters.length > 0 ? (
                <AdminClearFiltersButton onClick={clearFilters} />
              ) : canAddAlbum ? (
                <Link to="/admin/gallery/new" className="admin-primary-button">
                  <Plus className="h-4 w-4" /> {translateAdminPhrase("New album")}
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
                    {translateAdminPhrase("Album")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Year")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Visibility")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Photos")}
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
                {directory.items.map((album) => (
                  <tr
                    key={album.id}
                    className="cursor-pointer hover:bg-stone-50/80"
                    onClick={(event) =>
                      onAdminRowClick(event, () => {
                        void navigate({
                          to: "/admin/gallery/$albumId",
                          params: { albumId: album.id },
                        });
                      })
                    }
                  >
                    <td className="px-5 py-4">
                      <Link
                        to="/admin/gallery/$albumId"
                        params={{ albumId: album.id }}
                        className="font-semibold text-stone-900 hover:underline"
                      >
                        {album.titleSv}
                      </Link>
                      <p className="mt-0.5 font-mono text-[11px] text-stone-400">
                        /gallery/{album.slug}
                      </p>
                      {album.redirectUrl ? (
                        <p className="mt-0.5 text-[11px] text-stone-500">Redirects externally</p>
                      ) : null}
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-stone-500 md:hidden">
                        <AdminStatusBadge tone={album.publishedAt ? "success" : "neutral"}>
                          {album.publishedAt ? "Published" : "Draft"}
                        </AdminStatusBadge>
                        <span>{album.year}</span>
                        <Link
                          to="/admin/gallery/$albumId"
                          params={{ albumId: album.id }}
                          className={ADMIN_COUNT_LINK_CLASS}
                        >
                          {album.photoCount} {album.photoCount === 1 ? "photo" : "photos"}
                        </Link>
                        <span>{album.membersOnly ? "Members only" : "Public"}</span>
                        {album.hideForGulis ? (
                          <span>{translateAdminPhrase("Freshmen hidden")}</span>
                        ) : null}
                      </div>
                    </td>
                    <td className="hidden px-4 py-4 text-stone-600 md:table-cell">{album.year}</td>
                    <td className="hidden px-4 py-4 md:table-cell">
                      <div className="flex flex-wrap gap-1.5">
                        <AdminStatusBadge tone={album.membersOnly ? "info" : "neutral"}>
                          {album.membersOnly ? "Members only" : "Public"}
                        </AdminStatusBadge>
                        {album.hideForGulis ? (
                          <AdminStatusBadge tone="warning">
                            {translateAdminPhrase("Freshmen hidden")}
                          </AdminStatusBadge>
                        ) : null}
                      </div>
                    </td>
                    <td className="hidden px-4 py-4 text-stone-600 md:table-cell">
                      <Link
                        to="/admin/gallery/$albumId"
                        params={{ albumId: album.id }}
                        className={ADMIN_COUNT_LINK_CLASS}
                        title={`Open photos in ${album.titleSv}`}
                      >
                        {album.photoCount} {album.photoCount === 1 ? "photo" : "photos"}
                      </Link>
                    </td>
                    <td className="hidden px-4 py-4 md:table-cell">
                      <AdminStatusBadge tone={album.publishedAt ? "success" : "neutral"}>
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            album.publishedAt ? "bg-emerald-500" : "bg-stone-400"
                          }`}
                        />
                        {album.publishedAt ? "Published" : "Draft"}
                      </AdminStatusBadge>
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex items-center justify-end gap-1">
                        <Link
                          to="/admin/gallery/$albumId"
                          params={{ albumId: album.id }}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                        >
                          <Pencil className="h-3.5 w-3.5" /> {translateAdminPhrase("Edit")}
                        </Link>
                        {album.publishedAt ? (
                          <Link
                            to="/gallery/$slug"
                            params={{ slug: album.slug }}
                            target="_blank"
                            aria-label={`View public page for ${album.titleSv}`}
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
          itemLabel="albums"
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
