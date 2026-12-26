import type { AssociationConfig } from "@associations/schema";
import { resolveHeaderVisibility } from "@associations/visibility";
import type { CSSProperties } from "react";
import type { SessionActorSummary } from "@/platform/auth/session";
import { resolveRootRedirectPath } from "@/platform/features";

export interface HeaderControlVisibility {
  showLogin: boolean;
  showProfile: boolean;
  showPageAdminEdit: boolean;
  showAdmin: boolean;
  showLogout: boolean;
  hasVisibleActions: boolean;
  showLocaleSwitcher: boolean;
  hasDesktopRightControls: boolean;
  hasRightControls: boolean;
}

/**
 * Resolves which navbar controls and wrappers render for the current visitor
 * and association header opt-out settings. Shared by `SiteHeader` and `MobileDrawer`.
 */
export function resolveHeaderControlVisibility(params: {
  association: Pick<AssociationConfig, "header">;
  currentUser: Pick<SessionActorSummary, "isStaff"> | null;
  hasPageAdminTarget: boolean;
  availableLocalesCount: number;
  hasNavigation: boolean;
}): HeaderControlVisibility {
  const { association, currentUser, hasPageAdminTarget, availableLocalesCount, hasNavigation } =
    params;
  const headerVisibility = resolveHeaderVisibility(association);
  const showProfile = Boolean(currentUser && headerVisibility.showProfile);
  const showPageAdminEdit = Boolean(
    currentUser?.isStaff && headerVisibility.showPageAdminEdit && hasPageAdminTarget,
  );
  const showAdmin = Boolean(currentUser?.isStaff && headerVisibility.showAdmin);
  const showLogout = Boolean(currentUser && headerVisibility.showLogout);
  const showLogin = Boolean(!currentUser && headerVisibility.showLogin);
  const hasVisibleActions = currentUser
    ? showProfile || showPageAdminEdit || showAdmin || showLogout
    : showLogin;
  const showLocaleSwitcher = availableLocalesCount > 1;
  const hasDesktopRightControls = hasVisibleActions || showLocaleSwitcher;
  const hasRightControls = hasDesktopRightControls || hasNavigation;

  return {
    showLogin,
    showProfile,
    showPageAdminEdit,
    showAdmin,
    showLogout,
    hasVisibleActions,
    showLocaleSwitcher,
    hasDesktopRightControls,
    hasRightControls,
  };
}

export function buildAssociationCssVarStyle(association: AssociationConfig): CSSProperties {
  const { palette, typography } = association;
  const canvasBg = palette.canvasBg ?? palette.primary;
  const canvasFg = palette.canvasForeground ?? palette.primaryForeground;
  const buttonBg =
    palette.buttonBg ?? (palette.isLightCanvas ? palette.primaryLight : palette.primary);
  const buttonFg = palette.buttonFg ?? "#ffffff";
  const surfaceFg = palette.surfaceForeground ?? "#09090b";
  const surfaceMutedFg = palette.surfaceMutedForeground ?? "#606060";
  const surfaceBorder = palette.surfaceBorder ?? "#e4e4e7";
  const cardBg = palette.cardBg ?? palette.surface;
  const cardFg = palette.cardForeground ?? surfaceFg;
  const inputBg = palette.inputBg ?? (palette.isDarkSurface ? palette.primary : "#ffffff");
  const surfaceLink = palette.surfaceLink ?? palette.link;
  const surfaceLinkHover = palette.surfaceLinkHover ?? palette.linkHover;
  const canvasMuted = palette.isLightCanvas
    ? "rgba(17, 17, 17, 0.72)"
    : "rgba(255, 255, 255, 0.78)";
  const canvasLink = palette.isLightCanvas
    ? palette.link
    : palette.isDarkSurface
      ? surfaceLink
      : "#ffffff";
  const focusRing = palette.isDarkSurface ? palette.accent : palette.link;
  return {
    "--assoc-primary": palette.primary,
    "--assoc-primary-light": palette.primaryLight,
    "--assoc-primary-mid": palette.primaryMid ?? palette.primaryLight,
    "--assoc-primary-lighter": palette.primaryLighter ?? palette.primaryLight,
    "--assoc-primary-transparent": palette.primaryTransparent ?? palette.primary,
    "--assoc-primary-foreground": palette.primaryForeground,
    "--assoc-button-bg": buttonBg,
    "--assoc-button-fg": buttonFg,
    "--assoc-canvas-bg": canvasBg,
    "--assoc-canvas-foreground": canvasFg,
    "--assoc-canvas-muted": canvasMuted,
    "--assoc-canvas-link": canvasLink,
    "--assoc-focus-ring": focusRing,
    "--assoc-accent": palette.accent,
    "--assoc-accent-foreground": palette.accentForeground,
    "--assoc-light-link": palette.link,
    "--assoc-light-link-hover": palette.linkHover,
    "--assoc-link": surfaceLink,
    "--assoc-link-hover": surfaceLinkHover,
    "--assoc-surface": palette.surface,
    "--assoc-surface-fg": surfaceFg,
    "--assoc-surface-muted": palette.surfaceMuted,
    "--assoc-surface-muted-fg": surfaceMutedFg,
    "--assoc-surface-border": surfaceBorder,
    "--assoc-card": cardBg,
    "--assoc-card-fg": cardFg,
    "--assoc-input-bg": inputBg,
    "--assoc-news-gradient-from": palette.newsGradientFrom ?? palette.surfaceMuted,
    "--assoc-news-gradient-to": palette.newsGradientTo ?? palette.surface,
    "--assoc-event-card-border": palette.eventCardBorder ?? palette.link,
    "--assoc-event-card-link": palette.eventCardLink ?? palette.link,
    "--assoc-event-card-link-hover": palette.eventCardLinkHover ?? palette.linkHover,
    "--assoc-admin-accent": palette.adminAccent ?? "#f2c65c",
    "--assoc-admin-accent-hover": palette.adminAccentHover ?? "#e5b94e",
    "--assoc-admin-accent-fg": palette.adminAccentForeground ?? "#1c1917",
    "--assoc-body-font": typography.bodyFont,
    "--assoc-heading-font": typography.headingFont,
    "--assoc-hero-font": typography.heroDisplayFont,
  } as CSSProperties;
}

