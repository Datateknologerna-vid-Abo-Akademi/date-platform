import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getAdminFeatureForPath, getPublicFeatureForPath } from "@/platform/features";
import {
  ADMIN_LOCALE_COOKIE,
  getActiveLocale,
  getAdminLocale,
  resolveAdminLocale,
  setActiveLocaleSurface,
  switchAdminLocale,
  switchLocale,
} from "@/platform/i18n";
import { foldIcsLine } from "@/platform/ics";
import {
  type B2StorageConfig,
  deleteMediaObjectsBestEffort,
  hasB2Credentials,
} from "@/platform/storage";
import { validateDirectUploadRequest } from "@/platform/storage/uploads";
import { mapDjangoDumpToD1Sql } from "../../scripts/migrate-from-django/mappers";
import type { DjangoDumpObject } from "../../scripts/migrate-from-django/types";
import { TEST_ASSOCIATIONS as ASSOCIATIONS } from "../fixtures/associations";

const baseB2Config: B2StorageConfig = {
  B2_ENDPOINT_URL: "https://s3.eu-central-003.backblazeb2.com",
  B2_REGION: "eu-central-003",
  B2_PUBLIC_BUCKET: "date-media-public",
  B2_PRIVATE_BUCKET: "date-media-private",
  B2_PUBLIC_PREFIX: "date/public",
  B2_PRIVATE_PREFIX: "date/media",
  B2_ACCESS_KEY_ID: "003testkeyid000000000001",
  B2_SECRET_ACCESS_KEY: "K003testsecretkeyvalueforunitests000000",
};

describe("Shared B2 storage helpers", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("detects B2 credentials accurately", () => {
    expect(hasB2Credentials(baseB2Config)).toBe(true);
    expect(hasB2Credentials({ B2_ACCESS_KEY_ID: "key", B2_SECRET_ACCESS_KEY: "" })).toBe(false);
    expect(hasB2Credentials({ B2_ACCESS_KEY_ID: undefined, B2_SECRET_ACCESS_KEY: "sec" })).toBe(
      false,
    );
    expect(hasB2Credentials({})).toBe(false);
  });

  it("skips deletions when B2 credentials are missing", async () => {
    const fetchSpy = vi.fn<typeof fetch>();
    globalThis.fetch = fetchSpy;

    await deleteMediaObjectsBestEffort(
      { ...baseB2Config, B2_ACCESS_KEY_ID: undefined, B2_SECRET_ACCESS_KEY: undefined },
      [{ visibility: "private", key: "gallery/2026/a.jpg" }],
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("deduplicates valid keys, skips unsafe or wrong-prefix keys, respects concurrency, and swallows errors", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const requestedUrls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      requestedUrls.push(url);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight--;
      if (url.includes("fail.jpg")) {
        return new Response("Forbidden", { status: 403 });
      }
      if (url.includes("throw.jpg")) {
        throw new Error("Network failure");
      }
      return new Response(null, { status: 204 });
    }) as typeof fetch;

    await deleteMediaObjectsBestEffort(
      baseB2Config,
      [
        { visibility: "private", key: "gallery/2026/1.jpg" },
        { visibility: "private", key: " gallery/2026/1.jpg " }, // duplicate
        { visibility: "public", key: "gallery/2026/1.jpg" }, // distinct visibility
        { visibility: "private", key: "gallery/2026/fail.jpg" },
        { visibility: "private", key: "gallery/2026/throw.jpg" },
        { visibility: "private", key: "gallery/2026/2.jpg" },
        { visibility: "private", key: "gallery/2026/3.jpg" },
        { visibility: "private", key: "gallery/2026/4.jpg" },
        { visibility: "private", key: "gallery/../secrets/5.jpg" }, // unsafe
        { visibility: "private", key: "archive/other/6.jpg" }, // wrong prefix
        { visibility: "private", key: null },
        { visibility: "private", key: undefined },
      ],
      { concurrency: 2, requiredPrefix: "gallery/" },
    );

    expect(requestedUrls).toHaveLength(7);
    expect(maxInFlight).toBeLessThanOrEqual(2);
    expect(requestedUrls.some((url) => url.includes("secrets"))).toBe(false);
    expect(requestedUrls.some((url) => url.includes("archive/other"))).toBe(false);
  });

  it("reuses isSafeStorageKey in validateDirectUploadRequest without changing error codes", () => {
    expect(
      validateDirectUploadRequest({
        scope: "gallery",
        relativeKey: "gallery/2026/%2e%2e/evil.png",
        contentType: "image/png",
      }),
    ).toEqual({ ok: false, code: "invalid_key" });

    expect(
      validateDirectUploadRequest({
        scope: "gallery",
        relativeKey: "gallery/2026/bad\x07name.png",
        contentType: "image/png",
      }),
    ).toEqual({ ok: false, code: "invalid_key" });

    expect(
      validateDirectUploadRequest({
        scope: "gallery",
        relativeKey: "editor/2026/valid-key-wrong-scope.png",
        contentType: "image/png",
      }),
    ).toEqual({ ok: false, code: "prefix_mismatch" });

    expect(
      validateDirectUploadRequest({
        scope: "gallery",
        relativeKey: "gallery/2026/ok.webp",
        contentType: "image/webp",
        sizeBytes: 1024,
      }),
    ).toMatchObject({ ok: true, normalizedKey: "gallery/2026/ok.webp" });
  });
});

