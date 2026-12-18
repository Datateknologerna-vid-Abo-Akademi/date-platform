import type { AssociationConfig, SupportedLocale } from "@associations/schema";
import { Link, useLocation, useRouter } from "@tanstack/react-router";
import { ChevronDown, Globe, LogIn, LogOut, Menu, Shield, User as UserIcon, X } from "lucide-react";
import {
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { clearAdminAccessCache } from "@/features/admin/access-cache";
import {
  buildNavigationTree,
  type NavItemLike,
  type NavigationNode,
} from "@/features/pages/validation";
import { m } from "@/paraglide/messages";
import { authClient } from "@/platform/auth/client";
import type { SessionActorSummary } from "@/platform/auth/session";
import {
  getActiveLocale,
  getAvailableLocales,
  LOCALE_LABELS,
  pickLocalizedText,
  switchLocale,
} from "@/platform/i18n";
import { resolveInternalNavHref } from "@/platform/routing/legacy-redirects";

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
    "--assoc-primary-transparenter": palette.primaryTransparenter ?? palette.primary,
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

function LanguageFlag({ locale }: { locale: SupportedLocale }) {
  if (locale === "sv") {
    return (
      <svg className="h-3 w-4 shrink-0 rounded-[2px]" viewBox="0 0 16 10" aria-hidden="true">
        <rect width="16" height="10" fill="#006aa7" />
        <rect x="4" width="2" height="10" fill="#fecc00" />
        <rect y="4" width="16" height="2" fill="#fecc00" />
      </svg>
    );
  }
  if (locale === "fi") {
    return (
      <svg
        className="h-3 w-4 shrink-0 rounded-[2px] border border-black/10"
        viewBox="0 0 16 10"
        aria-hidden="true"
      >
        <rect width="16" height="10" fill="#ffffff" />
        <rect x="4" width="2.4" height="10" fill="#002f6c" />
        <rect y="4" width="16" height="2.4" fill="#002f6c" />
      </svg>
    );
  }
  return (
    <svg className="h-3 w-4 shrink-0 rounded-[2px]" viewBox="0 0 16 10" aria-hidden="true">
      <rect width="16" height="10" fill="#012169" />
      <path d="M0 0h1.8L16 8.9V10h-1.8L0 1.1Zm16 0v1.1L1.8 10H0V8.9L14.2 0Z" fill="#fff" />
      <path d="M0 0h1L16 9.4V10h-1L0 .6Zm16 0v.6L1 10H0v-.6L15 0Z" fill="#c8102e" />
      <path d="M6.4 0h3.2v10H6.4zM0 3.4h16v3.2H0z" fill="#fff" />
      <path d="M7.1 0h1.8v10H7.1zM0 4.1h16v1.8H0z" fill="#c8102e" />
    </svg>
  );
}

function SocialPlatformIcon({ platform }: { platform: string }) {
  switch (platform) {
    case "instagram":
      return (
        <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M7.75 2h8.5A5.76 5.76 0 0 1 22 7.75v8.5A5.76 5.76 0 0 1 16.25 22h-8.5A5.76 5.76 0 0 1 2 16.25v-8.5A5.76 5.76 0 0 1 7.75 2Zm0 2A3.75 3.75 0 0 0 4 7.75v8.5A3.75 3.75 0 0 0 7.75 20h8.5A3.75 3.75 0 0 0 20 16.25v-8.5A3.75 3.75 0 0 0 16.25 4h-8.5ZM12 7a5 5 0 1 1 0 10 5 5 0 0 1 0-10Zm0 2a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm5.25-2.35a1.1 1.1 0 1 1 0 2.2 1.1 1.1 0 0 1 0-2.2Z" />
        </svg>
      );
    case "facebook":
      return (
        <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M13.5 22v-8h2.7l.4-3h-3.1V9.1c0-.9.3-1.5 1.6-1.5h1.7V4.9c-.3 0-1.3-.1-2.5-.1-2.5 0-4.2 1.5-4.2 4.3V11H7.3v3h2.8v8h3.4Z" />
        </svg>
      );
    case "linkedin":
      return (
        <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M6.9 8.7H3.6V21h3.3V8.7ZM5.2 3a1.9 1.9 0 1 0 0 3.8 1.9 1.9 0 0 0 0-3.8Zm15.2 11c0-3.3-1.8-5.5-4.7-5.5-1.7 0-2.8.9-3.3 1.8h-.1V8.7H9.2V21h3.3v-6.1c0-1.6.3-3.2 2.3-3.2s2 1.8 2 3.3v6h3.3v-7Z" />
        </svg>
      );
    case "github":
      return (
        <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.45-1.15-1.11-1.46-1.11-1.46-.91-.62.07-.61.07-.61 1 .07 1.53 1.03 1.53 1.03.89 1.53 2.34 1.09 2.91.83.09-.65.35-1.09.64-1.34-2.22-.25-4.56-1.11-4.56-4.95 0-1.09.39-1.99 1.03-2.69-.1-.25-.45-1.27.1-2.65 0 0 .84-.27 2.75 1.03a9.56 9.56 0 0 1 5 0c1.91-1.3 2.75-1.03 2.75-1.03.55 1.38.2 2.4.1 2.65.64.7 1.03 1.6 1.03 2.69 0 3.85-2.34 4.7-4.57 4.95.36.31.68.92.68 1.85v2.75c0 .27.18.58.69.48A10 10 0 0 0 12 2Z" />
        </svg>
      );
    case "x":
      return (
        <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M14.7 10.6 22.1 2h-1.8l-6.4 7.4L8.8 2H2.9l7.8 11.3L2.9 22h1.8l6.8-7.8 5.4 7.8h5.9l-8.1-11.4Zm-2.4 2.8-.8-1.1L5.2 3.3H8l5 7.1.8 1.1 6.6 9.3h-2.8l-5.3-7.4Z" />
        </svg>
      );
    case "tiktok":
      return (
        <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M16.6 5.82A4.28 4.28 0 0 1 15.54 3h-3.09v12.4a2.59 2.59 0 0 1-2.59 2.5c-1.42 0-2.6-1.16-2.6-2.6a2.6 2.6 0 0 1 3.42-2.46V9.66a5.8 5.8 0 0 0-.82-.06 5.71 5.71 0 0 0-5.71 5.71 5.71 5.71 0 0 0 5.71 5.71 5.71 5.71 0 0 0 5.72-5.71V9.01a7.33 7.33 0 0 0 4.29 1.38V7.3a4.28 4.28 0 0 1-3.27-1.48Z" />
        </svg>
      );
    default:
      return (
        <svg className="h-4 w-4 fill-current" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 2 8.2 5.8l2.3 2.3V13h3V8.1l2.3-2.3L12 2Zm-1.5 13v7h3v-7h-3Z" />
        </svg>
      );
  }
}

const headerActionClass =
  "inline-flex min-h-10 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 text-sm text-inherit transition-colors hover:bg-current/15 focus-visible:outline-2 focus-visible:outline-offset-[-2px]";
const topLevelNavLinkClass =
  "inline-flex min-h-10 w-full cursor-pointer items-center justify-between gap-1 rounded-md px-2.5 text-sm text-inherit transition-colors hover:bg-current/15 focus-visible:outline-2 focus-visible:outline-offset-[-2px] lg:w-auto lg:justify-center lg:whitespace-nowrap lg:px-2 aria-[current=page]:underline aria-[current=page]:underline-offset-4";
const dropdownNavLinkClass =
  "flex min-h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-md px-3 py-1.5 text-start text-sm text-inherit transition-colors hover:bg-current/15 focus-visible:outline-2 focus-visible:outline-offset-[-2px] aria-[current=page]:font-semibold aria-[current=page]:underline aria-[current=page]:underline-offset-4";

const navigationLabels = {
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

function isDesktopViewport(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches;
}

function isExternalHttpHref(href: string): boolean {
  return /^https?:\/\//i.test(href);
}

function NestedNavigationBranch({
  node,
  locale,
  currentHref,
  parentOpen,
  onNavigate,
  mobile = false,
}: {
  node: NavigationNode;
  locale: SupportedLocale;
  currentHref: string;
  parentOpen: boolean;
  onNavigate: () => void;
  mobile?: boolean;
}) {
  const { item, children } = node;
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!parentOpen) {
      setOpen(false);
    }
  }, [parentOpen]);

  const label = pickLocalizedText({ sv: item.labelSv, en: item.labelEn, fi: item.labelFi }, locale);
  const resolvedHref = item.href ? resolveInternalNavHref(item.href) : "";
  const isSpaInternal =
    resolvedHref.startsWith("/") &&
    !resolvedHref.startsWith("//") &&
    !resolvedHref.startsWith("/api/");
  const isCurrent = Boolean(resolvedHref && resolvedHref === currentHref);
  const linkClass = mobile
    ? "flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-md px-3 text-base text-inherit transition-colors hover:bg-current/15 focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
    : dropdownNavLinkClass;

  return (
    <li
      className="min-w-0"
      onMouseEnter={() => {
        if (children.length && isDesktopViewport()) {
          setOpen(true);
        }
      }}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          event.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <div className="flex items-center">
        {resolvedHref ? (
          isSpaInternal ? (
            <Link
              to={resolvedHref as string}
              aria-current={isCurrent ? "page" : undefined}
              onClick={onNavigate}
              className={`${linkClass} flex-1`}
            >
              <span>{label}</span>
            </Link>
          ) : (
            <a
              href={resolvedHref}
              target={isExternalHttpHref(resolvedHref) ? "_blank" : undefined}
              rel={isExternalHttpHref(resolvedHref) ? "noopener noreferrer" : undefined}
              aria-current={isCurrent ? "page" : undefined}
              onClick={onNavigate}
              className={`${linkClass} flex-1`}
            >
              <span>{label}</span>
            </a>
          )
        ) : null}
        {children.length ? (
          <button
            type="button"
            ref={trigger}
            aria-label={item.href ? `${navigationLabels[locale].showGroup} ${label}` : undefined}
            aria-controls={id}
            aria-expanded={open}
            onClick={() => setOpen((prev) => !prev)}
            className={
              item.href
                ? mobile
                  ? "inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center rounded-md px-3 text-inherit hover:bg-current/15 focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
                  : "inline-flex min-h-9 shrink-0 cursor-pointer items-center justify-center rounded-md px-2 text-inherit hover:bg-current/15 focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
                : linkClass
            }
          >
            {item.href ? null : <span>{label}</span>}
            <ChevronDown
              aria-hidden="true"
              className={`size-3.5 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
            />
          </button>
        ) : null}
      </div>
      {children.length ? (
        <ul
          id={id}
          hidden={!open}
          className="ms-3 mt-0.5 space-y-0.5 border-s border-current/25 ps-2"
        >
          {children.map((child) => (
            <NestedNavigationBranch
              key={child.item.id}
              node={child}
              locale={locale}
              currentHref={currentHref}
              parentOpen={open}
              onNavigate={onNavigate}
              mobile={mobile}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function TopLevelNavigationItem({
  node,
  locale,
  currentHref,
  open,
  alignEnd,
  onHoverOpen,
  onHoverClose,
  onToggle,
  onClose,
  onNavigate,
  mobile = false,
}: {
  node: NavigationNode;
  locale: SupportedLocale;
  currentHref: string;
  open: boolean;
  alignEnd: boolean;
  onHoverOpen: () => void;
  onHoverClose: () => void;
  onToggle: () => void;
  onClose: () => void;
  onNavigate: () => void;
  mobile?: boolean;
}) {
  const { item, children } = node;
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const label = pickLocalizedText({ sv: item.labelSv, en: item.labelEn, fi: item.labelFi }, locale);
  const resolvedHref = item.href ? resolveInternalNavHref(item.href) : "";
  const isSpaInternal =
    resolvedHref.startsWith("/") &&
    !resolvedHref.startsWith("//") &&
    !resolvedHref.startsWith("/api/");
  const isCurrent = Boolean(resolvedHref && resolvedHref === currentHref);
  const linkClass = mobile
    ? "flex min-h-12 w-full cursor-pointer items-center justify-between gap-2 rounded-md px-3 text-base font-medium text-inherit transition-colors hover:bg-current/15 focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
    : topLevelNavLinkClass;

  return (
    <li
      className="relative min-w-0"
      onMouseEnter={() => {
        if (children.length && isDesktopViewport()) {
          onHoverOpen();
        }
      }}
      onMouseLeave={() => {
        if (children.length && isDesktopViewport()) {
          onHoverClose();
        }
      }}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          event.stopPropagation();
          onClose();
          trigger.current?.focus();
        }
      }}
    >
      <div className="flex items-center">
        {resolvedHref ? (
          isSpaInternal ? (
            <Link
              to={resolvedHref as string}
              aria-current={isCurrent ? "page" : undefined}
              onClick={onNavigate}
              className={linkClass}
            >
              <span>{label}</span>
            </Link>
          ) : (
            <a
              href={resolvedHref}
              target={isExternalHttpHref(resolvedHref) ? "_blank" : undefined}
              rel={isExternalHttpHref(resolvedHref) ? "noopener noreferrer" : undefined}
              aria-current={isCurrent ? "page" : undefined}
              onClick={onNavigate}
              className={linkClass}
            >
              <span>{label}</span>
            </a>
          )
        ) : null}
        {children.length ? (
          <button
            type="button"
            ref={trigger}
            aria-label={item.href ? `${navigationLabels[locale].showGroup} ${label}` : undefined}
            aria-controls={id}
            aria-expanded={open}
            onClick={onToggle}
            className={
              item.href
                ? mobile
                  ? "inline-flex min-h-12 shrink-0 cursor-pointer items-center justify-center rounded-md px-3 text-inherit hover:bg-current/15 focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
                  : "inline-flex min-h-10 shrink-0 cursor-pointer items-center justify-center rounded-md px-1.5 text-inherit hover:bg-current/15 focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
                : linkClass
            }
          >
            {item.href ? null : <span>{label}</span>}
            <ChevronDown
              aria-hidden="true"
              className={`size-3.5 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
            />
          </button>
        ) : null}
      </div>
      {children.length ? (
        mobile ? (
          <div
            className={`grid transition-[grid-template-rows] duration-200 ease-out ${
              open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
            }`}
          >
            <ul
              id={id}
              aria-hidden={!open}
              inert={!open}
              className="overflow-hidden ms-3 space-y-0.5 border-s border-current/25 ps-2"
            >
              <li className="pt-0.5" aria-hidden="true" />
              {children.map((child) => (
                <NestedNavigationBranch
                  key={child.item.id}
                  node={child}
                  locale={locale}
                  currentHref={currentHref}
                  parentOpen={open}
                  onNavigate={onNavigate}
                  mobile={mobile}
                />
              ))}
              <li className="pb-1" aria-hidden="true" />
            </ul>
          </div>
        ) : (
          <ul
            id={id}
            hidden={!open}
            className={`ms-3 mt-0.5 space-y-0.5 border-s border-current/25 ps-2 lg:absolute lg:top-full lg:z-50 lg:m-0 lg:max-h-[calc(100vh-5rem)] lg:min-w-52 lg:max-w-72 lg:space-y-0.5 lg:overflow-y-auto lg:rounded-md lg:border lg:border-current/20 lg:bg-[var(--assoc-primary-transparent)] lg:p-1.5 lg:text-[var(--assoc-primary-foreground)] lg:shadow-xl lg:backdrop-blur-md ${
              alignEnd ? "lg:end-0 lg:start-auto" : "lg:start-0"
            }`}
          >
            {children.map((child) => (
              <NestedNavigationBranch
                key={child.item.id}
                node={child}
                locale={locale}
                currentHref={currentHref}
                parentOpen={open}
                onNavigate={onNavigate}
                mobile={mobile}
              />
            ))}
          </ul>
        )
      ) : null}
    </li>
  );
}

