import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { helsinkiDayEndIso, helsinkiDayStartIso } from "@/components/admin/admin-format";
import { isInternalPath } from "@/components/home/PartnerCarousel";
import { formatNewsPublishedAt } from "@/components/news/news-format";
import { formatFinnishDate } from "@/features/alumni/mapping";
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
});