describe("Feature prefix routing and O(L) ICS folding", () => {
  it("matches pre-sorted public and admin prefixes accurately", () => {
    expect(getPublicFeatureForPath("/archive/exams/123/")).toBe("exambank");
    expect(getPublicFeatureForPath("/archive/documents/123")).toBe("archive");
    expect(getPublicFeatureForPath("/members/functionaries")).toBe("functionaries");
    expect(getPublicFeatureForPath("/members/funktionar/2026")).toBe("functionaries");
    expect(getAdminFeatureForPath("/admin/expenses/123/")).toBe("expenses");
    expect(getAdminFeatureForPath("/admin/unknown")).toBeNull();
  });

  it("folds ASCII and multi-byte UTF-8 lines in O(L) within RFC 5545 75-octet limit", () => {
    const encoder = new TextEncoder();
    const cases = [
      `SUMMARY:${"a".repeat(250)}`,
      `DESCRIPTION:${"ÅÄÖé".repeat(120)}`,
      `DESCRIPTION:${"🎉🚀".repeat(80)}`,
      `LOCATION:${"x".repeat(73)}😀${"y".repeat(72)}é${"z".repeat(40)}`,
    ];
    for (const input of cases) {
      const folded = foldIcsLine(input);
      expect(folded.replace(/\r\n /g, "")).toBe(input);
      for (const line of folded.split("\r\n")) {
        expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
      }
    }
  });
});

