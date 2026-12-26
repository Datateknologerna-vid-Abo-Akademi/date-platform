import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { helsinkiDayEndIso, helsinkiDayStartIso } from "@/components/admin/admin-format";
import { isInternalPath } from "@/components/home/PartnerCarousel";
import { performHeaderSignOut } from "@/components/layout/site-chrome-helpers";
import { formatNewsPublishedAt } from "@/components/news/news-format";
import { formatFinnishDate } from "@/features/alumni/mapping";
import { parseDocumentSearch } from "@/features/archive/document-search";
import { documentSearchSchema } from "@/features/archive/validation";
import {
  expenseStatusLabel,
  expenseStatusTone,
  formatExpenseStatus,
  formatPaymentMethod,
} from "@/features/expenses/validation";
import { functionarySectionLabel, functionaryYear } from "@/features/functionaries/validation";
import { subscriptionExpiryLabel } from "@/features/members/SubscriptionFields";

const ROOT = path.resolve(import.meta.dirname, "../..");

describe("Consolidated domain formatting helpers", () => {
  it("formats functionary section labels and Helsinki year", () => {
    expect(functionarySectionLabel({ isBoard: true, isTutor: true })).toBe("Board and tutor");
    expect(functionarySectionLabel({ isBoard: true, isTutor: false })).toBe("Board");
    expect(functionarySectionLabel({ isBoard: false, isTutor: true })).toBe("Tutor");
    expect(functionarySectionLabel({ isBoard: false, isTutor: false })).toBe("Functionary");
    expect(functionaryYear(new Date("2026-12-31T22:30:00Z"))).toBe(2027);
    expect(functionaryYear(new Date("2026-12-31T21:30:00Z"))).toBe(2026);
  });

  it("formats expense statuses, tones, and payment methods", () => {
    expect(formatExpenseStatus("approved", "sv")).toBe("Godkänd");
    expect(formatExpenseStatus("rejected", "fi")).toBe("Hylätty");
    expect(formatExpenseStatus("pending", "en")).toBe("Pending");
    expect(formatPaymentMethod("cash", "sv")).toBe("Kontant");
    expect(formatPaymentMethod("bank", "en")).toBe("Bank transfer");
    expect(expenseStatusLabel("approved")).toBe("Approved");
    expect(expenseStatusLabel("custom")).toBe("custom");
    expect(expenseStatusTone("pending")).toBe("warning");
    expect(expenseStatusTone("approved")).toBe("success");
    expect(expenseStatusTone("rejected")).toBe("neutral");
  });

  it("formats subscription expiry labels", () => {
    expect(
      subscriptionExpiryLabel({ doesExpire: false, renewalPeriod: null, renewalScale: null }),
    ).toBe("Livstid");
    expect(
      subscriptionExpiryLabel({ doesExpire: true, renewalPeriod: 1, renewalScale: "year" }),
    ).toBe("1 år");
    expect(
      subscriptionExpiryLabel({ doesExpire: true, renewalPeriod: 6, renewalScale: "month" }),
    ).toBe("6 månader");
  });

  it("computes Helsinki day start/end boundaries across DST transitions", () => {
    // Winter (UTC+2)
    expect(helsinkiDayStartIso("2026-01-15")).toBe("2026-01-14T22:00:00.000Z");
    expect(helsinkiDayEndIso("2026-01-15")).toBe("2026-01-15T21:59:59.999Z");
    // Summer (UTC+3)
    expect(helsinkiDayStartIso("2026-07-15")).toBe("2026-07-14T21:00:00.000Z");
    expect(helsinkiDayEndIso("2026-07-15")).toBe("2026-07-15T20:59:59.999Z");
    // Invalid dates
    expect(helsinkiDayStartIso("2026-02-30")).toBeUndefined();
    expect(helsinkiDayEndIso("bad")).toBeUndefined();
  });

  it("classifies internal same-origin paths accurately", () => {
    expect(isInternalPath("/events/annual-ball")).toBe(true);
    expect(isInternalPath("/")).toBe(true);
    expect(isInternalPath("//evil.example")).toBe(false);
    expect(isInternalPath("https://datateknologerna.org")).toBe(false);
  });

  it("formats Finnish alumni dates and news timestamps consistently", () => {
    const date = new Date("2026-12-14T21:50:00.000Z");
    expect(formatFinnishDate(date)).toBe("14.12.2026");
    expect(formatNewsPublishedAt(date, "sv")).toBe("14 december 2026 23:50");
    expect(formatNewsPublishedAt(date, "fi")).toBe("14. joulukuuta 2026 kello 23.50");
    expect(formatNewsPublishedAt(date, "en")).toBe("Dec. 14, 2026, 11:50 p.m.");
  });
});

