import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Camera, Plus, Search } from "lucide-react";
import * as React from "react";
import { formatAdminDate } from "@/components/admin/admin-format";
import {
  AdminClearFiltersButton,
  AdminEmptyState,
  AdminFilterBar,
  AdminNotice,
  AdminPageHeader,
  AdminPagination,
  AdminSearchButton,
} from "@/components/admin/admin-ui";
import { onAdminRowClick } from "@/components/admin/clickable-row";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { listInstagramEmbedsAdminPageFn } from "@/features/pages/server-fns";

type InstagramSearch = {
  q?: string;
  page?: number;
};

export const Route = createFileRoute("/admin/instagram/")({
  validateSearch: (search: Record<string, unknown>): InstagramSearch => {
    const out: InstagramSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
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
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("instagram.embed.view")) return { status: "forbidden" as const };
    const result = await listInstagramEmbedsAdminPageFn({
      data: { ...deps, pageSize: 25 },
    });
    if (!result.enabled) return { status: "disabled" as const };
    return {
      status: "ok" as const,
      directory: result.directory,
      canChange: permissions.has("instagram.embed.change"),
    };
  },
  component: AdminInstagramPage,
});

function AdminInstagramPage() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const [queryInput, setQueryInput] = React.useState(search.q ?? "");

  React.useEffect(() => {
    setQueryInput(search.q ?? "");
  }, [search.q]);

  function updateSearch(patch: Partial<InstagramSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: InstagramSearch = { ...prev, ...patch };
        if (resetPage) delete next.page;
        if (!next.q) delete next.q;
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

  const header = (
    <AdminPageHeader
      eyebrow="Content"
      icon={<Camera className="h-7 w-7" />}
      title="Instagram"
      description="Manage Instagram post embeds for the homepage."
      actions={
        data.status === "ok" && data.canChange ? (
          <Link to="/admin/instagram/new" className="admin-primary-button">
            <Plus className="h-4 w-4" /> New embed
          </Link>
        ) : null
      }
    />
  );

  if (data.status === "forbidden") {
    return (
      <div className="space-y-5">
        {header}
        <AdminNotice tone="error">You do not have permission to view Instagram embeds.</AdminNotice>
      </div>
    );
  }

  if (data.status === "disabled") {
    return (
      <div className="space-y-5">
        {header}
        <AdminNotice tone="info">
          Instagram is not enabled for this association. The admin screen becomes available when the
          association enables the Instagram feature.
        </AdminNotice>
      </div>
    );
  }

  const { directory, canChange } = data;
  const activeFilters = search.q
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
    : [];

  return (
    <div className="space-y-5">
      {header}

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="instagram-embed-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="instagram-embed-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder="Search URL or caption"
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "embed" : "embeds"}`}
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      <section className="admin-section overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-sm font-semibold text-stone-900">Instagram embeds</h2>
          <p className="text-xs text-stone-500">
            Open an embed to edit its URL or caption, or remove it from the homepage.
          </p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<Camera className="h-5 w-5" />}
            title={
              activeFilters.length > 0
                ? "No Instagram embeds match this search"
                : "No Instagram embeds yet"
            }
            description={
              activeFilters.length > 0
                ? "Try a different search or clear the filter."
                : "Add a public Instagram post URL to feature it on the homepage."
            }
            action={
              activeFilters.length > 0 ? (
                <AdminClearFiltersButton onClick={clearFilters} />
              ) : canChange ? (
                <Link to="/admin/instagram/new" className="admin-primary-button">
                  <Plus className="h-4 w-4" /> New embed
                </Link>
              ) : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm md:min-w-[720px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-5 py-3">
                    Embed
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Published")}
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    {translateAdminPhrase("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((embed) => (
                  <tr
                    key={embed.id}
                    className="cursor-pointer hover:bg-stone-50/80"
                    onClick={(event) =>
                      onAdminRowClick(event, () => {
                        void navigate({
                          to: "/admin/instagram/$embedId",
                          params: { embedId: embed.id },
                        });
                      })
                    }
                  >
                    <td className="px-5 py-4">
                      <div className="flex items-start gap-3">
                        {embed.resolvedImageUrl ? (
                          <img
                            src={embed.resolvedImageUrl}
                            alt={embed.caption || "Instagram post"}
                            loading="lazy"
                            className="h-12 w-12 shrink-0 rounded object-cover"
                          />
                        ) : null}
                        <div className="min-w-0">
                          <Link
                            to="/admin/instagram/$embedId"
                            params={{ embedId: embed.id }}
                            className="block font-semibold break-all text-stone-900 hover:underline"
                          >
                            {embed.caption || embed.embedUrl}
                          </Link>
                          <p className="mt-0.5 text-xs break-all text-stone-500">
                            {embed.embedUrl}
                          </p>
                          <p className="mt-1 text-xs text-stone-500 md:hidden">
                            {translateAdminPhrase("Published")} {formatAdminDate(embed.publishedAt)}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="hidden px-4 py-4 text-xs text-stone-500 md:table-cell">
                      {formatAdminDate(embed.publishedAt)}
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex justify-end">
                        <Link
                          to="/admin/instagram/$embedId"
                          params={{ embedId: embed.id }}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                        >
                          {canChange ? "Edit" : "View"}
                        </Link>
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
          itemLabel="embeds"
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