export function SiteHeader({
  association,
  languageFeaturesEnabled,
  currentUser,
  navItems = [],
}: {
  association: AssociationConfig;
  languageFeaturesEnabled: boolean;
  currentUser: SessionActorSummary | null;
  navItems?: NavItemLike[];
}) {
  const availableLocales = getAvailableLocales(association, languageFeaturesEnabled);
  const currentLocale = getActiveLocale();
  const router = useRouter();
  const currentHref = useLocation({ select: (location) => location.href });
  const navigation = buildNavigationTree(navItems);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const mobileId = useId();
  const languageId = useId();
  const headerRef = useRef<HTMLElement>(null);
  const mobileDrawerRef = useRef<HTMLElement>(null);
  const mobileTrigger = useRef<HTMLButtonElement>(null);
  const mobileCloseButton = useRef<HTMLButtonElement>(null);
  const languageTrigger = useRef<HTMLButtonElement>(null);
  const languageControls = useRef<HTMLDivElement>(null);
  const menuCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const langCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const labels = navigationLabels[currentLocale];

  const clearMenuCloseTimer = useCallback(() => {
    if (menuCloseTimer.current !== null) {
      clearTimeout(menuCloseTimer.current);
      menuCloseTimer.current = null;
    }
  }, []);

  const clearLangCloseTimer = useCallback(() => {
    if (langCloseTimer.current !== null) {
      clearTimeout(langCloseTimer.current);
      langCloseTimer.current = null;
    }
  }, []);

  function openDesktopMenu(id: string) {
    clearMenuCloseTimer();
    clearLangCloseTimer();
    setLangMenuOpen(false);
    setOpenMenuId(id);
  }

  function scheduleDesktopMenuClose(id: string) {
    clearMenuCloseTimer();
    menuCloseTimer.current = setTimeout(() => {
      setOpenMenuId((current) => (current === id ? null : current));
      menuCloseTimer.current = null;
    }, 120);
  }

  function closeAllMenus() {
    clearMenuCloseTimer();
    clearLangCloseTimer();
    setOpenMenuId(null);
    setLangMenuOpen(false);
    setMobileOpen(false);
  }

  useEffect(() => {
    void currentHref;
    clearMenuCloseTimer();
    clearLangCloseTimer();
    setOpenMenuId(null);
    setLangMenuOpen(false);
    setMobileOpen(false);
  }, [currentHref, clearMenuCloseTimer, clearLangCloseTimer]);

  useEffect(() => {
    if (!mobileOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const frame = requestAnimationFrame(() => mobileCloseButton.current?.focus());
    function handleKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        setMobileOpen(false);
        mobileTrigger.current?.focus();
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [mobileOpen]);

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 1024px)");
    function handleViewportChange(event: MediaQueryListEvent) {
      if (event.matches) {
        setMobileOpen(false);
      }
    }
    desktop.addEventListener("change", handleViewportChange);
    return () => desktop.removeEventListener("change", handleViewportChange);
  }, []);

  useEffect(() => {
    function handlePointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (
        headerRef.current &&
        !headerRef.current.contains(target) &&
        !mobileDrawerRef.current?.contains(target)
      ) {
        clearMenuCloseTimer();
        clearLangCloseTimer();
        setOpenMenuId(null);
        setLangMenuOpen(false);
      }
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      clearMenuCloseTimer();
      clearLangCloseTimer();
    };
  }, [clearMenuCloseTimer, clearLangCloseTimer]);

  function onLanguageBlur(event: FocusEvent<HTMLButtonElement>) {
    if (event.relatedTarget && !languageControls.current?.contains(event.relatedTarget)) {
      setLangMenuOpen(false);
    }
  }

  function onLanguageKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (langMenuOpen && event.key === "Escape") {
      setLangMenuOpen(false);
      languageTrigger.current?.focus();
    }
  }

  async function handleSignOut() {
    clearAdminAccessCache();
    try {
      await authClient.signOut();
    } finally {
      closeAllMenus();
      await router.invalidate();
    }
  }

  return (
    <>
      <header
        ref={headerRef}
        className="sticky top-0 z-[100] w-full bg-[var(--assoc-primary-transparent)] text-[var(--assoc-primary-foreground)]"
      >
        <div className="mx-auto flex min-h-16 w-full items-center gap-1 px-2 sm:gap-2 sm:px-4 xl:px-5">
          <Link
            to="/"
            className={`me-auto flex shrink-0 items-center rounded px-1 py-1 hover:opacity-90 focus-visible:outline-2 ${navigation.length ? "order-1 lg:order-none lg:me-2" : ""}`}
            aria-label={association.name}
          >
            {association.branding.headerLogoUrl ? (
              <img
                src={association.branding.headerLogoUrl}
                alt={association.shortName}
                className={`${
                  association.branding.headerLogoRounded
                    ? "h-11 w-11 rounded-full object-contain"
                    : "h-10 w-auto max-w-[140px] object-contain"
                } ${association.branding.invertHeaderLogo ? "brightness-0 invert" : ""}`}
              />
            ) : (
              <span
                className="whitespace-nowrap text-[1.6rem] font-bold tracking-[0.12em]"
                style={{
                  fontFamily:
                    association.typography.headerLogoFont ?? association.typography.headingFont,
                }}
              >
                {association.branding.headerLogoText ?? association.shortName}
              </span>
            )}
          </Link>

          {navigation.length ? (
            <nav
              aria-label={labels.navigation}
              className="hidden min-w-0 font-medium lg:block lg:flex-1"
              onBlur={(event) => {
                if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
                  setOpenMenuId(null);
                }
              }}
            >
              <ul className="space-y-0.5 lg:flex lg:flex-wrap lg:items-center lg:justify-end lg:gap-x-0.5 lg:gap-y-0 lg:space-y-0">
                {navigation.map((node, index) => (
                  <TopLevelNavigationItem
                    key={node.item.id}
                    node={node}
                    locale={currentLocale}
                    currentHref={currentHref}
                    open={openMenuId === node.item.id}
                    alignEnd={index >= Math.max(0, navigation.length - 3)}
                    onHoverOpen={() => openDesktopMenu(node.item.id)}
                    onHoverClose={() => scheduleDesktopMenuClose(node.item.id)}
                    onToggle={() => {
                      clearMenuCloseTimer();
                      setLangMenuOpen(false);
                      setOpenMenuId((prev) => (prev === node.item.id ? null : node.item.id));
                    }}
                    onClose={() => {
                      clearMenuCloseTimer();
                      setOpenMenuId(null);
                    }}
                    onNavigate={closeAllMenus}
                  />
                ))}
              </ul>
            </nav>
          ) : null}

          <div className="order-2 flex shrink-0 items-center gap-0.5 sm:gap-1 lg:order-none">
            {currentUser ? (
              <>
                <Link to="/members/profile" title={currentUser.name} className={headerActionClass}>
                  <UserIcon aria-hidden="true" className="size-4" />
                  <span className="sr-only xl:not-sr-only xl:max-w-24 xl:truncate">
                    {currentUser.name}
                  </span>
                </Link>
                {currentUser.isStaff ? (
                  <Link to="/admin" title={m.nav_admin()} className={headerActionClass}>
                    <Shield aria-hidden="true" className="size-4" />
                    <span className="sr-only 2xl:not-sr-only">{m.nav_admin()}</span>
                  </Link>
                ) : null}
                <button
                  type="button"
                  onClick={handleSignOut}
                  title={m.nav_logout()}
                  className={headerActionClass}
                >
                  <LogOut aria-hidden="true" className="size-4" />
                  <span className="sr-only 2xl:not-sr-only">{m.nav_logout()}</span>
                </button>
              </>
            ) : (
              <Link
                to="/login"
                search={{ redirect: currentHref.startsWith("/login") ? "/" : currentHref || "/" }}
                className={headerActionClass}
              >
                <LogIn aria-hidden="true" className="size-4" />
                <span className="whitespace-nowrap">{m.nav_login()}</span>
              </Link>
            )}

            {availableLocales.length > 1 ? (
              <div
                className={navigation.length ? "relative hidden lg:block" : "relative"}
                ref={languageControls}
              >
                <button
                  ref={languageTrigger}
                  type="button"
                  onMouseEnter={() => {
                    if (isDesktopViewport()) {
                      clearLangCloseTimer();
                      clearMenuCloseTimer();
                      setOpenMenuId(null);
                      setLangMenuOpen(true);
                    }
                  }}
                  onMouseLeave={() => {
                    if (isDesktopViewport()) {
                      clearLangCloseTimer();
                      langCloseTimer.current = setTimeout(() => {
                        setLangMenuOpen(false);
                        langCloseTimer.current = null;
                      }, 120);
                    }
                  }}
                  onKeyDown={onLanguageKeyDown}
                  onBlur={onLanguageBlur}
                  onClick={() => {
                    clearLangCloseTimer();
                    setOpenMenuId(null);
                    setLangMenuOpen(!langMenuOpen);
                  }}
                  className={headerActionClass}
                  aria-expanded={langMenuOpen}
                  aria-controls={languageId}
                  aria-label={m.language_label()}
                >
                  <Globe aria-hidden="true" className="hidden size-4 sm:block" />
                  <span>{currentLocale.toUpperCase()}</span>
                  <ChevronDown aria-hidden="true" className="size-3" />
                </button>
                <ul
                  id={languageId}
                  hidden={!langMenuOpen}
                  onMouseEnter={() => {
                    if (isDesktopViewport()) {
                      clearLangCloseTimer();
                    }
                  }}
                  onMouseLeave={() => {
                    if (isDesktopViewport()) {
                      clearLangCloseTimer();
                      langCloseTimer.current = setTimeout(() => {
                        setLangMenuOpen(false);
                        langCloseTimer.current = null;
                      }, 120);
                    }
                  }}
                  className="absolute end-0 top-full z-50 w-40 rounded-md border border-current/20 bg-[var(--assoc-primary-transparent)] p-1 text-[var(--assoc-primary-foreground)] shadow-xl backdrop-blur-md"
                >
                  {availableLocales.map((loc) => (
                    <li key={loc}>
                      <button
                        type="button"
                        onKeyDown={onLanguageKeyDown}
                        onBlur={onLanguageBlur}
                        onClick={() => {
                          setLangMenuOpen(false);
                          switchLocale(loc);
                        }}
                        className={`${headerActionClass} w-full justify-start aria-[current=true]:font-semibold`}
                        aria-current={loc === currentLocale ? "true" : undefined}
                      >
                        <LanguageFlag locale={loc} />
                        <span lang={loc}>{LOCALE_LABELS[loc]}</span>
                        {loc === currentLocale ? <span aria-hidden="true">✓</span> : null}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {navigation.length ? (
              <button
                type="button"
                ref={mobileTrigger}
                aria-label={labels.menu}
                aria-controls={mobileId}
                aria-expanded={mobileOpen}
                onClick={() => {
                  setMobileOpen(!mobileOpen);
                  setLangMenuOpen(false);
                  setOpenMenuId(null);
                }}
                className={`${headerActionClass} lg:hidden`}
              >
                {mobileOpen ? (
                  <X aria-hidden="true" className="size-5" />
                ) : (
                  <Menu aria-hidden="true" className="size-5" />
                )}
              </button>
            ) : null}
          </div>
        </div>
      </header>

      {navigation.length ? (
        <>
          <div
            className={`fixed inset-0 z-[1100] bg-black/60 transition-opacity duration-300 lg:hidden ${
              mobileOpen ? "opacity-100" : "pointer-events-none opacity-0"
            }`}
            onClick={closeAllMenus}
            aria-hidden="true"
          />
          <aside
            ref={mobileDrawerRef}
            id={mobileId}
            role="dialog"
            aria-modal="true"
            aria-label={labels.navigation}
            aria-hidden={!mobileOpen}
            inert={!mobileOpen}
            className={`fixed inset-y-0 start-0 z-[1200] flex h-dvh max-h-dvh w-[min(16rem,85vw)] flex-col overflow-hidden border-e border-current/15 bg-[var(--assoc-primary-light)] text-[var(--assoc-primary-foreground)] shadow-2xl transition-transform duration-300 ease-in-out lg:hidden ${
              mobileOpen ? "translate-x-0" : "-translate-x-full"
            }`}
          >
            <div className="flex items-center justify-between border-b border-current/15 px-4 py-4">
              <Link
                to="/"
                onClick={closeAllMenus}
                aria-label={association.name}
                className="flex min-w-0 items-center gap-2"
              >
                {association.branding.headerLogoUrl ? (
                  <img
                    src={association.branding.headerLogoUrl}
                    alt={association.shortName}
                    className={`${
                      association.branding.headerLogoRounded
                        ? "h-10 w-10 rounded-full object-contain"
                        : "h-8 w-auto max-w-[120px] object-contain"
                    } ${association.branding.invertHeaderLogo ? "brightness-0 invert" : ""}`}
                  />
                ) : (
                  <span
                    className="truncate text-xl font-bold tracking-[0.12em]"
                    style={{
                      fontFamily:
                        association.typography.headerLogoFont ?? association.typography.headingFont,
                    }}
                  >
                    {association.branding.headerLogoText ?? association.shortName}
                  </span>
                )}
              </Link>
              <button
                ref={mobileCloseButton}
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  mobileTrigger.current?.focus();
                }}
                aria-label={labels.close}
                className="inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-md text-inherit hover:bg-current/15 focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
              >
                <X aria-hidden="true" className="size-5" />
              </button>
            </div>

            <div className="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain px-2 py-3">
              <ul className="space-y-1">
                {navigation.map((node) => (
                  <TopLevelNavigationItem
                    key={node.item.id}
                    node={node}
                    locale={currentLocale}
                    currentHref={currentHref}
                    open={openMenuId === node.item.id}
                    alignEnd={false}
                    mobile
                    onHoverOpen={() => undefined}
                    onHoverClose={() => undefined}
                    onToggle={() => {
                      setOpenMenuId((previous) =>
                        previous === node.item.id ? null : node.item.id,
                      );
                    }}
                    onClose={() => setOpenMenuId(null)}
                    onNavigate={closeAllMenus}
                  />
                ))}
              </ul>
            </div>

            {availableLocales.length > 1 ? (
              <div className="border-t border-current/15 px-4 py-4">
                <p className="text-[10px] font-semibold tracking-[0.18em] uppercase opacity-70">
                  {m.language_label()}
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {availableLocales.map((loc) => (
                    <button
                      key={loc}
                      type="button"
                      onClick={() => {
                        switchLocale(loc);
                        closeAllMenus();
                      }}
                      aria-current={loc === currentLocale ? "true" : undefined}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm transition-colors hover:bg-current/10 aria-[current=true]:bg-current/15 aria-[current=true]:font-semibold"
                    >
                      <LanguageFlag locale={loc} />
                      <span lang={loc}>{LOCALE_LABELS[loc]}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </aside>
        </>
      ) : null}
    </>
  );
}

export function SiteFooter({
  association,
  partnerBadgeHref,
  year: initialYear,
}: {
  association: AssociationConfig;
  partnerBadgeHref?: string | null;
  year?: number;
}) {
  const isLight = association.palette.isLightCanvas;
  const [year, setYear] = useState<number | null>(initialYear ?? null);
  useEffect(() => {
    setYear(new Date().getFullYear());
  }, []);
  const resolvedPartnerBadgeHref =
    partnerBadgeHref ?? association.branding.partnerBadge?.href ?? "/news";

  return (
    <footer className={`mt-auto w-full px-5 pb-4 pt-6 ${isLight ? "text-zinc-900" : "text-white"}`}>
      <div className="w-full">
        <hr className={isLight ? "border-black/15" : "border-white/25"} />

        {/* Social media icon row */}
        {association.socialLinks.length > 0 ? (
          <section
            aria-label="Social links"
            className="my-6 flex flex-wrap items-center justify-center gap-2"
          >
            {association.socialLinks.map((item) => (
              <a
                key={`${item.platform}-${item.url}`}
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={item.platform}
                className={`inline-flex h-10 w-10 items-center justify-center rounded-[4px] border transition-colors ${
                  isLight
                    ? "border-black/35 text-zinc-900 hover:bg-black/10"
                    : "border-white/60 text-white hover:bg-white hover:text-black"
                }`}
              >
                <SocialPlatformIcon platform={item.platform} />
              </a>
            ))}
          </section>
        ) : null}

        {/* Legacy 3-column (col-md-4) branded footer row: logo left, contact centered, optional partner right */}
        <div className="grid grid-cols-1 items-center gap-6 py-4 text-center md:grid-cols-3 md:text-left">
          <div className="flex justify-center">
            {association.branding.footerLogoUrl ? (
              <img
                src={association.branding.footerLogoUrl}
                alt={`${association.fullName} logo`}
                className={`max-h-[120px] w-auto object-contain md:max-h-[200px] ${
                  association.branding.invertFooterLogo ? "brightness-0 invert" : ""
                } ${isLight ? "drop-shadow-[0_4px_12px_rgba(0,0,0,0.22)]" : ""}`}
              />
            ) : (
              <span className="text-2xl font-bold tracking-wider">{association.shortName}</span>
            )}
          </div>

          <div className="mx-auto max-w-[22rem] space-y-5 text-base leading-relaxed md:mx-0 md:max-w-none">
            <p>{m.footer_board_contact({ association: association.fullName })}</p>
            <p>
              {m.footer_email_heading()}:
              <br />
              <a href={`mailto:${association.email}`} className="hover:underline">
                {association.email}
              </a>
              {association.address.officeHours ? (
                <>
                  <br />
                  {association.address.officeHours}
                </>
              ) : null}
            </p>
            <p>
              {m.footer_address_heading()}:
              <br />
              {association.address.line1}
              {association.address.line2 ? (
                <>
                  <br />
                  {association.address.line2}
                </>
              ) : null}
              <br />
              {association.address.postalCode}
            </p>
          </div>

          {association.branding.partnerBadge ? (
            <div className="flex justify-center">
              {resolvedPartnerBadgeHref.startsWith("/") &&
              !resolvedPartnerBadgeHref.startsWith("//") ? (
                <Link
                  to={resolvedPartnerBadgeHref as string}
                  className="inline-block transition-transform hover:scale-[1.03] hover:opacity-85"
                  aria-label={association.branding.partnerBadge.label}
                >
                  <img
                    src={association.branding.partnerBadge.imageUrl}
                    alt={association.branding.partnerBadge.label}
                    className="max-h-[160px] w-auto object-contain md:max-h-[200px]"
                  />
                </Link>
              ) : (
                <a
                  href={resolvedPartnerBadgeHref}
                  target={resolvedPartnerBadgeHref.startsWith("http") ? "_blank" : undefined}
                  rel={
                    resolvedPartnerBadgeHref.startsWith("http") ? "noopener noreferrer" : undefined
                  }
                  className="inline-block transition-transform hover:scale-[1.03] hover:opacity-85"
                  aria-label={association.branding.partnerBadge.label}
                >
                  <img
                    src={association.branding.partnerBadge.imageUrl}
                    alt={association.branding.partnerBadge.label}
                    className="max-h-[160px] w-auto object-contain md:max-h-[200px]"
                  />
                </a>
              )}
            </div>
          ) : (
            <div className="hidden md:block" aria-hidden="true" />
          )}
        </div>

        {association.branding.showDateCredit ? (
          <p className="mb-2 mt-4 text-center text-sm">
            {m.footer_date_credit_prefix()}{" "}
            <a
              href="https://datateknologerna.org/"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:underline"
            >
              DaTe
            </a>
            {association.branding.creditBadgeUrl ? (
              <>
                <br />
                <a
                  href="https://datateknologerna.org/"
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Datateknologerna vid Åbo Akademi rf"
                  className="mt-1 inline-block transition-opacity hover:opacity-80"
                >
                  <img
                    src={association.branding.creditBadgeUrl}
                    alt=""
                    className={`mx-auto max-h-[40px] w-auto ${isLight ? "brightness-0" : ""}`}
                  />
                </a>
              </>
            ) : null}
          </p>
        ) : null}

        <div className="p-3 text-center text-sm">&copy; {year ?? ""}</div>
      </div>
    </footer>
  );
}

export function CookieBanner({ association }: { association: AssociationConfig }) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      const accepted = window.localStorage.getItem(`cookie-consent:${association.id}`);
      if (!accepted) {
        setVisible(true);
      }
    } catch {
      // Ignore storage access restrictions in private contexts.
    }
  }, [association.id]);

  if (!visible) return null;

  function accept() {
    try {
      window.localStorage.setItem(`cookie-consent:${association.id}`, "1");
    } catch {
      // Ignore storage write errors.
    }
    setVisible(false);
  }

  return (
    <aside
      aria-label="Cookie notice"
      className="fixed inset-x-0 bottom-0 z-[1000] border-t border-[#dee2e6] bg-[#f8f9fa] px-4 py-4 text-sm text-[#212529] shadow-[0_-2px_10px_rgba(0,0,0,0.1)]"
    >
      <div className="mx-auto flex max-w-[1200px] flex-col items-center justify-between gap-3 text-center sm:flex-row sm:text-left">
        <p className="flex-1 text-sm leading-relaxed text-[#212529]">
          {m.cookie_banner_text({ association: association.shortName })}
        </p>
        <button
          type="button"
          onClick={accept}
          className="shrink-0 cursor-pointer rounded bg-[var(--assoc-button-bg)] px-4 py-2 text-sm font-medium text-[var(--assoc-button-fg)] transition-opacity hover:opacity-90"
        >
          OK
        </button>
      </div>
    </aside>
  );
}
