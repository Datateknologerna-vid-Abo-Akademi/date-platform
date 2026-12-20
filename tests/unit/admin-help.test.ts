import fs from "node:fs";
import path from "node:path";
import { defaultAssociationConfig } from "@associations/index";
import { describe, expect, it } from "vitest";
import {
  ADMIN_HELP_CATALOG,
  ADMIN_HELP_UI_COPY,
  buildAdminTourSteps,
  buildSpotlightRect,
  COMMON_PAGE_TOUR_STEPS,
  computeTourCardLayout,
  filterHelpEntriesByQuery,
  getAccessibleHelpEntries,
  getAdminHelpEntry,
  getAdminPageKind,
  SHELL_TOUR_STEPS,
} from "@/features/admin/help";
import { ADMIN_NAV_GROUPS, buildAdminNavGroups } from "@/features/admin/nav";
import type { PermissionKey } from "@/platform/permissions";

const LOCALES = ["en", "sv", "fi"] as const;

function assertNoFancyDashes(value: string, context: string) {
  expect(value.includes("\u2014") || value.includes("\u2013"), `dash in ${context}`).toBe(false);
}

const ALL_FEATURES_ON = {
  features: {
    ...defaultAssociationConfig.features,
    events: true,
    pages: true,
    navigation: true,
    expenses: true,
    harassment: true,
  },
};