describe("Bundle lazy-loading and admin lexicon invariants", () => {
  it("loads CKEditor CSS lazily inside loadCKEditor instead of top-level static import", () => {
    const src = fs.readFileSync(path.join(ROOT, "src/components/admin/ckeditor-field.tsx"), "utf8");
    expect(src).not.toMatch(/^\s*import\s+["']ckeditor5\/ckeditor5\.css["']/m);
    expect(src).toContain('import("ckeditor5/ckeditor5.css")');
  });

  it("does not bundle association hero SVGs into the app and lazy-loads trace animation hooks", () => {
    const src = fs.readFileSync(
      path.join(ROOT, "src/components/heroes/AssociationHero.tsx"),
      "utf8",
    );
    expect(src).not.toMatch(/\.svg\?raw/);
    expect(src).toContain('import("./use-sf-logo-animation")');
    expect(src).toContain('import("./use-hf-logo-animation")');
  });

  it("stores admin phrases in a single compact JSON dictionary and lazy-loads admin help", () => {
    const lexDir = path.join(ROOT, "src/features/admin/lexicon");
    const lexFiles = fs.readdirSync(lexDir).filter((f) => f.endsWith(".ts") && f !== "index.ts");
    expect(lexFiles).toEqual([]);
    const phrasesPath = path.join(ROOT, "src/features/admin/copy/phrases.json");
    expect(fs.existsSync(phrasesPath)).toBe(true);

    const adminRoute = fs.readFileSync(path.join(ROOT, "src/routes/admin/route.tsx"), "utf8");
    expect(adminRoute).not.toMatch(/import\s+\{[^}]*AdminHelpOverlay[^}]*\}\s+from/);
    expect(adminRoute).toContain('import("@/components/admin/help/AdminHelpOverlay")');
  });

  it("keeps admin copy, authClient, permissions catalogue, and association schemas out of eager public entry imports", () => {
    const siteHeader = fs.readFileSync(
      path.join(ROOT, "src/components/layout/SiteHeader.tsx"),
      "utf8",
    );
    expect(siteHeader).not.toMatch(/^\s*import\s+.*from\s+["']@\/platform\/auth\/client["']/m);
    expect(siteHeader).toContain('import("@/platform/auth/client")');
    expect(siteHeader).toContain('from "@associations/visibility"');
    expect(siteHeader).toContain('from "@/features/pages/public-navigation"');

    const platformFeatures = fs.readFileSync(path.join(ROOT, "src/platform/features.ts"), "utf8");
    expect(platformFeatures).not.toContain('from "@associations/index"');

    const paymentDraft = fs.readFileSync(
      path.join(ROOT, "src/features/members/subscription-payment-draft.ts"),
      "utf8",
    );
    expect(paymentDraft).not.toContain("./SubscriptionFields");
    expect(paymentDraft).not.toContain("@/features/admin/copy");

    const recipientsSearch = fs.readFileSync(
      path.join(ROOT, "src/components/admin/notification-recipients-search.ts"),
      "utf8",
    );
    expect(recipientsSearch).not.toContain("@/features/admin/copy");
    expect(recipientsSearch).not.toContain("@/components/admin/admin-ui");

    for (const rel of [
      "src/routes/admin/feedback.settings.tsx",
      "src/routes/admin/harassment.recipients.tsx",
    ]) {
      const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
      expect(src).toContain('from "@/components/admin/notification-recipients-search"');
    }

    for (const rel of ["src/routes/gallery/index.tsx", "src/routes/gallery/$slug.tsx"]) {
      const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
      expect(src).toContain('from "@/features/gallery/redirect-url"');
      expect(src).not.toContain('from "@/features/gallery/policy"');
    }

    const rootRoute = fs.readFileSync(path.join(ROOT, "src/routes/__root.tsx"), "utf8");
    expect(rootRoute).not.toContain("cdnjs.cloudflare.com");
    expect(rootRoute).not.toContain("font-awesome-line-awesome");
    expect(rootRoute).toContain("LineAwesomeSprite");

    const lineAwesomeSrc = fs.readFileSync(
      path.join(ROOT, "src/components/icons/line-awesome.tsx"),
      "utf8",
    );
    expect(lineAwesomeSrc).toContain("<symbol");
    expect(lineAwesomeSrc).toContain("<use href=");

    for (const rel of [
      "src/routes/events/$slug/index.tsx",
      "src/routes/events/$slug/change/index.tsx",
      "src/routes/events/$slug/change/$token.tsx",
      "src/routes/booking/index.tsx",
      "src/routes/ctf/$slug/$flagSlug.tsx",
      "src/routes/ctf/post-mortem/$slug.tsx",
    ]) {
      const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
      expect(src).toContain('from "@/features/events/display"');
      expect(src).not.toContain('from "@/features/events/validation"');
    }

    for (const rel of [
      "src/routes/admin/functionaries.assignments.new.tsx",
      "src/routes/admin/functionaries.assignments.index.tsx",
      "src/routes/admin/functionaries.history.tsx",
    ]) {
      const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
      expect(src).toContain('from "@/features/functionaries/display"');
      expect(src).not.toContain('from "@/features/functionaries/validation"');
    }

    const expensePdf = fs.readFileSync(path.join(ROOT, "src/features/expenses/pdf.ts"), "utf8");
    expect(expensePdf).not.toMatch(/^\s*import\s+(?!type\b)[^;]+from\s+["']pdf-lib["']/m);
    expect(expensePdf).toContain('import("pdf-lib")');

    const apiAppSrc = fs.readFileSync(path.join(ROOT, "src/api/app.ts"), "utf8");
    expect(apiAppSrc).not.toMatch(/^\s*import\s+.*from\s+["']@\/platform\/auth["']/m);
    expect(apiAppSrc).toContain('import("@/platform/auth")');

    const authSessionSrc = fs.readFileSync(path.join(ROOT, "src/platform/auth/session.ts"), "utf8");
    expect(authSessionSrc).not.toMatch(/^\s*import\s+.*createAuth.*from\s+["']\.\/index["']/m);
    expect(authSessionSrc).not.toContain('import("./index")');
    expect(authSessionSrc).not.toContain("createAuth(");
  });

  it("keeps parseDocumentSearch in parity with documentSearchSchema", () => {
    const cases: Array<Record<string, unknown>> = [
      {},
      { title__contains: "  minutes  ", collection: "board", sort: "-date", page: "2" },
      { collection: 42, sort: "title", page: 3 },
      { title__contains: "x".repeat(151), collection: "y".repeat(121), sort: "bogus", page: "0" },
      { collection: 1.5, page: "-4" },
      { collection: Number.MAX_SAFE_INTEGER + 1, page: Number.MAX_SAFE_INTEGER + 1 },
      { collection: -Number.MAX_SAFE_INTEGER - 1, page: "9007199254740992" },
    ];
    for (const input of cases) {
      const parsed = parseDocumentSearch(input);
      const schemaParsed = documentSearchSchema.parse(input);
      expect(parsed.title__contains).toBe(schemaParsed.title__contains);
      expect(parsed.collection).toBe(schemaParsed.collection);
      expect(parsed.sort).toBe(schemaParsed.sort);
      expect(parsed.page).toBe(schemaParsed.page);
    }
  });

  it("falls back to direct /api/auth/sign-out when the auth client chunk fails to load", async () => {
    const signOut = vi.fn(async () => ({ data: { success: true } }));
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));

    const normal = await performHeaderSignOut({
      loadAuthClient: async () => ({ signOut }),
      fetchSignOut: fetchMock as unknown as typeof fetch,
    });
    expect(normal).toEqual({ usedFallback: false, ok: true });
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();

    const fallback = await performHeaderSignOut({
      loadAuthClient: async () => {
        throw new Error("Failed to fetch dynamically imported module");
      },
      fetchSignOut: fetchMock as unknown as typeof fetch,
    });
    expect(fallback).toEqual({ usedFallback: true, ok: true });
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/sign-out", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });

    const failedBoth = await performHeaderSignOut({
      loadAuthClient: async () => {
        throw new Error("chunk 404");
      },
      fetchSignOut: (async () => {
        throw new Error("network down");
      }) as unknown as typeof fetch,
    });
    expect(failedBoth).toEqual({ usedFallback: true, ok: false });
  });
});