describe("Client locale clamping", () => {
  afterEach(() => {
    setActiveLocaleSurface(null);
    vi.unstubAllGlobals();
  });

  it("prefers SSR-clamped documentElement.lang in the browser when Paraglide locale diverges", () => {
    const fakeDocument = {
      documentElement: { lang: "fi" },
      cookie: "",
    };
    vi.stubGlobal("document", fakeDocument);

    // Without association args, client hydration honors SSR <html lang="fi">.
    expect(getActiveLocale()).toBe("fi");
    // With association args, Pulterit (fi default) preserves "fi", while KK (sv-only) clamps to "sv".
    expect(getActiveLocale(ASSOCIATIONS.pulterit, true)).toBe("fi");
    expect(getActiveLocale(ASSOCIATIONS.kk, true)).toBe("sv");
    // With language features disabled, Pulterit stays on its defaultLocale ("fi").
    fakeDocument.documentElement.lang = "en";
    expect(getActiveLocale(ASSOCIATIONS.pulterit, false)).toBe("fi");
  });

  it("updates documentElement.lang on switchLocale and reloads when Paraglide baseLocale already matches", () => {
    const reloadSpy = vi.fn();
    const fakeDocument = {
      documentElement: { lang: "fi" },
      cookie: "",
    };
    vi.stubGlobal("document", fakeDocument);
    vi.stubGlobal("window", {
      location: { href: "https://pulterit.example/", protocol: "https:", reload: reloadSpy },
    });

    // Switching from SSR "fi" to "sv" when no cookie is set (Paraglide baseLocale is "sv"):
    switchLocale("sv");
    expect(fakeDocument.documentElement.lang).toBe("sv");
    expect(getActiveLocale()).toBe("sv");
    expect(reloadSpy).toHaveBeenCalledTimes(1);
  });

  it("keeps admin language decoupled from public site language via ADMIN_LOCALE", () => {
    expect(resolveAdminLocale(ASSOCIATIONS.date, true, "en", "sv")).toBe("en");
    expect(resolveAdminLocale(ASSOCIATIONS.date, true, "fi", "sv")).toBe("fi");
    expect(resolveAdminLocale(ASSOCIATIONS.date, true, null, "sv")).toBe("sv");
    expect(resolveAdminLocale(ASSOCIATIONS.pulterit, false, "en", "fi")).toBe("en");

    const reloadSpy = vi.fn();
    let cookieJar = "PARAGLIDE_LOCALE=sv";
    const fakeDocument = {
      documentElement: { lang: "sv" },
      get cookie() {
        return cookieJar;
      },
      set cookie(next: string) {
        const pair = next.split(";")[0]?.trim() ?? "";
        const eqIdx = pair.indexOf("=");
        if (eqIdx === -1) return;
        const key = pair.slice(0, eqIdx);
        const parts = cookieJar
          .split(";")
          .map((c) => c.trim())
          .filter((c) => c && !c.startsWith(`${key}=`));
        parts.push(pair);
        cookieJar = parts.join("; ");
      },
    };
    const fakeWindow = {
      location: {
        pathname: "/admin/members",
        href: "https://date.example/admin/members",
        protocol: "https:",
        reload: reloadSpy,
      },
    };
    vi.stubGlobal("document", fakeDocument);
    vi.stubGlobal("window", fakeWindow);

    switchAdminLocale("en");
    expect(cookieJar).toContain(`${ADMIN_LOCALE_COOKIE}=en`);
    expect(cookieJar).toContain("PARAGLIDE_LOCALE=sv");
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(getAdminLocale(ASSOCIATIONS.date, true)).toBe("en");
    expect(getActiveLocale(ASSOCIATIONS.date, true)).toBe("en");

    // Navigating to a public page uses PARAGLIDE_LOCALE without being overridden by ADMIN_LOCALE
    fakeWindow.location.pathname = "/";
    setActiveLocaleSurface(false);
    expect(getActiveLocale(ASSOCIATIONS.date, true)).toBe("sv");
    expect(getAdminLocale(ASSOCIATIONS.date, true)).toBe("en");

    // During a pending SPA transition (/ -> /admin), window.location.pathname updates
    // before resolvedLocation commits; outgoing public page must stay in Swedish (no flash).
    fakeWindow.location.pathname = "/admin";
    expect(getActiveLocale(ASSOCIATIONS.date, true)).toBe("sv");
    // Once resolvedLocation commits to /admin, active surface flips cleanly to English.
    setActiveLocaleSurface(true);
    expect(getActiveLocale(ASSOCIATIONS.date, true)).toBe("en");
  });
});

