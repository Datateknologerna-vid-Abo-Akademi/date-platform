import type * as React from "react";

const INTERACTIVE_SELECTOR =
  'a, button, input, select, textarea, label, summary, [role="button"], [role="link"], [data-no-row-click]';

/**
 * Returns true when a click on an admin table row or card should trigger the
 * row's default open/edit action (ignoring clicks on buttons, links, form
 * controls, modifier-key clicks, or active text selections).
 */
export function shouldActivateAdminRowClick(
  event: Pick<
    React.MouseEvent<HTMLElement>,
    "defaultPrevented" | "button" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "target"
  >,
): boolean {
  if (event.defaultPrevented) return false;
  if (event.button !== 0) return false;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;

  const target = event.target;
  if (target instanceof Element && target.closest(INTERACTIVE_SELECTOR)) {
    return false;
  }

  if (typeof window !== "undefined") {
    const selection = window.getSelection?.();
    if (selection && !selection.isCollapsed && selection.toString().trim().length > 0) {
      return false;
    }
  }

  return true;
}

export function onAdminRowClick(
  event: React.MouseEvent<HTMLElement>,
  onActivate: () => void,
): void {
  if (!shouldActivateAdminRowClick(event)) return;
  onActivate();
}
