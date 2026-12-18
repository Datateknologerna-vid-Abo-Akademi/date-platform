import type { SupportedLocale } from "@associations/schema";
import {
  createFileRoute,
  getRouteApi,
  Link,
  Outlet,
  redirect,
  useRouterState,
} from "@tanstack/react-router";
import { BookOpen, ChevronRight, ExternalLink, LogOut, Menu, Moon, Sun, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { clearAdminAccessCache, resolveAdminAccess } from "@/features/admin/access-cache";
import { getAdminCopy, getAdminPageGuide } from "@/features/admin/copy";
import { buildAdminNavGroups } from "@/features/admin/nav";
import { authClient } from "@/platform/auth/client";
import { getAdminAccessFn } from "@/platform/auth/server-fns";
import { ADMIN_LOCALES, getAdminLocale, LOCALE_LABELS, switchAdminLocale } from "@/platform/i18n";

export function safeDecodeUriComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export const Route = createFileRoute("/admin")({
  beforeLoad: async ({ location }) => {
    const access = await resolveAdminAccess(location.pathname, () =>
      getAdminAccessFn({ data: { pathname: location.pathname } }),
    );
    if (access.status === "unauthenticated") {
      throw redirect({
        to: "/login",
        search: { redirect: `${location.pathname}${location.searchStr ?? ""}` },
      });
    }
    if (access.status === "forbidden") {
      throw redirect({ to: "/" });
    }
    if (access.status === "mfa_required") {
      throw redirect({ to: "/members/security" });
    }
    if (access.status === "feature_disabled") {
      throw redirect({ to: "/admin/feature-disabled" });
    }
    return { adminAccess: access };
  },
  loader: async ({ context }) => context.adminAccess,
  component: AdminLayout,
});

const rootRouteApi = getRouteApi("__root__");
const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;
const NON_LINKABLE_CRUMB_PATHS = new Set(["/admin/settings", "/admin/settings/agent-access"]);
const ADMIN_THEME_COOKIE = "ADMIN_THEME";

function writeAdminThemeCookie(theme: "light" | "dark"): void {
  if (typeof document === "undefined") return;
  const securePart =
    typeof window !== "undefined" && window.location?.protocol === "https:" ? "; Secure" : "";
  // biome-ignore lint/suspicious/noDocumentCookie: cookie lets SSR render the chosen admin theme on first paint without a light-mode flash
  document.cookie = `${ADMIN_THEME_COOKIE}=${theme}; Path=/; Max-Age=34560000; SameSite=Lax${securePart}`;
}

function AdminLayout() {
  const access = Route.useLoaderData();
  const { association, languageFeaturesEnabled } = rootRouteApi.useLoaderData();
  const locale = getAdminLocale(association, languageFeaturesEnabled);
  const copy = getAdminCopy(locale);
  const pathname = useRouterState({
    select: (s) => s.resolvedLocation?.pathname ?? s.location.pathname,
  });
  const activePathname = useRouterState({
    select: (s) => s.location.pathname,
  });
  const pageGuide = getAdminPageGuide(pathname, locale);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">(() => access.initialTheme ?? "light");
  const guideTriggerRef = useRef<HTMLButtonElement>(null);
  const guideCloseRef = useRef<HTMLButtonElement>(null);

  useIsomorphicLayoutEffect(() => {
    const stored = window.localStorage.getItem("admin-theme");
    const preferred: "light" | "dark" =
      access.initialTheme ??
      (stored === "dark" || stored === "light"
        ? stored
        : window.matchMedia("(prefers-color-scheme: dark)").matches
          ? "dark"
          : "light");
    setTheme(preferred);
    document.documentElement.dataset.adminTheme = preferred;
    if (access.initialTheme !== preferred) {
      writeAdminThemeCookie(preferred);
    }
    if (stored !== preferred) {
      window.localStorage.setItem("admin-theme", preferred);
    }
  }, [access.initialTheme]);

  useEffect(() => {
    document.documentElement.dataset.adminTheme = theme;
    return () => {
      delete document.documentElement.dataset.adminTheme;
    };
  }, [theme]);

  useEffect(() => {
    if (!mobileOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setMobileOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [mobileOpen]);

  useEffect(() => {
    if (!guideOpen) return;
    guideCloseRef.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setGuideOpen(false);
        guideTriggerRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [guideOpen]);

  const groups = buildAdminNavGroups(access.permissions, association);
  const segments = pathname.split("/").filter(Boolean);
  const crumbs = segments.map((segment, index) => {
    const href = `/${segments.slice(0, index + 1).join("/")}`;
    const knownLabel = copy.segments[segment];
    const label =
      index === 0
        ? copy.shell.controlPanel
        : knownLabel
          ? knownLabel
          : segments[index - 1] === "events"
            ? copy.shell.editEvent
            : (copy.segments.details ?? safeDecodeUriComponent(segment));
    return {
      label,
      href,
      linkable: !NON_LINKABLE_CRUMB_PATHS.has(href) && index < segments.length - 1,
    };
  });
  const initials = (access.summary?.name ?? "A")
    .split(" ")
    .map((part) => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    window.localStorage.setItem("admin-theme", next);
    writeAdminThemeCookie(next);
  }

  return (
    <div
      className="admin-shell min-h-screen"
      data-theme={theme}
      data-sidebar-surface={
        theme === "light" && !association.palette.isDarkSurface ? "light" : "dark"
      }
    >
      <div
        className={`fixed inset-0 z-40 bg-black/40 backdrop-blur-sm lg:hidden ${mobileOpen ? "block" : "hidden"}`}
        onClick={() => setMobileOpen(false)}
        aria-hidden="true"
      />
      <aside
        className={`admin-sidebar fixed inset-y-0 left-0 z-50 flex w-[264px] flex-col transition-transform duration-200 lg:translate-x-0 ${
          mobileOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex items-center justify-between px-5 py-5">
          <Link
            to="/admin"
            className="flex items-center gap-3"
            onClick={() => setMobileOpen(false)}
          >
            <span className="admin-brand-mark">
              {(association.shortName[0] ?? "A").toUpperCase()}
            </span>
            <span>
              <span className="admin-sidebar-kicker block text-[11px] font-semibold tracking-[0.22em] uppercase">
                {association.shortName}
              </span>
              <span className="admin-sidebar-title block text-sm font-semibold tracking-tight">
                {copy.shell.controlPanel}
              </span>
            </span>
          </Link>
          <button
            type="button"
            className="admin-sidebar-close lg:hidden"
            onClick={() => setMobileOpen(false)}
            aria-label={copy.shell.closeMenu}
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 pb-4">
          {groups.map((group) =>
            group.items.some((item) => item.visible) ? (
              <div key={group.label} className="mt-5 first:mt-2">
                <p className="admin-sidebar-group-label px-3 pb-1.5 text-[10px] font-semibold tracking-[0.18em] uppercase">
                  {copy.groups[group.label] ?? group.label}
                </p>
                <div className="space-y-0.5">
                  {group.items
                    .filter((item) => item.visible)
                    .map((item) => {
                      const prefixes = item.matchPrefixes ?? [item.to];
                      const active = item.exact
                        ? activePathname === item.to
                        : prefixes.some(
                            (prefix) =>
                              activePathname === prefix || activePathname.startsWith(`${prefix}/`),
                          );
                      const Icon = item.icon;
                      return (
                        <Link
                          key={item.label}
                          to={item.to}
                          onClick={() => setMobileOpen(false)}
                          className={`admin-nav-link ${active ? "is-active" : ""}`}
                        >
                          <Icon className="h-[17px] w-[17px] shrink-0" aria-hidden="true" />
                          <span>{copy.nav[item.label] ?? item.label}</span>
                          {active ? <ChevronRight className="ml-auto h-3.5 w-3.5" /> : null}
                        </Link>
                      );
                    })}
                </div>
              </div>
            ) : null,
          )}
        </nav>

        <div className="admin-sidebar-footer p-3">
          <div className="admin-sidebar-user flex items-center gap-2.5 rounded-xl px-3 py-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--assoc-admin-accent)] text-[11px] font-bold text-[var(--assoc-admin-accent-fg)]">
              {initials}
            </span>
            <div className="min-w-0 flex-1">
              <p className="admin-sidebar-user-name truncate text-xs font-semibold">
                {access.summary?.name ?? copy.shell.staff}
              </p>
              <p className="admin-sidebar-user-email truncate text-[11px]">
                {access.summary?.email}
              </p>
            </div>
          </div>
          <div className="mt-2 flex items-center gap-1">
            <Link
              to="/"
              className="admin-sidebar-action flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-[11px] font-medium"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              {copy.shell.viewSite}
            </Link>
            <button
              type="button"
              className="admin-sidebar-action flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-[11px] font-medium"
              onClick={async () => {
                clearAdminAccessCache();
                await authClient.signOut();
                window.location.assign("/");
              }}
            >
              <LogOut className="h-3.5 w-3.5" />
              {copy.shell.signOut}
            </button>
          </div>
        </div>
      </aside>

      <div className="lg:pl-[264px]">
        <header className="admin-topbar sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-[var(--border)] bg-[color:rgba(255,255,255,0.86)] px-3 backdrop-blur-md sm:gap-3 sm:px-6">
          <button
            type="button"
            className="shrink-0 rounded-lg p-2 text-stone-600 hover:bg-stone-100 lg:hidden"
            onClick={() => setMobileOpen(true)}
            aria-label={copy.shell.openMenu}
          >
            <Menu className="h-5 w-5" />
          </button>
          <nav
            aria-label={copy.shell.breadcrumb}
            className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden text-sm"
          >
            <Link
              to="/admin"
              className={`min-w-0 truncate font-medium text-stone-500 hover:text-stone-900 ${
                crumbs.length > 1 ? "hidden sm:inline sm:shrink-0" : ""
              }`}
            >
              {copy.shell.controlPanel}
            </Link>
            {crumbs.slice(1).map((crumb, idx, list) => (
              <span key={crumb.href} className="flex min-w-0 items-center gap-1.5">
                <ChevronRight
                  className={`h-3.5 w-3.5 shrink-0 text-stone-300 ${
                    idx === 0 ? "hidden sm:inline" : ""
                  }`}
                />
                {crumb.linkable ? (
                  <Link
                    to={crumb.href}
                    className="truncate font-medium text-stone-600 hover:text-stone-900 hover:underline"
                  >
                    {crumb.label}
                  </Link>
                ) : (
                  <span
                    aria-current={idx === list.length - 1 ? "page" : undefined}
                    className="truncate font-medium text-stone-900"
                  >
                    {crumb.label}
                  </span>
                )}
              </span>
            ))}
          </nav>
          <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
            <select
              aria-label={copy.shell.language}
              value={locale}
              onChange={(event) => switchAdminLocale(event.target.value as SupportedLocale)}
              className="h-8 rounded-lg border border-stone-200 bg-white px-2 text-xs font-medium text-stone-600"
            >
              {ADMIN_LOCALES.map((available) => (
                <option key={available} value={available}>
                  {LOCALE_LABELS[available]}
                </option>
              ))}
            </select>
            <button
              ref={guideTriggerRef}
              type="button"
              onClick={() => setGuideOpen(true)}
              aria-label={copy.shell.guide}
              title={copy.shell.guide}
              className="rounded-lg p-2 text-stone-500 hover:bg-stone-100 hover:text-stone-900"
            >
              <BookOpen className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              className="rounded-lg p-2 text-stone-500 hover:bg-stone-100 hover:text-stone-900"
              aria-label={theme === "dark" ? copy.shell.switchToLight : copy.shell.switchToDark}
              title={theme === "dark" ? copy.shell.switchToLight : copy.shell.switchToDark}
            >
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <span className="hidden rounded-full border border-stone-200 bg-white px-2.5 py-1 text-[10px] font-semibold tracking-[0.12em] text-stone-500 uppercase sm:inline">
              {copy.shell.staff}
            </span>
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--foreground)] text-[10px] font-bold text-[var(--background)]">
              {initials}
            </span>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1320px] px-4 py-7 sm:px-6 lg:px-10 lg:py-9">
          <Outlet />
        </main>
      </div>
      {guideOpen ? (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4">
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            onClick={() => {
              setGuideOpen(false);
              guideTriggerRef.current?.focus();
            }}
            className="fixed inset-0 cursor-default bg-transparent"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-guide-title"
            className="admin-section relative z-10 max-h-[85vh] w-full max-w-lg overflow-y-auto p-5"
          >
            <div className="flex items-start justify-between gap-3">
              <h2 id="admin-guide-title" className="text-lg font-semibold text-stone-900">
                {copy.guide.title}
              </h2>
              <button
                ref={guideCloseRef}
                type="button"
                onClick={() => {
                  setGuideOpen(false);
                  guideTriggerRef.current?.focus();
                }}
                aria-label={copy.shell.closeGuide}
                className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100 hover:text-stone-900"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <ul className="mt-4 space-y-2.5 text-sm text-stone-700">
              {copy.guide.sections.map((section) => (
                <li key={section} className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-stone-400" />
                  <span>{section}</span>
                </li>
              ))}
            </ul>
            {pageGuide ? (
              <div className="mt-4 border-t border-[var(--border)] pt-4">
                <p className="text-xs font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  {copy.guide.onThisPage}: {pageGuide.label}
                </p>
                <ul className="mt-2 space-y-2 text-sm text-stone-700">
                  {pageGuide.sections.map((section) => (
                    <li key={section} className="flex items-start gap-2">
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-stone-400" />
                      <span>{section}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
