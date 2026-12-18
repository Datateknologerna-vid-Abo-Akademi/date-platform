import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Pencil, Plus, Search, Tag } from "lucide-react";
import * as React from "react";
import {
  ADMIN_COUNT_LINK_CLASS,
  AdminEmptyState,
  AdminFilterBar,
  AdminPageHeader,
  AdminPagination,
  AdminSearchButton,
} from "@/components/admin/admin-ui";
import { onAdminRowClick } from "@/components/admin/clickable-row";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { listNewsCategoriesAdminPageFn } from "@/features/pages/server-fns";

type CategoryListSearch = { q?: string; page?: number };

export const Route = createFileRoute("/admin/news/categories/")({
  validateSearch: (search: Record<string, unknown>): CategoryListSearch => {
    const out: CategoryListSearch = {};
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
  loaderDeps: ({ search }) => ({ query: search.q, page: search.page ?? 1 }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("news.category.view")) return null;
    const directory = await listNewsCategoriesAdminPageFn({
      data: { ...deps, pageSize: 25 },
    }).catch(() => ({
      items: [],
      totalCount: 0,
      page: 1,
      pageSize: 25,
      totalPages: 1,
    }));
    return {
      directory,
      canAddCategory: permissions.has("news.category.add"),
      canEditCategory: permissions.has("news.category.change"),
      canViewPosts: permissions.has("news.post.view"),
    };
  },
  component: AdminNewsCategoriesPage,
});

function AdminNewsCategoriesPage() {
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
          You do not have permission to view news categories.
        </p>
      </div>
    );
  }

  const { directory, canAddCategory, canEditCategory, canViewPosts } = data;

  function updateSearch(patch: Partial<CategoryListSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: CategoryListSearch = { ...prev, ...patch };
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

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<Tag className="h-7 w-7" />}
        title="News categories"
        description="Group posts so readers can follow a topic."
        back={
          <Link
            to="/admin/news"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All news")}
          </Link>
        }
        actions={
          canAddCategory ? (
            <Link to="/admin/news/categories/new" className="admin-primary-button">
              <Plus className="h-4 w-4" /> {translateAdminPhrase("New category")}
            </Link>
          ) : null
        }
      />

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="category-list-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="category-list-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder="Search category name or slug"
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "category" : "categories"}`}
        activeFilters={
          search.q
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
            : []
        }
        onClearFilters={() => {
          setQueryInput("");
          void navigate({ search: () => ({}) });
        }}
      />

      <section className="admin-section overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-sm font-semibold text-stone-900">
            {translateAdminPhrase("All categories")}
          </h2>
          <p className="text-xs text-stone-500">
            Open a category to edit its names or see its posts.
          </p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<Tag className="h-5 w-5" />}
            title={search.q ? "No categories match this search" : "No news categories yet"}
            description={
              search.q
                ? "Try a different search or clear it."
                : "Create a category to group related news posts."
            }
            action={
              search.q ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setQueryInput("");
                    void navigate({ search: () => ({}) });
                  }}
                >
                  Clear filters
                </Button>
              ) : canAddCategory ? (
                <Link to="/admin/news/categories/new" className="admin-primary-button">
                  <Plus className="h-4 w-4" /> {translateAdminPhrase("New category")}
                </Link>
              ) : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-5 py-3">
                    {translateAdminPhrase("Category")}
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Posts
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    {translateAdminPhrase("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((category) => (
                  <tr
                    key={category.id}
                    className="cursor-pointer hover:bg-stone-50/80"
                    onClick={(event) =>
                      onAdminRowClick(event, () => {
                        void navigate({
                          to: "/admin/news/categories/$categoryId",
                          params: { categoryId: category.id },
                        });
                      })
                    }
                  >
                    <td className="px-5 py-4">
                      <Link
                        to="/admin/news/categories/$categoryId"
                        params={{ categoryId: category.id }}
                        className="font-semibold text-stone-900 hover:underline"
                      >
                        {category.nameSv}
                      </Link>
                      <p className="mt-0.5 font-mono text-[11px] text-stone-400">
                        /{category.slug}
                      </p>
                      {category.nameEn || category.nameFi ? (
                        <p className="mt-0.5 text-[11px] text-stone-500">
                          {[category.nameEn, category.nameFi].filter(Boolean).join(" · ")}
                        </p>
                      ) : null}
                    </td>
                    <td className="px-4 py-4 text-stone-600">
                      {canViewPosts ? (
                        <Link
                          to="/admin/news"
                          search={{ category: category.id }}
                          className={ADMIN_COUNT_LINK_CLASS}
                          title={`View posts in ${category.nameSv}`}
                        >
                          {category.postCount}
                        </Link>
                      ) : (
                        category.postCount
                      )}
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex items-center justify-end">
                        <Link
                          to="/admin/news/categories/$categoryId"
                          params={{ categoryId: category.id }}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                        >
                          <Pencil className="h-3.5 w-3.5" /> {canEditCategory ? "Edit" : "View"}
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
          itemLabel="categories"
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
