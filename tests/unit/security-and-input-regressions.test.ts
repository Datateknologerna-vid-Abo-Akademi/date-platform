import { describe, expect, it } from "vitest";
import { isValidFinnishReferenceNumber } from "@/features/billing/reference";
import { validateBookingWindow } from "@/features/booking/validation";
import { getLegacyRedirect } from "@/platform/routing/legacy-redirects";
import { buildContentSecurityPolicy } from "@/platform/security/headers";
import { redactText } from "@/platform/security/redaction";
import { renderMarkdownToHtml } from "@/platform/security/render-markdown";
import { sanitizeRichHtml } from "@/platform/security/sanitize-html";
import { assertSafeStorageKey, isSafeStorageKey } from "@/platform/storage";

describe("Security and input validation regressions", () => {
  it("blocks slash-separated attribute XSS, nested tag reassembly, and out-of-range entity crashes", () => {
    const slashImg = sanitizeRichHtml("<p>hi</p><img/src=x/onerror=alert(1)>");
    expect(slashImg).not.toMatch(/\sonerror\s*=/i);
    expect(slashImg).not.toContain("alert(");

    const slashDetails = sanitizeRichHtml("<p>hi</p><details/open/ontoggle=alert(1)>x</details>");
    expect(slashDetails).not.toContain("ontoggle");
    expect(slashDetails).not.toContain("<details");

    const nestedScript = sanitizeRichHtml("<p><<x>script>alert(1)</<x>script></p>");
    expect(nestedScript).not.toContain("<script");

    const badEntity = sanitizeRichHtml('<p><a href="&#99999999;">bad</a></p>');
    expect(badEntity).toContain("<p>");

    const backslashHref = sanitizeRichHtml('<p><a href="/\\evil.com">x</a></p>');
    expect(backslashHref).not.toContain("evil.com");
  });

  it("blocks B2 storage key path traversal and encoded dot segments", () => {
    expect(isSafeStorageKey("expenses/receipts/2026/a.pdf", "expenses/receipts/")).toBe(true);
    expect(
      isSafeStorageKey("expenses/receipts/../../archive/secret.pdf", "expenses/receipts/"),
    ).toBe(false);
    expect(isSafeStorageKey("expenses/receipts/%2e%2e/secret.pdf", "expenses/receipts/")).toBe(
      false,
    );
    expect(isSafeStorageKey("expenses/receipts/a\\b.pdf", "expenses/receipts/")).toBe(false);
    expect(() => assertSafeStorageKey("gallery/../expenses/receipts/x.pdf")).toThrow();
  });

  it("allows Line Awesome on cdnjs in CSP", () => {
    const csp = buildContentSecurityPolicy(new Request("https://datateknologerna.org/"), {
      B2_ENDPOINT_URL: "https://s3.eu-central-003.backblazeb2.com",
      B2_PUBLIC_CUSTOM_DOMAIN: "",
    });
    expect(csp).toContain(
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com",
    );
    expect(csp).toContain(
      "font-src 'self' https://fonts.gstatic.com https://cdnjs.cloudflare.com data:",
    );
  });

  it("does not redirect /lucia/candidates or /lucia/<slug> back to /lucia", () => {
    expect(getLegacyRedirect("/lucia/candidates")).toBeNull();
    expect(getLegacyRedirect("/lucia/anna-2026")).toBeNull();
    expect(getLegacyRedirect("/lucia/candidates/")).toBe("/lucia/candidates");
    expect(getLegacyRedirect("/members/funktionärer")).toBe("/members/functionaries");
  });

  it("preserves underscores in markdown link URLs", () => {
    const html = renderMarkdownToHtml("See [policy](https://example.com/a_b_c/doc_1) and _em_");
    expect(html).toContain('href="https://example.com/a_b_c/doc_1"');
    expect(html).toContain("<em>em</em>");
  });

  it("rejects all-zero Finnish bank reference numbers", () => {
    expect(isValidFinnishReferenceNumber("0000")).toBe(false);
    expect(isValidFinnishReferenceNumber("000000")).toBe(false);
  });

  it("allows room bookings ending at 24:00 when bookableUntilMinutes is 1440", () => {
    const res = validateBookingWindow({
      isNew: true,
      title: "Late meeting",
      bookerName: "Ada",
      hasAuthor: true,
      // 2026-06-15 22:00 to 24:00 Europe/Helsinki (UTC+3)
      startsAt: new Date("2026-06-15T19:00:00.000Z"),
      endsAt: new Date("2026-06-15T21:00:00.000Z"),
      bookableFromMinutes: 8 * 60,
      bookableUntilMinutes: 1440,
      closures: [],
      existingBookings: [],
      now: new Date("2026-06-15T10:00:00.000Z"),
    });
    expect(res).toEqual({ ok: true });
  });

  it("redacts nested JSON in ALUMNI_SETTINGS", () => {
    const out = redactText(
      'ALUMNI_SETTINGS={"auth":{"private_key":"secret","client_email":"a@b.iam.gserviceaccount.com"},"sheet":"abc123"} done',
    );
    expect(out).toBe("ALUMNI_SETTINGS=[REDACTED] done");
  });
});
