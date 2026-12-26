import type { AssociationConfig } from "@associations/schema";
import { FEATURE_REGISTRY_ENTRIES, type FeatureKey } from "@/platform/feature-registry";
import type { PermissionKey } from "@/platform/permissions";
import { getLegacyRedirect, safeDecodeUriComponent } from "@/platform/routing/legacy-redirects";

export type { FeatureKey } from "@/platform/feature-registry";
export { FEATURE_REGISTRY, FEATURE_REGISTRY_ENTRIES } from "@/platform/feature-registry";

export class FeatureDisabledError extends Error {
  readonly status = 404;
  readonly feature: FeatureKey;

  constructor(feature: FeatureKey) {
    super(`Feature "${feature}" is disabled for this association.`);
    this.name = "FeatureDisabledError";
    this.feature = feature;
  }
}

export interface PublicFeatureRoute {
  prefix: string;
  feature: FeatureKey;
}

/**
 * Public route ownership derived from `FEATURE_REGISTRY`. A disabled feature
 * is not served on its public routes, including its detail, upload, and
 * self-service subroutes.
 */
export const PUBLIC_FEATURE_ROUTES: readonly PublicFeatureRoute[] =
  FEATURE_REGISTRY_ENTRIES.flatMap(([feature, entry]) =>
    entry.publicRoutes.map((prefix) => ({ prefix, feature })),
  );

function normalizePath(pathname: string): string {
  const normalized = pathname.replace(/\/+$/, "");
  return normalized || "/";
}

export const ADMIN_FEATURE_ROUTES: ReadonlyArray<PublicFeatureRoute> =
  FEATURE_REGISTRY_ENTRIES.flatMap(([feature, entry]) =>
    entry.adminRoutes.map((prefix) => ({ prefix, feature })),
  );

const PUBLIC_FEATURE_PREFIXES: readonly PublicFeatureRoute[] = PUBLIC_FEATURE_ROUTES.map(
  (route) => ({
    prefix: normalizePath(route.prefix),
    feature: route.feature,
  }),
).sort((a, b) => b.prefix.length - a.prefix.length);

const ADMIN_FEATURE_PREFIXES: readonly PublicFeatureRoute[] = ADMIN_FEATURE_ROUTES.map((route) => ({
  prefix: normalizePath(route.prefix),
  feature: route.feature,
})).sort((a, b) => b.prefix.length - a.prefix.length);

export function getAdminFeatureForPath(pathname: string): FeatureKey | null {
  const path = normalizePath(pathname);
  const match = ADMIN_FEATURE_PREFIXES.find(
    (route) => path === route.prefix || path.startsWith(`${route.prefix}/`),
  );
  return match?.feature ?? null;
}

export function getPublicFeatureForPath(pathname: string): FeatureKey | null {
  const path = normalizePath(pathname);
  const match = PUBLIC_FEATURE_PREFIXES.find(
    (route) => path === route.prefix || path.startsWith(`${route.prefix}/`),
  );
  return match?.feature ?? null;
}

const PERMISSION_FEATURE_PREFIXES: ReadonlyArray<{ prefix: string; feature: FeatureKey }> =
  FEATURE_REGISTRY_ENTRIES.flatMap(([feature, entry]) =>
    entry.permissionPrefixes.map((prefix) => ({ prefix, feature })),
  ).sort((a, b) => b.prefix.length - a.prefix.length);

export function getFeatureForPermissionKey(key: PermissionKey): FeatureKey | null {
  return PERMISSION_FEATURE_PREFIXES.find(({ prefix }) => key.startsWith(prefix))?.feature ?? null;
}

export function assertFeatureEnabled(
  association: Pick<AssociationConfig, "features">,
  feature: FeatureKey,
): void {
  if (!association.features[feature]) {
    throw new FeatureDisabledError(feature);
  }
}

export function isPublicFeaturePathEnabled(
  association: Pick<AssociationConfig, "features">,
  pathname: string,
): boolean {
  const path = normalizePath(pathname);
  if (path === "/archive") {
    return (
      association.features.archive || association.features.exambank || association.features.gallery
    );
  }
  const feature = getPublicFeatureForPath(path);
  return feature === null || association.features[feature];
}

function isAdminOrRootPath(pathname: string): boolean {
  const normalized = normalizePath(pathname).toLowerCase();
  return normalized === "/" || normalized === "/admin" || normalized.startsWith("/admin/");
}

/**
 * Resolves the effective root (`/`) redirect path when an association disables
 * its editorial homepage via `homepage.redirectTo`. Fails safe to `null` if the
 * configured target points at `/`, `/admin` (which redirects non-staff users
 * back to `/`), a legacy redirect resolving back to `/` or `/admin` (such as
 * `/lunch` or `/ads`), or a disabled public feature so `/` never loops or
 * redirects into a 404.
 */
export function resolveRootRedirectPath(
  association: Pick<AssociationConfig, "features" | "homepage">,
): string | null {
  const target = association.homepage.redirectTo;
  if (!target) return null;
  if (isAdminOrRootPath(target)) {
    return null;
  }
  const decodedTarget = safeDecodeUriComponent(target);
  if (!decodedTarget || isAdminOrRootPath(decodedTarget)) {
    return null;
  }
  const legacyTarget = getLegacyRedirect(target);
  if (legacyTarget) {
    const legacyPath = legacyTarget.split(/[?#]/, 1)[0] || "/";
    if (isAdminOrRootPath(legacyPath) || !isPublicFeaturePathEnabled(association, legacyPath)) {
      return null;
    }
  }
  if (!isPublicFeaturePathEnabled(association, target)) {
    return null;
  }
  return target;
}

/**
 * Builds a `302 Found` redirect response for `GET`/`HEAD` requests to `/` when
 * the association disables its editorial homepage via `homepage.redirectTo`.
 */
export function buildRootRedirectResponse(
  request: Request,
  url: URL,
  association: Pick<AssociationConfig, "features" | "homepage">,
): Response | null {
  if ((request.method !== "GET" && request.method !== "HEAD") || url.pathname !== "/") {
    return null;
  }
  const target = resolveRootRedirectPath(association);
  if (!target) return null;
  return new Response(null, {
    status: 302,
    headers: { Location: `${target}${url.search}` },
  });
}
