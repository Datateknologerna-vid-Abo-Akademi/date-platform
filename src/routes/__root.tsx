import type { AssociationConfig } from "@associations/schema";
import {
  createRootRoute,
  HeadContent,
  Link,
  notFound,
  Outlet,
  Scripts,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import * as React from "react";
import { LineAwesomeSprite } from "@/components/icons/line-awesome";
import { CookieBanner } from "@/components/layout/CookieBanner";
import { DevAssociationSwitcher } from "@/components/layout/DevAssociationSwitcher";
import { SiteFooter } from "@/components/layout/SiteFooter";
import { SiteHeader } from "@/components/layout/SiteHeader";
import { buildAssociationCssVarStyle } from "@/components/layout/site-chrome-helpers";
import { getPublicSiteContextFn } from "@/features/events/server-fns";
import { m } from "@/paraglide/messages";
import { isPublicFeaturePathEnabled, resolveRootRedirectPath } from "@/platform/features";
import { getActiveLocale, getAdminLocale, setActiveLocaleSurface } from "@/platform/i18n";
import { helsinkiParts } from "@/platform/i18n/helsinki-time";
import appCss from "@/styles/app.css?url";

function isAdminPathname(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/");
}

// Browser-only flag tracking whether the currently rendered root match was loaded
// for `/admin/*` (which skips public navItems/Albins Angels for PERF-01). Never
// mutated on the server; used by `shouldReload` when navigating from `/admin` to public.
let clientRootLoadedForAdmin = false;

export function isAprilFoolsDate(now = new Date()): boolean {
  const parts = helsinkiParts(now);
  return parts.month === 4 && parts.day === 1;
}

/**
 * Matches legacy `date/views.py`: on April 1 in Europe/Helsinki, triggers the
 * KK retro homepage takeover with a 1-in-20 (5%) probability so the real
 * homepage remains reachable 95% of the time while `/april` stays a 100% preview.
 */
export function shouldTriggerAprilFoolsHomepage(
  now = new Date(),
  rollByte?: () => number,
): boolean {
  if (!isAprilFoolsDate(now)) return false;
  const byte = rollByte ? rollByte() : (crypto.getRandomValues(new Uint8Array(1))[0] ?? 1);
  return byte % 20 === 0;
}

export const Route = createRootRoute({
  validateSearch: (
    search: Record<string, unknown>,
  ): { assoc?: string; april?: string; theme?: string } => {
    const out: { assoc?: string; april?: string; theme?: string } = {};
    if (typeof search.assoc === "string") out.assoc = search.assoc;
    if (
      search.april === "1" ||
      search.april === 1 ||
      search.april === true ||
      search.april === "true"
    ) {
      out.april = "1";
    }
    if (typeof search.theme === "string") out.theme = search.theme;
    return out;
  },
  loaderDeps: ({ search }) => ({ assoc: search.assoc }),
  shouldReload: ({ location }) => {
    if (typeof window === "undefined") return undefined;
    if (clientRootLoadedForAdmin && !isAdminPathname(location.pathname)) {
      return true;
    }
    return undefined;
  },
  loader: async ({ deps, location }) => {
    const context = await getPublicSiteContextFn({
      data: { previewAssoc: deps.assoc, pathname: location.pathname },
    });
    if (context.publicFeatureDisabled) throw notFound();
    const now = new Date();
    return {
      ...context,
      loadedForAdmin: isAdminPathname(location.pathname),
      isAprilFools: context.association.features.aprilFools && shouldTriggerAprilFoolsHomepage(now),
      footerYear: helsinkiParts(now).year,
    };
  },
  notFoundComponent: NotFoundPage,
  errorComponent: RouteErrorPage,
  head: ({ loaderData }) => {
    const association = loaderData?.association;
    const links: Array<{
      rel: string;
      href: string;
      crossOrigin?: "anonymous";
      integrity?: string;
    }> = [
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      { rel: "stylesheet", href: appCss },
    ];
    if (association?.typography.googleFontsUrl) {
      links.push({ rel: "stylesheet", href: association.typography.googleFontsUrl });
    }
    if (association?.branding.faviconUrl) {
      links.push({ rel: "icon", href: association.branding.faviconUrl });
    }
    return {
      meta: [
        { charSet: "utf-8" },
        ...(association
          ? [
              { property: "og:title", content: association.name },
              { property: "og:site_name", content: association.name },
            ]
          : []),
        { name: "viewport", content: "width=device-width, initial-scale=1" },
        {
          title: association?.name ?? "DaTe Platform",
        },
      ],
      links,
    };
  },
  component: RootDocument,
});

function useResolvedHomePath(): string {
  const association = useRouterState({
    select: (state) =>
      (state.matches[0]?.loaderData as { association?: AssociationConfig } | undefined)
        ?.association,
  });
  return association ? (resolveRootRedirectPath(association) ?? "/") : "/";
}

function NotFoundPage() {
  const homePath = useResolvedHomePath();
  return (
    <div className="mx-auto max-w-xl px-4 py-20 text-center">
      <p className="text-sm font-semibold tracking-[0.18em] text-[var(--assoc-canvas-muted,var(--muted-foreground))] uppercase">
        404
      </p>
      <h1 className="mt-2 text-2xl font-bold tracking-tight">{m.not_found_title()}</h1>
      <p className="mt-2 text-sm text-[var(--assoc-canvas-muted,var(--muted-foreground))]">
        {m.not_found_description()}
      </p>
      <Link
        to={homePath as string}
        className="mt-6 inline-flex items-center justify-center rounded-md border border-[var(--border)] bg-[var(--card)] px-4 py-2 text-sm font-semibold text-[var(--card-foreground)] hover:opacity-90"
      >
        {m.root_back_home()}
      </Link>
    </div>
  );
}

function RouteErrorPage({ reset }: { error: unknown; reset: () => void }) {
  const router = useRouter();
  const homePath = useResolvedHomePath();

  return (
    <div className="mx-auto max-w-xl px-4 py-20 text-center">
      <h1 className="text-2xl font-bold tracking-tight">{m.root_error_title()}</h1>
      <p className="mt-2 text-sm text-[var(--assoc-canvas-muted,var(--muted-foreground))]">
        {m.root_error_description()}
      </p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          onClick={() => {
            reset();
            void router.invalidate();
          }}
          className="cursor-pointer rounded-md bg-[var(--assoc-button-bg)] px-4 py-2 text-sm font-semibold text-[var(--assoc-button-fg)] hover:opacity-90"
        >
          {m.root_error_retry()}
        </button>
        <Link
          to={homePath as string}
          className="inline-flex items-center justify-center rounded-md border border-[var(--border)] bg-[var(--card)] px-4 py-2 text-sm font-semibold text-[var(--card-foreground)] hover:opacity-90"
        >
          {m.root_back_home()}
        </Link>
      </div>
    </div>
  );
}

function RootDocument() {
  const {
    association,
    languageFeaturesEnabled,
    currentUser,
    adminPermissions,
    navItems,
    albinsAngelsHref,
    loadedForAdmin,
    isAprilFools,
    footerYear,
  } = Route.useLoaderData();
  React.useEffect(() => {
    clientRootLoadedForAdmin = loadedForAdmin;
  }, [loadedForAdmin]);
  const search = Route.useSearch();
  const pathname = useRouterState({
    select: (s) => s.resolvedLocation?.pathname ?? s.location.pathname,
  });
  const isPendingNavigation = useRouterState({
    select: (s) => s.status === "pending",
  });

  const isAprilFoolsHome =
    pathname === "/" && association.features.aprilFools && (search.april === "1" || isAprilFools);

  // Full-page takeover routes that hide the standard site header & footer (Lucia, KK April Fools)
  const isAdmin = isAdminPathname(pathname);
  setActiveLocaleSurface(isAdmin);
  const locale = isAdmin
    ? getAdminLocale(association, languageFeaturesEnabled)
    : getActiveLocale(association, languageFeaturesEnabled);
  React.useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  const publicFeatureDisabled = !isPublicFeaturePathEnabled(association, pathname);

  const isFullTakeover =
    pathname === "/april" ||
    pathname === "/lucia" ||
    pathname.startsWith("/lucia/") ||
    isAprilFoolsHome;

  // Routes that render full-bleed inside the normal header/footer shell
  const isFullBleed =
    pathname === "/" ||
    pathname.replace(/\/$/, "") === "/login" ||
    pathname.startsWith("/pages/") ||
    (pathname.startsWith("/events/") &&
      !pathname.endsWith("/events/") &&
      !pathname.includes("/change")) ||
    (pathname.startsWith("/publications/") && !pathname.endsWith("/publications/"));
  const skipLabel = m.root_skip_to_main({}, { locale });

  return (
    <html
      lang={locale}
      data-surface={association.palette.isDarkSurface ? "dark" : "light"}
      style={buildAssociationCssVarStyle(association)}
    >
      <head>
        <HeadContent />
      </head>
      <body
        className="flex min-h-screen flex-col antialiased"
        style={
          association.branding.functionariesBackgroundUrl &&
          pathname.replace(/\/$/, "") === "/members/functionaries"
            ? {
                background: `url('${association.branding.functionariesBackgroundUrl}') center / cover no-repeat fixed`,
              }
            : undefined
        }
      >
        {isPendingNavigation ? (
          <div
            aria-hidden="true"
            className={`pointer-events-none fixed inset-x-0 top-0 z-[100] h-0.5 animate-pulse ${
              isAdmin ? "bg-[var(--assoc-admin-accent)]" : "bg-[var(--assoc-accent)]"
            }`}
          />
        ) : null}
        {!isAdmin ? <LineAwesomeSprite /> : null}
        {!isAdmin ? (
          <a
            href="#main-content"
            className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[110] focus:rounded-md focus:bg-[var(--card)] focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-[var(--card-foreground)] focus:shadow-lg"
          >
            {skipLabel}
          </a>
        ) : null}
        {!isFullTakeover && !isAdmin ? (
          <SiteHeader
            association={association}
            languageFeaturesEnabled={languageFeaturesEnabled}
            currentUser={currentUser}
            adminPermissions={adminPermissions}
            navItems={navItems}
          />
        ) : null}

        {isAdmin ? (
          <div className="min-h-screen w-full flex-1">
            <Outlet />
          </div>
        ) : publicFeatureDisabled ? (
          <main id="main-content" className="w-full flex-1">
            <NotFoundPage />
          </main>
        ) : isFullTakeover || isFullBleed ? (
          <main id="main-content" className="w-full flex-1">
            <Outlet />
          </main>
        ) : (
          <main
            id="main-content"
            className="mx-auto w-full max-w-6xl flex-1 px-3 py-6 sm:px-6 sm:py-8"
          >
            <Outlet />
          </main>
        )}

        {!isFullTakeover && !isAdmin && association.footer.style !== "none" ? (
          <SiteFooter
            association={association}
            locale={locale}
            partnerBadgeHref={albinsAngelsHref}
            year={footerYear}
          />
        ) : null}
        {!isFullTakeover && !isAdmin ? <CookieBanner association={association} /> : null}
        {import.meta.env.DEV ? (
          <DevAssociationSwitcher
            activeId={association.id}
            activeName={association.shortName || association.name}
          />
        ) : null}
        <Scripts />
      </body>
    </html>
  );
}
