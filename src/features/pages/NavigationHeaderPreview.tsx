import type { AssociationConfig } from "@associations/schema";
import { ChevronDown, GripVertical, Lock } from "lucide-react";
import * as React from "react";
import { translateAdminPhrase } from "@/features/admin/copy";
import {
  computeNavigationMove,
  type HeaderMenuPreviewItem,
  type HeaderMenuPreviewNode,
  type NavigationTreeItemLike,
} from "@/features/pages/navigation-tree";

type PreviewDropTarget =
  | { kind: "before"; targetId: string }
  | { kind: "after"; targetId: string }
  | { kind: "inside"; parentId: string | null };

interface ActivePointerDrag {
  itemId: string;
  label: string;
  membersOnly: boolean;
  x: number;
  y: number;
  offsetX: number;
  offsetY: number;
  width: number;
}

const HEADER_SURFACE_STYLE: React.CSSProperties = {
  backgroundColor: "var(--assoc-canvas-bg)",
  backgroundImage:
    "linear-gradient(var(--assoc-primary-transparent), var(--assoc-primary-transparent))",
  color: "var(--assoc-primary-foreground)",
};

const DRAG_THRESHOLD_PX = 5;

function isSameDropTarget(a: PreviewDropTarget | null, b: PreviewDropTarget | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === "inside" && b.kind === "inside") return a.parentId === b.parentId;
  if (a.kind !== "inside" && b.kind !== "inside") return a.targetId === b.targetId;
  return false;
}

function pointInRect(x: number, y: number, rect: DOMRect, pad = 0): boolean {
  return (
    x >= rect.left - pad && x <= rect.right + pad && y >= rect.top - pad && y <= rect.bottom + pad
  );
}

function NestedPreviewBranch<T extends NavigationTreeItemLike>({
  node,
  canChange,
  draggedId,
  dropTarget,
  openNestedIds,
  onOpenNested,
  onBeginPointerDrag,
  onEditItem,
  registerDropdownItem,
  registerInsideDrop,
}: {
  node: HeaderMenuPreviewNode<T>;
  canChange: boolean;
  draggedId: string | null;
  dropTarget: PreviewDropTarget | null;
  openNestedIds: ReadonlySet<string>;
  onOpenNested: (id: string) => void;
  onBeginPointerDrag: (item: T, event: React.PointerEvent<HTMLButtonElement>) => void;
  onEditItem: (id: string) => void;
  registerDropdownItem: (id: string, el: HTMLElement | null) => void;
  registerInsideDrop: (parentId: string, el: HTMLElement | null) => void;
}) {
  const { item, children } = node;
  const isDragged = draggedId === item.id;
  const isNestedOpen = openNestedIds.has(item.id);
  const showBefore = dropTarget?.kind === "before" && dropTarget.targetId === item.id;
  const showAfter = dropTarget?.kind === "after" && dropTarget.targetId === item.id;
  const showInside = dropTarget?.kind === "inside" && dropTarget.parentId === item.id;

  return (
    <li
      className="relative min-w-0"
      onMouseEnter={() => {
        if (!draggedId && children.length > 0) onOpenNested(item.id);
      }}
    >
      {showBefore ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-1 -top-0.5 z-20 h-0.5 rounded-full bg-current shadow-[0_0_0_1px_rgba(0,0,0,0.3)]"
        />
      ) : null}

      <button
        ref={(el) => registerDropdownItem(item.id, el)}
        type="button"
        onPointerDown={(event) => onBeginPointerDrag(item, event)}
        onClick={() => onEditItem(item.id)}
        title={item.href || translateAdminPhrase("Dropdown group")}
        className={`group flex min-h-9 w-full select-none items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-start text-sm text-inherit transition-colors hover:bg-current/15 focus-visible:outline-2 focus-visible:outline-offset-[-2px] ${
          canChange ? "cursor-grab touch-none active:cursor-grabbing" : "cursor-pointer"
        } ${isDragged ? "border border-dashed border-current/40 opacity-30" : ""}`}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {canChange ? (
            <GripVertical className="h-3.5 w-3.5 shrink-0 opacity-45 transition-opacity group-hover:opacity-90" />
          ) : null}
          {item.membersOnly ? <Lock className="h-3 w-3 shrink-0 opacity-75" /> : null}
          <span className="truncate">{item.labelSv}</span>
        </span>
        {children.length > 0 ? (
          <ChevronDown
            aria-hidden="true"
            className={`h-3.5 w-3.5 shrink-0 opacity-80 transition-transform ${
              isNestedOpen ? "rotate-180" : ""
            }`}
          />
        ) : null}
      </button>

      {showAfter ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-1 -bottom-0.5 z-20 h-0.5 rounded-full bg-current shadow-[0_0_0_1px_rgba(0,0,0,0.3)]"
        />
      ) : null}

      {children.length > 0 && isNestedOpen ? (
        <ul className="ms-3 mt-0.5 space-y-0.5 border-s border-current/25 ps-2">
          {children.map((child) => (
            <NestedPreviewBranch
              key={child.item.id}
              node={child}
              canChange={canChange}
              draggedId={draggedId}
              dropTarget={dropTarget}
              openNestedIds={openNestedIds}
              onOpenNested={onOpenNested}
              onBeginPointerDrag={onBeginPointerDrag}
              onEditItem={onEditItem}
              registerDropdownItem={registerDropdownItem}
              registerInsideDrop={registerInsideDrop}
            />
          ))}
        </ul>
      ) : null}

      {draggedId &&
      draggedId !== item.id &&
      !item.href.trim() &&
      children.length === 0 &&
      isNestedOpen ? (
        <div
          ref={(el) => registerInsideDrop(item.id, el)}
          className={`ms-3 mt-1 rounded-md border border-dashed px-2.5 py-1.5 text-xs transition-colors ${
            showInside ? "border-current bg-current/20 font-medium" : "border-current/35 opacity-80"
          }`}
        >
          {translateAdminPhrase("Drop inside {group}").replace("{group}", item.labelSv)}
        </div>
      ) : null}
    </li>
  );
}

