import type * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onAdminRowClick, shouldActivateAdminRowClick } from "@/components/admin/clickable-row";

class MockElement {
  readonly tagName: string;
  readonly attributes: Record<string, string>;
  readonly parentElement: MockElement | null;

  constructor(
    tagName: string,
    attributes: Record<string, string> = {},
    parentElement: MockElement | null = null,
  ) {
    this.tagName = tagName.toLowerCase();
    this.attributes = attributes;
    this.parentElement = parentElement;
  }

  matchesSingle(selector: string): boolean {
    const trimmed = selector.trim();
    if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
      const inner = trimmed.slice(1, -1);
      const eqIndex = inner.indexOf("=");
      if (eqIndex === -1) {
        return Object.hasOwn(this.attributes, inner);
      }
      const attrName = inner.slice(0, eqIndex);
      const attrValue = inner.slice(eqIndex + 1).replace(/^"|"$/g, "");
      return this.attributes[attrName] === attrValue;
    }
    return this.tagName === trimmed.toLowerCase();
  }

  closest(selectorList: string): MockElement | null {
    const selectors = selectorList.split(",").map((part) => part.trim());
    let current: MockElement | null = this;
    while (current) {
      if (selectors.some((selector) => current?.matchesSingle(selector))) {
        return current;
      }
      current = current.parentElement;
    }
    return null;
  }
}

type ClickEventInput = Pick<
  React.MouseEvent<HTMLElement>,
  "defaultPrevented" | "button" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "target"
>;

function makeClickEvent(overrides: Partial<ClickEventInput> = {}): ClickEventInput {
  const row = new MockElement("tr");
  const cell = new MockElement("td", {}, row);
  return {
    defaultPrevented: false,
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    target: cell as unknown as EventTarget,
    ...overrides,
  };
}

describe("shouldActivateAdminRowClick", () => {
  beforeEach(() => {
    vi.stubGlobal("Element", MockElement);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns true for a plain left click on a non-interactive table cell", () => {
    const tr = new MockElement("tr");
    const td = new MockElement("td", {}, tr);
    const span = new MockElement("span", {}, td);
    expect(
      shouldActivateAdminRowClick(makeClickEvent({ target: span as unknown as EventTarget })),
    ).toBe(true);
  });

  it("ignores clicks inside interactive elements or ancestors", () => {
    const tr = new MockElement("tr");
    const td = new MockElement("td", {}, tr);

    const cases: Array<[string, MockElement]> = [
      ["button", new MockElement("span", {}, new MockElement("button", {}, td))],
      ["anchor link", new MockElement("span", {}, new MockElement("a", { href: "/admin" }, td))],
      ["input", new MockElement("input", { type: "checkbox" }, td)],
      ["select", new MockElement("select", {}, td)],
      ["textarea", new MockElement("textarea", {}, td)],
      ["label", new MockElement("span", {}, new MockElement("label", {}, td))],
      ["summary", new MockElement("summary", {}, td)],
      ["role=button", new MockElement("span", {}, new MockElement("div", { role: "button" }, td))],
      ["role=link", new MockElement("span", {}, new MockElement("div", { role: "link" }, td))],
      [
        "data-no-row-click cell",
        new MockElement("div", {}, new MockElement("td", { "data-no-row-click": "" }, tr)),
      ],
    ];

    for (const [label, target] of cases) {
      expect(
        shouldActivateAdminRowClick(makeClickEvent({ target: target as unknown as EventTarget })),
        `expected ${label} click to be ignored`,
      ).toBe(false);
    }
  });

  it("ignores middle and right mouse clicks", () => {
    expect(shouldActivateAdminRowClick(makeClickEvent({ button: 1 }))).toBe(false);
    expect(shouldActivateAdminRowClick(makeClickEvent({ button: 2 }))).toBe(false);
  });

  it("ignores modifier-key clicks", () => {
    expect(shouldActivateAdminRowClick(makeClickEvent({ ctrlKey: true }))).toBe(false);
    expect(shouldActivateAdminRowClick(makeClickEvent({ metaKey: true }))).toBe(false);
    expect(shouldActivateAdminRowClick(makeClickEvent({ shiftKey: true }))).toBe(false);
    expect(shouldActivateAdminRowClick(makeClickEvent({ altKey: true }))).toBe(false);
  });

  it("ignores clicks when defaultPrevented is true", () => {
    expect(shouldActivateAdminRowClick(makeClickEvent({ defaultPrevented: true }))).toBe(false);
  });

  it("ignores clicks when the user has an active non-empty text selection", () => {
    vi.stubGlobal("window", {
      getSelection: () => ({
        isCollapsed: false,
        toString: () => "selected text",
      }),
    });
    expect(shouldActivateAdminRowClick(makeClickEvent())).toBe(false);

    vi.stubGlobal("window", {
      getSelection: () => ({
        isCollapsed: true,
        toString: () => "",
      }),
    });
    expect(shouldActivateAdminRowClick(makeClickEvent())).toBe(true);
  });

  it("calls onActivate only when shouldActivateAdminRowClick passes", () => {
    const activate = vi.fn();
    onAdminRowClick(makeClickEvent() as React.MouseEvent<HTMLElement>, activate);
    expect(activate).toHaveBeenCalledTimes(1);

    const tr = new MockElement("tr");
    const button = new MockElement("button", {}, new MockElement("td", {}, tr));
    onAdminRowClick(
      makeClickEvent({ target: button as unknown as EventTarget }) as React.MouseEvent<HTMLElement>,
      activate,
    );
    expect(activate).toHaveBeenCalledTimes(1);
  });
});
