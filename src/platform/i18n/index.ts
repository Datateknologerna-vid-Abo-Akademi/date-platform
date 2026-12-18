import type { AssociationConfig, SupportedLocale } from "@associations/schema";
import {
  getLocale as paraglideGetLocale,
  overwriteGetLocale as paraglideOverwriteGetLocale,
  setLocale as paraglideSetLocale,
} from "@/paraglide/runtime";

export const SITE_LOCALE_COOKIE = "PARAGLIDE_LOCALE";
export const ADMIN_LOCALE_COOKIE = "ADMIN_LOCALE";
export const ADMIN_LOCALES: readonly SupportedLocale[] = ["sv", "en", "fi"];

export const LOCALE_LABELS: Record<SupportedLocale, string> = {
  sv: "Svenska",
  en: "English",
  fi: "Suomi",
};

export function isAdminPathname(pathname: string | null | undefined): boolean {
  return Boolean(pathname && (pathname === "/admin" || pathname.startsWith("/admin/")));
}

// Client-only tracker for the currently rendered route surface (driven from
// TanStack Router's resolvedLocation so pending pushState transitions never
// flash the outgoing surface into the incoming surface's locale).
let clientActiveSurfaceIsAdmin: boolean | null = null;

export function setActiveLocaleSurface(isAdmin: boolean | null): void {
  if (typeof window === "undefined") {
    return;
  }
  clientActiveSurfaceIsAdmin = isAdmin;
}

function isClientRenderingAdminSurface(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  if (clientActiveSurfaceIsAdmin !== null) {
    return clientActiveSurfaceIsAdmin;
  }
  return isAdminPathname(window.location?.pathname);
}

/**
 * Returns the locales actively exposed for an association, respecting
 * `ENABLE_LANGUAGE_FEATURES` (when off, narrows to the association's default locale).
 */
export function getAvailableLocales(
  association: AssociationConfig,
  languageFeaturesEnabled: boolean,
): SupportedLocale[] {
  if (!languageFeaturesEnabled) {
    return [association.defaultLocale];
  }
  return association.locales;
}

function isSupportedLocale(value: string | null | undefined): value is SupportedLocale {
  return value === "sv" || value === "en" || value === "fi";
}

function readBrowserCookie(name: string): string | null {
  if (typeof document === "undefined" || typeof document.cookie !== "string") {
    return null;
  }
  const prefix = `${name}=`;
  for (const part of document.cookie.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      return trimmed.slice(prefix.length).trim();
    }
  }
  return null;
}

function getDocumentLocale(): SupportedLocale | null {
  if (typeof document === "undefined") {
    return null;
  }
  const raw = document.documentElement?.lang?.trim().toLowerCase();
  return isSupportedLocale(raw) ? raw : null;
}

// On the browser, resolve Paraglide's active locale from cookies first and then
// from SSR's `<html lang="...">` before falling back to `"sv"`. This prevents
// Paraglide's default `getLocale()` from silently writing `PARAGLIDE_LOCALE=sv`
// on first visits to non-Swedish default associations (e.g. Pulterit `fi`),
// eliminating React hydration error #418 while keeping anonymous HTML cacheable.
if (typeof window !== "undefined" && typeof document !== "undefined") {
  paraglideOverwriteGetLocale(() => {
    if (isClientRenderingAdminSurface()) {
      const adminCookie = readBrowserCookie(ADMIN_LOCALE_COOKIE);
      if (isSupportedLocale(adminCookie)) {
        return adminCookie;
      }
    }
    const siteCookie = readBrowserCookie(SITE_LOCALE_COOKIE);
    if (isSupportedLocale(siteCookie)) {
      return siteCookie;
    }
    const docLocale = getDocumentLocale();
    if (docLocale) {
      return docLocale;
    }
    return "sv";
  });
}

/**
 * Resolves the Admin Control Panel locale independently of the public site's
 * `PARAGLIDE_LOCALE` cookie. Any of the three admin UI locales (`sv`, `en`, `fi`)
 * may be selected in `ADMIN_LOCALE`; when unset, falls back to the resolved site locale.
 */
export function resolveAdminLocale(
  association: AssociationConfig,
  languageFeaturesEnabled: boolean,
  adminCookieLocale: string | null | undefined,
  siteCookieLocale: string | null | undefined,
): SupportedLocale {
  if (isSupportedLocale(adminCookieLocale)) {
    return adminCookieLocale;
  }
  return resolveAssociationLocale(association, languageFeaturesEnabled, siteCookieLocale);
}