export function NavigationHeaderPreview<T extends NavigationTreeItemLike>({
  association,
  allItems,
  headerPreview,
  canChange,
  saving,
  onEditItem,
  onMoveItem,
}: {
  association: AssociationConfig;
  allItems: readonly T[];
  headerPreview: readonly HeaderMenuPreviewItem<T>[];
  canChange: boolean;
  saving: boolean;
  onEditItem: (itemId: string) => void;
  onMoveItem: (itemId: string, targetParentKey: string | null, orderedIds: string[]) => void;
}) {
  const [openTopId, setOpenTopId] = React.useState<string | null>(null);
  const [openAnchor, setOpenAnchor] = React.useState<{
    top: number;
    left: number;
    right: number;
    alignEnd: boolean;
  } | null>(null);
  const [openNestedIds, setOpenNestedIds] = React.useState<Set<string>>(() => new Set());
  const [activeDrag, setActiveDrag] = React.useState<ActivePointerDrag | null>(null);
  const [dropTarget, setDropTarget] = React.useState<PreviewDropTarget | null>(null);

  const closeTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const containerRef = React.useRef<HTMLDivElement>(null);
  const topBarRef = React.useRef<HTMLDivElement>(null);
  const openDropdownRef = React.useRef<HTMLDivElement | null>(null);
  const topItemElsRef = React.useRef<Map<string, HTMLElement>>(new Map());
  const dropdownItemElsRef = React.useRef<Map<string, HTMLElement>>(new Map());
  const insideDropElsRef = React.useRef<Map<string, HTMLElement>>(new Map());

  const suppressClickRef = React.useRef(false);
  const lastPointerTypeRef = React.useRef<string>("mouse");
  const allItemsRef = React.useRef(allItems);
  const headerPreviewRef = React.useRef(headerPreview);
  const onMoveItemRef = React.useRef(onMoveItem);
  allItemsRef.current = allItems;
  headerPreviewRef.current = headerPreview;
  onMoveItemRef.current = onMoveItem;

  const draggedId = activeDrag?.itemId ?? null;

  const clearCloseTimer = React.useCallback(() => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const closeAllDropdowns = React.useCallback(() => {
    clearCloseTimer();
    setOpenTopId(null);
    setOpenAnchor(null);
    setOpenNestedIds(new Set());
  }, [clearCloseTimer]);

  const measureOpenAnchor = React.useCallback((id: string) => {
    const el = topItemElsRef.current.get(id);
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const viewportWidth = typeof window !== "undefined" ? window.innerWidth : 1280;
    const alignEnd = rect.left + 260 > viewportWidth - 16 && rect.right > 260;
    return {
      top: Math.max(0, rect.bottom - 2),
      left: Math.max(8, Math.min(rect.left, viewportWidth - 220)),
      right: Math.max(8, viewportWidth - rect.right),
      alignEnd,
    };
  }, []);

  const openTopDropdown = React.useCallback(
    (id: string) => {
      clearCloseTimer();
      const anchor = measureOpenAnchor(id);
      if (anchor) setOpenAnchor(anchor);
      setOpenTopId((current) => {
        if (current !== id) {
          setOpenNestedIds(new Set());
        }
        return id;
      });
    },
    [clearCloseTimer, measureOpenAnchor],
  );

  const scheduleCloseDropdown = React.useCallback(
    (id: string) => {
      clearCloseTimer();
      closeTimerRef.current = setTimeout(() => {
        setOpenTopId((current) => {
          if (current === id) {
            setOpenAnchor(null);
            setOpenNestedIds(new Set());
            return null;
          }
          return current;
        });
        closeTimerRef.current = null;
      }, 150);
    },
    [clearCloseTimer],
  );

  const handleOpenNested = React.useCallback((id: string) => {
    setOpenNestedIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  }, []);

  const registerDropdownItem = React.useCallback((id: string, el: HTMLElement | null) => {
    if (el) dropdownItemElsRef.current.set(id, el);
    else dropdownItemElsRef.current.delete(id);
  }, []);

  const registerInsideDrop = React.useCallback((parentId: string, el: HTMLElement | null) => {
    if (el) insideDropElsRef.current.set(parentId, el);
    else insideDropElsRef.current.delete(parentId);
  }, []);

  React.useEffect(() => {
    function handlePointerDownOutside(event: PointerEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        closeAllDropdowns();
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        closeAllDropdowns();
      }
    }
    document.addEventListener("pointerdown", handlePointerDownOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDownOutside);
      document.removeEventListener("keydown", handleKeyDown);
      clearCloseTimer();
    };
  }, [clearCloseTimer, closeAllDropdowns]);

  const resolveDropAtPoint = React.useCallback(
    (clientX: number, clientY: number, movingId: string): PreviewDropTarget | null => {
      const items = allItemsRef.current;
      const preview = headerPreviewRef.current;

      const topBarEl = topBarRef.current;
      const topBarRect = topBarEl?.getBoundingClientRect() ?? null;
      const isOverTopBar = Boolean(
        topBarRect &&
          clientX >= topBarRect.left - 18 &&
          clientX <= topBarRect.right + 18 &&
          clientY >= topBarRect.top - 18 &&
          clientY <= topBarRect.bottom + 4,
      );

      // 1. Check any open dropdown tray first ONLY when pointer is below the top bar
      const dropdownEl = openDropdownRef.current;
      if (
        !isOverTopBar &&
        dropdownEl &&
        pointInRect(clientX, clientY, dropdownEl.getBoundingClientRect(), 2)
      ) {
        // Explicit "Drop inside {group}" box
        for (const [parentId, el] of insideDropElsRef.current.entries()) {
          if (pointInRect(clientX, clientY, el.getBoundingClientRect(), 4)) {
            const candidate: PreviewDropTarget = { kind: "inside", parentId };
            if (computeNavigationMove(items, movingId, candidate)) {
              return candidate;
            }
          }
        }

        // Nearest item vertically inside the open dropdown
        let bestId: string | null = null;
        let bestDist = Number.POSITIVE_INFINITY;
        let bestRect: DOMRect | null = null;
        for (const [id, el] of dropdownItemElsRef.current.entries()) {
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) continue;
          const centerY = rect.top + rect.height / 2;
          const dist = Math.abs(clientY - centerY);
          if (dist < bestDist) {
            bestDist = dist;
            bestId = id;
            bestRect = rect;
          }
        }
        if (bestId && bestRect) {
          const hoveredItem = items.find((entry) => entry.id === bestId);
          if (hoveredItem && bestId !== movingId) {
            const hasChildren = items.some((entry) => entry.parentKey === bestId);
            if (hasChildren || !hoveredItem.href.trim()) {
              handleOpenNested(bestId);
            }
          }
          const candidate: PreviewDropTarget =
            clientY < bestRect.top + bestRect.height / 2
              ? { kind: "before", targetId: bestId }
              : { kind: "after", targetId: bestId };
          if (computeNavigationMove(items, movingId, candidate)) {
            return candidate;
          }
        }
        return null;
      }

      // 2. Check top-level header bar (generous vertical tolerance, zero dead gaps between items)
      if (topBarRect && isOverTopBar) {
        // Open dropdown if hovering directly over a top-level dropdown group
        for (const entry of preview) {
          const el = topItemElsRef.current.get(entry.item.id);
          if (!el) continue;
          const rect = el.getBoundingClientRect();
          if (pointInRect(clientX, clientY, rect, 2)) {
            if (entry.item.id !== movingId && entry.isDropdown) {
              openTopDropdown(entry.item.id);
            }
            break;
          }
        }

        // Pick nearest top-level item (prioritizing same wrapped row, then horizontal distance)
        let bestId: string | null = null;
        let bestScore = Number.POSITIVE_INFINITY;
        let bestRect: DOMRect | null = null;
        for (const entry of preview) {
          const el = topItemElsRef.current.get(entry.item.id);
          if (!el) continue;
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) continue;
          const centerX = rect.left + rect.width / 2;
          const centerY = rect.top + rect.height / 2;
          const dy = Math.abs(clientY - centerY);
          const dx = Math.abs(clientX - centerX);
          const score = dy * 4 + dx;
          if (score < bestScore) {
            bestScore = score;
            bestId = entry.item.id;
            bestRect = rect;
          }
        }
        if (bestId && bestRect) {
          const candidate: PreviewDropTarget =
            clientX < bestRect.left + bestRect.width / 2
              ? { kind: "before", targetId: bestId }
              : { kind: "after", targetId: bestId };
          if (computeNavigationMove(items, movingId, candidate)) {
            return candidate;
          }
        }
      }

      return null;
    },
    [handleOpenNested, openTopDropdown],
  );

  function beginPointerDrag(item: T, event: React.PointerEvent<HTMLButtonElement>) {
    lastPointerTypeRef.current = event.pointerType;
    if (!canChange || event.button !== 0) return;

    const rect = event.currentTarget.getBoundingClientRect();
    const startX = event.clientX;
    const startY = event.clientY;
    const offsetX = startX - rect.left;
    const offsetY = startY - rect.top;
    const width = rect.width;

    let dragging = false;
    let latestTarget: PreviewDropTarget | null = null;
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
      setActiveDrag(null);
      setDropTarget(null);
      if (dragging) {
        setTimeout(() => {
          suppressClickRef.current = false;
        }, 50);
      }
    }

    function onKeyDown(keyEvent: KeyboardEvent) {
      if (keyEvent.key === "Escape") {
        cancelDrag();
      }
    }

    function onPointerMove(moveEvent: PointerEvent) {
      if (!dragging) {
        const dist = Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY);
        if (dist < DRAG_THRESHOLD_PX) return;
        dragging = true;
        suppressClickRef.current = true;
        document.body.style.userSelect = "none";
        document.body.style.cursor = "grabbing";
      }

      setActiveDrag({
        itemId: item.id,
        label: item.labelSv,
        membersOnly: item.membersOnly,
        x: moveEvent.clientX - offsetX,
        y: moveEvent.clientY - offsetY,
        offsetX,
        offsetY,
        width,
      });

      const nextTarget = resolveDropAtPoint(moveEvent.clientX, moveEvent.clientY, item.id);
      if (!isSameDropTarget(latestTarget, nextTarget)) {
        latestTarget = nextTarget;
        setDropTarget(nextTarget);
      }
    }

    function onPointerUp(upEvent: PointerEvent) {
      cleanup();
      if (!dragging) return;

      const finalTarget =
        resolveDropAtPoint(upEvent.clientX, upEvent.clientY, item.id) ?? latestTarget;
      const move = finalTarget
        ? computeNavigationMove(allItemsRef.current, item.id, finalTarget)
        : null;

      setActiveDrag(null);
      setDropTarget(null);

      if (move) {
        if (move.targetParentKey === null) {
          closeAllDropdowns();
        }
        onMoveItemRef.current(item.id, move.targetParentKey, move.orderedIds);
      }

      setTimeout(() => {
        suppressClickRef.current = false;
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

  function handleEditClick(itemId: string) {
    if (suppressClickRef.current) return;
    onEditItem(itemId);
  }

  function handleTopItemClick(entry: HeaderMenuPreviewItem<T>) {
    if (suppressClickRef.current) return;
    if (
      lastPointerTypeRef.current === "touch" &&
      entry.children.length > 0 &&
      openTopId !== entry.item.id
    ) {
      openTopDropdown(entry.item.id);
      return;
    }
    onEditItem(entry.item.id);
  }

  const openEntryIndex = openTopId
    ? headerPreview.findIndex((entry) => entry.item.id === openTopId)
    : -1;

  React.useEffect(() => {
    if (!openTopId) return;
    if (openEntryIndex < 0) {
      closeAllDropdowns();
      return;
    }
    function syncAnchor() {
      if (!openTopId) return;
      const anchor = measureOpenAnchor(openTopId);
      if (anchor) setOpenAnchor(anchor);
      else closeAllDropdowns();
    }
    syncAnchor();
    window.addEventListener("resize", syncAnchor);
    window.addEventListener("scroll", syncAnchor, true);
    return () => {
      window.removeEventListener("resize", syncAnchor);
      window.removeEventListener("scroll", syncAnchor, true);
    };
  }, [closeAllDropdowns, measureOpenAnchor, openEntryIndex, openTopId]);

  const openEntry = openTopId
    ? (headerPreview.find((entry) => entry.item.id === openTopId) ?? null)
    : null;
  const openEntryHasDropdownTray = Boolean(
    openEntry &&
      (openEntry.children.length > 0 ||
        (Boolean(draggedId) && draggedId !== openEntry.item.id && openEntry.isDropdown)),
  );

  return (
    <section
      ref={containerRef}
      data-admin-tour="navigation-preview"
      className="admin-section relative z-20 overflow-visible"
      aria-label={translateAdminPhrase("Header menu")}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-5 py-3">
        <div>
          <h2 className="text-xs font-semibold tracking-[0.12em] text-stone-500 uppercase">
            {translateAdminPhrase("Header menu")}
          </h2>
          <p className="text-xs text-stone-500">
            {translateAdminPhrase(
              canChange
                ? "Hover dropdowns to inspect sub-items, drag items to reorganize, or click any item to edit it."
                : "Hover dropdowns to inspect sub-items, or click any item to view it.",
            )}
          </p>
        </div>
        <div className="flex items-center gap-3 text-xs text-stone-400">
          {saving ? (
            <span className="font-medium text-stone-600">
              {translateAdminPhrase("Saving order...")}
            </span>
          ) : null}
          <span>
            {translateAdminPhrase(
              headerPreview.length === 1 ? "{count} top-level item" : "{count} top-level items",
            ).replace("{count}", String(headerPreview.length))}
          </span>
        </div>
      </div>

      <div
        ref={topBarRef}
        className="overflow-x-auto rounded-b-[calc(1rem-1px)] px-3.5 py-2"
        style={HEADER_SURFACE_STYLE}
      >
        <div className="flex min-h-10 flex-nowrap items-center gap-1.5">
          <div
            aria-hidden="true"
            className="pointer-events-none me-1.5 flex shrink-0 select-none items-center opacity-95"
          >
            {association.branding.headerLogoUrl ? (
              <img
                src={association.branding.headerLogoUrl}
                alt=""
                className={`${
                  association.branding.headerLogoRounded
                    ? "h-7 w-7 rounded-full object-contain"
                    : "h-6 w-auto max-w-[78px] object-contain"
                } ${association.branding.invertHeaderLogo ? "brightness-0 invert" : ""}`}
              />
            ) : (
              <span
                className="whitespace-nowrap text-sm font-bold tracking-[0.12em]"
                style={{
                  fontFamily:
                    association.typography.headerLogoFont ?? association.typography.headingFont,
                }}
              >
                {association.branding.headerLogoText ?? association.shortName}
              </span>
            )}
          </div>

          <ul className="flex flex-nowrap items-center gap-0.5">
            {headerPreview.map((entry) => {
              const isOpen = openTopId === entry.item.id;
              const isDragged = draggedId === entry.item.id;
              const showBefore =
                dropTarget?.kind === "before" && dropTarget.targetId === entry.item.id;
              const showAfter =
                dropTarget?.kind === "after" && dropTarget.targetId === entry.item.id;

              return (
                <li
                  key={entry.item.id}
                  className="relative shrink-0"
                  onMouseEnter={() => {
                    if (draggedId) return;
                    if (entry.children.length > 0) {
                      openTopDropdown(entry.item.id);
                    } else if (openTopId) {
                      scheduleCloseDropdown(openTopId);
                    }
                  }}
                  onMouseLeave={() => {
                    if (draggedId) return;
                    if (isOpen) {
                      scheduleCloseDropdown(entry.item.id);
                    }
                  }}
                >
                  {showBefore ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-1 -left-0.5 z-20 w-1 rounded-full bg-current shadow-[0_0_0_1px_rgba(0,0,0,0.3)]"
                    />
                  ) : null}

                  <button
                    ref={(el) => {
                      if (el) topItemElsRef.current.set(entry.item.id, el);
                      else topItemElsRef.current.delete(entry.item.id);
                    }}
                    type="button"
                    aria-expanded={entry.children.length > 0 ? isOpen : undefined}
                    onPointerDown={(event) => beginPointerDrag(entry.item, event)}
                    onFocus={() => {
                      if (!draggedId && entry.children.length > 0) {
                        openTopDropdown(entry.item.id);
                      }
                    }}
                    onClick={() => handleTopItemClick(entry)}
                    title={
                      entry.isHiddenEmptyGroup
                        ? translateAdminPhrase(
                            "Empty dropdown group: hidden in the public header until sub-items are added.",
                          )
                        : entry.item.href || translateAdminPhrase("Dropdown group")
                    }
                    className={`group inline-flex min-h-8 select-none items-center gap-1 rounded-md px-2 py-1 text-[13px] font-medium text-inherit transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] ${
                      canChange ? "cursor-grab touch-none active:cursor-grabbing" : "cursor-pointer"
                    } ${
                      isDragged
                        ? "border border-dashed border-current/45 opacity-30"
                        : entry.isHiddenEmptyGroup
                          ? "border border-dashed border-current/45 opacity-80 hover:bg-current/15 hover:opacity-100"
                          : isOpen
                            ? "bg-current/20"
                            : "hover:bg-current/15"
                    }`}
                  >
                    {canChange ? (
                      <GripVertical className="h-3 w-3 shrink-0 opacity-40 transition-opacity group-hover:opacity-90" />
                    ) : null}
                    {entry.item.membersOnly ? (
                      <Lock className="h-3 w-3 shrink-0 opacity-80" />
                    ) : null}
                    <span className="whitespace-nowrap">{entry.item.labelSv}</span>
                    {entry.children.length > 0 ? (
                      <ChevronDown
                        aria-hidden="true"
                        className={`h-3 w-3 shrink-0 transition-transform ${
                          isOpen ? "rotate-180" : ""
                        }`}
                      />
                    ) : entry.isHiddenEmptyGroup ? (
                      <span className="text-[11px] opacity-80">
                        ({translateAdminPhrase("empty")})
                      </span>
                    ) : null}
                  </button>

                  {showAfter ? (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-1 -right-0.5 z-20 w-1 rounded-full bg-current shadow-[0_0_0_1px_rgba(0,0,0,0.3)]"
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      </div>

      {openEntry && openEntryHasDropdownTray && openAnchor ? (
        <div
          ref={(el) => {
            openDropdownRef.current = el;
          }}
          role="menu"
          style={{
            top: `${openAnchor.top}px`,
            ...(openAnchor.alignEnd
              ? { right: `${openAnchor.right}px` }
              : { left: `${openAnchor.left}px` }),
          }}
          onMouseEnter={() => {
            if (!draggedId) openTopDropdown(openEntry.item.id);
          }}
          onMouseLeave={() => {
            if (!draggedId) scheduleCloseDropdown(openEntry.item.id);
          }}
          className="fixed z-[160] min-w-52 max-w-72 pt-1.5"
        >
          <div
            style={HEADER_SURFACE_STYLE}
            className="max-h-[calc(100vh-10rem)] overflow-y-auto rounded-md border border-current/20 p-1.5 shadow-xl backdrop-blur-md"
          >
            {openEntry.children.length > 0 ? (
              <ul className="space-y-0.5">
                {openEntry.children.map((child) => (
                  <NestedPreviewBranch
                    key={child.item.id}
                    node={child}
                    canChange={canChange}
                    draggedId={draggedId}
                    dropTarget={dropTarget}
                    openNestedIds={openNestedIds}
                    onOpenNested={handleOpenNested}
                    onBeginPointerDrag={beginPointerDrag}
                    onEditItem={handleEditClick}
                    registerDropdownItem={registerDropdownItem}
                    registerInsideDrop={registerInsideDrop}
                  />
                ))}
              </ul>
            ) : null}

            {draggedId && draggedId !== openEntry.item.id && canChange ? (
              <div
                ref={(el) => registerInsideDrop(openEntry.item.id, el)}
                className={`rounded-md border border-dashed px-2.5 py-1.5 text-xs transition-colors ${
                  openEntry.children.length > 0 ? "mt-1.5" : ""
                } ${
                  dropTarget?.kind === "inside" && dropTarget.parentId === openEntry.item.id
                    ? "border-current bg-current/20 font-medium"
                    : "border-current/35 opacity-80"
                }`}
              >
                {translateAdminPhrase("Drop inside {group}").replace(
                  "{group}",
                  openEntry.item.labelSv,
                )}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {activeDrag ? (
        <div
          aria-hidden="true"
          style={{
            ...HEADER_SURFACE_STYLE,
            transform: `translate3d(${activeDrag.x}px, ${activeDrag.y}px, 0)`,
            minWidth: `${Math.min(activeDrag.width, 240)}px`,
          }}
          className="pointer-events-none fixed top-0 left-0 z-[200] inline-flex min-h-9 items-center gap-1.5 rounded-md border border-current/30 px-2.5 py-1.5 text-sm font-medium shadow-2xl ring-2 ring-current/25"
        >
          <GripVertical className="h-3.5 w-3.5 shrink-0 opacity-85" />
          {activeDrag.membersOnly ? <Lock className="h-3 w-3 shrink-0 opacity-80" /> : null}
          <span className="truncate">{activeDrag.label}</span>
        </div>
      ) : null}
    </section>
  );
}
