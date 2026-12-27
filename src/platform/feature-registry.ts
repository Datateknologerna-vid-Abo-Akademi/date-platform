import type { AssociationFeatures } from "@associations/schema";
import { deriveFeatureAdminRoutes, deriveFeaturePermissionPrefixes } from "@/features/manifest";
import { FEATURE_MANIFESTS, type RegisteredFeatureManifest } from "@/features/registry";

export type FeatureKey = keyof AssociationFeatures;

export type FeatureRegistryKind = "app" | "behavior";

export interface FeatureRegistryEntry {
  /**
   * "app" for toggleable product surfaces with routes or admin apps;
   * "behavior" for UI or policy flags without owned routes or permissions.
   */
  readonly kind: FeatureRegistryKind;
  /** Public route prefixes owned by this feature. Disabled features return 404 here. */
  readonly publicRoutes: readonly string[];
  /** Admin route prefixes owned by this feature. Disabled features redirect to /admin/feature-disabled. */
  readonly adminRoutes: readonly string[];
  /** Permission key prefixes owned by this feature (e.g. "events." or "pages.page."). */
  readonly permissionPrefixes: readonly string[];
}

/**
 * Lightweight route-only and UI/policy flags that do not own a full vertical
 * feature slice under `src/features/`.
 */
const PLATFORM_FLAG_ENTRIES = {
  registrationTerms: {
    kind: "app",
    publicRoutes: ["/registration-terms"],
    adminRoutes: [],
    permissionPrefixes: [],
  },
  membersSignup: {
    kind: "app",
    publicRoutes: ["/signup"],
    adminRoutes: [],
    permissionPrefixes: [],
  },
  aprilFools: {
    kind: "app",
    publicRoutes: ["/april"],
    adminRoutes: [],
    permissionPrefixes: [],
  },
  lunchWidget: {
    kind: "behavior",
    publicRoutes: [],
    adminRoutes: [],
    permissionPrefixes: [],
  },
  titleShine: {
    kind: "behavior",
    publicRoutes: [],
    adminRoutes: [],
    permissionPrefixes: [],
  },
  archiveRequiresEligibility: {
    kind: "behavior",
    publicRoutes: [],
    adminRoutes: [],
    permissionPrefixes: [],
  },
  functionariesAnonymousFilters: {
    kind: "behavior",
    publicRoutes: [],
    adminRoutes: [],
    permissionPrefixes: [],
  },
} as const satisfies Partial<Record<FeatureKey, FeatureRegistryEntry>>;

type CoveredFeatureKeys = RegisteredFeatureManifest["key"] | keyof typeof PLATFORM_FLAG_ENTRIES;
type MissingFeatureKeys = Exclude<FeatureKey, CoveredFeatureKeys>;
const _assertAllFeatureFlagsRegistered: MissingFeatureKeys extends never ? true : never = true;
void _assertAllFeatureFlagsRegistered;

function buildFeatureRegistry(): Readonly<Record<FeatureKey, FeatureRegistryEntry>> {
  const entries: Record<string, FeatureRegistryEntry> = { ...PLATFORM_FLAG_ENTRIES };
  for (const manifest of FEATURE_MANIFESTS) {
    if (Object.hasOwn(entries, manifest.key)) {
      throw new Error(`Duplicate FEATURE_REGISTRY entry for key "${manifest.key}".`);
    }
    entries[manifest.key] = {
      kind: "app",
      publicRoutes: manifest.publicRoutes ?? [],
      adminRoutes: deriveFeatureAdminRoutes(manifest),
      permissionPrefixes: deriveFeaturePermissionPrefixes(manifest),
    };
  }
  return entries as Record<FeatureKey, FeatureRegistryEntry>;
}

/**
 * Declarative registry mapping every `AssociationFeatures` flag to its owned
 * public routes, admin routes, and permission prefixes.
 *
 * Vertical feature slices are derived automatically from `FEATURE_MANIFESTS`
 * (`src/features/registry.ts`).
 */
export const FEATURE_REGISTRY: Readonly<Record<FeatureKey, FeatureRegistryEntry>> =
  buildFeatureRegistry();

export const FEATURE_REGISTRY_ENTRIES = Object.entries(FEATURE_REGISTRY) as ReadonlyArray<
  readonly [FeatureKey, FeatureRegistryEntry]
>;