describe("admin visual help catalog and tour engine", () => {
  it("covers every ADMIN_NAV_GROUPS item and split sub-section with thorough trilingual content", () => {
    for (const group of ADMIN_NAV_GROUPS) {
      for (const item of group.items) {
        const targets = item.sections?.length
          ? item.sections.map((section) => section.to)
          : [item.to];
        for (const target of targets) {
          const entry = getAdminHelpEntry(target);
          expect(entry, `missing help entry for ${target}`).not.toBeNull();
          expect(entry?.prefix).toBe(target);
        }
      }
    }

    for (const entry of ADMIN_HELP_CATALOG) {
      expect(entry.tasks.length, `${entry.prefix} tasks`).toBeGreaterThan(0);
      for (const locale of LOCALES) {
        expect(
          entry.summary[locale].trim().length,
          `${entry.prefix} summary ${locale}`,
        ).toBeGreaterThan(10);
        assertNoFancyDashes(entry.summary[locale], `${entry.prefix} summary ${locale}`);

        expect(entry.rules[locale].length, `${entry.prefix} rules ${locale}`).toBeGreaterThan(0);
        for (const rule of entry.rules[locale]) {
          assertNoFancyDashes(rule, `${entry.prefix} rule ${locale}`);
        }

        expect(
          entry.permissionsNote[locale].trim().length,
          `${entry.prefix} permissions ${locale}`,
        ).toBeGreaterThan(5);
        assertNoFancyDashes(entry.permissionsNote[locale], `${entry.prefix} perms ${locale}`);

        for (const task of entry.tasks) {
          expect(task.title[locale].trim().length, `${task.id} title ${locale}`).toBeGreaterThan(3);
          assertNoFancyDashes(task.title[locale], `${task.id} title ${locale}`);
          expect(task.steps[locale].length, `${task.id} steps ${locale}`).toBeGreaterThan(0);
          for (const step of task.steps[locale]) {
            assertNoFancyDashes(step, `${task.id} step ${locale}`);
          }
        }
      }
    }
  });

  it("keeps UI copy and shared tour steps clean across en, sv, and fi", () => {
    for (const locale of LOCALES) {
      const copy = ADMIN_HELP_UI_COPY[locale];
      expect(copy.tour.stepOf).toContain("{current}");
      expect(copy.tour.stepOf).toContain("{total}");
      assertNoFancyDashes(JSON.stringify(copy), `ui copy ${locale}`);
    }

    for (const step of [...SHELL_TOUR_STEPS, ...COMMON_PAGE_TOUR_STEPS]) {
      for (const locale of LOCALES) {
        expect(step.title[locale].trim().length).toBeGreaterThan(0);
        expect(step.body[locale].trim().length).toBeGreaterThan(0);
        assertNoFancyDashes(step.title[locale], `${step.id} title ${locale}`);
        assertNoFancyDashes(step.body[locale], `${step.id} body ${locale}`);
        if (step.tip) assertNoFancyDashes(step.tip[locale], `${step.id} tip ${locale}`);
      }
    }
  });

  it("classifies admin route kinds accurately", () => {
    expect(getAdminPageKind("/admin", getAdminHelpEntry("/admin"))).toBe("overview");
    expect(getAdminPageKind("/admin/events", getAdminHelpEntry("/admin/events"))).toBe("list");
    expect(getAdminPageKind("/admin/events/new", getAdminHelpEntry("/admin/events/new"))).toBe(
      "create",
    );
    expect(
      getAdminPageKind("/admin/events/evt_123", getAdminHelpEntry("/admin/events/evt_123")),
    ).toBe("detail");
    expect(
      getAdminPageKind("/admin/booking/bookings", getAdminHelpEntry("/admin/booking/bookings")),
    ).toBe("subpage");
    expect(
      getAdminPageKind(
        "/admin/booking/bookings/bk_1",
        getAdminHelpEntry("/admin/booking/bookings/bk_1"),
      ),
    ).toBe("detail");
    expect(
      getAdminPageKind(
        "/admin/settings/groups/new",
        getAdminHelpEntry("/admin/settings/groups/new"),
      ),
    ).toBe("create");
  });

  it("builds context-appropriate visual tour steps per route and scope", () => {
    const overviewSteps = buildAdminTourSteps({ pathname: "/admin", locale: "en" });
    expect(overviewSteps[0]?.id).toBe("shell-sidebar");
    expect(overviewSteps.some((step) => step.id === "overview-stats")).toBe(true);
    expect(overviewSteps.some((step) => step.id === "shell-help-button")).toBe(true);

    const eventsListSteps = buildAdminTourSteps({ pathname: "/admin/events", locale: "sv" });
    expect(eventsListSteps[0]?.title).toBe("Evenemang");
    expect(eventsListSteps.some((step) => step.id === "filter-bar")).toBe(true);
    expect(eventsListSteps.some((step) => step.id === "danger-zone")).toBe(false);

    const eventsDetailSteps = buildAdminTourSteps({
      pathname: "/admin/events/abc-123",
      locale: "en",
    });
    expect(eventsDetailSteps.some((step) => step.id === "language-tabs")).toBe(true);
    expect(eventsDetailSteps.some((step) => step.id === "danger-zone")).toBe(true);
    expect(eventsDetailSteps.some((step) => step.id === "filter-bar")).toBe(false);

    const shellOnly = buildAdminTourSteps({
      pathname: "/admin/events",
      locale: "en",
      scope: "shell",
    });
    expect(shellOnly.map((s) => s.id)).toEqual(SHELL_TOUR_STEPS.map((s) => s.id));
  });

  it("restricts directory entries strictly to permitted and enabled apps", () => {
    const limitedPermissions: PermissionKey[] = ["events.event.view", "pages.page.view"];
    const navGroups = buildAdminNavGroups(limitedPermissions, ALL_FEATURES_ON);
    const accessible = getAccessibleHelpEntries(navGroups, limitedPermissions, ALL_FEATURES_ON);
    const prefixes = accessible.map((entry) => entry.prefix);

    expect(prefixes).toContain("/admin");
    expect(prefixes).toContain("/admin/events");
    expect(prefixes).toContain("/admin/pages");
    expect(prefixes).not.toContain("/admin/navigation");
    expect(prefixes).not.toContain("/admin/expenses");
    expect(prefixes).not.toContain("/admin/harassment");
  });

  it("filters help entries by English, Swedish, and Finnish queries and keywords", () => {
    expect(
      filterHelpEntriesByQuery(ADMIN_HELP_CATALOG, "kölista", "sv").map((e) => e.prefix),
    ).toContain("/admin/events");
    expect(
      filterHelpEntriesByQuery(ADMIN_HELP_CATALOG, "faktura", "sv").map((e) => e.prefix),
    ).toContain("/admin/billing");
    expect(
      filterHelpEntriesByQuery(ADMIN_HELP_CATALOG, "gdpr", "en").map((e) => e.prefix),
    ).toContain("/admin/members");
    expect(
      filterHelpEntriesByQuery(ADMIN_HELP_CATALOG, "styrelsebyte", "sv").map((e) => e.prefix),
    ).toContain("/admin/settings/groups");
  });

  it("positions spotlight cutouts and tour cards safely inside desktop and mobile viewports", () => {
    const viewport = { width: 1440, height: 900 };
    const spotlight = buildSpotlightRect({ top: 120, left: 300, width: 500, height: 80 }, viewport);
    expect(spotlight.left).toBe(292);
    expect(spotlight.top).toBe(112);

    const desktopLayout = computeTourCardLayout({
      spotlight,
      viewport,
      cardWidth: 392,
      cardHeight: 280,
      preferred: "bottom",
    });
    expect(desktopLayout.placement).toBe("bottom");
    expect(desktopLayout.top).toBeGreaterThanOrEqual(spotlight.top + spotlight.height);
    expect(desktopLayout.left).toBeGreaterThanOrEqual(16);
    expect(desktopLayout.left + desktopLayout.width).toBeLessThanOrEqual(viewport.width - 16);

    const mobileViewport = { width: 390, height: 844 };
    const mobileSpotlight = buildSpotlightRect(
      { top: 90, left: 16, width: 358, height: 64 },
      mobileViewport,
    );
    const mobileLayout = computeTourCardLayout({
      spotlight: mobileSpotlight,
      viewport: mobileViewport,
      cardWidth: 392,
      cardHeight: 280,
    });
    expect(mobileLayout.placement).toBe("sheet");
    expect(mobileLayout.width).toBeLessThanOrEqual(mobileViewport.width - 32);

    const centered = computeTourCardLayout({
      spotlight: null,
      viewport,
      cardWidth: 392,
      cardHeight: 280,
    });
    expect(centered.placement).toBe("center");
  });

  it("keeps admin-help.css strictly scoped without bare element selectors", () => {
    const cssPath = path.resolve(import.meta.dirname, "../../src/styles/admin-help.css");
    const css = fs.readFileSync(cssPath, "utf8");
    const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
    // Extract selector lists outside declaration blocks (handling one level of @media nesting).
    let depth = 0;
    let buffer = "";
    const selectors: string[] = [];
    for (const ch of stripped) {
      if (ch === "{") {
        const candidate = buffer.trim();
        if (candidate && !candidate.startsWith("@")) {
          selectors.push(candidate);
        }
        buffer = "";
        depth++;
      } else if (ch === "}") {
        depth = Math.max(0, depth - 1);
        buffer = "";
      } else if (depth === 0 || (depth === 1 && !buffer.includes(":"))) {
        buffer += ch;
      }
    }
    expect(selectors.length).toBeGreaterThan(10);
    for (const group of selectors) {
      for (const selector of group.split(",")) {
        const trimmed = selector.trim();
        if (!trimmed) continue;
        expect(
          trimmed.startsWith(".admin-help") || trimmed.startsWith(".admin-shell"),
          `unscoped CSS selector in admin-help.css: ${trimmed}`,
        ).toBe(true);
      }
    }
  });
});
