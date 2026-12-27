import fs from "node:fs";
import path from "node:path";
import { AssociationFeaturesSchema } from "@associations/schema";
import { describe, expect, it } from "vitest";
import { ADMIN_NAV_GROUPS } from "@/features/admin/nav";
import {
  deriveFeatureAdminRoutes,
  deriveFeaturePermissionPrefixes,
  normalizeAdminLabel,
  normalizePublicAdminLinkLabels,
} from "@/features/manifest";
import { FEATURE_MANIFESTS } from "@/features/registry";
import {
  ADMIN_FEATURE_ROUTES,
  FEATURE_REGISTRY,
  FEATURE_REGISTRY_ENTRIES,
  getAdminFeatureForPath,
  getFeatureForPermissionKey,
  PUBLIC_FEATURE_ROUTES,
} from "@/platform/features";
import { PERMISSION_CATALOGUE } from "@/platform/permissions/catalogue";

const ROOT = path.resolve(import.meta.dirname, "../..");
const ADMIN_ROUTES_DIR = path.join(ROOT, "src/routes/admin");

/**
 * Always-on admin route segments that are not gated behind an association
 * feature flag (shell chrome, core member management, and system settings).
 */
const CORE_ADMIN_ROUTE_SEGMENTS = new Set([
  "feature-disabled",
  "index",
  "members",
  "membership-types",
  "payments",
  "route",
  "settings",
  "subscriptions",
]);

/**
 * Always-on permission areas that are not gated behind an association
 * feature flag.
 */
const CORE_PERMISSION_AREAS = new Set(["members", "system", "agentaccess"]);

describe("feature registry invariants", () => {
  it("registers every AssociationFeaturesSchema flag in FEATURE_REGISTRY with no stale entries", () => {
    const schemaKeys = Object.keys(AssociationFeaturesSchema.shape).sort();
    const registryKeys = Object.keys(FEATURE_REGISTRY).sort();
    expect(registryKeys).toEqual(schemaKeys);
  });

  it("keeps public routes, admin routes, and permission prefixes unique across features", () => {
    const publicPrefixes = PUBLIC_FEATURE_ROUTES.map((route) => route.prefix);
    expect(new Set(publicPrefixes).size).toBe(publicPrefixes.length);

    const adminPrefixes = ADMIN_FEATURE_ROUTES.map((route) => route.prefix);
    expect(new Set(adminPrefixes).size).toBe(adminPrefixes.length);

    const permissionPrefixes = FEATURE_REGISTRY_ENTRIES.flatMap(
      ([, entry]) => entry.permissionPrefixes,
    );
    expect(new Set(permissionPrefixes).size).toBe(permissionPrefixes.length);
  });

  it("maps every non-core admin route segment in src/routes/admin/ to a registered feature", () => {
    const segments = new Set(
      fs
        .readdirSync(ADMIN_ROUTES_DIR)
        .filter((file) => file.endsWith(".tsx"))
        .map((file) => file.split(".")[0] ?? ""),
    );

    const unmapped: string[] = [];
    for (const segment of segments) {
      if (!segment || CORE_ADMIN_ROUTE_SEGMENTS.has(segment)) continue;
      if (getAdminFeatureForPath(`/admin/${segment}`) === null) {
        unmapped.push(segment);
      }
    }

    expect(unmapped.sort()).toEqual([]);
  });

  it("maps every non-core permission in PERMISSION_CATALOGUE to a registered feature", () => {
    const unmapped: string[] = [];
    for (const entry of PERMISSION_CATALOGUE) {
      if (CORE_PERMISSION_AREAS.has(entry.area)) {
        expect(getFeatureForPermissionKey(entry.key)).toBeNull();
        continue;
      }
      if (getFeatureForPermissionKey(entry.key) === null) {
        unmapped.push(entry.key);
      }
    }

    expect(unmapped).toEqual([]);
  });

  it("keeps ADMIN_NAV_GROUPS feature flags, routes, and permissions aligned with FEATURE_REGISTRY", () => {
    const navRoutes = new Set<string>();

    for (const item of ADMIN_NAV_GROUPS.flatMap((group) => group.items)) {
      navRoutes.add(item.to);
      const mappedFeature = getAdminFeatureForPath(item.to);
      expect(mappedFeature, `nav item ${item.to}`).toBe(item.feature ?? null);
      for (const permission of item.permissions) {
        expect(getFeatureForPermissionKey(permission), `${item.to} -> ${permission}`).toBe(
          item.feature ?? null,
        );
      }
    }

    // Every registered admin route prefix should be reachable from the sidebar.
    const missingFromNav = ADMIN_FEATURE_ROUTES.map((route) => route.prefix).filter(
      (prefix) => !navRoutes.has(prefix),
    );
    expect(missingFromNav).toEqual([]);
  });

  it("keeps FEATURE_MANIFESTS unique and supports minimal single-locale manifest helpers", () => {
    const keys = FEATURE_MANIFESTS.map((manifest) => manifest.key);
    expect(new Set(keys).size).toBe(keys.length);

    expect(normalizeAdminLabel("Widgets")).toEqual({
      en: "Widgets",
      sv: "Widgets",
      fi: "Widgets",
    });
    expect(normalizePublicAdminLinkLabels(["Edit", "Edit in admin"])).toEqual({
      en: ["Edit", "Edit in admin"],
      sv: ["Edit", "Edit in admin"],
      fi: ["Edit", "Edit in admin"],
    });
    expect(
      deriveFeaturePermissionPrefixes({
        permissions: {
          "widgets.widget.view": ["View", "View widgets"],
          "widgets.widget.add": ["Add", "Add widgets"],
        },
      }),
    ).toEqual(["widgets."]);
    expect(deriveFeatureAdminRoutes({ adminApp: { to: "/admin/widgets" } })).toEqual([
      "/admin/widgets",
    ]);
  });
});