export function getAdminLocale(
  association?: AssociationConfig,
  languageFeaturesEnabled = true,
): SupportedLocale {
  if (typeof document !== "undefined") {
    const adminCookie = readBrowserCookie(ADMIN_LOCALE_COOKIE);
    if (isSupportedLocale(adminCookie)) {
      return adminCookie;
    }
  } else {
    const ssrLocale = paraglideGetLocale();
    if (isSupportedLocale(ssrLocale)) {
      return ssrLocale;
    }
  }
  return getActiveLocale(association, languageFeaturesEnabled);
}

export function getActiveLocale(
  association?: AssociationConfig,
  languageFeaturesEnabled = true,
): SupportedLocale {
  if (isClientRenderingAdminSurface()) {
    const adminCookie = readBrowserCookie(ADMIN_LOCALE_COOKIE);
    if (isSupportedLocale(adminCookie)) {
      return adminCookie;
    }
  }
  if (typeof document !== "undefined") {
    const siteCookie = readBrowserCookie(SITE_LOCALE_COOKIE);
    if (isSupportedLocale(siteCookie)) {
      if (!association) {
        return siteCookie;
      }
      return resolveAssociationLocale(association, languageFeaturesEnabled, siteCookie);
    }
  }
  const current = paraglideGetLocale();
  const cookieLocale: SupportedLocale = isSupportedLocale(current) ? current : "sv";
  const docLocale = getDocumentLocale();
  const candidate = docLocale && docLocale !== cookieLocale ? docLocale : cookieLocale;
  if (!association) {
    return candidate;
  }
  return resolveAssociationLocale(association, languageFeaturesEnabled, candidate);
}

/**
 * Clamps any requested or cookie-supplied locale to the association's allowed
 * locales (respecting `ENABLE_LANGUAGE_FEATURES`), falling back to `defaultLocale`.
 */
export function resolveAssociationLocale(
  association: AssociationConfig,
  languageFeaturesEnabled: boolean,
  requestedLocale: string | null | undefined,
): SupportedLocale {
  const allowed = getAvailableLocales(association, languageFeaturesEnabled);
  if (isSupportedLocale(requestedLocale) && allowed.includes(requestedLocale)) {
    return requestedLocale;
  }
  return association.defaultLocale;
}

export function switchLocale(locale: SupportedLocale): void {
  const prevDocLocale = getDocumentLocale();
  if (typeof document !== "undefined" && document.documentElement) {
    document.documentElement.lang = locale;
  }
  const prevParaglideLocale = paraglideGetLocale();
  void paraglideSetLocale(locale);
  if (
    typeof window !== "undefined" &&
    prevParaglideLocale === locale &&
    prevDocLocale !== null &&
    prevDocLocale !== locale &&
    typeof window.location?.reload === "function"
  ) {
    window.location.reload();
  }
}

/**
 * Switches the Admin Control Panel language using its own `ADMIN_LOCALE` cookie
 * without modifying the public site's `PARAGLIDE_LOCALE` preference.
 */
export function switchAdminLocale(locale: SupportedLocale): void {
  if (typeof document !== "undefined") {
    const securePart =
      typeof window !== "undefined" && window.location?.protocol === "https:" ? "; Secure" : "";
    // biome-ignore lint/suspicious/noDocumentCookie: synchronous cookie write before reload for cross-browser admin locale persistence
    document.cookie = `${ADMIN_LOCALE_COOKIE}=${locale}; Path=/; Max-Age=34560000; SameSite=Lax${securePart}`;
    if (document.documentElement) {
      document.documentElement.lang = locale;
    }
  }
  if (typeof window !== "undefined" && typeof window.location?.reload === "function") {
    window.location.reload();
  }
}

/**
 * Resolves a localized database column (`sv` / `en` / `fi`) with fallback to
 * Swedish (`sv`) and then the first non-empty translation, matching
 * django-modeltranslation fallback semantics.
 */
export function pickLocalizedText(
  values: { sv?: string | null; en?: string | null; fi?: string | null },
  locale: SupportedLocale,
): string {
  return values[locale] || values.sv || values.en || values.fi || "";
}
