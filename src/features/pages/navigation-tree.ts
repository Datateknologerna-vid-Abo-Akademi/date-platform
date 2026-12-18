import type { AssociationConfig } from "@associations/schema";
import type { FeatureKey } from "@/platform/features";

export interface NavigationTreeLike {
  id: string;
  parentKey: string | null;
  labelSv: string;
}

export interface NavigationTreeItemLike extends NavigationTreeLike {
  href: string;
  sortOrder: number;
  membersOnly: boolean;
}

export interface AdminNavigationTreeRow<T extends NavigationTreeItemLike> {
  item: T;
  depth: number;
  ancestorIds: string[];
  childCount: number;
  descendantCount: number;
  siblingIndex: number;
  siblingCount: number;
  siblingIds: string[];
  canMoveUp: boolean;
  canMoveDown: boolean;
  parentLabelSv: string | null;
  isOrphan: boolean;
}

export interface HeaderMenuPreviewNode<T extends NavigationTreeItemLike> {
  item: T;
  children: HeaderMenuPreviewNode<T>[];
  descendantCount: number;
  isDropdown: boolean;
  isHiddenEmptyGroup: boolean;
}

export interface HeaderMenuPreviewItem<T extends NavigationTreeItemLike>
  extends HeaderMenuPreviewNode<T> {}

export interface NavigationTargetSuggestion {
  label: string;
  href: string;
  group: "Static pages" | "Site sections";
  published?: boolean;
}

export interface PageNavigationMatch<T extends NavigationTreeLike & { href: string }> {
  item: T;
  parentTrail: string[];
}

export function orderNavigationItems<T extends { id: string; parentKey: string | null }>(
  items: readonly T[],
): Array<{ item: T; depth: number }> {
  const ordered: Array<{ item: T; depth: number }> = [];
  const byParent = new Map<string | null, T[]>();
  const seen = new Set<string>();
  for (const item of items) {
    const siblings = byParent.get(item.parentKey);
    if (siblings) siblings.push(item);
    else byParent.set(item.parentKey, [item]);
  }
  function visit(item: T, depth: number) {
    if (seen.has(item.id)) return;
    seen.add(item.id);
    ordered.push({ item, depth });
    for (const child of byParent.get(item.id) ?? []) visit(child, depth + 1);
  }
  for (const item of byParent.get(null) ?? []) visit(item, 0);
  for (const item of items) visit(item, 0);
  return ordered;
}

export function navigationParentState<T extends NavigationTreeLike>(
  items: readonly T[],
  currentId?: string,
) {
  const ordered = orderNavigationItems(items);
  const excluded = new Set<string>(currentId ? [currentId] : []);
  for (const { item } of ordered) {
    if (item.parentKey && excluded.has(item.parentKey)) excluded.add(item.id);
  }
  return {
    options: ordered
      .filter(({ item }) => !excluded.has(item.id))
      .map(({ item, depth }) => ({ id: item.id, labelSv: item.labelSv, depth })),
    hasChildren: Boolean(currentId && items.some((item) => item.parentKey === currentId)),
  };
}

function compareNavigationSiblings<T extends { id: string; sortOrder: number }>(
  a: T,
  b: T,
): number {
  return a.sortOrder - b.sortOrder || (a.id < b.id ? -1 : Number(a.id > b.id));
}

function groupSortedByParent<T extends { id: string; parentKey: string | null; sortOrder: number }>(
  items: readonly T[],
): Map<string | null, T[]> {
  const byParent = new Map<string | null, T[]>();
  for (const item of items) {
    const siblings = byParent.get(item.parentKey);
    if (siblings) siblings.push(item);
    else byParent.set(item.parentKey, [item]);
  }
  for (const siblings of byParent.values()) {
    siblings.sort(compareNavigationSiblings);
  }
  return byParent;
}

