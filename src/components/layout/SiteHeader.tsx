import type { AssociationConfig } from "@associations/schema";
import { resolveHeaderVisibility } from "@associations/visibility";
import { Link, useLocation, useRouter, useRouterState } from "@tanstack/react-router";
import { LogIn, LogOut, Menu, Pencil, Shield, User as UserIcon, X } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { clearAdminAccessCache } from "@/features/admin/access-cache";
import { resolvePublicPageAdminTarget } from "@/features/admin/public-admin-link";
import { buildNavigationTree, type NavItemLike } from "@/features/pages/public-navigation";
import { m } from "@/paraglide/messages";
import type { SessionActorSummary } from "@/platform/auth/session";
import { getActiveLocale, getAvailableLocales } from "@/platform/i18n";
import type { PermissionKey } from "@/platform/permissions";
import { LocaleSwitcher } from "./LocaleSwitcher";
import { MobileDrawer } from "./MobileDrawer";
import { TopLevelNavigationItem } from "./NavigationMenu";
import {
  headerActionClass,
  navigationLabels,
  performHeaderSignOut,
  resolveHeaderControlVisibility,
} from "./site-chrome-helpers";

export function SiteHeader({
  association,
  languageFeaturesEnabled,
  currentUser,
  adminPermissions = [],
  navItems = [],
}: {
  association: AssociationConfig;
  languageFeaturesEnabled: boolean;
  currentUser: SessionActorSummary | null;
  adminPermissions?: readonly PermissionKey[];
  navItems?: NavItemLike[];
}) {
  const availableLocales = getAvailableLocales(association, languageFeaturesEnabled);
  const currentLocale = getActiveLocale();
  const router = useRouter();
  const currentHref = useLocation({ select: (location) => location.href });
  const currentPathname = useLocation({ select: (location) => location.pathname });
  const routeMatches = useRouterState({ select: (state) => state.matches });
  const headerVisibility = resolveHeaderVisibility(association);
  const pageAdminTarget = useMemo(
    () =>
      headerVisibility.showPageAdminEdit && currentUser?.isStaff
        ? resolvePublicPageAdminTarget({
            matches: routeMatches,
            pathname: currentPathname,
            permissions: adminPermissions,
            association,
            locale: currentLocale,
          })
        : null,
    [
      headerVisibility.showPageAdminEdit,
      currentUser?.isStaff,
      routeMatches,
      currentPathname,
      adminPermissions,
      association,
      currentLocale,
    ],
  );
  const navigation = buildNavigationTree(navItems);
  const controls = resolveHeaderControlVisibility({
    association,
    currentUser,
    hasPageAdminTarget: Boolean(pageAdminTarget),
    availableLocalesCount: availableLocales.length,
    hasNavigation: navigation.length > 0,
  });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const mobileId = useId();
  const headerRef = useRef<HTMLElement>(null);
  const mobileDrawerRef = useRef<HTMLElement>(null);
  const mobileTrigger = useRef<HTMLButtonElement>(null);
  const mobileCloseButton = useRef<HTMLButtonElement>(null);
  const menuCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const labels = navigationLabels[currentLocale];

  const clearMenuCloseTimer = useCallback(() => {
    if (menuCloseTimer.current !== null) {
      clearTimeout(menuCloseTimer.current);
      menuCloseTimer.current = null;
    }
  }, []);

  function openDesktopMenu(id: string) {
    clearMenuCloseTimer();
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
    setOpenMenuId(null);
    setLangMenuOpen(false);
    setMobileOpen(false);
  }

  useEffect(() => {
    void currentHref;
    clearMenuCloseTimer();
    setOpenMenuId(null);
    setLangMenuOpen(false);
    setMobileOpen(false);
  }, [currentHref, clearMenuCloseTimer]);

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
        setOpenMenuId(null);
        setLangMenuOpen(false);
      }
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      clearMenuCloseTimer();
    };
  }, [clearMenuCloseTimer]);

  async function handleSignOut() {
    clearAdminAccessCache();
    let usedFallback = false;
    try {
      const result = await performHeaderSignOut({
        loadAuthClient: async () => (await import("@/platform/auth/client")).authClient,
      });
      usedFallback = result.usedFallback;
    } catch {
      // Fall through so menus close and router/page state refreshes.
    } finally {
      closeAllMenus();
      if (usedFallback && typeof window !== "undefined") {
        window.location.reload();
      } else {
        await router.invalidate();
      }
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

          {controls.hasRightControls ? (
            <div
              className={`order-2 flex shrink-0 items-center gap-0.5 sm:gap-1 lg:order-none ${
                controls.hasDesktopRightControls ? "" : "lg:hidden"
              }`}
            >
              {controls.hasVisibleActions ? (
                <div
                  className={
                    navigation.length > 0
                      ? "hidden items-center gap-0.5 sm:gap-1 lg:flex"
                      : "flex items-center gap-0.5 sm:gap-1"
                  }
                >
                  {currentUser ? (
                    <>
                      {controls.showProfile ? (
                        <Link
                          to="/members/profile"
                          title={currentUser.name}
                          className={headerActionClass}
                        >
                          <UserIcon aria-hidden="true" className="size-4" />
                          <span className="sr-only xl:not-sr-only xl:max-w-24 xl:truncate">
                            {currentUser.name}
                          </span>
                        </Link>
                      ) : null}
                      {controls.showPageAdminEdit && pageAdminTarget ? (
                        <Link
                          to={pageAdminTarget.to}
                          title={pageAdminTarget.title}
                          aria-label={pageAdminTarget.label}
                          data-testid="navbar-page-admin-link"
                          className="inline-flex min-h-9 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-current/25 bg-current/10 px-2 text-xs font-medium text-inherit transition-colors hover:bg-current/20 focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
                        >
                          <Pencil aria-hidden="true" className="size-3.5 shrink-0" />
                          <span className="hidden xl:inline xl:max-w-36 xl:truncate">
                            {pageAdminTarget.label}
                          </span>
                        </Link>
                      ) : null}
                      {controls.showAdmin ? (
                        <Link to="/admin" title={m.nav_admin()} className={headerActionClass}>
                          <Shield aria-hidden="true" className="size-4" />
                          <span className="sr-only 2xl:not-sr-only">{m.nav_admin()}</span>
                        </Link>
                      ) : null}
                      {controls.showLogout ? (
                        <button
                          type="button"
                          onClick={handleSignOut}
                          title={m.nav_logout()}
                          className={headerActionClass}
                        >
                          <LogOut aria-hidden="true" className="size-4" />
                          <span className="sr-only 2xl:not-sr-only">{m.nav_logout()}</span>
                        </button>
                      ) : null}
                    </>
                  ) : controls.showLogin ? (
                    <Link
                      to="/login"
                      search={{
                        redirect: currentHref.startsWith("/login") ? "/" : currentHref || "/",
                      }}
                      className={headerActionClass}
                    >
                      <LogIn aria-hidden="true" className="size-4" />
                      <span className="whitespace-nowrap">{m.nav_login()}</span>
                    </Link>
                  ) : null}
                </div>
              ) : null}

              {controls.showLocaleSwitcher ? (
                <LocaleSwitcher
                  availableLocales={availableLocales}
                  currentLocale={currentLocale}
                  open={langMenuOpen}
                  hideOnMobile={navigation.length > 0}
                  onOpenChange={setLangMenuOpen}
                  onBeforeOpen={() => {
                    clearMenuCloseTimer();
                    setOpenMenuId(null);
                  }}
                />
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
          ) : null}
        </div>
      </header>

      {navigation.length ? (
        <MobileDrawer
          association={association}
          mobileId={mobileId}
          mobileOpen={mobileOpen}
          drawerRef={mobileDrawerRef}
          closeButtonRef={mobileCloseButton}
          navigation={navigation}
          currentUser={currentUser}
          pageAdminTarget={pageAdminTarget}
          controls={controls}
          currentLocale={currentLocale}
          availableLocales={availableLocales}
          currentHref={currentHref}
          openMenuId={openMenuId}
          onToggleMenu={(id) => setOpenMenuId((previous) => (previous === id ? null : id))}
          onCloseMenu={() => setOpenMenuId(null)}
          onCloseDrawer={() => {
            setMobileOpen(false);
            mobileTrigger.current?.focus();
          }}
          onCloseAll={closeAllMenus}
          onSignOut={handleSignOut}
        />
      ) : null}
    </>
  );
}
