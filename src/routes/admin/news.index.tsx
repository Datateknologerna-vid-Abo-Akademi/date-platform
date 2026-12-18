import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { ExternalLink, Newspaper, Pencil, Plus, Search, Tag } from "lucide-react";
import * as React from "react";
import {
  formatAdminDateTime,
  helsinkiDayEndIso,
  helsinkiDayStartIso,
} from "@/components/admin/admin-format";
import {
  AdminClearFiltersButton,
  AdminEmptyState,
  AdminFilterBar,
  AdminNotice,
  AdminPageHeader,
  AdminPagination,
  AdminSearchButton,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { onAdminRowClick } from "@/components/admin/clickable-row";
import { DateTimePicker } from "@/components/admin/date-time-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import {
  bulkSetNewsPublishedFn,
  listNewsAdminPageFn,
  listNewsCategoriesAdminFn,
} from "@/features/pages/server-fns";

type NewsListSearch = {
  q?: string;
  status?: "published" | "scheduled" | "draft";
  category?: string;
  from?: string;
  to?: string;
  page?: number;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const Route = createFileRoute("/admin/news/")({
  validateSearch: (search: Record<string, unknown>): NewsListSearch => {
    const out: NewsListSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (
      search.status === "published" ||
      search.status === "scheduled" ||
      search.status === "draft"
    ) {
      out.status = search.status;
    }
    if (typeof search.category === "string" && search.category) out.category = search.category;
    if (typeof search.from === "string" && DATE_RE.test(search.from)) out.from = search.from;
    if (typeof search.to === "string" && DATE_RE.test(search.to)) out.to = search.to;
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
    categoryId: search.category,
    publishedFrom: helsinkiDayStartIso(search.from ?? ""),
    publishedTo: helsinkiDayEndIso(search.to ?? ""),
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const nowMs = Date.now();
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("news.post.view")) return null;
    const canViewCategories = permissions.has("news.category.view");
    const [directory, categories] = await Promise.all([
      listNewsAdminPageFn({ data: { ...deps, pageSize: 25 } }).catch(() => ({
        items: [],
        totalCount: 0,
        page: 1,
        pageSize: 25,
        totalPages: 1,
      })),
      canViewCategories ? listNewsCategoriesAdminFn().catch(() => []) : Promise.resolve([]),
    ]);
    return {
      directory,
      categories,
      canAddPost: permissions.has("news.post.add"),
      canChangePost: permissions.has("news.post.change"),
      canPublishPost: permissions.has("news.post.publish"),
      canViewCategories,
      nowMs,
    };
  },
  component: AdminNewsListPage,
});