function countDescendants<T extends { id: string }>(
  itemId: string,
  byParent: Map<string | null, T[]>,
  visited = new Set<string>([itemId]),
): number {
  let total = 0;
  for (const child of byParent.get(itemId) ?? []) {
    if (visited.has(child.id)) continue;
    visited.add(child.id);
    total += 1 + countDescendants(child.id, byParent, visited);
  }
  return total;
}

export function buildAdminNavigationTreeRows<T extends NavigationTreeItemLike>(
  items: readonly T[],
): AdminNavigationTreeRow<T>[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  const byParent = groupSortedByParent(items);
  const rows: AdminNavigationTreeRow<T>[] = [];
  const seen = new Set<string>();

  function visit(item: T, depth: number, ancestorIds: string[], isOrphan: boolean) {
    if (seen.has(item.id)) return;
    seen.add(item.id);
    const siblings = byParent.get(item.parentKey) ?? [item];
    const siblingIds = siblings.map((entry) => entry.id);
    const siblingIndex = siblingIds.indexOf(item.id);
    const children = byParent.get(item.id) ?? [];
    rows.push({
      item,
      depth,
      ancestorIds,
      childCount: children.length,
      descendantCount: countDescendants(item.id, byParent),
      siblingIndex,
      siblingCount: siblings.length,
      siblingIds,
      canMoveUp: siblingIndex > 0,
      canMoveDown: siblingIndex >= 0 && siblingIndex < siblings.length - 1,
      parentLabelSv: item.parentKey ? (byId.get(item.parentKey)?.labelSv ?? null) : null,
      isOrphan,
    });
    const nextAncestors = [...ancestorIds, item.id];
    for (const child of children) {
      visit(child, depth + 1, nextAncestors, false);
    }
  }

  for (const root of byParent.get(null) ?? []) {
    visit(root, 0, [], false);
  }
  for (const item of items.slice().sort(compareNavigationSiblings)) {
    if (!seen.has(item.id)) {
      visit(item, 0, [], true);
    }
  }

  return rows;
}

export function filterVisibleNavigationTreeRows<T extends NavigationTreeItemLike>(
  rows: readonly AdminNavigationTreeRow<T>[],
  collapsedIds: ReadonlySet<string>,
): AdminNavigationTreeRow<T>[] {
  if (collapsedIds.size === 0) return [...rows];
  return rows.filter((row) => !row.ancestorIds.some((ancestorId) => collapsedIds.has(ancestorId)));
}

export function collectNavigationDescendantIds<T extends { id: string; parentKey: string | null }>(
  items: readonly T[],
  rootId: string,
): Set<string> {
  const byParent = new Map<string | null, T[]>();
  for (const item of items) {
    const siblings = byParent.get(item.parentKey);
    if (siblings) siblings.push(item);
    else byParent.set(item.parentKey, [item]);
  }
  const descendants = new Set<string>();
  const stack = [...(byParent.get(rootId) ?? [])];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current || current.id === rootId || descendants.has(current.id)) continue;
    descendants.add(current.id);
    for (const child of byParent.get(current.id) ?? []) {
      stack.push(child);
    }
  }
  return descendants;
}

