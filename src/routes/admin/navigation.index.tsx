import { createFileRoute, getRouteApi, Link, useNavigate, useRouter } from "@tanstack/react-router";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  CornerDownRight,
  ExternalLink,
  FileText,
  FolderTree,
  GripVertical,
  Link2,
  Menu,
  Plus,
  Search,
} from "lucide-react";
import * as React from "react";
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
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { NavigationHeaderPreview } from "@/features/pages/NavigationHeaderPreview";
import {
  type AdminNavigationTreeRow,
  applyNavigationMoveOptimistic,
  buildAdminNavigationTreeRows,
  buildHeaderMenuPreview,
  computeNavigationMove,
  computeReorderedSiblingIds,
  extractStaticPageSlugFromHref,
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

type NavigationAdminItem = Awaited<ReturnType<typeof listNavigationAdminFn>>[number];

type TreeDropTarget =
  | { kind: "before"; targetId: string }
  | { kind: "after"; targetId: string }
  | { kind: "inside"; parentId: string };

interface ActiveTreeDrag {
  itemId: string;
  label: string;
  x: number;
  y: number;
}

const TREE_DRAG_THRESHOLD_PX = 5;

function isSameTreeDropTarget(a: TreeDropTarget | null, b: TreeDropTarget | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === "inside" && b.kind === "inside") return a.parentId === b.parentId;
  if (a.kind !== "inside" && b.kind !== "inside") return a.targetId === b.targetId;
  return false;
}

