import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ExternalLink, FileText, Menu, Pencil, Plus, Search } from "lucide-react";
import * as React from "react";
import { formatAdminDateTime } from "@/components/admin/admin-format";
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
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { findNavigationItemsForPageSlug } from "@/features/pages/navigation-tree";
import { PagesSectionNav } from "@/features/pages/PagesSectionNav";
import { listNavigationAdminFn, listStaticPagesAdminPageFn } from "@/features/pages/server-fns";

type PageListSearch = {
  q?: string;
  status?: "published" | "draft";
  audience?: "public" | "members_only";
  menu?: "in_menu" | "standalone";
  page?: number;
};

export const Route = createFileRoute("/admin/pages/")({
  validateSearch: (search: Record<string, unknown>): PageListSearch => {
    const out: PageListSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (search.status === "published" || search.status === "draft") out.status = search.status;
    if (search.audience === "public" || search.audience === "members_only") {
      out.audience = search.audience;
    }
    if (search.menu === "in_menu" || search.menu === "standalone") {
      out.menu = search.menu;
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
    audience: search.audience ?? "all",
    menu: search.menu ?? "all",
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("pages.page.view")) return null;
    const canViewNavigation = permissions.has("pages.navigation.view");
    const [directory, navigationItems] = await Promise.all([
      listStaticPagesAdminPageFn({
        data: { ...deps, pageSize: 25 },
      }),
      canViewNavigation ? listNavigationAdminFn().catch(() => null) : Promise.resolve(null),
    ]);
    return {
      directory,
      navigationItems,
      canViewNavigation,
      canAddPage: permissions.has("pages.page.add"),
      canChangePage: permissions.has("pages.page.change"),
      canAddNavigation: permissions.has("pages.navigation.add"),
    };
  },
  component: AdminPagesListPage,
});

