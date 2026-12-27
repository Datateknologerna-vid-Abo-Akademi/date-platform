import type { AssociationFeatures, SupportedLocale } from "@associations/schema";
import type { PermissionKeyTemplate, PermissionSpec } from "@/platform/permissions/types";

export type FeatureKey = keyof AssociationFeatures;

export type AdminLocalizedLabel = Readonly<Record<SupportedLocale, string>>;

export type AdminLabelInput = string | AdminLocalizedLabel;

export type AdminGroupName = "Workspace" | "Content" | "Community" | "Finance" | "Settings";

export type AdminAppIconName =
  | "Archive"
  | "Award"
  | "BarChart3"
  | "BookOpen"
  | "Calendar"
  | "CalendarDays"
  | "Camera"
  | "ClipboardCheck"
  | "CreditCard"
  | "FileSpreadsheet"
  | "FileText"
  | "Flag"
  | "GraduationCap"
  | "IdCard"
  | "Images"
  | "KeyRound"
  | "LayoutDashboard"
  | "Megaphone"
  | "Menu"
  | "MessageSquare"
  | "Newspaper"
  | "Receipt"
  | "Repeat"
  | "ScrollText"
  | "Shield"
  | "ShieldAlert"
  | "ShieldCheck"
  | "Sparkles"
  | "StickyNote"
  | "Users";

export type LocalizedLabelTuple = readonly [label: string, title: string];

export type PublicAdminLinkLabelsInput =
  LocalizedLabelTuple | Readonly<Record<SupportedLocale, LocalizedLabelTuple>>;

export type FeaturePermissionClause<TPermKey extends string> = TPermKey | readonly TPermKey[];

export interface FeatureAdminAppInput<TPermKey extends string> {
  readonly group: AdminGroupName;
  readonly to: string;
  /** Plain English string (used as fallback across locales) or explicit trilingual map. */
  readonly label: AdminLabelInput;
  readonly icon: AdminAppIconName;
  readonly exact?: boolean;
  /** URL breadcrumb segment; defaults to the last path segment of `to`. */
  readonly segment?: string;
  /** Additional English lookup keys in `copy.nav` that resolve to this app's localized label. */
  readonly navAliases?: readonly string[];
  /** At least one of these permissions must be granted for the app to appear in the sidebar. */
  readonly permissions: readonly TPermKey[];
}

export interface FeaturePublicAdminLinkInput<TPermKey extends string> {
  readonly routeIds: readonly string[];
  /** Every clause must match: a string requires that exact permission; an array requires any one. */
  readonly require: readonly FeaturePermissionClause<TPermKey>[];
  readonly to: string;
  readonly idPath?: readonly string[];
  readonly paramKey?: string;
  /** Plain `[label, title]` tuple (fallback across locales) or explicit trilingual map. */
  readonly labels: PublicAdminLinkLabelsInput;
}

export interface FeatureManifestInput<
  TKey extends FeatureKey,
  TPermissions extends Record<PermissionKeyTemplate, PermissionSpec>,
> {
  readonly key: TKey;
  /** Public route prefixes owned by this feature (disabled features return 404). Defaults to `[]`. */
  readonly publicRoutes?: readonly string[];
  /**
   * Admin route prefixes owned by this feature (disabled features redirect to
   * `/admin/feature-disabled`). Defaults to `[adminApp.to]` when `adminApp` is set, else `[]`.
   */
  readonly adminRoutes?: readonly string[];
  /**
   * Permission prefixes owned by this feature. Defaults to the unique `<area>.` prefixes
   * derived from `permissions`. Set explicitly when a feature owns a sub-prefix (e.g. `pages.page.`).
   */
  readonly permissionPrefixes?: readonly string[];
  /** Feature permissions registered into `PERMISSION_CATALOGUE`. */
  readonly permissions?: TPermissions;
  /** Optional admin sidebar app registration derived into `ADMIN_APP_GROUPS`. */
  readonly adminApp?: FeatureAdminAppInput<Extract<keyof TPermissions, string>>;
  /** Optional public-page "Edit in admin" shortcut rules. */
  readonly publicAdminLinks?: readonly FeaturePublicAdminLinkInput<
    Extract<keyof TPermissions, string>
  >[];
}

/**
 * Declares a vertical feature's platform wiring (feature flag routes, permissions,
 * admin sidebar entry, and optional public-to-admin shortcuts) in one colocated file.
 *
 * Register the exported manifest in `src/features/registry.ts` and the central registries
 * (`FEATURE_REGISTRY`, `PERMISSION_CATALOGUE`, `ADMIN_APP_GROUPS`, `PUBLIC_ADMIN_LINK_RULES`)
 * derive from it automatically.
 */
export function defineFeature<
  const TKey extends FeatureKey,
  const TPermissions extends Record<PermissionKeyTemplate, PermissionSpec> = Record<never, never>,
>(manifest: FeatureManifestInput<TKey, TPermissions>) {
  return manifest;
}

export function normalizeAdminLabel(label: AdminLabelInput): AdminLocalizedLabel {
  if (typeof label === "string") {
    return { en: label, sv: label, fi: label };
  }
  return label;
}

export function normalizePublicAdminLinkLabels(
  labels: PublicAdminLinkLabelsInput,
): Readonly<Record<SupportedLocale, LocalizedLabelTuple>> {
  if (Array.isArray(labels)) {
    const tuple = labels as LocalizedLabelTuple;
    return { en: tuple, sv: tuple, fi: tuple };
  }
  return labels as Readonly<Record<SupportedLocale, LocalizedLabelTuple>>;
}

export function deriveFeaturePermissionPrefixes(manifest: {
  readonly permissionPrefixes?: readonly string[];
  readonly permissions?: Readonly<Record<string, PermissionSpec>>;
}): readonly string[] {
  if (manifest.permissionPrefixes) return manifest.permissionPrefixes;
  if (!manifest.permissions) return [];
  const areas = new Set<string>();
  for (const key of Object.keys(manifest.permissions)) {
    const area = key.split(".")[0];
    if (area) areas.add(`${area}.`);
  }
  return [...areas];
}

export function deriveFeatureAdminRoutes(manifest: {
  readonly adminRoutes?: readonly string[];
  readonly adminApp?: { readonly to: string };
}): readonly string[] {
  if (manifest.adminRoutes) return manifest.adminRoutes;
  return manifest.adminApp ? [manifest.adminApp.to] : [];
}
