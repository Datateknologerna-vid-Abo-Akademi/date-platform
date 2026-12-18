import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Search, StickyNote } from "lucide-react";
import * as React from "react";
import { formatAdminDateTime } from "@/components/admin/admin-format";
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
import { listKlotterPostsAdminPageFn } from "@/features/klotterplanket/server-fns";

type KlotterSearch = {
  q?: string;
  page?: number;
};

export const Route = createFileRoute("/admin/klotterplanket/")({
  validateSearch: (search: Record<string, unknown>): KlotterSearch => {
    const out: KlotterSearch = {};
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
    if (!permissions.has("klotterplanket.post.view")) return { status: "forbidden" as const };
    const result = await listKlotterPostsAdminPageFn({
      data: { ...deps, pageSize: 25 },
    });
    if (!result.enabled) return { status: "disabled" as const };
    return {
      status: "ok" as const,
      directory: result.directory,
      canChange: permissions.has("klotterplanket.post.change"),
    };
  },
  component: AdminKlotterplanketPage,
});

function AdminKlotterplanketPage() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const [queryInput, setQueryInput] = React.useState(search.q ?? "");

  React.useEffect(() => {
    setQueryInput(search.q ?? "");
  }, [search.q]);

  function updateSearch(patch: Partial<KlotterSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: KlotterSearch = { ...prev, ...patch };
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
      eyebrow="Community"
      icon={<StickyNote className="h-7 w-7" />}
      title="Klotterplanket moderation"
      description="Review, edit, and remove notes posted on Klotterplanket."
    />
  );

  if (data.status === "forbidden") {
    return (
      <div className="space-y-5">
        {header}
        <AdminNotice tone="error">
          You do not have permission to view Klotterplanket posts.
        </AdminNotice>
      </div>
    );
  }

  if (data.status === "disabled") {
    return (
      <div className="space-y-5">
        {header}
        <AdminNotice tone="info">
          Klotterplanket is not enabled for this association. The admin screen becomes available
          when the association enables the Klotterplanket feature.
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
            <label className="sr-only" htmlFor="klotter-post-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="klotter-post-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder="Search pseudonym or text"
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "post" : "posts"}`}
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      <section className="admin-section overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-sm font-semibold text-stone-900">Posts</h2>
          <p className="text-xs text-stone-500">
            Open a post to edit its pseudonym or text, or remove it from the board.
          </p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<StickyNote className="h-5 w-5" />}
            title={
              activeFilters.length > 0
                ? "No posts match this search"
                : "No Klotterplanket posts yet"
            }
            description={
              activeFilters.length > 0
                ? "Try a different search or clear the filter."
                : "Posts appear here when visitors write on the public board."
            }
            action={
              activeFilters.length > 0 ? <AdminClearFiltersButton onClick={clearFilters} /> : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm md:min-w-[720px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-5 py-3">
                    {translateAdminPhrase("Post")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    Posted
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    {translateAdminPhrase("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((post) => (
                  <tr
                    key={post.id}
                    className="cursor-pointer hover:bg-stone-50/80"
                    onClick={(event) =>
                      onAdminRowClick(event, () => {
                        void navigate({
                          to: "/admin/klotterplanket/$postId",
                          params: { postId: post.id },
                        });
                      })
                    }
                  >
                    <td className="px-5 py-4">
                      <Link
                        to="/admin/klotterplanket/$postId"
                        params={{ postId: post.id }}
                        className="break-words font-semibold text-stone-900 hover:underline"
                      >
                        {post.pseudonym}
                      </Link>
                      <p className="mt-1 line-clamp-2 max-w-2xl break-words text-xs text-stone-600">
                        {post.content}
                      </p>
                      <p className="mt-1 text-xs text-stone-500 md:hidden">
                        {formatAdminDateTime(post.createdAt)}
                      </p>
                    </td>
                    <td className="hidden px-4 py-4 text-xs text-stone-500 md:table-cell">
                      {formatAdminDateTime(post.createdAt)}
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex justify-end">
                        <Link
                          to="/admin/klotterplanket/$postId"
                          params={{ postId: post.id }}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                        >
                          {canChange ? "Moderate" : "View"}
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
          itemLabel="posts"
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