export function computeNavigationMove<T extends NavigationTreeItemLike>(
  items: readonly T[],
  draggedId: string,
  target:
    | { kind: "before"; targetId: string }
    | { kind: "after"; targetId: string }
    | { kind: "inside"; parentId: string | null },
): { targetParentKey: string | null; orderedIds: string[] } | null {
  const byId = new Map(items.map((item) => [item.id, item]));
  const dragged = byId.get(draggedId);
  if (!dragged) return null;

  const descendants = collectNavigationDescendantIds(items, draggedId);
  const byParent = groupSortedByParent(items);

  if (target.kind === "inside") {
    const targetParentKey = target.parentId;
    if (targetParentKey === draggedId) return null;
    if (
      targetParentKey !== null &&
      (descendants.has(targetParentKey) || !byId.has(targetParentKey))
    ) {
      return null;
    }
    const currentSiblings = (byParent.get(targetParentKey) ?? []).map((entry) => entry.id);
    const filtered = currentSiblings.filter((id) => id !== draggedId);
    const orderedIds = [...filtered, draggedId];
    if (
      dragged.parentKey === targetParentKey &&
      currentSiblings.length === orderedIds.length &&
      currentSiblings.every((id, index) => id === orderedIds[index])
    ) {
      return null;
    }
    return { targetParentKey, orderedIds };
  }

  if (target.targetId === draggedId) return null;
  const anchor = byId.get(target.targetId);
  if (!anchor) return null;
  const targetParentKey = anchor.parentKey;
  if (targetParentKey === draggedId) return null;
  if (targetParentKey !== null && descendants.has(targetParentKey)) return null;

  const currentSiblings = (byParent.get(targetParentKey) ?? []).map((entry) => entry.id);
  const withoutDragged = currentSiblings.filter((id) => id !== draggedId);
  const anchorIndex = withoutDragged.indexOf(target.targetId);
  if (anchorIndex < 0) return null;

  const insertIndex = target.kind === "before" ? anchorIndex : anchorIndex + 1;
  const orderedIds = [
    ...withoutDragged.slice(0, insertIndex),
    draggedId,
    ...withoutDragged.slice(insertIndex),
  ];

  if (
    dragged.parentKey === targetParentKey &&
    currentSiblings.length === orderedIds.length &&
    currentSiblings.every((id, index) => id === orderedIds[index])
  ) {
    return null;
  }

  return { targetParentKey, orderedIds };
}

export function applyNavigationMoveOptimistic<T extends NavigationTreeItemLike>(
  items: readonly T[],
  itemId: string,
  targetParentKey: string | null,
  orderedIds: readonly string[],
): T[] {
  const rank = new Map<string, number>();
  orderedIds.forEach((id, index) => {
    rank.set(id, (index + 1) * 10);
  });
  let overflowOrder = (orderedIds.length + 1) * 10;
  return items.map((item) => {
    const nextParentKey = item.id === itemId ? targetParentKey : item.parentKey;
    if (nextParentKey !== targetParentKey) {
      return item;
    }
    const assigned = rank.get(item.id);
    const nextSortOrder = assigned !== undefined ? assigned : overflowOrder;
    if (assigned === undefined) overflowOrder += 10;
    if (item.parentKey === nextParentKey && item.sortOrder === nextSortOrder) {
      return item;
    }
    return {
      ...item,
      parentKey: nextParentKey,
      sortOrder: nextSortOrder,
    };
  });
}

export function buildHeaderMenuPreview<T extends NavigationTreeItemLike>(
  items: readonly T[],
): HeaderMenuPreviewItem<T>[] {
  const byParent = groupSortedByParent(items);

  function buildNode(item: T, visited: Set<string>): HeaderMenuPreviewNode<T> {
    const nextVisited = new Set(visited);
    nextVisited.add(item.id);
    const directChildren = (byParent.get(item.id) ?? []).filter(
      (child) => !nextVisited.has(child.id),
    );
    const children = directChildren.map((child) => buildNode(child, nextVisited));
    const descendantCount = children.reduce((sum, child) => sum + 1 + child.descendantCount, 0);
    const hasHref = item.href.trim().length > 0;
    return {
      item,
      children,
      descendantCount,
      isDropdown: !hasHref || children.length > 0,
      isHiddenEmptyGroup: !hasHref && children.length === 0,
    };
  }

  const roots = byParent.get(null) ?? [];
  return roots.map((item) => buildNode(item, new Set<string>()));
}

export function computeReorderedSiblingIds(
  siblingIds: readonly string[],
  itemId: string,
  direction: -1 | 1,
): string[] | null {
  const index = siblingIds.indexOf(itemId);
  const targetIndex = index + direction;
  if (index < 0 || targetIndex < 0 || targetIndex >= siblingIds.length) {
    return null;
  }
  const next = [...siblingIds];
  const [moved] = next.splice(index, 1);
  if (!moved) return null;
  next.splice(targetIndex, 0, moved);
  return next;
}