function AdminPagesListPage() {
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
          {translateAdminPhrase("You do not have permission to view pages.")}
        </p>
      </div>
    );
  }

  const {
    directory,
    navigationItems,
    canViewNavigation,
    canAddPage,
    canChangePage,
    canAddNavigation,
  } = data;

  function updateSearch(patch: Partial<PageListSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: PageListSearch = { ...prev, ...patch };
        if (resetPage) delete next.page;
        if (!next.q) delete next.q;
        if (!next.status) delete next.status;
        if (!next.audience) delete next.audience;
        if (!next.menu) delete next.menu;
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
    ...(search.status
      ? [
          {
            key: "status",
            label: translateAdminPhrase("Status: {status}").replace(
              "{status}",
              translateAdminPhrase(search.status === "published" ? "Published" : "Draft"),
            ),
            onRemove: () => updateSearch({ status: undefined }),
          },
        ]
      : []),
    ...(search.audience
      ? [
          {
            key: "audience",
            label: translateAdminPhrase("Audience: {audience}").replace(
              "{audience}",
              translateAdminPhrase(search.audience === "members_only" ? "Members only" : "Public"),
            ),
            onRemove: () => updateSearch({ audience: undefined }),
          },
        ]
      : []),
    ...(search.menu
      ? [
          {
            key: "menu",
            label: translateAdminPhrase("Menu: {menu}").replace(
              "{menu}",
              translateAdminPhrase(search.menu === "in_menu" ? "In header menu" : "Standalone"),
            ),
            onRemove: () => updateSearch({ menu: undefined }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<FileText className="h-7 w-7" />}
        title="Pages"
        description="Create informational pages such as registration terms and association info."
        actions={
          canAddPage ? (
            <Link to="/admin/pages/new" className="admin-primary-button">
              <Plus className="h-4 w-4" /> {translateAdminPhrase("New page")}
            </Link>
          ) : null
        }
      />

      <PagesSectionNav active="pages" canViewPages canViewNavigation={canViewNavigation} />

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="page-list-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="page-list-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder={translateAdminPhrase("Search page title or slug")}
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={translateAdminPhrase(
          directory.totalCount === 1 ? "{count} page" : "{count} pages",
        ).replace("{count}", String(directory.totalCount))}
        filters={
          <>
            <label className="admin-label" htmlFor="page-list-status">
              {translateAdminPhrase("Status")}
              <select
                id="page-list-status"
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
            <label className="admin-label" htmlFor="page-list-audience">
              {translateAdminPhrase("Audience")}
              <select
                id="page-list-audience"
                className="admin-input h-9 py-0"
                value={search.audience ?? "all"}
                onChange={(event) =>
                  updateSearch({
                    audience:
                      event.target.value === "public" || event.target.value === "members_only"
                        ? event.target.value
                        : undefined,
                  })
                }
              >
                <option value="all">{translateAdminPhrase("Everyone")}</option>
                <option value="public">{translateAdminPhrase("Public")}</option>
                <option value="members_only">{translateAdminPhrase("Members only")}</option>
              </select>
            </label>
            {navigationItems !== null ? (
              <label className="admin-label" htmlFor="page-list-menu">
                {translateAdminPhrase("Header menu")}
                <select
                  id="page-list-menu"
                  className="admin-input h-9 py-0"
                  value={search.menu ?? "all"}
                  onChange={(event) =>
                    updateSearch({
                      menu:
                        event.target.value === "in_menu" || event.target.value === "standalone"
                          ? event.target.value
                          : undefined,
                    })
                  }
                >
                  <option value="all">{translateAdminPhrase("All pages")}</option>
                  <option value="in_menu">{translateAdminPhrase("In header menu")}</option>
                  <option value="standalone">
                    {translateAdminPhrase("Standalone (not in menu)")}
                  </option>
                </select>
              </label>
            ) : null}
          </>
        }
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      <section className="admin-section overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-sm font-semibold text-stone-900">
            {translateAdminPhrase("All pages")}
          </h2>
          <p className="text-xs text-stone-500">
            {translateAdminPhrase(
              "Open a page to edit its languages, background image, and visibility.",
            )}
          </p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<FileText className="h-5 w-5" />}
            title={activeFilters.length > 0 ? "No pages match these filters" : "No pages yet"}
            description={
              activeFilters.length > 0
                ? "Try a different search or clear the filters."
                : "Create a page for association information, rules, or registration terms."
            }
            action={
              activeFilters.length > 0 ? (
                <AdminClearFiltersButton onClick={clearFilters} />
              ) : canAddPage ? (
                <Link to="/admin/pages/new" className="admin-primary-button">
                  <Plus className="h-4 w-4" /> {translateAdminPhrase("New page")}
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
                    {translateAdminPhrase("Page")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Audience")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Status")}
                  </th>
                  {navigationItems !== null ? (
                    <th scope="col" className="hidden px-4 py-3 lg:table-cell">
                      {translateAdminPhrase("Header menu")}
                    </th>
                  ) : null}
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Updated")}
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    {translateAdminPhrase("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((page) => {
                  const navMatches =
                    navigationItems !== null
                      ? findNavigationItemsForPageSlug(navigationItems, page.slug)
                      : [];
                  const primaryMatch = navMatches[0] ?? null;
                  const primaryPathLabel = primaryMatch
                    ? [...primaryMatch.parentTrail, primaryMatch.item.labelSv].join(" / ")
                    : null;

                  return (
                    <tr
                      key={page.id}
                      className="cursor-pointer hover:bg-stone-50/80"
                      onClick={(event) =>
                        onAdminRowClick(event, () => {
                          void navigate({
                            to: "/admin/pages/$pageId",
                            params: { pageId: page.id },
                          });
                        })
                      }
                    >
                      <td className="px-5 py-4">
                        <Link
                          to="/admin/pages/$pageId"
                          params={{ pageId: page.id }}
                          className="font-semibold text-stone-900 hover:underline"
                        >
                          {page.titleSv}
                        </Link>
                        <p className="mt-0.5 font-mono text-[11px] text-stone-400">
                          /pages/{page.slug}
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-stone-500 md:hidden">
                          <AdminStatusBadge tone={page.published ? "success" : "neutral"}>
                            {page.published ? "Published" : "Draft"}
                          </AdminStatusBadge>
                          <span>
                            {page.membersOnly
                              ? translateAdminPhrase("Members only")
                              : translateAdminPhrase("Public")}
                          </span>
                          {navigationItems !== null ? (
                            primaryMatch ? (
                              <Link
                                to="/admin/navigation/$itemId"
                                params={{ itemId: primaryMatch.item.id }}
                                className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100"
                              >
                                <Menu className="h-3 w-3" />
                                {translateAdminPhrase("In menu")}
                              </Link>
                            ) : canAddNavigation ? (
                              <Link
                                to="/admin/navigation/new"
                                search={{ href: `/pages/${page.slug}`, label: page.titleSv }}
                                className="inline-flex items-center gap-1 rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-stone-700 hover:bg-stone-200"
                              >
                                <Plus className="h-3 w-3" />
                                {translateAdminPhrase("Add to menu")}
                              </Link>
                            ) : null
                          ) : null}
                          <span>{formatAdminDateTime(page.updatedAt)}</span>
                        </div>
                      </td>
                      <td className="hidden px-4 py-4 md:table-cell">
                        <AdminStatusBadge tone={page.membersOnly ? "info" : "neutral"}>
                          {page.membersOnly ? "Members only" : "Public"}
                        </AdminStatusBadge>
                      </td>
                      <td className="hidden px-4 py-4 md:table-cell">
                        <AdminStatusBadge tone={page.published ? "success" : "neutral"}>
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              page.published ? "bg-emerald-500" : "bg-stone-400"
                            }`}
                          />
                          {page.published ? "Published" : "Draft"}
                        </AdminStatusBadge>
                      </td>
                      {navigationItems !== null ? (
                        <td className="hidden px-4 py-4 lg:table-cell">
                          {primaryMatch ? (
                            <Link
                              to="/admin/navigation/$itemId"
                              params={{ itemId: primaryMatch.item.id }}
                              title={primaryPathLabel ?? undefined}
                              className="inline-flex max-w-[220px] items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-800 transition-colors hover:bg-emerald-100"
                            >
                              <Menu className="h-3 w-3 shrink-0" />
                              <span className="truncate">
                                {primaryPathLabel ?? translateAdminPhrase("In menu")}
                                {navMatches.length > 1 ? ` (+${navMatches.length - 1})` : ""}
                              </span>
                            </Link>
                          ) : canAddNavigation ? (
                            <div className="flex items-center gap-2">
                              <span className="text-xs text-stone-400">
                                {translateAdminPhrase("Standalone")}
                              </span>
                              <Link
                                to="/admin/navigation/new"
                                search={{ href: `/pages/${page.slug}`, label: page.titleSv }}
                                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-stone-600 transition-colors hover:bg-stone-100 hover:text-stone-900"
                              >
                                <Plus className="h-3 w-3" /> {translateAdminPhrase("Add to menu")}
                              </Link>
                            </div>
                          ) : (
                            <span className="text-xs text-stone-400">
                              {translateAdminPhrase("Standalone")}
                            </span>
                          )}
                        </td>
                      ) : null}
                      <td className="hidden px-4 py-4 text-stone-600 md:table-cell">
                        {formatAdminDateTime(page.updatedAt)}
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex items-center justify-end gap-1">
                          <Link
                            to="/admin/pages/$pageId"
                            params={{ pageId: page.id }}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                          >
                            <Pencil className="h-3.5 w-3.5" />{" "}
                            {translateAdminPhrase(canChangePage ? "Edit" : "View")}
                          </Link>
                          {page.published ? (
                            <Link
                              to="/pages/$slug"
                              params={{ slug: page.slug }}
                              target="_blank"
                              aria-label={translateAdminPhrase(
                                "View public page for {title}",
                              ).replace("{title}", page.titleSv)}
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
          itemLabel="pages"
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
