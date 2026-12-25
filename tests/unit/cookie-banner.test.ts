import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  getCookieConsentStorageKey,
  hasAcceptedCookieConsent,
  persistCookieConsent,
} from "@/components/layout/CookieBanner";

const ROOT = path.resolve(import.meta.dirname, "../..");

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    dump: () => Object.fromEntries(map),
  };
}

describe("CookieBanner storage helpers", () => {
  it("scopes consent keys per association id for backwards compatibility", () => {
    expect(getCookieConsentStorageKey("default")).toBe("cookie-consent:default");
    expect(getCookieConsentStorageKey("date")).toBe("cookie-consent:date");
  });

  it("reads and persists consent per association independently", () => {
    const store = createMemoryStorage();
    expect(hasAcceptedCookieConsent("date", store)).toBe(false);
    expect(hasAcceptedCookieConsent("kk", store)).toBe(false);

    expect(persistCookieConsent("date", store)).toBe(true);
    expect(hasAcceptedCookieConsent("date", store)).toBe(true);
    expect(hasAcceptedCookieConsent("kk", store)).toBe(false);
    expect(store.dump()).toEqual({ "cookie-consent:date": "1" });
  });

  it("handles missing or throwing storage gracefully without crashing", () => {
    const throwingStorage = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };

    expect(hasAcceptedCookieConsent("date", null)).toBe(false);
    expect(hasAcceptedCookieConsent("date", throwingStorage)).toBe(true);
    expect(persistCookieConsent("date", null)).toBe(false);
    expect(persistCookieConsent("date", throwingStorage)).toBe(false);
  });
});

describe("CookieBanner accessibility, theming, and print invariants", () => {
  const componentSrc = fs.readFileSync(
    path.join(ROOT, "src/components/layout/CookieBanner.tsx"),
    "utf8",
  );
  const stylesSrc = fs.readFileSync(path.join(ROOT, "src/styles/public-surfaces.css"), "utf8");
  const printSrc = fs.readFileSync(path.join(ROOT, "src/styles/print.css"), "utf8");

  it("wires data-cookie-banner='true' to match print.css", () => {
    expect(printSrc).toContain('[data-cookie-banner="true"]');
    expect(componentSrc).toContain('data-cookie-banner="true"');
  });

  it("avoids hardcoded Bootstrap light colors and uses association surface tokens", () => {
    expect(componentSrc).not.toContain("#f8f9fa");
    expect(componentSrc).not.toContain("#dee2e6");
    expect(componentSrc).not.toContain("#212529");
    expect(stylesSrc).toContain("background-color: var(--card)");
    expect(stylesSrc).toContain("color: var(--card-foreground)");
    expect(componentSrc).toContain("bg-[var(--assoc-button-bg)]");
    expect(componentSrc).toContain("text-[var(--assoc-button-fg)]");
  });

  it("uses localized accessible naming and respects reduced motion", () => {
    expect(componentSrc).not.toContain('aria-label="Cookie notice"');
    expect(componentSrc).toContain("aria-labelledby={titleId}");
    expect(componentSrc).toContain("m.cookie_banner_accept()");
    expect(stylesSrc).toContain("prefers-reduced-motion: reduce");
    expect(stylesSrc).toContain("safe-area-inset-bottom");
  });
});