export function nextSortOrderForParent(
  items: readonly { parentKey: string | null; sortOrder: number }[],
  parentKey: string | null,
): number {
  const siblings = items.filter((item) => item.parentKey === parentKey);
  if (siblings.length === 0) return 10;
  const maxOrder = siblings.reduce(
    (max, item) => Math.max(item.sortOrder, max),
    siblings[0]?.sortOrder ?? 0,
  );
  return Math.min(2_147_483_647, maxOrder + 10);
}

export function normalizeNavigationHrefPath(href: string): string | null {
  const trimmed = href.trim();
  if (!trimmed.startsWith("/")) return null;
  const pathOnly = trimmed.split(/[?#]/, 1)[0] ?? "";
  const stripped = pathOnly.replace(/\/+$/, "");
  return stripped || "/";
}

export function extractStaticPageSlugFromHref(href: string): string | null {
  const normalized = normalizeNavigationHrefPath(href);
  if (!normalized?.startsWith("/pages/")) return null;
  const slug = normalized.slice("/pages/".length);
  if (!slug || slug.includes("/")) return null;
  return slug;
}

export function findNavigationItemsForPageSlug<T extends NavigationTreeLike & { href: string }>(
  items: readonly T[],
  slug: string,
): PageNavigationMatch<T>[] {
  const cleanSlug = slug.trim().replace(/^\/+|\/+$/g, "");
  if (!cleanSlug) return [];
  const targetPath = `/pages/${cleanSlug}`;
  const byId = new Map(items.map((item) => [item.id, item]));

  function getParentTrail(item: T): string[] {
    const trail: string[] = [];
    const seen = new Set<string>([item.id]);
    let cursor = item.parentKey;
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      const parent = byId.get(cursor);
      if (!parent) break;
      trail.unshift(parent.labelSv);
      cursor = parent.parentKey;
    }
    return trail;
  }

  return items
    .filter((item) => normalizeNavigationHrefPath(item.href) === targetPath)
    .map((item) => ({ item, parentTrail: getParentTrail(item) }));
}

const BUILT_IN_NAVIGATION_TARGETS: ReadonlyArray<{
  label: string;
  href: string;
  feature?: FeatureKey;
  requiresEqualityPlan?: boolean;
}> = [
  { label: "News", href: "/news", feature: "news" },
  { label: "Events", href: "/events", feature: "events" },
  { label: "Gallery", href: "/gallery", feature: "gallery" },
  { label: "Archive", href: "/archive/documents", feature: "archive" },
  { label: "Exam bank", href: "/archive/exams", feature: "exambank" },
  { label: "Publications", href: "/publications", feature: "publications" },
  { label: "Booking", href: "/booking", feature: "booking" },
  { label: "Expenses", href: "/expenses", feature: "expenses" },
  { label: "Alumni", href: "/alumni/signup", feature: "alumni" },
  { label: "Functionaries", href: "/members/functionaries", feature: "functionaries" },
  { label: "Polls", href: "/polls", feature: "polls" },
  { label: "CTF", href: "/ctf", feature: "ctf" },
  { label: "Klotterplanket", href: "/klotterplanket", feature: "klotterplanket" },
  { label: "Lucia", href: "/lucia/candidates", feature: "lucia" },
  { label: "Feedback", href: "/forms", feature: "feedback" },
  { label: "Harassment", href: "/social/harassment", feature: "harassment" },
  { label: "Equality plan", href: "/equality-plan", requiresEqualityPlan: true },
];

export function buildBuiltInNavigationTargetSuggestions(
  association: Pick<AssociationConfig, "features" | "equalityPlan">,
): NavigationTargetSuggestion[] {
  return BUILT_IN_NAVIGATION_TARGETS.filter((target) => {
    if (target.feature && !association.features[target.feature]) return false;
    if (target.requiresEqualityPlan && !association.equalityPlan) return false;
    return true;
  }).map(({ label, href }) => ({
    label,
    href,
    group: "Site sections",
  }));
}
