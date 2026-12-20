import { resolveAssociationConfig } from "@associations/index";
import type { AssociationConfig, AssociationFeatures } from "@associations/schema";
import type { PlatformEnv } from "@/platform/env";
import { FEATURE_REGISTRY_ENTRIES, type FeatureKey } from "@/platform/feature-registry";
import type { PermissionKey } from "@/platform/permissions";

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

export function matchesRoutePrefix(pathname: string, prefix: string): boolean {
  const path = normalizePath(pathname);
  const base = normalizePath(prefix);
  return path === base || path.startsWith(`${base}/`);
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
