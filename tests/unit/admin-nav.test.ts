import { resolveAssociationConfig } from "@associations/index";
import { describe, expect, it } from "vitest";
import { ADMIN_APP_GROUPS } from "@/features/admin/apps";
import { ADMIN_COPY_BY_LOCALE } from "@/features/admin/copy/shell";
import { ADMIN_NAV_GROUPS, buildAdminNavGroups } from "@/features/admin/nav";
import { ALL_PERMISSION_KEYS, type PermissionKey } from "@/platform/permissions/catalogue";

const date = resolveAssociationConfig("date");

function visibleTo(permissions: readonly PermissionKey[], association = date): string[] {
  return buildAdminNavGroups(permissions, association)
    .flatMap((group) => group.items)
    .filter((item) => item.visible)
    .map((item) => item.to);
}

describe("admin navigation permissions", () => {
  it("requires at least one permission for every non-overview app", () => {
    for (const item of ADMIN_NAV_GROUPS.flatMap((group) => group.items)) {
      if (item.to === "/admin") {
        expect(item.permissions).toEqual([]);
      } else {
        expect(item.permissions.length).toBeGreaterThan(0);
      }
    }
  });

  it("shows nothing when the actor holds no action permission", () => {
    expect(visibleTo([])).toEqual([]);
    expect(visibleTo(["members.member.manage_lifetime"])).toEqual([]);
  });

  it("never shows an app without one of its permissions", () => {
    for (const key of ALL_PERMISSION_KEYS) {
      const groups = buildAdminNavGroups([key], date);
      for (const item of groups.flatMap((group) => group.items)) {
        if (!item.visible) continue;
        if (item.to === "/admin") {
          expect(key).not.toBe("members.member.manage_lifetime");
        } else {
          expect(item.permissions.includes(key)).toBe(true);
        }
      }
    }
  });

  it("hides apps whose association feature is disabled", () => {
    const disabled = {
      ...date,
      features: { ...date.features, booking: false, instagram: false },
    };
    const visible = visibleTo(ALL_PERMISSION_KEYS, disabled);
    expect(visible).not.toContain("/admin/booking");
    expect(visible).not.toContain("/admin/instagram");
  });

  it("shows Overview and an enabled app when its permission is granted", () => {
    const news = ADMIN_NAV_GROUPS.flatMap((group) => group.items).find(
      (item) => item.to === "/admin/news",
    );
    const permission = news?.permissions[0];
    if (!permission) throw new Error("news nav item has no permission");

    const visible = visibleTo([permission], date);
    expect(visible).toContain("/admin");
    expect(visible).toContain("/admin/news");
    expect(visible).not.toContain("/admin/gallery");
  });

  it("lists Pages and Navigation as separate sidebar items gated by their own permissions and feature flags", () => {
    // Both granted -> both sidebar entries are visible independently
    const both = visibleTo(["pages.page.view", "pages.navigation.view"], date);
    expect(both).toContain("/admin/pages");
    expect(both).toContain("/admin/navigation");

    // Pages-only permission -> only /admin/pages
    const pagesOnly = visibleTo(["pages.page.view"], date);
    expect(pagesOnly).toContain("/admin/pages");
    expect(pagesOnly).not.toContain("/admin/navigation");

    // Navigation-only permission -> only /admin/navigation
    const navOnly = visibleTo(["pages.navigation.view"], date);
    expect(navOnly).toContain("/admin/navigation");
    expect(navOnly).not.toContain("/admin/pages");

    // Pages feature disabled, Navigation enabled -> only /admin/navigation
    const pagesDisabled = {
      ...date,
      features: { ...date.features, pages: false, navigation: true },
    };
    const visibleWithPagesOff = visibleTo(
      ["pages.page.view", "pages.navigation.view"],
      pagesDisabled,
    );
    expect(visibleWithPagesOff).toContain("/admin/navigation");
    expect(visibleWithPagesOff).not.toContain("/admin/pages");

    // Navigation feature disabled, Pages enabled -> only /admin/pages
    const navDisabled = {
      ...date,
      features: { ...date.features, pages: true, navigation: false },
    };
    const visibleWithNavOff = visibleTo(["pages.page.view", "pages.navigation.view"], navDisabled);
    expect(visibleWithNavOff).toContain("/admin/pages");
    expect(visibleWithNavOff).not.toContain("/admin/navigation");

    // Both features disabled -> both hidden
    const bothDisabled = {
      ...date,
      features: { ...date.features, pages: false, navigation: false },
    };
    const visibleWithBothOff = visibleTo(
      ["pages.page.view", "pages.navigation.view"],
      bothDisabled,
    );
    expect(visibleWithBothOff).not.toContain("/admin/pages");
    expect(visibleWithBothOff).not.toContain("/admin/navigation");
  });

  it("derives nav labels and top-level breadcrumb segments from ADMIN_APP_GROUPS with no duplicate routes", () => {
    const routes = ADMIN_APP_GROUPS.flatMap((group) => group.items.map((item) => item.to));
    expect(new Set(routes).size).toBe(routes.length);

    for (const locale of ["en", "sv", "fi"] as const) {
      const copy = ADMIN_COPY_BY_LOCALE[locale];
      for (const group of ADMIN_APP_GROUPS) {
        expect(copy.groups[group.label.en]).toBe(group.label[locale]);
        for (const item of group.items) {
          expect(copy.nav[item.label.en]).toBe(item.label[locale]);
        }
      }
      expect(copy.nav["Ad banners"]).toBe(copy.nav.Sponsors);
      expect(copy.segments.ads).toBe(copy.nav.Sponsors);
      expect(copy.segments.exams).toBe(copy.nav["Exam bank"]);
    }
  });
});
