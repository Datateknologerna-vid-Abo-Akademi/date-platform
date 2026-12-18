import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ExternalLink, Megaphone, Plus, Search } from "lucide-react";
import * as React from "react";
import {
  AdminClearFiltersButton,
  AdminEmptyState,
  AdminFilterBar,
  AdminPageHeader,
  AdminPagination,
  AdminSearchButton,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { onAdminRowClick } from "@/components/admin/clickable-row";
import { toSafeLinkHref } from "@/components/home/PartnerCarousel";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { listAdBannersAdminPageFn } from "@/features/pages/server-fns";

type SponsorListSearch = {
  q?: string;
  active?: "active" | "hidden";
  page?: number;
};

export const Route = createFileRoute("/admin/ads/")({
  validateSearch: (search: Record<string, unknown>): SponsorListSearch => {
    const out: SponsorListSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (search.active === "active" || search.active === "hidden") out.active = search.active;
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
    active: search.active ?? "all",
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    if (!context.adminAccess.permissions.includes("ads.banner.view")) return null;
    const page = await listAdBannersAdminPageFn({
      data: { ...deps, pageSize: 25 },
    });
    return { directory: page.directory, canManage: page.canManage };
  },
  component: AdminSponsorsPage,
});

function AdminSponsorsPage() {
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
          {translateAdminPhrase("You do not have permission to view sponsors.")}
        </p>
      </div>
    );
  }

  const { directory, canManage } = data;

  function updateSearch(patch: Partial<SponsorListSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: SponsorListSearch = { ...prev, ...patch };
        if (resetPage) delete next.page;
        if (!next.q) delete next.q;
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
            label: translateAdminPhrase("Search: {query}").replace("{query}", search.q),
            onRemove: () => {
              setQueryInput("");
              updateSearch({ q: undefined });
            },
          },
        ]
      : []),
    ...(search.active
      ? [
          {
            key: "active",
            label: translateAdminPhrase("Status: {status}").replace(
              "{status}",
              translateAdminPhrase(search.active === "active" ? "Active" : "Hidden"),
            ),
            onRemove: () => updateSearch({ active: undefined }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<Megaphone className="h-7 w-7" />}
        title="Sponsors"
        description="Manage homepage partner logos."
        actions={
          canManage ? (
            <Link to="/admin/ads/new" className="admin-primary-button">
              <Plus className="h-4 w-4" /> {translateAdminPhrase("New sponsor")}
            </Link>
          ) : null
        }
      />

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="sponsor-list-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="sponsor-list-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder={translateAdminPhrase("Search sponsor name or target URL")}
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={translateAdminPhrase(
          directory.totalCount === 1 ? "{count} sponsor" : "{count} sponsors",
        ).replace("{count}", String(directory.totalCount))}
        filters={
          <label className="admin-label" htmlFor="sponsor-list-status">
            {translateAdminPhrase("Status")}
            <select
              id="sponsor-list-status"
              className="admin-input h-9 py-0"
              value={search.active ?? "all"}
              onChange={(event) =>
                updateSearch({
                  active:
                    event.target.value === "active" || event.target.value === "hidden"
                      ? event.target.value
                      : undefined,
                })
              }
            >
              <option value="all">{translateAdminPhrase("All sponsors")}</option>
              <option value="active">{translateAdminPhrase("Active")}</option>
              <option value="hidden">{translateAdminPhrase("Hidden")}</option>
            </select>
          </label>
        }
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      <section className="admin-section overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-sm font-semibold text-stone-900">
            {translateAdminPhrase("Partner banners")}
          </h2>
          <p className="text-xs text-stone-500">
            {translateAdminPhrase(
              "Open a sponsor to edit its logo, link, ordering, and homepage visibility.",
            )}
          </p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<Megaphone className="h-5 w-5" />}
            title={
              activeFilters.length > 0
                ? "No sponsors match these filters"
                : "No sponsor banners yet"
            }
            description={
              activeFilters.length > 0
                ? "Try a different search or clear the filters."
                : "Add a partner logo to show it on the homepage."
            }
            action={
              activeFilters.length > 0 ? (
                <AdminClearFiltersButton onClick={clearFilters} />
              ) : canManage ? (
                <Link to="/admin/ads/new" className="admin-primary-button">
                  <Plus className="h-4 w-4" /> {translateAdminPhrase("New sponsor")}
                </Link>
              ) : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm md:min-w-[760px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-5 py-3">
                    {translateAdminPhrase("Sponsor")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Target URL")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Sort order")}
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
                {directory.items.map((banner) => (
                  <tr
                    key={banner.id}
                    className="cursor-pointer hover:bg-stone-50/80"
                    onClick={(event) =>
                      onAdminRowClick(event, () => {
                        void navigate({
                          to: "/admin/ads/$bannerId",
                          params: { bannerId: banner.id },
                        });
                      })
                    }
                  >
                    <td className="px-5 py-4">
                      <div className="flex items-center gap-3">
                        {banner.imageUrl ? (
                          <img
                            src={banner.imageUrl}
                            alt={banner.name}
                            className="h-9 w-14 shrink-0 rounded border border-[var(--border)] bg-white object-contain p-1"
                          />
                        ) : (
                          <div className="flex h-9 w-14 shrink-0 items-center justify-center rounded border border-dashed border-[var(--border)] text-[9px] text-stone-400">
                            {translateAdminPhrase("No logo")}
                          </div>
                        )}
                        <div className="min-w-0">
                          <Link
                            to="/admin/ads/$bannerId"
                            params={{ bannerId: banner.id }}
                            className="font-semibold text-stone-900 hover:underline"
                          >
                            {banner.name}
                          </Link>
                          <p className="text-xs text-stone-500 md:hidden">
                            #{banner.sortOrder} ·{" "}
                            {translateAdminPhrase(banner.isActive ? "Active" : "Hidden")}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="hidden max-w-[260px] truncate px-4 py-4 text-xs text-stone-600 md:table-cell">
                      {banner.targetUrl || "-"}
                    </td>
                    <td className="hidden px-4 py-4 font-mono text-xs text-stone-600 md:table-cell">
                      {banner.sortOrder}
                    </td>
                    <td className="hidden px-4 py-4 md:table-cell">
                      <AdminStatusBadge tone={banner.isActive ? "success" : "neutral"}>
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${banner.isActive ? "bg-emerald-500" : "bg-stone-400"}`}
                        />
                        {banner.isActive ? "Active" : "Hidden"}
                      </AdminStatusBadge>
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex items-center justify-end gap-1">
                        <Link
                          to="/admin/ads/$bannerId"
                          params={{ bannerId: banner.id }}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                        >
                          {translateAdminPhrase(canManage ? "Edit" : "View")}
                        </Link>
                        {(() => {
                          const safeTargetUrl = toSafeLinkHref(banner.targetUrl);
                          return safeTargetUrl ? (
                            <a
                              href={safeTargetUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label={translateAdminPhrase(
                                "Open sponsor site for {name}",
                              ).replace("{name}", banner.name)}
                              className="inline-flex h-8 items-center rounded-lg px-2 text-stone-500 hover:bg-stone-200 hover:text-stone-900"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                          ) : null;
                        })()}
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
          itemLabel="sponsors"
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
