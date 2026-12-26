import type { AssociationConfig, SupportedLocale } from "@associations/schema";
import { Link } from "@tanstack/react-router";
import { LogIn, LogOut, Pencil, Shield, User as UserIcon, X } from "lucide-react";
import type { RefObject } from "react";
import type { PublicPageAdminTarget } from "@/features/admin/public-admin-link";
import type { NavigationNode } from "@/features/pages/validation";
import { m } from "@/paraglide/messages";
import type { SessionActorSummary } from "@/platform/auth/session";
import { LOCALE_LABELS, switchLocale } from "@/platform/i18n";
import { LanguageFlag } from "./LocaleSwitcher";
import { TopLevelNavigationItem } from "./NavigationMenu";
import {
  type HeaderControlVisibility,
  navigationLabels,
  resolveHeaderBrandAriaLabel,
  resolveHeaderHomePath,
  resolveLoginRedirectTarget,
} from "./site-chrome-helpers";

const drawerActionClass =
  "flex min-h-10 w-full cursor-pointer items-center gap-2.5 rounded-md px-3 py-2 text-start text-sm font-medium text-inherit transition-colors hover:bg-current/15 focus-visible:outline-2 focus-visible:outline-offset-[-2px]";

export function MobileDrawer({
  association,
  mobileId,
  mobileOpen,
  drawerRef,
  closeButtonRef,
  navigation,
  currentUser,
  pageAdminTarget,
  controls,
  currentLocale,
  availableLocales,
  currentHref,
  openMenuId,
  onOpenMenu,
  onCloseMenu,
  onCloseDrawer,
  onCloseAll,
  onSignOut,
}: {
  association: AssociationConfig;
  mobileId: string;
  mobileOpen: boolean;
  drawerRef: RefObject<HTMLElement | null>;
  closeButtonRef: RefObject<HTMLButtonElement | null>;
  navigation: NavigationNode[];
  currentUser: SessionActorSummary | null;
  pageAdminTarget: PublicPageAdminTarget | null;
  controls: HeaderControlVisibility;
  currentLocale: SupportedLocale;
  availableLocales: SupportedLocale[];
  currentHref: string;
  openMenuId: string | null;
  onOpenMenu: (id: string) => void;
  onCloseMenu: () => void;
  onCloseDrawer: () => void;
  onCloseAll: () => void;
  onSignOut: () => void;
}) {
  const labels = navigationLabels[currentLocale];
  const homePath = resolveHeaderHomePath(association);

  return (
    <>
      <div
        className={`fixed inset-0 z-[1100] bg-black/60 transition-opacity duration-300 lg:hidden ${
          mobileOpen ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
        onClick={onCloseAll}
        aria-hidden="true"
      />
      <aside
        ref={drawerRef}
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
            to={homePath as string}
            onClick={onCloseAll}
            aria-label={resolveHeaderBrandAriaLabel(association)}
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
            ref={closeButtonRef}
            type="button"
            onClick={onCloseDrawer}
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
                onOpen={() => onOpenMenu(node.item.id)}
                onHoverClose={() => undefined}
                onClose={onCloseMenu}
                onNavigate={onCloseAll}
              />
            ))}
          </ul>
        </div>

        {controls.hasVisibleActions ? (
          <div className="border-t border-current/15 px-2 py-3">
            {currentUser ? (
              <div className="space-y-1">
                {controls.showPageAdminEdit && pageAdminTarget ? (
                  <Link
                    to={pageAdminTarget.to}
                    title={pageAdminTarget.title}
                    onClick={onCloseAll}
                    data-testid="mobile-drawer-page-admin-link"
                    className={`${drawerActionClass} border border-current/20 bg-current/10 hover:bg-current/20`}
                  >
                    <Pencil aria-hidden="true" className="size-4 shrink-0" />
                    <span className="truncate">{pageAdminTarget.label}</span>
                  </Link>
                ) : null}
                {controls.showProfile ? (
                  <Link to="/members/profile" onClick={onCloseAll} className={drawerActionClass}>
                    <UserIcon aria-hidden="true" className="size-4 shrink-0" />
                    <span className="truncate">{currentUser.name}</span>
                  </Link>
                ) : null}
                {controls.showAdmin ? (
                  <Link to="/admin" onClick={onCloseAll} className={drawerActionClass}>
                    <Shield aria-hidden="true" className="size-4 shrink-0" />
                    <span>{m.nav_admin()}</span>
                  </Link>
                ) : null}
                {controls.showLogout ? (
                  <button type="button" onClick={onSignOut} className={drawerActionClass}>
                    <LogOut aria-hidden="true" className="size-4 shrink-0" />
                    <span>{m.nav_logout()}</span>
                  </button>
                ) : null}
              </div>
            ) : controls.showLogin ? (
              <Link
                to="/login"
                search={{ redirect: resolveLoginRedirectTarget(currentHref, homePath) }}
                onClick={onCloseAll}
                className={drawerActionClass}
              >
                <LogIn aria-hidden="true" className="size-4 shrink-0" />
                <span>{m.nav_login()}</span>
              </Link>
            ) : null}
          </div>
        ) : null}

        {controls.showLocaleSwitcher ? (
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
                    onCloseAll();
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
  );
}