describe("Django migration mappers edge cases", () => {
  it("handles null expense submitted_by, unique/empty expense receipts, empty alumni tokens, and two_factor re-import", () => {
    const dump: DjangoDumpObject[] = [
      {
        model: "members.member",
        pk: 10,
        fields: {
          username: "member10",
          email: "member10@example.test",
          is_active: true,
        },
      },
      {
        model: "expenses.expenseclaim",
        pk: 20,
        fields: {
          submitted_by: null,
          recipient_name: "Anonymous Claimant",
          description: "Coffee",
          amount: "5.00",
          payment_method: "bank",
          status: "pending",
        },
      },
      {
        model: "expenses.expensereceipt",
        pk: 21,
        fields: { claim: 20, file: "" },
      },
      {
        model: "expenses.expensereceipt",
        pk: 22,
        fields: { claim: 20, file: "expenses/receipts/2026/r22.pdf", size_bytes: 512 },
      },
      {
        model: "alumni.alumniupdatetoken",
        pk: 30,
        fields: { token: "   ", email: "empty@example.test" },
      },
      {
        model: "alumni.alumniupdatetoken",
        pk: 31,
        fields: { token: "valid-token-31", email: "valid@example.test" },
      },
    ];

    const encryptedTwoFactorByUserPk = new Map([
      [
        "10",
        {
          devicePk: 99,
          encryptedSecret: "enc-secret",
          encryptedBackupCodes: "enc-codes",
          backupCodeCount: 2,
        },
      ],
    ]);

    const report = mapDjangoDumpToD1Sql(dump, "date", Date.UTC(2026, 5, 1), {
      encryptedTwoFactorByUserPk,
    });

    // 1. expense_claims null submitted_by emits NULL instead of 'legacy_user_null'
    const claimSql = report.statements.find((s) => s.table === "expense_claims")?.sql ?? "";
    expect(claimSql).not.toContain("legacy_user_null");
    expect(claimSql).toContain("('legacy_expense_20', 20, NULL,");

    // 2. expense_receipts skips empty file and uses ON CONFLICT DO NOTHING
    const receiptStmts = report.statements.filter((s) => s.table === "expense_receipts");
    expect(receiptStmts).toHaveLength(1);
    expect(receiptStmts[0]?.sql).toContain("ON CONFLICT DO NOTHING;");
    expect(receiptStmts[0]?.sql).not.toContain("ON CONFLICT(id)");

    // 3. alumni_update_tokens skips blank token (does not hash "")
    const alumniStmts = report.statements.filter((s) => s.table === "alumni_update_tokens");
    expect(alumniStmts).toHaveLength(1);
    expect(alumniStmts[0]?.sql).toContain("'valid@example.test'");
    expect(report.counts.skipped).toBe(2);

    // 4. two_factor deletes prior rows for user_id before inserting
    const tfStmts = report.statements.filter((s) => s.table === "two_factor");
    expect(tfStmts).toHaveLength(2);
    expect(tfStmts[0]?.sql).toBe("DELETE FROM two_factor WHERE user_id = 'legacy_user_10';");
    expect(tfStmts[1]?.sql).toContain("INSERT INTO two_factor");
  });

  it("sanitizes imported URLs and completes ON CONFLICT DO UPDATE clauses plus deterministic year", () => {
    const dump: DjangoDumpObject[] = [
      {
        model: "members.member",
        pk: 1,
        fields: { username: "alice", email: "alice@example.test", is_active: true },
      },
      {
        model: "events.event",
        pk: 2,
        fields: {
          slug: "bad-redirect",
          title: "Bad Redirect",
          redirect_link: "javascript:alert(1)",
        },
      },
      {
        model: "events.event",
        pk: 3,
        fields: {
          slug: "ok-redirect",
          title: "Ok Redirect",
          redirect_link: "/events/other",
        },
      },
      {
        model: "events.eventregistrationform",
        pk: 4,
        fields: { event: 2, name: "diet", name_sv: "Kost", name_en: "Diet", name_fi: "Ruokavalio" },
      },
      {
        model: "news.category",
        pk: 5,
        fields: { slug: "general", name_sv: "Allmänt", name_en: "General", name_fi: "Yleinen" },
      },
      {
        model: "staticpages.staticpagenav",
        pk: 6,
        fields: { category_name: "Evil", use_category_url: true, url: "//evil.example/phish" },
      },
      {
        model: "staticpages.staticurl",
        pk: 7,
        fields: { title: "XSS", url: "data:text/html,<script>alert(1)</script>" },
      },
      {
        model: "staticpages.staticurl",
        pk: 8,
        fields: { title: "Backslash", url: "/\\evil.example" },
      },
      {
        model: "ads.adurl",
        pk: 9,
        fields: { name: "Bad Ad", company_url: "javascript:void(0)", ad_url: "/img/ad.png" },
      },
      {
        model: "instagram.igurl",
        pk: 10,
        fields: { url: "javascript:alert(1)", image: "", shortcode: "bad" },
      },
      {
        model: "functionaries.functionaryrole",
        pk: 11,
        fields: { title_sv: "Ordförande", title_en: "Chair", title_fi: "Puheenjohtaja", order: 1 },
      },
      {
        model: "functionaries.functionary",
        pk: 12,
        fields: { functionary_role: 11, name: "Alice" },
      },
      {
        model: "ctf.ctf",
        pk: 13,
        fields: { slug: "ctf-2026", title: "CTF 2026" },
      },
      {
        model: "ctf.flag",
        pk: 14,
        fields: {
          ctf: 13,
          slug: "flag-1",
          title: "Flag 1",
          flag: "DATE{test}",
          clues: "Clue",
          solution: "Solution",
        },
      },
    ];

    const fixedNowMs = Date.UTC(2031, 0, 15);
    const report = mapDjangoDumpToD1Sql(dump, "date", fixedNowMs);

    const badEventSql =
      report.statements.find((s) => s.table === "events" && s.sql.includes("'legacy_event_2'"))
        ?.sql ?? "";
    expect(badEventSql).not.toContain("javascript:");

    const okEventSql =
      report.statements.find((s) => s.table === "events" && s.sql.includes("'legacy_event_3'"))
        ?.sql ?? "";
    expect(okEventSql).toContain("'/events/other'");

    const navSqls = report.statements
      .filter((s) => s.table === "navigation_items")
      .map((s) => s.sql);
    for (const sql of navSqls) {
      expect(sql).not.toContain("//evil.example");
      expect(sql).not.toContain("data:text/html");
      expect(sql).not.toContain("/\\evil.example");
    }

    const adSql = report.statements.find((s) => s.table === "ad_banners")?.sql ?? "";
    expect(adSql).not.toContain("javascript:");
    expect(adSql).toContain("'#'");

    const igSql = report.statements.find((s) => s.table === "instagram_embeds")?.sql ?? "";
    expect(igSql).not.toContain("javascript:");
    expect(igSql).toContain("'instagram-10'");

    // Completed ON CONFLICT(id) DO UPDATE clauses
    const userSql = report.statements.find((s) => s.table === "user")?.sql ?? "";
    expect(userSql).toContain("email_verified = excluded.email_verified");
    expect(userSql).toContain("username = excluded.username");

    const regFieldSql =
      report.statements.find((s) => s.table === "event_registration_fields")?.sql ?? "";
    for (const col of ["label_en", "label_fi", "required", "field_type"]) {
      expect(regFieldSql).toContain(`${col} = excluded.${col}`);
    }

    const catSql = report.statements.find((s) => s.table === "news_categories")?.sql ?? "";
    for (const col of ["name_en", "name_fi", "slug"]) {
      expect(catSql).toContain(`${col} = excluded.${col}`);
    }

    const roleSql = report.statements.find((s) => s.table === "functionary_roles")?.sql ?? "";
    for (const col of ["title_en", "title_fi", "sort_order"]) {
      expect(roleSql).toContain(`${col} = excluded.${col}`);
    }

    const flagSql = report.statements.find((s) => s.table === "ctf_flags")?.sql ?? "";
    for (const col of ["solved_at", "flag_value", "clues", "solution", "title"]) {
      expect(flagSql).toContain(`${col} = excluded.${col}`);
    }

    // Deterministic UTC year from nowMs (2031)
    const assignmentSql =
      report.statements.find((s) => s.table === "functionary_assignments")?.sql ?? "";
    expect(assignmentSql).toContain(", 2031, ");
  });
});

describe("Shared script and dead component invariants", () => {
  it("removed unused src/components/ui/table.tsx and deduplicated check-parity parseArgs", () => {
    const root = path.resolve(import.meta.dirname, "../..");
    expect(fs.existsSync(path.join(root, "src/components/ui/table.tsx"))).toBe(false);

    const checkParitySource = fs.readFileSync(path.join(root, "scripts/check-parity.mjs"), "utf8");
    expect(checkParitySource).toContain('import { parseArgs } from "./lib/parse-args.mjs"');
    expect(checkParitySource).not.toContain("function parseArgs(");

    const syntaxCheck = spawnSync(process.execPath, ["--check", "scripts/check-parity.mjs"], {
      cwd: root,
      encoding: "utf8",
    });
    expect(syntaxCheck.status, syntaxCheck.stderr).toBe(0);
  });
});
