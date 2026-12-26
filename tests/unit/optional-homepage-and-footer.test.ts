import { defaultAssociationConfig } from "@associations/default";
import {
  AssociationConfigSchema,
  type AssociationFeatures,
  hasAssociationHomepage,
  isSafeHomepageRedirectTarget,
  normalizeHomepageRedirectTarget,
  resolveAssociationAddressLine1,
  resolveAssociationHomePath,
} from "@associations/schema";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SiteFooter } from "@/components/layout/SiteFooter";
import {
  resolveHeaderHomePath,
  resolveLoginRedirectTarget,
} from "@/components/layout/site-chrome-helpers";
import { buildRootRedirectResponse, resolveRootRedirectPath } from "@/platform/features";

const ALL_FEATURES_OFF: Record<keyof AssociationFeatures, false> = {
  news: false,
  events: false,
  registrationTerms: false,
  polls: false,
  pages: false,
  navigation: false,
  ads: false,
  gallery: false,
  exambank: false,
  archive: false,
  publications: false,
  billing: false,
  booking: false,
  expenses: false,
  alumni: false,
  attendance: false,
  ctf: false,
  klotterplanket: false,
  lucia: false,
  harassment: false,
  feedback: false,
  functionaries: false,
  instagram: false,
  lunchWidget: false,
  membersSignup: false,
  titleShine: false,
  aprilFools: false,
  archiveRequiresEligibility: false,
  functionariesAnonymousFilters: false,
};

function buildSingleAppConfig(overrides: {
  redirectTo?: string;
  footerStyle?: "full" | "minimal" | "none";
  enabledFeature: "ctf" | "events";
  includeAddress?: boolean;
}) {
  const features: AssociationFeatures = {
    ...ALL_FEATURES_OFF,
    [overrides.enabledFeature]: true,
  };

  return AssociationConfigSchema.parse({
    id: `standalone-${overrides.enabledFeature}`,
    name: `Standalone ${overrides.enabledFeature.toUpperCase()}`,
    fullName: `Standalone ${overrides.enabledFeature.toUpperCase()} Portal`,
    shortName: overrides.enabledFeature.toUpperCase(),
    siteUrl: `https://${overrides.enabledFeature}.example.org`,
    email: `contact@${overrides.enabledFeature}.example.org`,
    ...(overrides.includeAddress
      ? {
          address: {
            line1: "Example Street 1",
            postalCode: "20500 Åbo",
          },
        }
      : {}),
    defaultLocale: "en",
    locales: ["en"],
    staffGroups: ["Admin"],
    palette: defaultAssociationConfig.palette,
    homepage: overrides.redirectTo ? { redirectTo: overrides.redirectTo } : {},
    footer: overrides.footerStyle ? { style: overrides.footerStyle } : {},
    features,
  });
}

