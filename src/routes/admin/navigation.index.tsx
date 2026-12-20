import { createFileRoute, getRouteApi, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { ChevronsDownUp, ChevronsUpDown, Menu, Plus, Search } from "lucide-react";
import * as React from "react";
import {
  AdminFilterBar,
  AdminNotice,
  AdminPageHeader,
  AdminSearchButton,
} from "@/components/admin/admin-ui";
import { parseAdminPageParam, useAdminListSearch } from "@/components/admin/list-search";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { NavigationFilteredTable } from "@/features/pages/admin/NavigationFilteredTable";
import { NavigationTreePanel } from "@/features/pages/admin/NavigationTreePanel";
import type { NavigationAdminItem } from "@/features/pages/admin/NavigationTreeTypes";
import { NavigationHeaderPreview } from "@/features/pages/NavigationHeaderPreview";
import {
  type AdminNavigationTreeRow,
  applyNavigationMoveOptimistic,
  buildAdminNavigationTreeRows,
  buildHeaderMenuPreview,
  computeReorderedSiblingIds,
  filterVisibleNavigationTreeRows,
} from "@/features/pages/navigation-tree";
import { PagesSectionNav } from "@/features/pages/PagesSectionNav";
import {
  listNavigationAdminFn,
  listNavigationAdminPageFn,
  listStaticPageSummariesAdminFn,
  moveNavigationItemFn,
  reorderNavigationItemsFn,
} from "@/features/pages/server-fns";

const rootRouteApi = getRouteApi("__root__");

type NavigationListSearch = {
  q?: string;
  audience?: "everyone" | "signed_in";
  page?: number;
};

export const Route = createFileRoute("/admin/navigation/")({
  validateSearch: (search: Record<string, unknown>): NavigationListSearch => {
    const out: NavigationListSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (search.audience === "everyone" || search.audience === "signed_in") {
      out.audience = search.audience;
    }
    const page = parseAdminPageParam(search.page);
    if (page) out.page = page;
    return out;
  },
  loaderDeps: ({ search }) => ({
    query: search.q,
    audience: search.audience ?? "all",
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("pages.navigation.view")) return null;
    const canViewPages = permissions.has("pages.page.view");
    const [directory, allItems, pageSummaries] = await Promise.all([
      listNavigationAdminPageFn({
        data: { ...deps, pageSize: 25 },
      }),
      listNavigationAdminFn(),
      canViewPages ? listStaticPageSummariesAdminFn().catch(() => null) : Promise.resolve(null),
    ]);
    return {
      directory,
      allItems,
      pageSummaries,
      canViewPages,
      canAdd: permissions.has("pages.navigation.add"),
      canChange: permissions.has("pages.navigation.change"),
    };
  },
  component: AdminNavigationListPage,
});

function AdminNavigationListPage() {
  const data = Route.useLoaderData();
  const { association } = rootRouteApi.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const router = useRouter();
  const [optimisticState, setOptimisticState] = React.useState<{
    baseServerItems: NavigationAdminItem[];
    items: NavigationAdminItem[];
  } | null>(null);
  const [pendingSaves, setPendingSaves] = React.useState(0);
  const [reorderError, setReorderError] = React.useState<string | null>(null);
  const [expandedIds, setExpandedIds] = React.useState<Set<string>>(() => new Set());
  const pendingSavesRef = React.useRef(0);
  const saveQueueRef = React.useRef<Promise<void>>(Promise.resolve());
  const serverItemsRef = React.useRef<NavigationAdminItem[]>([]);

  const { queryInput, setQueryInput, updateSearch, submitSearch, clearFilters } =
    useAdminListSearch<NavigationListSearch>({
      search,
      setSearch: (updater) => {
        void navigate({ search: updater });
      },
    });

  if (!data) {
    return (
      <div className="admin-section p-5">
        <p className="text-sm text-stone-600">
          {translateAdminPhrase("You do not have permission to view navigation.")}
        </p>
      </div>
    );
  }

  const { directory, allItems: serverItems, pageSummaries, canViewPages, canAdd, canChange } = data;
  const pagesBySlug = new Map((pageSummaries ?? []).map((page) => [page.slug, page]));
  serverItemsRef.current = serverItems;
  const allItems =
    optimisticState && (pendingSaves > 0 || optimisticState.baseServerItems === serverItems)
      ? optimisticState.items
      : serverItems;
  const hasActiveFilters = Boolean(search.q || search.audience);
  const treeRows = buildAdminNavigationTreeRows(allItems);
  const collapsibleGroupIds = treeRows
    .filter((row) => row.childCount > 0)
    .map((row) => row.item.id);
  const collapsedIds = new Set(collapsibleGroupIds.filter((id) => !expandedIds.has(id)));
  const visibleTreeRows = filterVisibleNavigationTreeRows(treeRows, collapsedIds);
  const allGroupsCollapsed =
    collapsibleGroupIds.length > 0 && collapsibleGroupIds.every((id) => collapsedIds.has(id));
  const headerPreview = buildHeaderMenuPreview(allItems);

  function toggleGroupExpanded(groupId: string) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });
  }

  function toggleAllGroups() {
    if (allGroupsCollapsed) {
      setExpandedIds(new Set(collapsibleGroupIds));
    } else {
      setExpandedIds(new Set());
    }
  }

  function enqueueNavigationSave(
    nextItems: NavigationAdminItem[],
    persist: () => Promise<{ ok: boolean }>,
  ) {
    setReorderError(null);
    setOptimisticState({ baseServerItems: serverItemsRef.current, items: nextItems });
    pendingSavesRef.current += 1;
    setPendingSaves(pendingSavesRef.current);

    saveQueueRef.current = saveQueueRef.current
      .then(async () => {
        let failed = false;
        try {
          const result = await persist();
          if (!result.ok) {
            failed = true;
            setReorderError(translateAdminPhrase("Could not update the navigation order."));
          }
        } catch {
          failed = true;
          setReorderError(translateAdminPhrase("Could not update the navigation order."));
        } finally {
          pendingSavesRef.current = Math.max(0, pendingSavesRef.current - 1);
          setPendingSaves(pendingSavesRef.current);
          if (failed) {
            setOptimisticState(null);
            await router.invalidate();
          } else if (pendingSavesRef.current === 0) {
            const snapshotBeforeInvalidate = serverItemsRef.current;
            setOptimisticState((prev) =>
              prev ? { baseServerItems: snapshotBeforeInvalidate, items: prev.items } : null,
            );
            await router.invalidate();
          }
        }
      })
      .catch(() => {});
  }

  function moveTreeRow(row: AdminNavigationTreeRow<NavigationAdminItem>, direction: -1 | 1) {
    const orderedIds = computeReorderedSiblingIds(row.siblingIds, row.item.id, direction);
    if (!orderedIds) return;
    const nextItems = applyNavigationMoveOptimistic(
      allItems,
      row.item.id,
      row.item.parentKey,
      orderedIds,
    );
    enqueueNavigationSave(nextItems, () =>
      reorderNavigationItemsFn({
        data: {
          parentKey: row.item.parentKey,
          orderedIds,
        },
      }),
    );
  }

  function movePreviewItem(itemId: string, targetParentKey: string | null, orderedIds: string[]) {
    const nextItems = applyNavigationMoveOptimistic(allItems, itemId, targetParentKey, orderedIds);
    if (targetParentKey !== null) {
      setExpandedIds((prev) => {
        if (prev.has(targetParentKey)) return prev;
        const next = new Set(prev);
        next.add(targetParentKey);
        return next;
      });
    }
    enqueueNavigationSave(nextItems, () =>
      moveNavigationItemFn({
        data: {
          itemId,
          targetParentKey,
          orderedIds,
        },
      }),
    );
  }

  function editItem(itemId: string) {
    void navigate({
      to: "/admin/navigation/$itemId",
      params: { itemId },
    });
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
    ...(search.audience
      ? [
          {
            key: "audience",
            label: translateAdminPhrase("Audience: {audience}").replace(
              "{audience}",
              translateAdminPhrase(
                search.audience === "everyone" ? "Everyone" : "Signed-in visitors",
              ),
            ),
            onRemove: () => updateSearch({ audience: undefined }),
          },
        ]
      : []),
  ];

  const totalDisplayCount = hasActiveFilters ? directory.totalCount : allItems.length;

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<Menu className="h-7 w-7" />}
        title="Navigation"
        description="Choose which links and dropdown groups appear in the site header."
        actions={
          canAdd ? (
            <Link to="/admin/navigation/new" className="admin-primary-button">
              <Plus className="h-4 w-4" /> {translateAdminPhrase("Add item")}
            </Link>
          ) : null
        }
      />

      <PagesSectionNav active="navigation" canViewPages={canViewPages} canViewNavigation />

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="navigation-list-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="navigation-list-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder={translateAdminPhrase("Search label or destination")}
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={translateAdminPhrase(
          totalDisplayCount === 1 ? "{count} item" : "{count} items",
        ).replace("{count}", String(totalDisplayCount))}
        filters={
          <label className="admin-label" htmlFor="navigation-list-audience">
            {translateAdminPhrase("Audience")}
            <select
              id="navigation-list-audience"
              className="admin-input h-9 py-0"
              value={search.audience ?? "all"}
              onChange={(event) =>
                updateSearch({
                  audience:
                    event.target.value === "everyone" || event.target.value === "signed_in"
                      ? event.target.value
                      : undefined,
                })
              }
            >
              <option value="all">{translateAdminPhrase("All audiences")}</option>
              <option value="everyone">{translateAdminPhrase("Everyone")}</option>
              <option value="signed_in">{translateAdminPhrase("Signed-in visitors")}</option>
            </select>
          </label>
        }
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      {reorderError ? (
        <AdminNotice tone="error" onDismiss={() => setReorderError(null)}>
          {reorderError}
        </AdminNotice>
      ) : null}

      {!hasActiveFilters && headerPreview.length > 0 ? (
        <NavigationHeaderPreview
          association={association}
          allItems={allItems}
          headerPreview={headerPreview}
          canChange={canChange}
          saving={pendingSaves > 0}
          onEditItem={editItem}
          onMoveItem={movePreviewItem}
        />
      ) : null}

      <section className="admin-section overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-stone-900">
              {translateAdminPhrase(hasActiveFilters ? "Matching navigation items" : "Menu tree")}
            </h2>
            <p className="text-xs text-stone-500">
              {translateAdminPhrase(
                hasActiveFilters
                  ? "Click any row to edit its labels, destination, audience, and ordering."
                  : "Drag rows or use arrows to reorder, expand groups, or click a row to edit.",
              )}
            </p>
          </div>
          {!hasActiveFilters && collapsibleGroupIds.length > 0 ? (
            <button
              type="button"
              onClick={toggleAllGroups}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border)] bg-white px-2.5 text-xs font-medium text-stone-700 transition-colors hover:bg-stone-100"
            >
              {allGroupsCollapsed ? (
                <>
                  <ChevronsUpDown className="h-3.5 w-3.5" />
                  {translateAdminPhrase("Expand all")}
                </>
              ) : (
                <>
                  <ChevronsDownUp className="h-3.5 w-3.5" />
                  {translateAdminPhrase("Collapse all")}
                </>
              )}
            </button>
          ) : null}
        </div>

        {!hasActiveFilters ? (
          <NavigationTreePanel
            allItems={allItems}
            treeRows={treeRows}
            visibleTreeRows={visibleTreeRows}
            collapsibleGroupIds={collapsibleGroupIds}
            collapsedIds={collapsedIds}
            pagesBySlug={pagesBySlug}
            canAdd={canAdd}
            canChange={canChange}
            onToggleGroupExpanded={toggleGroupExpanded}
            onMoveRow={moveTreeRow}
            onMoveItem={movePreviewItem}
            onEditItem={editItem}
          />
        ) : (
          <NavigationFilteredTable
            directory={directory}
            pagesBySlug={pagesBySlug}
            canAdd={canAdd}
            canChange={canChange}
            onClearFilters={clearFilters}
            onEditItem={editItem}
            onPageChange={(page) => updateSearch({ page }, false)}
          />
        )}
      </section>
    </div>
  );
}
