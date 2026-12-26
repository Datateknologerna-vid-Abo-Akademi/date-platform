import type { HomepageSectionPlacement } from "./homepage-templates.ts";
import type { AssociationConfig, SupportedLocale } from "./schema.ts";

export function resolveHeroAboutParagraphs(
  hero: AssociationConfig["hero"] | undefined,
  locale: SupportedLocale,
): readonly string[] {
  if (!hero) return [];
  if (locale === "fi") {
    if (hero.aboutFi.length > 0) return hero.aboutFi;
    if (hero.aboutSv.length > 0) return hero.aboutSv;
    return hero.aboutEn;
  }
  if (locale === "en") {
    if (hero.aboutEn.length > 0) return hero.aboutEn;
    if (hero.aboutSv.length > 0) return hero.aboutSv;
    return hero.aboutFi;
  }
  if (hero.aboutSv.length > 0) return hero.aboutSv;
  if (hero.aboutEn.length > 0) return hero.aboutEn;
  return hero.aboutFi;
}

export function resolveAssociationFullName(
  association: Pick<AssociationConfig, "fullName" | "fullNameByLocale">,
  locale: SupportedLocale,
): string {
  return association.fullNameByLocale?.[locale]?.trim() || association.fullName;
}

export function resolveAssociationAddressLine1(
  address: AssociationConfig["address"] | undefined,
  locale: SupportedLocale,
): string {
  if (!address) return "";
  return address.line1ByLocale?.[locale]?.trim() || address.line1;
}

/**
 * Returns true when the association serves an editorial homepage at `/`,
 * or false when `/` redirects directly to an app route via `homepage.redirectTo`.
 */
export function hasAssociationHomepage(association: Pick<AssociationConfig, "homepage">): boolean {
  return !association.homepage.redirectTo;
}

/**
 * Resolves the canonical public landing path for the association:
 * `homepage.redirectTo` when configured (e.g. `"/events"` or `"/ctf"`), else `"/"`.
 */
export function resolveAssociationHomePath(
  association: Pick<AssociationConfig, "homepage">,
): string {
  return association.homepage.redirectTo || "/";
}

export interface ResolvedHeaderVisibility {
  showLogin: boolean;
  showProfile: boolean;
  showPageAdminEdit: boolean;
  showAdmin: boolean;
  showLogout: boolean;
}

/**
 * Resolves effective public navbar action button visibility from `association.header`.
 * Kept in a Zod-free module so public layout components do not pull Zod into the
 * eager client entry chunk.
 */
export function resolveHeaderVisibility(
  association: Pick<AssociationConfig, "header">,
): ResolvedHeaderVisibility {
  const { showActions, actions } = association.header;
  return {
    showLogin: showActions && actions.login,
    showProfile: showActions && actions.profile,
    showPageAdminEdit: showActions && actions.pageAdminEdit,
    showAdmin: showActions && actions.admin,
    showLogout: showActions && actions.logout,
  };
}

export interface ResolvedHomepageVisibility {
  showHero: boolean;
  showAbout: boolean;
  showNews: boolean;
  showSidebar: boolean;
  showEvents: boolean;
  showCalendar: boolean;
  showBookings: boolean;
  partnersPlacement: HomepageSectionPlacement;
  instagramPlacement: HomepageSectionPlacement;
  lunchPlacement: HomepageSectionPlacement;
  extrasPlacement: HomepageSectionPlacement;
}

/**
 * Resolves effective homepage section visibility by combining association feature flags
 * with `homepage.sections` and section placement settings. Shared by both the homepage
 * server loader (to skip unused D1 queries) and homepage layout components.
 */
export function resolveHomepageVisibility(
  association: AssociationConfig,
): ResolvedHomepageVisibility {
  const { features, homepage, hero } = association;
  const { sections } = homepage;

  const showHero = sections.hero;
  const showAbout =
    sections.about &&
    ((hero?.aboutSv.length ?? 0) > 0 ||
      (hero?.aboutEn.length ?? 0) > 0 ||
      (hero?.aboutFi.length ?? 0) > 0);
  const showNews = features.news && sections.news;
  const showEvents = features.events && sections.sidebar && sections.events;
  const showCalendar = showEvents && sections.calendar;
  const showBookings = features.booking && sections.sidebar && sections.bookings;

  const partnersPlacement: HomepageSectionPlacement =
    !features.ads || homepage.partners.placement === "none"
      ? "none"
      : homepage.partners.placement === "sidebar" && !sections.sidebar
        ? "none"
        : homepage.partners.placement;

  const instagramPlacement: HomepageSectionPlacement =
    !features.instagram || homepage.instagram.placement === "none"
      ? "none"
      : homepage.instagram.placement === "sidebar" && !sections.sidebar
        ? "none"
        : homepage.instagram.placement;

  const lunchPlacement: HomepageSectionPlacement =
    !features.lunchWidget || homepage.lunchPlacement === "none"
      ? "none"
      : homepage.lunchPlacement === "sidebar" && !sections.sidebar
        ? "none"
        : homepage.lunchPlacement;

  const extrasPlacement: HomepageSectionPlacement =
    homepage.extrasPlacement === "none"
      ? "none"
      : homepage.extrasPlacement === "sidebar" && !sections.sidebar
        ? "none"
        : homepage.extrasPlacement;

  const showSidebar =
    sections.sidebar &&
    (showEvents ||
      showBookings ||
      lunchPlacement === "sidebar" ||
      extrasPlacement === "sidebar" ||
      partnersPlacement === "sidebar" ||
      instagramPlacement === "sidebar");

  return {
    showHero,
    showAbout,
    showNews,
    showSidebar,
    showEvents,
    showCalendar,
    showBookings,
    partnersPlacement,
    instagramPlacement,
    lunchPlacement,
    extrasPlacement,
  };
}