describe("optional homepage and footer configuration", () => {
  it("parses a standalone single-app config without address, hero, or homepage content", () => {
    const ctfOnly = buildSingleAppConfig({
      enabledFeature: "ctf",
      redirectTo: "/ctf/",
      footerStyle: "none",
    });

    expect(ctfOnly.address).toBeUndefined();
    expect(ctfOnly.hero).toBeUndefined();
    expect(ctfOnly.homepage.redirectTo).toBe("/ctf");
    expect(ctfOnly.footer.style).toBe("none");
    expect(ctfOnly.features.membersSignup).toBe(false);
    expect(ctfOnly.features.navigation).toBe(false);
    expect(Object.entries(ctfOnly.features).filter(([, enabled]) => enabled)).toEqual([
      ["ctf", true],
    ]);
    expect(hasAssociationHomepage(ctfOnly)).toBe(false);
    expect(resolveAssociationHomePath(ctfOnly)).toBe("/ctf");
    expect(resolveRootRedirectPath(ctfOnly)).toBe("/ctf");
    expect(resolveHeaderHomePath(ctfOnly)).toBe("/ctf");
    expect(resolveAssociationAddressLine1(ctfOnly.address, "en")).toBe("");
  });

  it("defaults footer.style to full and preserves existing homepage behavior when redirectTo is unset", () => {
    expect(defaultAssociationConfig.footer.style).toBe("full");
    expect(defaultAssociationConfig.homepage.redirectTo).toBeUndefined();
    expect(hasAssociationHomepage(defaultAssociationConfig)).toBe(true);
    expect(resolveAssociationHomePath(defaultAssociationConfig)).toBe("/");
    expect(resolveRootRedirectPath(defaultAssociationConfig)).toBeNull();
    expect(resolveHeaderHomePath(defaultAssociationConfig)).toBe("/");
  });

  it("validates and normalizes homepage.redirectTo targets safely", () => {
    expect(isSafeHomepageRedirectTarget("/events")).toBe(true);
    expect(isSafeHomepageRedirectTarget("/ctf/")).toBe(true);
    expect(isSafeHomepageRedirectTarget("/pages/about")).toBe(true);
    expect(normalizeHomepageRedirectTarget("/events///")).toBe("/events");

    const unsafeTargets = [
      "",
      "/",
      "/admin",
      "/admin/",
      "/admin/events",
      "/ADMIN",
      "//evil.example",
      "https://evil.example/events",
      "events",
      "/events/../admin",
      "/events/..",
      "/events?foo=1",
      "/events#top",
      "/events\\admin",
      "/events\nLocation: https://evil.example",
    ];
    for (const target of unsafeTargets) {
      expect(isSafeHomepageRedirectTarget(target), `expected unsafe: ${target}`).toBe(false);
      expect(() =>
        AssociationConfigSchema.parse({
          ...defaultAssociationConfig,
          homepage: { redirectTo: target },
        }),
      ).toThrow();
    }
  });

  it("fails safe to null for disabled features, /admin, and legacy redirects that loop back to /", () => {
    const misconfigured = buildSingleAppConfig({
      enabledFeature: "ctf",
      redirectTo: "/events",
    });

    expect(misconfigured.homepage.redirectTo).toBe("/events");
    expect(resolveRootRedirectPath(misconfigured)).toBeNull();
    expect(resolveHeaderHomePath(misconfigured)).toBe("/");

    // Legacy routes that redirect back to `/` (/lunch, /ads, encoded variants) must never loop
    for (const loopingTarget of ["/lunch", "/ads", "/%6cunch", "/%61ds"]) {
      const loopingConfig = {
        ...defaultAssociationConfig,
        homepage: { ...defaultAssociationConfig.homepage, redirectTo: loopingTarget },
      };
      expect(resolveRootRedirectPath(loopingConfig), loopingTarget).toBeNull();
      const rootUrl = new URL("https://example.org/");
      expect(
        buildRootRedirectResponse(new Request(rootUrl, { method: "GET" }), rootUrl, loopingConfig),
        loopingTarget,
      ).toBeNull();
    }

    // Legacy route targeting a disabled feature (/archive/pictures -> /gallery, /members/signup -> /signup)
    const legacyDisabledGallery = buildSingleAppConfig({
      enabledFeature: "ctf",
      redirectTo: "/archive/pictures",
    });
    expect(resolveRootRedirectPath(legacyDisabledGallery)).toBeNull();

    const legacyDisabledSignup = buildSingleAppConfig({
      enabledFeature: "ctf",
      redirectTo: "/members/signup",
    });
    expect(resolveRootRedirectPath(legacyDisabledSignup)).toBeNull();

    // Defensive check if /admin or encoded /admin bypasses schema parsing
    for (const adminTarget of ["/admin", "/admin/events", "/%61dmin"]) {
      const adminConfig = {
        ...defaultAssociationConfig,
        homepage: { ...defaultAssociationConfig.homepage, redirectTo: adminTarget },
      };
      expect(resolveRootRedirectPath(adminConfig), adminTarget).toBeNull();
    }

    // Safe non-feature-gated public path still works
    const loginRedirect = buildSingleAppConfig({
      enabledFeature: "ctf",
      redirectTo: "/login",
    });
    expect(resolveRootRedirectPath(loginRedirect)).toBe("/login");
  });

  it("builds 302 root redirect responses for GET/HEAD / while preserving query strings", () => {
    const eventsOnly = buildSingleAppConfig({
      enabledFeature: "events",
      redirectTo: "/events",
    });

    const getUrl = new URL("https://events.example.org/?utm_source=poster&assoc=standalone-events");
    const getRes = buildRootRedirectResponse(
      new Request(getUrl, { method: "GET" }),
      getUrl,
      eventsOnly,
    );
    expect(getRes?.status).toBe(302);
    expect(getRes?.headers.get("location")).toBe(
      "/events?utm_source=poster&assoc=standalone-events",
    );

    const headUrl = new URL("https://events.example.org/");
    const headRes = buildRootRedirectResponse(
      new Request(headUrl, { method: "HEAD" }),
      headUrl,
      eventsOnly,
    );
    expect(headRes?.status).toBe(302);
    expect(headRes?.headers.get("location")).toBe("/events");

    // Non-GET/HEAD or non-root paths do not redirect
    expect(
      buildRootRedirectResponse(new Request(headUrl, { method: "POST" }), headUrl, eventsOnly),
    ).toBeNull();
    const otherUrl = new URL("https://events.example.org/events");
    expect(
      buildRootRedirectResponse(new Request(otherUrl, { method: "GET" }), otherUrl, eventsOnly),
    ).toBeNull();

    // Unset redirectTo or disabled feature target does not redirect
    expect(
      buildRootRedirectResponse(
        new Request(headUrl, { method: "GET" }),
        headUrl,
        defaultAssociationConfig,
      ),
    ).toBeNull();
    const disabledTarget = buildSingleAppConfig({
      enabledFeature: "ctf",
      redirectTo: "/events",
    });
    expect(
      buildRootRedirectResponse(new Request(headUrl, { method: "GET" }), headUrl, disabledTarget),
    ).toBeNull();
  });

  it("resolves login redirect fallback to the association canonical home path", () => {
    expect(resolveLoginRedirectTarget("/login", "/ctf")).toBe("/ctf");
    expect(resolveLoginRedirectTarget("", "/ctf")).toBe("/ctf");
    expect(resolveLoginRedirectTarget("/ctf/spring-2026", "/ctf")).toBe("/ctf/spring-2026");
  });

  it("renders full, minimal, and none footer presets safely with or without address", () => {
    const noFooter = buildSingleAppConfig({
      enabledFeature: "ctf",
      redirectTo: "/ctf",
      footerStyle: "none",
    });
    expect(
      renderToStaticMarkup(createElement(SiteFooter, { association: noFooter, year: 2026 })),
    ).toBe("");

    const minimalFooter = buildSingleAppConfig({
      enabledFeature: "ctf",
      redirectTo: "/ctf",
      footerStyle: "minimal",
      includeAddress: true,
    });
    const minimalHtml = renderToStaticMarkup(
      createElement(SiteFooter, { association: minimalFooter, locale: "en", year: 2026 }),
    );
    expect(minimalHtml).toContain("<footer");
    expect(minimalHtml).toContain("2026");
    expect(minimalHtml).not.toContain("Example Street 1");
    expect(minimalHtml).not.toContain("contact@ctf.example.org");

    const fullWithoutAddress = buildSingleAppConfig({
      enabledFeature: "events",
      redirectTo: "/events",
      footerStyle: "full",
      includeAddress: false,
    });
    const fullNoAddressHtml = renderToStaticMarkup(
      createElement(SiteFooter, { association: fullWithoutAddress, locale: "en", year: 2026 }),
    );
    expect(fullNoAddressHtml).toContain("contact@events.example.org");
    expect(fullNoAddressHtml).not.toContain("Address:");
  });
});
