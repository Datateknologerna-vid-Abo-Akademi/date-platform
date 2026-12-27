import fs from "node:fs";
import path from "node:path";
import { defaultAssociationConfig } from "@associations/index";
import { describe, expect, it } from "vitest";
import {
  ADMIN_HELP_CATALOG,
  ADMIN_HELP_CONCEPTS,
  ADMIN_HELP_SEARCH_CHIPS,
  ADMIN_HELP_STARTER_PATHS,
  ADMIN_HELP_UI_COPY,
  buildAdminTourSteps,
  buildSpotlightRect,
  COMMON_PAGE_TOUR_STEPS,
  computeTourCardLayout,
  filterHelpEntriesByQuery,
  getAccessibleHelpEntries,
  getAccessibleStarterPaths,
  getAdminHelpEntry,
  getAdminPageKind,
  getAdminSubpageIntro,
  getAdminSubpageSegment,
  getRelatedHelpEntries,
  SHELL_TOUR_STEPS,
  searchHelpEntries,
  summarizeAdminHelpAccess,
} from "@/features/admin/help";
import { ADMIN_HELP_TRIGGER_COPY } from "@/features/admin/help/trigger-copy";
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
  it("validates every registered ADMIN_HELP_CATALOG entry with thorough trilingual content", () => {
    // Custom help entries are opt-in: apps without a catalog entry fall back to generic
    // help and common page tours (run `pnpm i18n:audit` to list apps without custom help).
    const knownNavPrefixes = new Set(
      ADMIN_NAV_GROUPS.flatMap((group) => group.items.map((item) => item.to)),
    );
    expect(ADMIN_HELP_CATALOG.length).toBeGreaterThan(0);

    for (const entry of ADMIN_HELP_CATALOG) {
      expect(
        knownNavPrefixes.has(entry.prefix),
        `help entry ${entry.prefix} does not match any ADMIN_NAV_GROUPS route`,
      ).toBe(true);
      expect(entry.tasks.length, `${entry.prefix} tasks`).toBeGreaterThan(0);

      const seenStepIds = new Set<string>();
      for (const tourStep of entry.tourSteps ?? []) {
        expect(seenStepIds.has(tourStep.id), `duplicate tour step id ${tourStep.id}`).toBe(false);
        seenStepIds.add(tourStep.id);
      }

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

        for (const [subpageKey, subpageIntro] of Object.entries(entry.subpageIntros ?? {})) {
          expect(
            subpageIntro.title[locale].trim().length,
            `${entry.prefix}/${subpageKey} title ${locale}`,
          ).toBeGreaterThan(2);
          expect(
            subpageIntro.body[locale].trim().length,
            `${entry.prefix}/${subpageKey} body ${locale}`,
          ).toBeGreaterThan(15);
          assertNoFancyDashes(
            subpageIntro.title[locale],
            `${entry.prefix}/${subpageKey} title ${locale}`,
          );
          assertNoFancyDashes(
            subpageIntro.body[locale],
            `${entry.prefix}/${subpageKey} body ${locale}`,
          );
          if (subpageIntro.tip) {
            assertNoFancyDashes(
              subpageIntro.tip[locale],
              `${entry.prefix}/${subpageKey} tip ${locale}`,
            );
          }
        }

        for (const tourStep of entry.tourSteps ?? []) {
          expect(
            tourStep.title[locale].trim().length,
            `${tourStep.id} title ${locale}`,
          ).toBeGreaterThan(0);
          expect(
            tourStep.body[locale].trim().length,
            `${tourStep.id} body ${locale}`,
          ).toBeGreaterThan(0);
          assertNoFancyDashes(tourStep.title[locale], `${tourStep.id} title ${locale}`);
          assertNoFancyDashes(tourStep.body[locale], `${tourStep.id} body ${locale}`);
          if (tourStep.tip)
            assertNoFancyDashes(tourStep.tip[locale], `${tourStep.id} tip ${locale}`);
        }
      }
    }
  });

  it("keeps UI copy, trigger hint copy, onboarding concepts, starter paths, and shared tour steps clean across en, sv, and fi", () => {
    for (const locale of LOCALES) {
      const copy = ADMIN_HELP_UI_COPY[locale];
      const triggerCopy = ADMIN_HELP_TRIGGER_COPY[locale];
      expect(triggerCopy.hintTitle.trim().length).toBeGreaterThan(2);
      expect(triggerCopy.hintBody.trim().length).toBeGreaterThan(10);
      expect(triggerCopy.hintOpenCta.trim().length).toBeGreaterThan(2);
      expect(triggerCopy.hintDismissCta.trim().length).toBeGreaterThan(2);
      assertNoFancyDashes(JSON.stringify(triggerCopy), `trigger copy ${locale}`);
      expect(copy.tour.stepOf).toContain("{current}");
      expect(copy.tour.stepOf).toContain("{total}");
      expect(copy.guide.stepsDone).toContain("{done}");
      expect(copy.guide.stepsDone).toContain("{total}");
      assertNoFancyDashes(JSON.stringify(copy), `ui copy ${locale}`);

      for (const concept of ADMIN_HELP_CONCEPTS) {
        expect(concept.title[locale].trim().length).toBeGreaterThan(3);
        expect(concept.body[locale].trim().length).toBeGreaterThan(15);
        assertNoFancyDashes(concept.title[locale], `${concept.id} title ${locale}`);
        assertNoFancyDashes(concept.body[locale], `${concept.id} body ${locale}`);
      }

      for (const starter of ADMIN_HELP_STARTER_PATHS) {
        expect(starter.title[locale].trim().length).toBeGreaterThan(3);
        expect(starter.steps.length).toBeGreaterThan(0);
        assertNoFancyDashes(starter.title[locale], `${starter.id} title ${locale}`);
        assertNoFancyDashes(starter.description[locale], `${starter.id} desc ${locale}`);
        for (const step of starter.steps) {
          assertNoFancyDashes(step.text[locale], `${starter.id} step ${locale}`);
        }
      }

      for (const chip of ADMIN_HELP_SEARCH_CHIPS) {
        expect(chip.label[locale].trim().length).toBeGreaterThan(1);
        expect(chip.query[locale].trim().length).toBeGreaterThan(1);
        assertNoFancyDashes(chip.label[locale], `${chip.id} label ${locale}`);
      }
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

    // Apps without a custom catalog entry still resolve page kinds and generic tours.
    expect(getAdminHelpEntry("/admin/custom-tool")).toBeNull();
    expect(getAdminPageKind("/admin/custom-tool", null)).toBe("list");
    expect(getAdminPageKind("/admin/custom-tool/new", null)).toBe("create");
    expect(getAdminPageKind("/admin/custom-tool/settings", null)).toBe("subpage");
    expect(getAdminPageKind("/admin/custom-tool/item_1", null)).toBe("detail");
    expect(getAdminPageKind("/admin/settings/custom-tool", null)).toBe("list");
    expect(getAdminPageKind("/admin/settings/custom-tool/new", null)).toBe("create");
    expect(getAdminPageKind("/admin/settings/custom-tool/item_1", null)).toBe("detail");
    const genericListTour = buildAdminTourSteps({
      pathname: "/admin/custom-tool",
      locale: "en",
    });
    expect(genericListTour.length).toBeGreaterThan(0);
    const genericCreateTour = buildAdminTourSteps({
      pathname: "/admin/custom-tool/new",
      locale: "en",
    });
    expect(genericCreateTour.some((step) => step.id === "save-footer")).toBe(true);
  });

  it("builds context-appropriate and tab-aware visual tour steps per route and scope", () => {
    const overviewSteps = buildAdminTourSteps({ pathname: "/admin", locale: "en" });
    expect(overviewSteps[0]?.id).toBe("shell-sidebar");
    expect(overviewSteps.some((step) => step.id === "overview-stats")).toBe(true);
    expect(overviewSteps.some((step) => step.id === "shell-help-button")).toBe(true);

    const eventsListSteps = buildAdminTourSteps({ pathname: "/admin/events", locale: "sv" });
    expect(eventsListSteps[0]?.title).toBe("Evenemang");
    expect(eventsListSteps.some((step) => step.id === "events-list-filter")).toBe(true);
    expect(eventsListSteps.some((step) => step.id === "filter-bar")).toBe(false);
    expect(eventsListSteps.some((step) => step.id === "danger-zone")).toBe(false);

    const eventsDetailSteps = buildAdminTourSteps({
      pathname: "/admin/events/abc-123",
      locale: "en",
    });
    expect(eventsDetailSteps.some((step) => step.id === "event-registration-settings")).toBe(true);
    expect(eventsDetailSteps.some((step) => step.id === "event-attendees")).toBe(false);
    expect(eventsDetailSteps.some((step) => step.id === "language-tabs")).toBe(true);
    expect(eventsDetailSteps.some((step) => step.id === "danger-zone")).toBe(true);
    expect(eventsDetailSteps.some((step) => step.id === "filter-bar")).toBe(false);

    const eventsAttendeesSteps = buildAdminTourSteps({
      pathname: "/admin/events/abc-123",
      searchStr: "?tab=attendees",
      locale: "en",
    });
    expect(eventsAttendeesSteps.some((step) => step.id === "event-attendees")).toBe(true);
    expect(eventsAttendeesSteps.some((step) => step.id === "event-registration-settings")).toBe(
      false,
    );
    expect(eventsAttendeesSteps.some((step) => step.id === "save-footer")).toBe(false);

    const eventsFieldsSteps = buildAdminTourSteps({
      pathname: "/admin/events/abc-123",
      searchStr: "?tab=fields",
      locale: "en",
    });
    expect(eventsFieldsSteps.some((step) => step.id === "event-registration-fields")).toBe(true);
    expect(eventsFieldsSteps.some((step) => step.id === "event-attendees")).toBe(false);

    const shellOnly = buildAdminTourSteps({
      pathname: "/admin/events",
      locale: "en",
      scope: "shell",
    });
    expect(shellOnly.map((s) => s.id)).toEqual(SHELL_TOUR_STEPS.map((s) => s.id));
  });

  it("delivers tailored non-generic tours across all 17 nested subpages and all 6 tabbed detail views", () => {
    const nestedSubpages: Array<{ pathname: string; segment: string; expectedStepId: string }> = [
      {
        pathname: "/admin/booking/bookings",
        segment: "bookings",
        expectedStepId: "booking-bookings-table",
      },
      {
        pathname: "/admin/booking/settings",
        segment: "settings",
        expectedStepId: "booking-instructions",
      },
      {
        pathname: "/admin/attendance/polls",
        segment: "polls",
        expectedStepId: "attendance-polls-table",
      },
      {
        pathname: "/admin/attendance/guests",
        segment: "guests",
        expectedStepId: "attendance-guests-table",
      },
      {
        pathname: "/admin/news/categories",
        segment: "categories",
        expectedStepId: "news-categories-table",
      },
      {
        pathname: "/admin/exams/settings",
        segment: "settings",
        expectedStepId: "exams-access-settings",
      },
      {
        pathname: "/admin/functionaries/assignments",
        segment: "assignments",
        expectedStepId: "functionaries-assignments-table",
      },
      {
        pathname: "/admin/functionaries/history",
        segment: "history",
        expectedStepId: "functionaries-history-filter",
      },
      {
        pathname: "/admin/alumni/submissions",
        segment: "submissions",
        expectedStepId: "alumni-submissions-table",
      },
      {
        pathname: "/admin/feedback/settings",
        segment: "settings",
        expectedStepId: "feedback-recipients",
      },
      {
        pathname: "/admin/harassment/recipients",
        segment: "recipients",
        expectedStepId: "harassment-recipients",
      },
      {
        pathname: "/admin/expenses/signatures",
        segment: "signatures",
        expectedStepId: "expense-signatures-list",
      },
      {
        pathname: "/admin/billing/invoices",
        segment: "invoices",
        expectedStepId: "billing-invoices-table",
      },
      {
        pathname: "/admin/settings/agent-access/clients",
        segment: "clients",
        expectedStepId: "agent-clients-table",
      },
      {
        pathname: "/admin/settings/agent-access/tokens",
        segment: "tokens",
        expectedStepId: "agent-tokens-table",
      },
      {
        pathname: "/admin/settings/agent-access/audit",
        segment: "audit",
        expectedStepId: "agent-audit-table",
      },
      {
        pathname: "/admin/settings/agent-access/settings",
        segment: "settings",
        expectedStepId: "agent-dcr-settings",
      },
    ];

    const genericIds = new Set(["page-actions", "section-tabs", "filter-bar", "records-table"]);
    for (const entry of ADMIN_HELP_CATALOG) {
      if (entry.prefix === "/admin") continue;
      if ((entry.tourSteps ?? []).length === 0) continue;
      const rootSteps = buildAdminTourSteps({ pathname: entry.prefix, locale: "en" });
      expect(
        rootSteps.length,
        `${entry.prefix} root tour should have intro + tailored domain step(s)`,
      ).toBeGreaterThanOrEqual(2);
      for (const step of rootSteps) {
        expect(genericIds.has(step.id), `${entry.prefix} root leaked generic step ${step.id}`).toBe(
          false,
        );
      }
    }

    for (const item of nestedSubpages) {
      const entry = getAdminHelpEntry(item.pathname);
      expect(entry, `entry for ${item.pathname}`).not.toBeNull();
      expect(getAdminSubpageSegment(item.pathname, entry)).toBe(item.segment);
      expect(getAdminSubpageIntro(item.pathname, entry)).not.toBeNull();

      const steps = buildAdminTourSteps({ pathname: item.pathname, locale: "en" });
      expect(steps[0]?.id, `${item.pathname} intro`).toBe(
        `subpage-intro-${entry?.prefix}-${item.segment}`,
      );
      expect(
        steps.some((step) => step.id === item.expectedStepId),
        `${item.pathname} should include ${item.expectedStepId}`,
      ).toBe(true);
      for (const step of steps) {
        expect(genericIds.has(step.id), `${item.pathname} leaked generic step ${step.id}`).toBe(
          false,
        );
      }
    }

    // Nested detail routes (e.g. /admin/expenses/signatures/sig_1) must stay scoped to the subpage
    const signatureDetailSteps = buildAdminTourSteps({
      pathname: "/admin/expenses/signatures/sig_1",
      locale: "en",
    });
    expect(signatureDetailSteps[0]?.id).toBe("subpage-intro-/admin/expenses-signatures");
    expect(signatureDetailSteps.some((s) => s.id === "expense-workflow")).toBe(false);

    // Tabbed detail views resolve dedicated tab-specific spotlight steps
    const tabbedViews: Array<{ pathname: string; searchStr: string; expectedStepId: string }> = [
      {
        pathname: "/admin/events/evt_1",
        searchStr: "?tab=attendees",
        expectedStepId: "event-attendees",
      },
      {
        pathname: "/admin/events/evt_1",
        searchStr: "?tab=fields",
        expectedStepId: "event-registration-fields",
      },
      {
        pathname: "/admin/booking/room_1",
        searchStr: "?tab=closures",
        expectedStepId: "booking-room-closures",
      },
      {
        pathname: "/admin/archive/col_1",
        searchStr: "?tab=documents",
        expectedStepId: "archive-documents",
      },
      { pathname: "/admin/exams/course_1", searchStr: "?tab=files", expectedStepId: "exam-files" },
      {
        pathname: "/admin/publications/pub_1",
        searchStr: "?tab=issues",
        expectedStepId: "publication-issues",
      },
    ];
    for (const view of tabbedViews) {
      const steps = buildAdminTourSteps({
        pathname: view.pathname,
        searchStr: view.searchStr,
        locale: "en",
      });
      expect(
        steps.some((s) => s.id === view.expectedStepId),
        `${view.pathname}${view.searchStr} missing ${view.expectedStepId}`,
      ).toBe(true);
    }
  });

  it("restricts directory entries, starter paths, and related sections strictly to permitted and enabled apps", () => {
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

    const starterPaths = getAccessibleStarterPaths(accessible);
    expect(starterPaths.some((p) => p.id === "starter-events")).toBe(true);
    expect(starterPaths.some((p) => p.id === "starter-expenses")).toBe(false);
    const eventsPath = starterPaths.find((p) => p.id === "starter-events");
    expect(eventsPath?.prefixes).toEqual(["/admin/events"]);
    expect(eventsPath?.steps.some((step) => step.text.en.includes("Billing"))).toBe(false);
    expect(eventsPath?.steps.some((step) => step.text.en.includes("Gallery"))).toBe(false);

    // Feature flags disable guides and starter steps even when the user holds permissions for those apps
    const billingOffFeatures = {
      features: {
        ...ALL_FEATURES_ON.features,
        billing: false,
        gallery: false,
        harassment: false,
        feedback: false,
        ads: false,
      },
    };
    const widePermissions: PermissionKey[] = [
      "events.event.view",
      "billing.config.view",
      "gallery.album.view",
      "harassment.report.view",
      "feedback.submission.view",
      "ads.banner.view",
      "pages.page.view",
      "members.member.view",
    ];
    const flaggedNav = buildAdminNavGroups(widePermissions, billingOffFeatures);
    const flaggedAccessible = getAccessibleHelpEntries(
      flaggedNav,
      widePermissions,
      billingOffFeatures,
    );
    const flaggedPrefixes = flaggedAccessible.map((e) => e.prefix);
    expect(flaggedPrefixes).toContain("/admin/events");
    expect(flaggedPrefixes).not.toContain("/admin/billing");
    expect(flaggedPrefixes).not.toContain("/admin/gallery");
    expect(flaggedPrefixes).not.toContain("/admin/harassment");
    expect(flaggedPrefixes).not.toContain("/admin/feedback");
    expect(flaggedPrefixes).not.toContain("/admin/ads");

    const flaggedStarters = getAccessibleStarterPaths(flaggedAccessible);
    const flaggedEventsStarter = flaggedStarters.find((p) => p.id === "starter-events");
    expect(flaggedEventsStarter?.prefixes).toEqual(["/admin/events"]);
    expect(flaggedEventsStarter?.steps.some((s) => s.text.en.includes("Billing"))).toBe(false);
    const flaggedWebsiteStarter = flaggedStarters.find((p) => p.id === "starter-website");
    expect(flaggedWebsiteStarter?.steps.some((s) => s.text.en.includes("Sponsors"))).toBe(false);
    const flaggedHandoverStarter = flaggedStarters.find((p) => p.id === "starter-members-handover");
    expect(flaggedHandoverStarter?.steps.some((s) => s.text.en.includes("notification"))).toBe(
      false,
    );

    const pagesRelated = getRelatedHelpEntries(getAdminHelpEntry("/admin/pages"), accessible);
    expect(pagesRelated).toEqual([]);
  });

  it("summarizes live user access capabilities accurately including read-only and lifetime scope", () => {
    const readOnlyEvents = summarizeAdminHelpAccess("/admin/events", ["events.event.view"], "en");
    expect(readOnlyEvents?.isReadOnly).toBe(true);
    expect(readOnlyEvents?.hasRestrictedActions).toBe(true);
    expect(readOnlyEvents?.allGranted).toBe(false);
    expect(readOnlyEvents?.capabilities.find((c) => c.id === "view")?.granted).toBe(true);
    expect(readOnlyEvents?.capabilities.find((c) => c.id === "publish")?.granted).toBe(false);

    const lifetimeMembers = summarizeAdminHelpAccess(
      "/admin/members",
      ["members.member.view", "members.member.add", "members.member.manage_lifetime"],
      "sv",
    );
    expect(lifetimeMembers?.lifetimeScoped).toBe(true);
    expect(lifetimeMembers?.capabilities.find((c) => c.id === "create")?.granted).toBe(false);
    expect(lifetimeMembers?.capabilities.find((c) => c.id === "groups")?.granted).toBe(false);

    const overviewAccess = summarizeAdminHelpAccess("/admin", ["events.event.view"], "en");
    expect(overviewAccess).toBeNull();
  });

  it("supports multi-word full-text search across steps, rules, and keywords with match snippets", () => {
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

    // Multi-word queries that span title/steps/keywords
    const reset2fa = searchHelpEntries(ADMIN_HELP_CATALOG, "reset 2fa", "en");
    expect(reset2fa[0]?.entry.prefix).toBe("/admin/members");
    expect(reset2fa[0]?.matchedTaskTitles.length).toBeGreaterThan(0);

    const invoiceCsv = searchHelpEntries(ADMIN_HELP_CATALOG, "invoice csv", "en");
    expect(invoiceCsv.map((m) => m.entry.prefix)).toContain("/admin/billing");
    expect(invoiceCsv.map((m) => m.entry.prefix)).toContain("/admin/events");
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

  it("keeps admin-help stylesheets strictly scoped without bare element selectors", () => {
    for (const filename of ["admin-help.css", "admin-help-panels.css"]) {
      const cssPath = path.resolve(import.meta.dirname, "../../src/styles", filename);
      const css = fs.readFileSync(cssPath, "utf8");
      const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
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
      expect(selectors.length, `${filename} selectors`).toBeGreaterThan(5);
      for (const group of selectors) {
        for (const selector of group.split(",")) {
          const trimmed = selector.trim();
          if (!trimmed) continue;
          expect(
            trimmed.startsWith(".admin-help") || trimmed.startsWith(".admin-shell"),
            `unscoped CSS selector in ${filename}: ${trimmed}`,
          ).toBe(true);
        }
      }
    }
  });
});