function AdminNewsListPage() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const router = useRouter();
  const [queryInput, setQueryInput] = React.useState(search.q ?? "");
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [busy, setBusy] = React.useState(false);
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);

  React.useEffect(() => {
    setQueryInput(search.q ?? "");
  }, [search.q]);

  if (!data) {
    return (
      <div className="admin-section p-5">
        <p className="text-sm text-stone-600">You do not have permission to view news posts.</p>
      </div>
    );
  }

  const {
    directory,
    categories,
    canAddPost,
    canChangePost,
    canPublishPost,
    canViewCategories,
    nowMs,
  } = data;
  const filtered =
    search.q !== undefined ||
    search.status !== undefined ||
    search.category !== undefined ||
    search.from !== undefined ||
    search.to !== undefined;

  function updateSearch(patch: Partial<NewsListSearch>, resetPage = true) {
    setSelected(new Set());
    void navigate({
      search: (prev) => {
        const next: NewsListSearch = { ...prev, ...patch };
        if (resetPage) delete next.page;
        if (!next.q) delete next.q;
        if (!next.status) delete next.status;
        if (!next.category) delete next.category;
        if (!next.from) delete next.from;
        if (!next.to) delete next.to;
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
    setSelected(new Set());
    void navigate({ search: () => ({}) });
  }

  const statusLabels = {
    published: "Published",
    scheduled: "Scheduled",
    draft: "Draft",
  } as const;
  const selectedCategory = search.category
    ? categories.find((category) => category.id === search.category)
    : undefined;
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
            label: `Status: ${statusLabels[search.status]}`,
            onRemove: () => updateSearch({ status: undefined }),
          },
        ]
      : []),
    ...(search.category
      ? [
          {
            key: "category",
            label: `Category: ${selectedCategory?.nameSv ?? "Selected category"}`,
            onRemove: () => updateSearch({ category: undefined }),
          },
        ]
      : []),
    ...(search.from
      ? [
          {
            key: "from",
            label: `Published after: ${search.from}`,
            onRemove: () => updateSearch({ from: undefined }),
          },
        ]
      : []),
    ...(search.to
      ? [
          {
            key: "to",
            label: `Published before: ${search.to}`,
            onRemove: () => updateSearch({ to: undefined }),
          },
        ]
      : []),
  ];

  const allVisibleSelected =
    directory.items.length > 0 && directory.items.every((post) => selected.has(post.id));

  function toggleAll() {
    setSelected((current) => {
      const next = new Set(current);
      if (allVisibleSelected) {
        for (const post of directory.items) next.delete(post.id);
      } else {
        for (const post of directory.items) next.add(post.id);
      }
      return next;
    });
  }

  function toggle(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function bulkPublish(published: boolean) {
    if (selected.size === 0) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await bulkSetNewsPublishedFn({
        data: { postIds: [...selected], published },
      });
      const count = result.updated;
      setSelected(new Set());
      await router.invalidate();
      setNotice({
        tone: "success",
        message: `${count} ${count === 1 ? "post" : "posts"} ${published ? "published" : "unpublished"}.`,
      });
    } catch {
      setNotice({ tone: "error", message: "Could not update the selected posts." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<Newspaper className="h-7 w-7" />}
        title="News"
        description="Write, categorise, and publish association news."
        actions={
          <>
            {canViewCategories ? (
              <Link to="/admin/news/categories" className="admin-secondary-button">
                <Tag className="h-4 w-4" /> Categories
              </Link>
            ) : null}
            {canAddPost ? (
              <Link to="/admin/news/new" className="admin-primary-button">
                <Plus className="h-4 w-4" /> {translateAdminPhrase("New post")}
              </Link>
            ) : null}
          </>
        }
      />

      {notice ? (
        <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.message}
        </AdminNotice>
      ) : null}

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="news-list-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="news-list-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder="Search post title or slug"
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "post" : "posts"}`}
        filters={
          <>
            <label className="admin-label" htmlFor="news-list-status">
              {translateAdminPhrase("Status")}
              <select
                id="news-list-status"
                className="admin-input h-9 py-0"
                value={search.status ?? "all"}
                onChange={(event) =>
                  updateSearch({
                    status:
                      event.target.value === "published" ||
                      event.target.value === "scheduled" ||
                      event.target.value === "draft"
                        ? event.target.value
                        : undefined,
                  })
                }
              >
                <option value="all">{translateAdminPhrase("All statuses")}</option>
                <option value="published">{translateAdminPhrase("Published")}</option>
                <option value="scheduled">{translateAdminPhrase("Scheduled")}</option>
                <option value="draft">{translateAdminPhrase("Draft")}</option>
              </select>
            </label>
            {canViewCategories ? (
              <label className="admin-label" htmlFor="news-list-category">
                {translateAdminPhrase("Category")}
                <select
                  id="news-list-category"
                  className="admin-input h-9 py-0"
                  value={search.category ?? "all"}
                  onChange={(event) =>
                    updateSearch({
                      category: event.target.value === "all" ? undefined : event.target.value,
                    })
                  }
                >
                  <option value="all">{translateAdminPhrase("All categories")}</option>
                  {categories.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.nameSv}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <label className="admin-label" htmlFor="news-list-from">
              Published after
              <DateTimePicker
                id="news-list-from"
                mode="date"
                value={search.from ?? ""}
                onChange={(value) => updateSearch({ from: value || undefined })}
              />
            </label>
            <label className="admin-label" htmlFor="news-list-to">
              Published before
              <DateTimePicker
                id="news-list-to"
                mode="date"
                value={search.to ?? ""}
                onChange={(value) => updateSearch({ to: value || undefined })}
              />
            </label>
          </>
        }
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      {canPublishPost && selected.size > 0 ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm">
          <span className="font-semibold text-amber-900">
            {selected.size} {translateAdminPhrase("selected")}
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void bulkPublish(true)}
          >
            {translateAdminPhrase("Publish")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void bulkPublish(false)}
          >
            {translateAdminPhrase("Unpublish")}
          </Button>
          <button
            type="button"
            className="ml-auto text-xs font-semibold text-amber-900 underline"
            onClick={() => setSelected(new Set())}
          >
            Clear selection
          </button>
        </div>
      ) : null}

      <section className="admin-section overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-stone-900">
              {translateAdminPhrase("All posts")}
            </h2>
            <p className="text-xs text-stone-500">
              Open a post to edit its languages, category, and publication.
            </p>
          </div>
          {canPublishPost && directory.items.length > 0 ? (
            <label className="flex items-center gap-2 text-xs font-semibold text-stone-600">
              <input
                type="checkbox"
                checked={allVisibleSelected}
                onChange={toggleAll}
                aria-label="Select all posts on this page"
              />
              Select page
            </label>
          ) : null}
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<Newspaper className="h-5 w-5" />}
            title={filtered ? "No posts match these filters" : "No news posts yet"}
            description={
              filtered
                ? "Try a different search or clear the filters."
                : "Write the first post to share news with the association."
            }
            action={
              filtered ? (
                <AdminClearFiltersButton onClick={clearFilters} />
              ) : canAddPost ? (
                <Link to="/admin/news/new" className="admin-primary-button">
                  <Plus className="h-4 w-4" /> {translateAdminPhrase("New post")}
                </Link>
              ) : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm md:min-w-[820px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  {canPublishPost ? (
                    <th scope="col" className="w-10 px-4 py-3">
                      <span className="sr-only">Select</span>
                    </th>
                  ) : null}
                  <th scope="col" className="px-5 py-3">
                    {translateAdminPhrase("Post")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Status")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Published")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 lg:table-cell">
                    Updated
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    {translateAdminPhrase("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((post) => {
                  const publishedTime = post.publishedAt
                    ? new Date(post.publishedAt).getTime()
                    : null;
                  const isPublished = publishedTime !== null && publishedTime <= nowMs;
                  const isScheduled = publishedTime !== null && !isPublished;
                  const statusLabel = isPublished
                    ? "Published"
                    : isScheduled
                      ? "Scheduled"
                      : "Draft";
                  const statusTone = isPublished ? "success" : isScheduled ? "warning" : "neutral";
                  return (
                    <tr
                      key={post.id}
                      className="cursor-pointer hover:bg-stone-50/80"
                      onClick={(event) =>
                        onAdminRowClick(event, () => {
                          void navigate({
                            to: "/admin/news/$postId",
                            params: { postId: post.id },
                          });
                        })
                      }
                    >
                      {canPublishPost ? (
                        <td className="px-4 py-4" data-no-row-click>
                          <input
                            type="checkbox"
                            checked={selected.has(post.id)}
                            onChange={() => toggle(post.id)}
                            aria-label={`Select ${post.titleSv}`}
                          />
                        </td>
                      ) : null}
                      <td className="px-5 py-4">
                        <Link
                          to="/admin/news/$postId"
                          params={{ postId: post.id }}
                          className="font-semibold text-stone-900 hover:underline"
                        >
                          {post.titleSv}
                        </Link>
                        <p className="mt-0.5 font-mono text-[11px] text-stone-400">
                          /news/{post.slug}
                        </p>
                        {post.categoryName ? (
                          <p className="mt-0.5 text-[11px] text-stone-500">{post.categoryName}</p>
                        ) : null}
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-stone-500 md:hidden">
                          <AdminStatusBadge tone={statusTone}>{statusLabel}</AdminStatusBadge>
                          {post.publishedAt ? (
                            <span>{formatAdminDateTime(post.publishedAt)}</span>
                          ) : null}
                        </div>
                      </td>
                      <td className="hidden px-4 py-4 md:table-cell">
                        <AdminStatusBadge tone={statusTone}>
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              isPublished
                                ? "bg-emerald-500"
                                : isScheduled
                                  ? "bg-amber-500"
                                  : "bg-stone-400"
                            }`}
                          />
                          {statusLabel}
                        </AdminStatusBadge>
                      </td>
                      <td className="hidden px-4 py-4 text-stone-600 md:table-cell">
                        {post.publishedAt ? formatAdminDateTime(post.publishedAt) : "-"}
                      </td>
                      <td className="hidden px-4 py-4 text-stone-600 lg:table-cell">
                        {formatAdminDateTime(post.updatedAt)}
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex items-center justify-end gap-1">
                          <Link
                            to="/admin/news/$postId"
                            params={{ postId: post.id }}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                          >
                            <Pencil className="h-3.5 w-3.5" /> {canChangePost ? "Edit" : "View"}
                          </Link>
                          {isPublished ? (
                            <Link
                              to="/news/$slug"
                              params={{ slug: post.slug }}
                              target="_blank"
                              aria-label={`View public page for ${post.titleSv}`}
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
          itemLabel="posts"
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
