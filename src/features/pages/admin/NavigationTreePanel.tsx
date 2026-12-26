import { Link } from "@tanstack/react-router";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  CornerDownRight,
  ExternalLink,
  FileText,
  FolderTree,
  GripVertical,
  Link2,
  Menu,
  Plus,
} from "lucide-react";
import * as React from "react";
import { AdminEmptyState, AdminStatusBadge } from "@/components/admin/admin-ui";
import { onAdminRowClick } from "@/components/admin/clickable-row";
import { translateAdminPhrase } from "@/features/admin/copy";
import {
  type AdminNavigationTreeRow,
  computeNavigationMove,
  extractStaticPageSlugFromHref,
} from "../navigation-tree";
import {
  type ActiveTreeDrag,
  isSameTreeDropTarget,
  type NavigationAdminItem,
  type StaticPageSummary,
  TREE_DRAG_THRESHOLD_PX,
  type TreeDropTarget,
} from "./NavigationTreeTypes";

export function NavigationTreePanel({
  allItems,
  treeRows,
  visibleTreeRows,
  collapsibleGroupIds,
  collapsedIds,
  pagesBySlug,
  canAdd,
  canChange,
  canAddPage = false,
  onToggleGroupExpanded,
  onMoveRow,
  onMoveItem,
  onEditItem,
}: {
  allItems: NavigationAdminItem[];
  treeRows: AdminNavigationTreeRow<NavigationAdminItem>[];
  visibleTreeRows: AdminNavigationTreeRow<NavigationAdminItem>[];
  collapsibleGroupIds: string[];
  collapsedIds: Set<string>;
  pagesBySlug: Map<string, StaticPageSummary>;
  canAdd: boolean;
  canChange: boolean;
  canAddPage?: boolean;
  onToggleGroupExpanded: (groupId: string) => void;
  onMoveRow: (row: AdminNavigationTreeRow<NavigationAdminItem>, direction: -1 | 1) => void;
  onMoveItem: (itemId: string, targetParentKey: string | null, orderedIds: string[]) => void;
  onEditItem: (itemId: string) => void;
}) {
  const [treeDrag, setTreeDrag] = React.useState<ActiveTreeDrag | null>(null);
  const [treeDropTarget, setTreeDropTarget] = React.useState<TreeDropTarget | null>(null);
  const treeRowElsRef = React.useRef<Map<string, HTMLTableRowElement>>(new Map());
  const suppressTreeClickRef = React.useRef(false);
  const allItemsRef = React.useRef<NavigationAdminItem[]>(allItems);
  const visibleTreeRowsRef =
    React.useRef<AdminNavigationTreeRow<NavigationAdminItem>[]>(visibleTreeRows);
  const moveItemRef = React.useRef(onMoveItem);

  allItemsRef.current = allItems;
  visibleTreeRowsRef.current = visibleTreeRows;
  moveItemRef.current = onMoveItem;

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

  if (treeRows.length === 0) {
    return (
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
    );
  }

  return (
    <>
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
              const linkedPage = linkedPageSlug ? (pagesBySlug.get(linkedPageSlug) ?? null) : null;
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
                    onAdminRowClick(event, () => onEditItem(item.id));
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
                            onToggleGroupExpanded(item.id);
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
                          isGroup ? "bg-amber-50 text-amber-700" : "bg-stone-100 text-stone-500"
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
                        {linkedPage ? (
                          <Link
                            to="/admin/pages/$pageId"
                            params={{ pageId: linkedPage.id }}
                            title={linkedPage.titleSv}
                            className="font-mono text-stone-700 underline-offset-2 hover:text-stone-950 hover:underline"
                          >
                            {item.href}
                          </Link>
                        ) : (
                          <span className="font-mono">{item.href}</span>
                        )}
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
                            onClick={() => onMoveRow(row, -1)}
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
                            onClick={() => onMoveRow(row, 1)}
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
                          <span className="hidden sm:inline">
                            {translateAdminPhrase("Edit page")}
                          </span>
                        </Link>
                      ) : linkedPageSlug && canAddPage ? (
                        <Link
                          to="/admin/pages/new"
                          search={{ slug: linkedPageSlug, title: item.labelSv }}
                          className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                        >
                          <FileText className="h-3.5 w-3.5" />
                          <span className="hidden sm:inline">
                            {translateAdminPhrase("Create page")}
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
    </>
  );
}
