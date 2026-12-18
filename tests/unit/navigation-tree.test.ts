import { resolveAssociationConfig } from "@associations/index";
import { AssociationFeaturesSchema } from "@associations/schema";
import { describe, expect, it } from "vitest";
import {
  applyNavigationMoveOptimistic,
  buildAdminNavigationTreeRows,
  buildBuiltInNavigationTargetSuggestions,
  buildHeaderMenuPreview,
  collectNavigationDescendantIds,
  computeNavigationMove,
  computeReorderedSiblingIds,
  extractStaticPageSlugFromHref,
  filterVisibleNavigationTreeRows,
  findNavigationItemsForPageSlug,
  type NavigationTreeItemLike,
  navigationParentState,
  nextSortOrderForParent,
  normalizeNavigationHrefPath,
} from "@/features/pages/navigation-tree";

function makeItem(
  overrides: Partial<NavigationTreeItemLike> & { id: string; labelSv: string },
): NavigationTreeItemLike {
  return {
    parentKey: null,
    href: "",
    sortOrder: 10,
    membersOnly: false,
    ...overrides,
  };
}

describe("navigation-tree admin helpers", () => {
  it("builds an indented tree sorted by sortOrder and tracks sibling bounds", () => {
    const items: NavigationTreeItemLike[] = [
      makeItem({ id: "news", labelSv: "Nyheter", href: "/news", sortOrder: 20 }),
      makeItem({ id: "about", labelSv: "Om oss", href: "", sortOrder: 10 }),
      makeItem({
        id: "contact",
        labelSv: "Kontakt",
        parentKey: "about",
        href: "/pages/contact",
        sortOrder: 20,
      }),
      makeItem({
        id: "history",
        labelSv: "Historia",
        parentKey: "about",
        href: "/pages/history",
        sortOrder: 10,
      }),
      makeItem({
        id: "board",
        labelSv: "Styrelsen",
        parentKey: "history",
        href: "/pages/board",
        sortOrder: 10,
      }),
    ];

    const rows = buildAdminNavigationTreeRows(items);
    expect(rows.map((row) => ({ id: row.item.id, depth: row.depth }))).toEqual([
      { id: "about", depth: 0 },
      { id: "history", depth: 1 },
      { id: "board", depth: 2 },
      { id: "contact", depth: 1 },
      { id: "news", depth: 0 },
    ]);

    const aboutRow = rows[0];
    expect(aboutRow?.childCount).toBe(2);
    expect(aboutRow?.descendantCount).toBe(3);
    expect(aboutRow?.siblingIds).toEqual(["about", "news"]);
    expect(aboutRow?.canMoveUp).toBe(false);
    expect(aboutRow?.canMoveDown).toBe(true);
    expect(aboutRow?.isOrphan).toBe(false);

    const historyRow = rows[1];
    expect(historyRow?.parentLabelSv).toBe("Om oss");
    expect(historyRow?.siblingIds).toEqual(["history", "contact"]);
    expect(historyRow?.canMoveUp).toBe(false);
    expect(historyRow?.canMoveDown).toBe(true);

    const contactRow = rows[3];
    expect(contactRow?.canMoveUp).toBe(true);
    expect(contactRow?.canMoveDown).toBe(false);
  });

  it("handles orphaned items and cycles without looping", () => {
    const items: NavigationTreeItemLike[] = [
      makeItem({
        id: "orphan",
        labelSv: "Orphan",
        parentKey: "missing-parent",
        href: "/pages/orphan",
        sortOrder: 10,
      }),
      makeItem({
        id: "cycle-a",
        labelSv: "Cycle A",
        parentKey: "cycle-b",
        href: "",
        sortOrder: 20,
      }),
      makeItem({
        id: "cycle-b",
        labelSv: "Cycle B",
        parentKey: "cycle-a",
        href: "",
        sortOrder: 30,
      }),
    ];

    const rows = buildAdminNavigationTreeRows(items);
    expect(rows).toHaveLength(3);
    expect(rows.find((row) => row.item.id === "orphan")?.isOrphan).toBe(true);
  });

  it("builds header menu preview entries with dropdown and empty-group flags", () => {
    const items: NavigationTreeItemLike[] = [
      makeItem({ id: "events", labelSv: "Evenemang", href: "/events", sortOrder: 10 }),
      makeItem({ id: "about", labelSv: "Om oss", href: "", sortOrder: 20 }),
      makeItem({
        id: "history",
        labelSv: "Historia",
        parentKey: "about",
        href: "/pages/history",
        sortOrder: 10,
      }),
      makeItem({
        id: "sub",
        labelSv: "Arkiv",
        parentKey: "history",
        href: "/archive/documents",
        sortOrder: 10,
      }),
      makeItem({ id: "empty-group", labelSv: "Tom grupp", href: "", sortOrder: 30 }),
    ];

    const preview = buildHeaderMenuPreview(items);
    expect(preview.map((entry) => entry.item.id)).toEqual(["events", "about", "empty-group"]);
    expect(preview[0]?.isDropdown).toBe(false);
    expect(preview[0]?.isHiddenEmptyGroup).toBe(false);

    expect(preview[1]?.isDropdown).toBe(true);
    expect(preview[1]?.isHiddenEmptyGroup).toBe(false);
    expect(preview[1]?.children.map((child) => child.item.id)).toEqual(["history"]);
    expect(preview[1]?.children[0]?.children.map((child) => child.item.id)).toEqual(["sub"]);
    expect(preview[1]?.descendantCount).toBe(2);

    expect(preview[2]?.isDropdown).toBe(true);
    expect(preview[2]?.isHiddenEmptyGroup).toBe(true);
  });

  it("filters collapsed subtrees in the admin menu tree", () => {
    const items: NavigationTreeItemLike[] = [
      makeItem({ id: "about", labelSv: "Om oss", href: "", sortOrder: 10 }),
      makeItem({ id: "history", labelSv: "Historia", parentKey: "about", href: "", sortOrder: 10 }),
      makeItem({
        id: "board",
        labelSv: "Styrelsen",
        parentKey: "history",
        href: "/pages/board",
        sortOrder: 10,
      }),
      makeItem({
        id: "contact",
        labelSv: "Kontakt",
        parentKey: "about",
        href: "/pages/contact",
        sortOrder: 20,
      }),
      makeItem({ id: "news", labelSv: "Nyheter", href: "/news", sortOrder: 20 }),
    ];
    const rows = buildAdminNavigationTreeRows(items);
    expect(
      filterVisibleNavigationTreeRows(rows, new Set(["about"])).map((row) => row.item.id),
    ).toEqual(["about", "news"]);
    expect(
      filterVisibleNavigationTreeRows(rows, new Set(["history"])).map((row) => row.item.id),
    ).toEqual(["about", "history", "contact", "news"]);
  });

  it("computes drag-and-drop reorders and reparenting while rejecting cycles", () => {
    const items: NavigationTreeItemLike[] = [
      makeItem({ id: "events", labelSv: "Evenemang", href: "/events", sortOrder: 10 }),
      makeItem({ id: "about", labelSv: "Om oss", href: "", sortOrder: 20 }),
      makeItem({
        id: "history",
        labelSv: "Historia",
        parentKey: "about",
        href: "/pages/history",
        sortOrder: 10,
      }),
      makeItem({
        id: "contact",
        labelSv: "Kontakt",
        parentKey: "about",
        href: "/pages/contact",
        sortOrder: 20,
      }),
      makeItem({ id: "empty", labelSv: "Tom grupp", href: "", sortOrder: 30 }),
    ];

    expect(collectNavigationDescendantIds(items, "about")).toEqual(new Set(["history", "contact"]));

    // Reorder top-level items horizontally
    expect(computeNavigationMove(items, "events", { kind: "after", targetId: "about" })).toEqual({
      targetParentKey: null,
      orderedIds: ["about", "events", "empty"],
    });

    // Reorder children inside dropdown
    expect(
      computeNavigationMove(items, "contact", { kind: "before", targetId: "history" }),
    ).toEqual({
      targetParentKey: "about",
      orderedIds: ["contact", "history"],
    });

    // Move top-level item into an empty dropdown group
    expect(computeNavigationMove(items, "events", { kind: "inside", parentId: "empty" })).toEqual({
      targetParentKey: "empty",
      orderedIds: ["events"],
    });

    // Promote child out to top level before events
    expect(computeNavigationMove(items, "contact", { kind: "before", targetId: "events" })).toEqual(
      {
        targetParentKey: null,
        orderedIds: ["contact", "events", "about", "empty"],
      },
    );

    // Reject dropping parent into its own descendant or itself
    expect(
      computeNavigationMove(items, "about", { kind: "inside", parentId: "history" }),
    ).toBeNull();
    expect(
      computeNavigationMove(items, "about", { kind: "before", targetId: "history" }),
    ).toBeNull();
    expect(computeNavigationMove(items, "about", { kind: "inside", parentId: "about" })).toBeNull();

    // No-op drops return null
    expect(
      computeNavigationMove(items, "events", { kind: "before", targetId: "about" }),
    ).toBeNull();

    // Optimistic state update reflects reparent + sort order immediately
    const moved = applyNavigationMoveOptimistic(items, "contact", null, [
      "contact",
      "events",
      "about",
      "empty",
    ]);
    expect(buildHeaderMenuPreview(moved).map((entry) => entry.item.id)).toEqual([
      "contact",
      "events",
      "about",
      "empty",
    ]);
    expect(
      buildHeaderMenuPreview(moved)
        .find((entry) => entry.item.id === "about")
        ?.children.map((child) => child.item.id),
    ).toEqual(["history"]);
  });

  it("computes reordered sibling IDs safely within bounds", () => {
    expect(computeReorderedSiblingIds(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(computeReorderedSiblingIds(["a", "b", "c"], "b", 1)).toEqual(["a", "c", "b"]);
    expect(computeReorderedSiblingIds(["a", "b", "c"], "a", -1)).toBeNull();
    expect(computeReorderedSiblingIds(["a", "b", "c"], "c", 1)).toBeNull();
    expect(computeReorderedSiblingIds(["a", "b", "c"], "missing", 1)).toBeNull();
  });

  it("computes the next sort order for a parent group", () => {
    const items = [
      makeItem({ id: "a", labelSv: "A", parentKey: null, sortOrder: 10 }),
      makeItem({ id: "b", labelSv: "B", parentKey: null, sortOrder: 25 }),
      makeItem({ id: "c", labelSv: "C", parentKey: "a", sortOrder: 40 }),
    ];

    expect(nextSortOrderForParent(items, null)).toBe(35);
    expect(nextSortOrderForParent(items, "a")).toBe(50);
    expect(nextSortOrderForParent(items, "b")).toBe(10);
  });

  it("normalizes internal paths and matches navigation items by page slug", () => {
    expect(normalizeNavigationHrefPath(" /pages/about/?lang=en#top ")).toBe("/pages/about");
    expect(normalizeNavigationHrefPath("/")).toBe("/");
    expect(normalizeNavigationHrefPath("https://example.org/pages/about")).toBeNull();
    expect(normalizeNavigationHrefPath("")).toBeNull();
    expect(extractStaticPageSlugFromHref("/pages/about/?lang=en#top")).toBe("about");
    expect(extractStaticPageSlugFromHref("/pages/about-board")).toBe("about-board");
    expect(extractStaticPageSlugFromHref("/pages/about/sub")).toBeNull();
    expect(extractStaticPageSlugFromHref("/events")).toBeNull();
    expect(extractStaticPageSlugFromHref("https://example.org/pages/about")).toBeNull();

    const items: NavigationTreeItemLike[] = [
      makeItem({ id: "group", labelSv: "Om oss", href: "" }),
      makeItem({
        id: "subgroup",
        labelSv: "Stadgar",
        parentKey: "group",
        href: "",
      }),
      makeItem({
        id: "exact",
        labelSv: "Om föreningen",
        parentKey: "subgroup",
        href: "/pages/about#intro",
      }),
      makeItem({
        id: "trailing",
        labelSv: "Om (slash)",
        parentKey: null,
        href: "/pages/about/",
      }),
      makeItem({
        id: "prefix",
        labelSv: "Om styrelsen",
        parentKey: null,
        href: "/pages/about-board",
      }),
    ];

    const matches = findNavigationItemsForPageSlug(items, "about");
    expect(matches.map((match) => match.item.id)).toEqual(["exact", "trailing"]);
    expect(matches[0]?.parentTrail).toEqual(["Om oss", "Stadgar"]);
    expect(matches[1]?.parentTrail).toEqual([]);
  });

  it("builds built-in navigation target suggestions based on enabled association features", () => {
    const dateConfig = resolveAssociationConfig("date");
    const dateSuggestions = buildBuiltInNavigationTargetSuggestions(dateConfig);
    expect(dateSuggestions.map((item) => item.href)).toContain("/events");
    expect(dateSuggestions.map((item) => item.href)).toContain("/news");
    expect(dateSuggestions.map((item) => item.href)).toContain("/equality-plan");
    expect(dateSuggestions.every((item) => item.group === "Site sections")).toBe(true);

    const minimalFeatures = AssociationFeaturesSchema.parse({
      news: true,
      events: false,
      gallery: false,
      archive: false,
      exambank: false,
      publications: false,
      booking: false,
      expenses: false,
      alumni: false,
      functionaries: false,
      polls: false,
      ctf: false,
      klotterplanket: false,
      lucia: false,
      feedback: false,
      harassment: false,
    });
    const minimalSuggestions = buildBuiltInNavigationTargetSuggestions({
      features: minimalFeatures,
      equalityPlan: undefined,
    });
    expect(minimalSuggestions).toEqual([{ label: "News", href: "/news", group: "Site sections" }]);
  });

  it("excludes self and descendants from parent options", () => {
    const items = [
      makeItem({ id: "root", labelSv: "Root" }),
      makeItem({ id: "child", labelSv: "Child", parentKey: "root" }),
      makeItem({ id: "grandchild", labelSv: "Grandchild", parentKey: "child" }),
      makeItem({ id: "other", labelSv: "Other" }),
    ];

    const state = navigationParentState(items, "root");
    expect(state.hasChildren).toBe(true);
    expect(state.options.map((option) => option.id)).toEqual(["other"]);
  });
});
