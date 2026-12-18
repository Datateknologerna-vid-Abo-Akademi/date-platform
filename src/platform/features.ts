import { resolveAssociationConfig } from "@associations/index";
import type { AssociationConfig, AssociationFeatures } from "@associations/schema";
import type { PlatformEnv } from "@/platform/env";
import type { PermissionKey } from "@/platform/permissions";

export type FeatureKey = keyof AssociationFeatures;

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
 * Public route ownership. A disabled feature is not served on its public
 * routes, including its detail, upload, and self-service subroutes.
 */
export const PUBLIC_FEATURE_ROUTES: readonly PublicFeatureRoute[] = [
  { prefix: "/events", feature: "events" },
  { prefix: "/news", feature: "news" },
  { prefix: "/polls", feature: "polls" },
  { prefix: "/publications", feature: "publications" },
  { prefix: "/gallery", feature: "gallery" },
  { prefix: "/archive/documents", feature: "archive" },
  { prefix: "/archive/exams", feature: "exambank" },
  { prefix: "/booking", feature: "booking" },
  { prefix: "/expenses", feature: "expenses" },
  { prefix: "/alumni", feature: "alumni" },
  { prefix: "/attendance", feature: "attendance" },
  { prefix: "/ctf", feature: "ctf" },
  { prefix: "/klotterplanket", feature: "klotterplanket" },
  { prefix: "/lucia", feature: "lucia" },
  { prefix: "/members/functionaries", feature: "functionaries" },
  { prefix: "/members/funktionar", feature: "functionaries" },
  { prefix: "/forms", feature: "feedback" },
  { prefix: "/social/harassment", feature: "harassment" },
  { prefix: "/pages", feature: "pages" },
  { prefix: "/registration-terms", feature: "registrationTerms" },
  { prefix: "/signup", feature: "membersSignup" },
  { prefix: "/april", feature: "aprilFools" },
];

function normalizePath(pathname: string): string {
  const normalized = pathname.replace(/\/+$/, "");
  return normalized || "/";
}

export function matchesRoutePrefix(pathname: string, prefix: string): boolean {
  const path = normalizePath(pathname);
  const base = normalizePath(prefix);
  return path === base || path.startsWith(`${base}/`);
}

const ADMIN_FEATURE_ROUTES: ReadonlyArray<PublicFeatureRoute> = [
  { prefix: "/admin/events", feature: "events" },
  { prefix: "/admin/booking", feature: "booking" },
  { prefix: "/admin/attendance", feature: "attendance" },
  { prefix: "/admin/news", feature: "news" },
  { prefix: "/admin/pages", feature: "pages" },
  { prefix: "/admin/navigation", feature: "navigation" },
  { prefix: "/admin/ads", feature: "ads" },
  { prefix: "/admin/instagram", feature: "instagram" },
  { prefix: "/admin/gallery", feature: "gallery" },
  { prefix: "/admin/archive", feature: "archive" },
  { prefix: "/admin/exams", feature: "exambank" },
  { prefix: "/admin/publications", feature: "publications" },
  { prefix: "/admin/ctf", feature: "ctf" },
  { prefix: "/admin/polls", feature: "polls" },
  { prefix: "/admin/functionaries", feature: "functionaries" },
  { prefix: "/admin/alumni", feature: "alumni" },
  { prefix: "/admin/feedback", feature: "feedback" },
  { prefix: "/admin/harassment", feature: "harassment" },
  { prefix: "/admin/klotterplanket", feature: "klotterplanket" },
  { prefix: "/admin/lucia", feature: "lucia" },
  { prefix: "/admin/expenses", feature: "expenses" },
  { prefix: "/admin/billing", feature: "billing" },
];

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

const PERMISSION_FEATURE_PREFIXES: ReadonlyArray<{ prefix: string; feature: FeatureKey }> = [
  { prefix: "news.", feature: "news" },
  { prefix: "events.", feature: "events" },
  { prefix: "pages.page.", feature: "pages" },
  { prefix: "pages.navigation.", feature: "navigation" },
  { prefix: "ads.", feature: "ads" },
  { prefix: "instagram.", feature: "instagram" },
  { prefix: "gallery.", feature: "gallery" },
  { prefix: "archive.", feature: "archive" },
  { prefix: "exambank.", feature: "exambank" },
  { prefix: "publications.", feature: "publications" },
  { prefix: "ctf.", feature: "ctf" },
  { prefix: "polls.", feature: "polls" },
  { prefix: "functionaries.", feature: "functionaries" },
  { prefix: "alumni.", feature: "alumni" },
  { prefix: "feedback.", feature: "feedback" },
  { prefix: "harassment.", feature: "harassment" },
  { prefix: "klotterplanket.", feature: "klotterplanket" },
  { prefix: "lucia.", feature: "lucia" },
  { prefix: "expenses.", feature: "expenses" },
  { prefix: "billing.", feature: "billing" },
  { prefix: "booking.", feature: "booking" },
  { prefix: "attendance.", feature: "attendance" },
];

export function getFeatureForPermissionKey(key: PermissionKey): FeatureKey | null {
  return PERMISSION_FEATURE_PREFIXES.find(({ prefix }) => key.startsWith(prefix))?.feature ?? null;
}

export function getFeatureFlags(
  env: Pick<PlatformEnv, "ASSOCIATION_ID"> & { ASSOCIATION_CONFIG?: string },
): AssociationFeatures {
  return resolveAssociationConfig(env.ASSOCIATION_ID, env.ASSOCIATION_CONFIG).features;
}

export function assertFeatureFlag(
  env: Pick<PlatformEnv, "ASSOCIATION_ID">,
  feature: FeatureKey,
): void {
  if (!getFeatureFlags(env)[feature]) {
    throw new FeatureDisabledError(feature);
  }
}

export function isFeatureEnabled(
  association: Pick<AssociationConfig, "features">,
  feature: FeatureKey,
): boolean {
  return association.features[feature];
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
