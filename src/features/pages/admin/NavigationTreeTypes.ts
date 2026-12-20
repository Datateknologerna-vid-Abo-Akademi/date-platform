import type {
  listNavigationAdminFn,
  listNavigationAdminPageFn,
  listStaticPageSummariesAdminFn,
} from "../server-fns";

export type NavigationAdminItem = Awaited<ReturnType<typeof listNavigationAdminFn>>[number];
export type NavigationAdminPage = Awaited<ReturnType<typeof listNavigationAdminPageFn>>;
export type StaticPageSummary = Awaited<ReturnType<typeof listStaticPageSummariesAdminFn>>[number];

export type TreeDropTarget =
  | { kind: "before"; targetId: string }
  | { kind: "after"; targetId: string }
  | { kind: "inside"; parentId: string };

export interface ActiveTreeDrag {
  itemId: string;
  label: string;
  x: number;
  y: number;
}

export const TREE_DRAG_THRESHOLD_PX = 5;

export function isSameTreeDropTarget(a: TreeDropTarget | null, b: TreeDropTarget | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === "inside" && b.kind === "inside") return a.parentId === b.parentId;
  if (a.kind !== "inside" && b.kind !== "inside") return a.targetId === b.targetId;
  return false;
}