export const Route = createFileRoute("/admin/navigation/")({
  validateSearch: (search: Record<string, unknown>): NavigationListSearch => {
    const out: NavigationListSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (search.audience === "everyone" || search.audience === "signed_in") {
      out.audience = search.audience;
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
  const [queryInput, setQueryInput] = React.useState(search.q ?? "");
  const [optimisticState, setOptimisticState] = React.useState<{
    baseServerItems: NavigationAdminItem[];
    items: NavigationAdminItem[];
  } | null>(null);
  const [pendingSaves, setPendingSaves] = React.useState(0);
  const [reorderError, setReorderError] = React.useState<string | null>(null);
  const [expandedIds, setExpandedIds] = React.useState<Set<string>>(() => new Set());
  const [treeDrag, setTreeDrag] = React.useState<ActiveTreeDrag | null>(null);
  const [treeDropTarget, setTreeDropTarget] = React.useState<TreeDropTarget | null>(null);
  const pendingSavesRef = React.useRef(0);
  const saveQueueRef = React.useRef<Promise<void>>(Promise.resolve());
  const serverItemsRef = React.useRef<NavigationAdminItem[]>([]);
  const treeRowElsRef = React.useRef<Map<string, HTMLTableRowElement>>(new Map());
  const suppressTreeClickRef = React.useRef(false);
  const allItemsRef = React.useRef<NavigationAdminItem[]>([]);
  const visibleTreeRowsRef = React.useRef<AdminNavigationTreeRow<NavigationAdminItem>[]>([]);
  const moveItemRef = React.useRef<
    (itemId: string, targetParentKey: string | null, orderedIds: string[]) => void
  >(() => {});

  React.useEffect(() => {
    setQueryInput(search.q ?? "");
  }, [search.q]);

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
  allItemsRef.current = allItems;
  visibleTreeRowsRef.current = visibleTreeRows;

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

  function updateSearch(patch: Partial<NavigationListSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: NavigationListSearch = { ...prev, ...patch };
        if (resetPage) delete next.page;
        if (!next.q) delete next.q;
        if (!next.audience) delete next.audience;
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

  moveItemRef.current = movePreviewItem;

  function resolveTreeDropAtY(clientY: number, movingId: string): TreeDropTarget | null {
    const items = allItemsRef.current;
    const rows = visibleTreeRowsRef.current;

    let bestRow: AdminNavigationTreeRow<NavigationAdminItem> | null = null;
    let bestRect: DOMRect | null = null;
    let bestDist = Number.POSITIVE_INFINITY;

    for (const row of rows) {
      const el = treeRowElsRef.current.get(row.item.id);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (rect.height === 0) continue;
      const centerY = rect.top + rect.height / 2;
      const dist = Math.abs(clientY - centerY);
      if (clientY >= rect.top - 12 && clientY <= rect.bottom + 12 && dist < bestDist) {
        bestDist = dist;
        bestRow = row;
        bestRect = rect;
      }
    }

    if (!bestRow || !bestRect) return null;
    const offsetY = clientY - bestRect.top;
    const isGroup = !bestRow.item.href.trim() || bestRow.childCount > 0;
    const candidates: TreeDropTarget[] = isGroup
      ? offsetY < bestRect.height * 0.28
        ? [{ kind: "before", targetId: bestRow.item.id }]
        : offsetY > bestRect.height * 0.72
          ? [{ kind: "after", targetId: bestRow.item.id }]
          : [
              { kind: "inside", parentId: bestRow.item.id },
              offsetY < bestRect.height / 2
                ? { kind: "before", targetId: bestRow.item.id }
                : { kind: "after", targetId: bestRow.item.id },
            ]
      : offsetY < bestRect.height / 2
        ? [{ kind: "before", targetId: bestRow.item.id }]
        : [{ kind: "after", targetId: bestRow.item.id }];

    for (const candidate of candidates) {
      if (computeNavigationMove(items, movingId, candidate)) {
        return candidate;
      }
    }
    return null;
  }

  function beginTreeRowDrag(
    row: AdminNavigationTreeRow<NavigationAdminItem>,
    event: React.PointerEvent<HTMLElement>,
    fromHandle = false,
  ) {
    if (!canChange || event.button !== 0) return;
    if (!fromHandle) {
      const target = event.target as HTMLElement | null;
      if (target?.closest("a, button, input, select, textarea")) return;
    }

    const startX = event.clientX;
    const startY = event.clientY;
    let dragging = false;
    let latestTarget: TreeDropTarget | null = null;
    const prevUserSelect = document.body.style.userSelect;
    const prevCursor = document.body.style.cursor;

    function cleanup() {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerCancel);
      window.removeEventListener("keydown", onKeyDown);
      if (dragging) {
        document.body.style.userSelect = prevUserSelect;
        document.body.style.cursor = prevCursor;
      }
    }

    function cancelDrag() {
      cleanup();
      setTreeDrag(null);
      setTreeDropTarget(null);
      if (dragging) {
        setTimeout(() => {
          suppressTreeClickRef.current = false;
        }, 50);
      }
    }

    function onKeyDown(keyEvent: KeyboardEvent) {
      if (keyEvent.key === "Escape") cancelDrag();
    }

    function onPointerMove(moveEvent: PointerEvent) {
      if (!dragging) {
        const dist = Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY);
        if (dist < TREE_DRAG_THRESHOLD_PX) return;
        dragging = true;
        suppressTreeClickRef.current = true;
        document.body.style.userSelect = "none";
        document.body.style.cursor = "grabbing";
      }

      setTreeDrag({
        itemId: row.item.id,
        label: row.item.labelSv,
        x: moveEvent.clientX + 14,
        y: moveEvent.clientY - 16,
      });

      const nextTarget = resolveTreeDropAtY(moveEvent.clientY, row.item.id);
      if (!isSameTreeDropTarget(latestTarget, nextTarget)) {
        latestTarget = nextTarget;
        setTreeDropTarget(nextTarget);
      }
    }

    function onPointerUp(upEvent: PointerEvent) {
      cleanup();
      if (!dragging) return;

      const finalTarget = resolveTreeDropAtY(upEvent.clientY, row.item.id) ?? latestTarget;
      const move = finalTarget
        ? computeNavigationMove(allItemsRef.current, row.item.id, finalTarget)
        : null;

      setTreeDrag(null);
      setTreeDropTarget(null);

      if (move) {
        moveItemRef.current(row.item.id, move.targetParentKey, move.orderedIds);
      }

      setTimeout(() => {
        suppressTreeClickRef.current = false;
      }, 50);
    }

    function onPointerCancel() {
      cancelDrag();
    }

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerCancel);
    window.addEventListener("keydown", onKeyDown);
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
          onEditItem={(itemId) => {
            void navigate({
              to: "/admin/navigation/$itemId",
              params: { itemId },
            });
          }}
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
          treeRows.length === 0 ? (
            <AdminEmptyState
              icon={<Menu className="h-5 w-5" />}
              title="No navigation items yet"
              description="Add links and dropdown groups to build the site header menu."
              action={
                canAdd ? (
                  <Link to="/admin/navigation/new" className="admin-primary-button">
                    <Plus className="h-4 w-4" /> {translateAdminPhrase("Add item")}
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
                      {translateAdminPhrase("Item")}
                    </th>
                    <th scope="col" className="hidden px-4 py-3 md:table-cell">
                      {translateAdminPhrase("Destination")}
                    </th>
                    <th scope="col" className="hidden px-4 py-3 md:table-cell">
                      {translateAdminPhrase("Audience")}
                    </th>
                    <th scope="col" className="px-5 py-3 text-right">
                      {translateAdminPhrase("Actions")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {visibleTreeRows.map((row) => {
                    const { item, depth, childCount, descendantCount } = row;
                    const isGroup = !item.href.trim() || childCount > 0;
                    const isExternal = /^https?:\/\//i.test(item.href.trim());
                    const linkedPageSlug = extractStaticPageSlugFromHref(item.href);
                    const linkedPage = linkedPageSlug
                      ? (pagesBySlug.get(linkedPageSlug) ?? null)
                      : null;
                    const isEmptyGroup = !item.href.trim() && childCount === 0;
                    const isCollapsed = collapsedIds.has(item.id);
                    const isDragged = treeDrag?.itemId === item.id;
                    const dropBefore =
                      treeDropTarget?.kind === "before" && treeDropTarget.targetId === item.id;
                    const dropAfter =
                      treeDropTarget?.kind === "after" && treeDropTarget.targetId === item.id;
                    const dropInside =
                      treeDropTarget?.kind === "inside" && treeDropTarget.parentId === item.id;
                    const indentPx = Math.min(depth, 5) * 24;

                    return (
                      <tr
                        key={item.id}
                        ref={(el) => {
                          if (el) treeRowElsRef.current.set(item.id, el);
                          else treeRowElsRef.current.delete(item.id);
                        }}
                        onPointerDown={(event) => beginTreeRowDrag(row, event, false)}
                        onClick={(event) => {
                          if (suppressTreeClickRef.current) return;
                          onAdminRowClick(event, () => {
                            void navigate({
                              to: "/admin/navigation/$itemId",
                              params: { itemId: item.id },
                            });
                          });
                        }}
                        className={`group cursor-pointer transition-colors hover:bg-stone-50/80 ${
                          depth > 0 ? "bg-stone-50/30" : ""
                        } ${isDragged ? "opacity-35" : ""} ${
                          dropBefore ? "shadow-[inset_0_2px_0_0_var(--ring)]" : ""
                        } ${dropAfter ? "shadow-[inset_0_-2px_0_0_var(--ring)]" : ""} ${
                          dropInside ? "bg-amber-50/70 ring-1 ring-inset ring-amber-500/60" : ""
                        }`}
                      >
                        <td className="px-5 py-3.5">
                          <div
                            className="flex min-w-0 items-center gap-2"
                            style={indentPx > 0 ? { paddingLeft: `${indentPx}px` } : undefined}
                          >
                            {canChange ? (
                              <span
                                aria-hidden="true"
                                onPointerDown={(event) => {
                                  event.stopPropagation();
                                  beginTreeRowDrag(row, event, true);
                                }}
                                title={translateAdminPhrase("Drag to reorder")}
                                className="inline-flex h-6 w-5 shrink-0 cursor-grab touch-none items-center justify-center rounded text-stone-400 transition-colors hover:text-stone-700 active:cursor-grabbing"
                              >
                                <GripVertical className="h-3.5 w-3.5" />
                              </span>
                            ) : null}
                            {depth > 0 ? (
                              <CornerDownRight className="h-3.5 w-3.5 shrink-0 text-stone-400" />
                            ) : null}
                            {childCount > 0 ? (
                              <button
                                type="button"
                                aria-expanded={!isCollapsed}
                                aria-label={translateAdminPhrase(
                                  isCollapsed ? "Expand {label}" : "Collapse {label}",
                                ).replace("{label}", item.labelSv)}
                                title={translateAdminPhrase(isCollapsed ? "Expand" : "Collapse")}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  toggleGroupExpanded(item.id);
                                }}
                                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-stone-500 transition-colors hover:bg-stone-200 hover:text-stone-900"
                              >
                                {isCollapsed ? (
                                  <ChevronRight className="h-4 w-4" />
                                ) : (
                                  <ChevronDown className="h-4 w-4" />
                                )}
                              </button>
                            ) : collapsibleGroupIds.length > 0 && depth === 0 ? (
                              <span aria-hidden="true" className="h-6 w-6 shrink-0" />
                            ) : null}
                            <span
                              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                                isGroup
                                  ? "bg-amber-50 text-amber-700"
                                  : "bg-stone-100 text-stone-500"
                              }`}
                            >
                              {isGroup ? (
                                <FolderTree className="h-3.5 w-3.5" />
                              ) : isExternal ? (
                                <ExternalLink className="h-3.5 w-3.5" />
                              ) : (
                                <Link2 className="h-3.5 w-3.5" />
                              )}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <Link
                                  to="/admin/navigation/$itemId"
                                  params={{ itemId: item.id }}
                                  className="font-semibold text-stone-900 hover:underline"
                                >
                                  {item.labelSv}
                                </Link>
                                {dropInside ? (
                                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-900">
                                    {translateAdminPhrase("Drop inside")}
                                  </span>
                                ) : null}
                                {childCount > 0 ? (
                                  <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-medium text-stone-600 tabular-nums">
                                    {translateAdminPhrase(
                                      (isCollapsed ? descendantCount : childCount) === 1
                                        ? "{count} sub-item"
                                        : "{count} sub-items",
                                    ).replace(
                                      "{count}",
                                      String(isCollapsed ? descendantCount : childCount),
                                    )}
                                  </span>
                                ) : null}
                                {isEmptyGroup ? (
                                  <span className="rounded-full border border-dashed border-stone-300 px-2 py-0.5 text-[11px] text-stone-500">
                                    {translateAdminPhrase("Empty group")}
                                  </span>
                                ) : null}
                                {row.isOrphan ? (
                                  <AdminStatusBadge tone="warning">
                                    {translateAdminPhrase("Missing parent")}
                                  </AdminStatusBadge>
                                ) : null}
                              </div>
                              <p className="mt-0.5 truncate text-xs text-stone-500 md:hidden">
                                {item.href || translateAdminPhrase("Dropdown group")} ·{" "}
                                {translateAdminPhrase(item.membersOnly ? "Signed-in" : "Everyone")}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="hidden px-4 py-3.5 text-xs text-stone-600 md:table-cell">
                          {item.href ? (
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono">{item.href}</span>
                              {linkedPage && !linkedPage.published ? (
                                <AdminStatusBadge tone="neutral">
                                  {translateAdminPhrase("Draft")}
                                </AdminStatusBadge>
                              ) : null}
                            </div>
                          ) : (
                            <span className="text-stone-400">
                              {translateAdminPhrase("Dropdown group")}
                            </span>
                          )}
                        </td>
                        <td className="hidden px-4 py-3.5 md:table-cell">
                          <AdminStatusBadge tone={item.membersOnly ? "info" : "neutral"}>
                            {translateAdminPhrase(item.membersOnly ? "Signed-in" : "Everyone")}
                          </AdminStatusBadge>
                        </td>
                        <td className="px-5 py-3.5">
                          <div className="flex items-center justify-end gap-1">
                            {canChange ? (
                              <div className="mr-1 inline-flex items-center rounded-lg border border-[var(--border)] bg-white p-0.5">
                                <button
                                  type="button"
                                  disabled={!row.canMoveUp}
                                  onClick={() => moveTreeRow(row, -1)}
                                  aria-label={translateAdminPhrase("Move {label} up").replace(
                                    "{label}",
                                    item.labelSv,
                                  )}
                                  title={translateAdminPhrase("Move up")}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-stone-600 transition-colors hover:bg-stone-100 hover:text-stone-900 disabled:cursor-not-allowed disabled:opacity-35"
                                >
                                  <ArrowUp className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={!row.canMoveDown}
                                  onClick={() => moveTreeRow(row, 1)}
                                  aria-label={translateAdminPhrase("Move {label} down").replace(
                                    "{label}",
                                    item.labelSv,
                                  )}
                                  title={translateAdminPhrase("Move down")}
                                  className="inline-flex h-7 w-7 items-center justify-center rounded-md text-stone-600 transition-colors hover:bg-stone-100 hover:text-stone-900 disabled:cursor-not-allowed disabled:opacity-35"
                                >
                                  <ArrowDown className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            ) : null}

                            {linkedPage ? (
                              <Link
                                to="/admin/pages/$pageId"
                                params={{ pageId: linkedPage.id }}
                                title={linkedPage.titleSv}
                                className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                              >
                                <FileText className="h-3.5 w-3.5" />
                                <span className="hidden lg:inline">
                                  {translateAdminPhrase("Edit page")}
                                </span>
                              </Link>
                            ) : null}

                            {canAdd ? (
                              <Link
                                to="/admin/navigation/new"
                                search={{ parent: item.id }}
                                className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                              >
                                <Plus className="h-3.5 w-3.5" />
                                <span className="hidden sm:inline">
                                  {translateAdminPhrase("Add sub-item")}
                                </span>
                              </Link>
                            ) : null}

                            <Link
                              to="/admin/navigation/$itemId"
                              params={{ itemId: item.id }}
                              className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                            >
                              {translateAdminPhrase(canChange ? "Edit" : "View")}
                            </Link>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<Menu className="h-5 w-5" />}
            title="No navigation items match these filters"
            description="Try a different search or clear the filters."
            action={<AdminClearFiltersButton onClick={clearFilters} />}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm md:min-w-[720px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-5 py-3">
                    {translateAdminPhrase("Item")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Destination")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Audience")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Order")}
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    {translateAdminPhrase("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((item) => {
                  const linkedPageSlug = extractStaticPageSlugFromHref(item.href);
                  const linkedPage = linkedPageSlug
                    ? (pagesBySlug.get(linkedPageSlug) ?? null)
                    : null;
                  return (
                    <tr
                      key={item.id}
                      className="cursor-pointer hover:bg-stone-50/80"
                      onClick={(event) =>
                        onAdminRowClick(event, () => {
                          void navigate({
                            to: "/admin/navigation/$itemId",
                            params: { itemId: item.id },
                          });
                        })
                      }
                    >
                      <td className="px-5 py-4">
                        <Link
                          to="/admin/navigation/$itemId"
                          params={{ itemId: item.id }}
                          className="font-semibold text-stone-900 hover:underline"
                        >
                          {item.labelSv}
                        </Link>
                        {item.parentLabelSv ? (
                          <p className="mt-0.5 text-xs text-stone-500">
                            {translateAdminPhrase("Inside {parent}").replace(
                              "{parent}",
                              item.parentLabelSv,
                            )}
                          </p>
                        ) : null}
                        <p className="mt-1 text-xs text-stone-500 md:hidden">
                          {item.href || translateAdminPhrase("Dropdown group")} ·{" "}
                          {translateAdminPhrase(item.membersOnly ? "Signed-in" : "Everyone")} ·{" "}
                          {translateAdminPhrase("order {order}").replace(
                            "{order}",
                            String(item.sortOrder),
                          )}
                        </p>
                      </td>
                      <td className="hidden px-4 py-4 text-xs text-stone-600 md:table-cell">
                        {item.href ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono">{item.href}</span>
                            {linkedPage && !linkedPage.published ? (
                              <AdminStatusBadge tone="neutral">
                                {translateAdminPhrase("Draft")}
                              </AdminStatusBadge>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-stone-400">
                            {translateAdminPhrase("Dropdown group")}
                          </span>
                        )}
                      </td>
                      <td className="hidden px-4 py-4 md:table-cell">
                        <AdminStatusBadge tone={item.membersOnly ? "info" : "neutral"}>
                          {translateAdminPhrase(item.membersOnly ? "Signed-in" : "Everyone")}
                        </AdminStatusBadge>
                      </td>
                      <td className="hidden px-4 py-4 font-mono text-xs text-stone-600 md:table-cell">
                        {item.sortOrder}
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex justify-end gap-1">
                          {linkedPage ? (
                            <Link
                              to="/admin/pages/$pageId"
                              params={{ pageId: linkedPage.id }}
                              title={linkedPage.titleSv}
                              className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                            >
                              <FileText className="h-3.5 w-3.5" />
                              <span className="hidden lg:inline">
                                {translateAdminPhrase("Edit page")}
                              </span>
                            </Link>
                          ) : null}
                          {canAdd ? (
                            <Link
                              to="/admin/navigation/new"
                              search={{ parent: item.id }}
                              className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              <span className="hidden sm:inline">
                                {translateAdminPhrase("Add sub-item")}
                              </span>
                            </Link>
                          ) : null}
                          <Link
                            to="/admin/navigation/$itemId"
                            params={{ itemId: item.id }}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                          >
                            {translateAdminPhrase(canChange ? "Edit" : "View")}
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {hasActiveFilters ? (
          <AdminPagination
            page={directory.page}
            totalPages={directory.totalPages}
            totalCount={directory.totalCount}
            itemLabel="items"
            onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
            onNext={() => updateSearch({ page: directory.page + 1 }, false)}
          />
        ) : null}
      </section>

      {treeDrag ? (
        <div
          aria-hidden="true"
          style={{ transform: `translate3d(${treeDrag.x}px, ${treeDrag.y}px, 0)` }}
          className="pointer-events-none fixed top-0 left-0 z-[200] inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-white px-3 py-1.5 text-xs font-semibold text-stone-900 shadow-xl ring-2 ring-[var(--ring)]/40"
        >
          <GripVertical className="h-3.5 w-3.5 text-stone-400" />
          <span>{treeDrag.label}</span>
        </div>
      ) : null}
    </div>
  );
}