export const headerActionClass =
  "inline-flex min-h-10 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 text-sm text-inherit transition-colors hover:bg-current/15 focus-visible:outline-2 focus-visible:outline-offset-[-2px]";

export const topLevelNavLinkClass =
  "inline-flex min-h-10 w-full cursor-pointer items-center justify-between gap-1 rounded-md px-2.5 text-sm text-inherit transition-colors hover:bg-current/15 focus-visible:outline-2 focus-visible:outline-offset-[-2px] lg:w-auto lg:justify-center lg:whitespace-nowrap lg:px-2 aria-[current=page]:underline aria-[current=page]:underline-offset-4";

export const dropdownNavLinkClass =
  "flex min-h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-md px-3 py-1.5 text-start text-sm text-inherit transition-colors hover:bg-current/15 focus-visible:outline-2 focus-visible:outline-offset-[-2px] aria-[current=page]:font-semibold aria-[current=page]:underline aria-[current=page]:underline-offset-4";

export const navigationLabels = {
  sv: {
    navigation: "Huvudmeny",
    menu: "Meny",
    close: "Stäng menyn",
    showGroup: "Visa undermeny för",
  },
  en: {
    navigation: "Main navigation",
    menu: "Menu",
    close: "Close menu",
    showGroup: "Show submenu for",
  },
  fi: {
    navigation: "Päävalikko",
    menu: "Valikko",
    close: "Sulje valikko",
    showGroup: "Näytä alivalikko kohteelle",
  },
};

export function isDesktopViewport(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches;
}

export function isExternalHttpHref(href: string): boolean {
  return /^https?:\/\//i.test(href);
}

/**
 * Builds the accessible name for the navbar brand link so text-only logos
 * include their visible label in the accessible name (WCAG 2.5.3).
 */
export function resolveHeaderBrandAriaLabel(
  association: Pick<AssociationConfig, "name" | "shortName" | "branding">,
): string {
  if (association.branding.headerLogoUrl) {
    return association.name;
  }
  const visibleText = (association.branding.headerLogoText ?? association.shortName).trim();
  if (!visibleText || association.name.toLowerCase().includes(visibleText.toLowerCase())) {
    return association.name;
  }
  return `${visibleText}, ${association.name}`;
}

export interface HoverMenuTriggerDecision {
  nextOpen: boolean;
  openedByHover: boolean;
}

/**
 * Computes the next open state when a hover-capable menu trigger is clicked.
 * When a menu was opened via desktop hover (`openedByHover`), the first click
 * pins it open instead of immediately toggling it closed; a subsequent click
 * (or any keyboard / touch toggle when not opened by hover) closes it normally.
 */
export function resolveHoverMenuTriggerClick(
  open: boolean,
  openedByHover: boolean,
): HoverMenuTriggerDecision {
  if (open && !openedByHover) {
    return { nextOpen: false, openedByHover: false };
  }
  return { nextOpen: true, openedByHover: false };
}

export interface HeaderSignOutDeps {
  loadAuthClient: () => Promise<{ signOut: () => Promise<unknown> }>;
  fetchSignOut?: typeof fetch;
}

export interface HeaderSignOutResult {
  usedFallback: boolean;
  ok: boolean;
}

/**
 * Signs out via the lazily loaded Better Auth client, falling back to a direct
 * same-origin `POST /api/auth/sign-out` when the dynamic chunk fails to load
 * (for example, on a stale tab open across a deployment).
 */
export function resolveHeaderHomePath(
  association: Pick<AssociationConfig, "features" | "homepage">,
): string {
  return resolveRootRedirectPath(association) ?? "/";
}

export function resolveLoginRedirectTarget(currentHref: string, homePath: string): string {
  return currentHref.startsWith("/login") ? homePath : currentHref || homePath;
}

export async function performHeaderSignOut({
  loadAuthClient,
  fetchSignOut = fetch,
}: HeaderSignOutDeps): Promise<HeaderSignOutResult> {
  let authClient: { signOut: () => Promise<unknown> };
  try {
    authClient = await loadAuthClient();
  } catch {
    try {
      const response = await fetchSignOut("/api/auth/sign-out", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      return { usedFallback: true, ok: response.ok };
    } catch {
      return { usedFallback: true, ok: false };
    }
  }

  await authClient.signOut();
  return { usedFallback: false, ok: true };
}
