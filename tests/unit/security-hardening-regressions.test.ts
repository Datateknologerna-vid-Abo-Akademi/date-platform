import { resolveAssociationConfig } from "@associations/index";
import { describe, expect, it } from "vitest";
import { canActorAccessGulisHiddenExamArchive } from "@/features/exambank/validation";
import { extractPublicMediaStorageKey } from "@/features/pages/validation";
import { parseLunchWidgetPayload, toSafeLunchMenuUrl } from "@/platform/lunch";
import {
  isAllowedAlertWebhookUrl,
  normalizeRouteForTelemetry,
  scrubPiiFromAlertText,
} from "@/platform/observability/alerts";
import { isValidBackgroundImageKey, toSafeCssBackgroundUrl } from "@/platform/security/css-url";
import { escapeCsvCell } from "@/platform/security/csv";
import {
  isAllowedSameOriginHeader,
  isAllowedStateChangingRequest,
  resolveTrustedSiteOrigin,
} from "@/platform/security/origin";
import { sanitizeRichHtml } from "@/platform/security/sanitize-html";
import { validateDirectUploadRequest } from "@/platform/storage/uploads";

describe("Security hardening unit regressions", () => {
  it("enforces same-origin CSRF checks on state-changing requests while exempting OAuth/Auth", () => {
    expect(
      isAllowedStateChangingRequest(
        new Request("https://date.example/_serverFn/abc", {
          method: "POST",
          headers: { Origin: "https://date.example", "Sec-Fetch-Site": "same-origin" },
        }),
      ),
    ).toBe(true);

    // Cross-subdomain (same-site) browser POST must be blocked even with SameSite=Lax cookies
    expect(
      isAllowedStateChangingRequest(
        new Request("https://date.example/_serverFn/abc", {
          method: "POST",
          headers: { Origin: "https://sub.date.example", "Sec-Fetch-Site": "same-site" },
        }),
      ),
    ).toBe(false);

    // Cross-site POST must be blocked
    expect(
      isAllowedStateChangingRequest(
        new Request("https://date.example/api/v1/uploads/presign", {
          method: "POST",
          headers: { Origin: "https://attacker.example", "Sec-Fetch-Site": "cross-site" },
        }),
      ),
    ).toBe(false);

    // Scheme downgrade http -> https must be blocked
    expect(
      isAllowedStateChangingRequest(
        new Request("https://date.example/_serverFn/abc", {
          method: "POST",
          headers: { Origin: "http://date.example" },
        }),
      ),
    ).toBe(false);
    expect(
      isAllowedSameOriginHeader(
        new Request("https://date.example/ws/events/gala", {
          headers: { Origin: "http://date.example" },
        }),
      ),
    ).toBe(false);

    // Better Auth and non-cookie OAuth endpoints are exempt
    expect(
      isAllowedStateChangingRequest(
        new Request("https://date.example/api/v1/oauth/token", {
          method: "POST",
          headers: { Origin: "https://client.example" },
        }),
      ),
    ).toBe(true);
  });

  it("ignores attacker-controlled origins in resolveTrustedSiteOrigin", () => {
    const env = { PUBLIC_SITE_URL: "https://datateknologerna.org" };
    expect(
      resolveTrustedSiteOrigin(env, "https://datateknologerna.org", "https://evil.example"),
    ).toBe("https://datateknologerna.org");
    expect(
      resolveTrustedSiteOrigin(env, "https://datateknologerna.org", "javascript:alert(1)"),
    ).toBe("https://datateknologerna.org");
    expect(
      resolveTrustedSiteOrigin(env, "https://datateknologerna.org", "https://datateknologerna.org"),
    ).toBe("https://datateknologerna.org");
  });

  it("rejects mismatched file extensions vs MIME types on direct upload presign", () => {
    expect(
      validateDirectUploadRequest({
        scope: "expenses",
        relativeKey: "expenses/receipts/2026/fake.pdf",
        contentType: "image/png",
        sizeBytes: 1024,
      }),
    ).toEqual({ ok: false, code: "unsupported_content_type" });

    expect(
      validateDirectUploadRequest({
        scope: "expenses",
        relativeKey: "expenses/receipts/2026/real.pdf",
        contentType: "application/pdf",
        sizeBytes: 1024,
      }),
    ).toMatchObject({ ok: true });
  });

  it("enforces requiredPrefix in extractPublicMediaStorageKey to prevent cross-scope deletes", () => {
    const env = {
      B2_ENDPOINT_URL: "https://s3.eu-central-003.backblazeb2.com",
      B2_REGION: "eu-central-003",
      B2_PUBLIC_BUCKET: "media-pub",
      B2_PRIVATE_BUCKET: "media-priv",
      B2_PUBLIC_PREFIX: "public",
      B2_PRIVATE_PREFIX: "media",
      B2_PUBLIC_CUSTOM_DOMAIN: "cdn.example.org",
    };
    const archiveUrl = "https://cdn.example.org/public/archive/board-minutes.pdf";
    expect(extractPublicMediaStorageKey(env, archiveUrl, "editor/sponsor-")).toBeNull();
    expect(extractPublicMediaStorageKey(env, archiveUrl, "instagram/")).toBeNull();
    expect(
      extractPublicMediaStorageKey(
        env,
        "https://cdn.example.org/public/editor/sponsor-123.png",
        "editor/sponsor-",
      ),
    ).toBe("editor/sponsor-123.png");
  });

  it("scrubs capability tokens, UUIDs, and platform secrets from routes and alert text", () => {
    expect(
      normalizeRouteForTelemetry(
        "/events/arsfest/change/eyJldmVudElkIjoiMSJ9.abcdef0123456789abcdef",
      ),
    ).toBe("/events/arsfest/change/[redacted]");
    expect(normalizeRouteForTelemetry("/alumni/update/550e8400-e29b-41d4-a716-446655440000")).toBe(
      "/alumni/update/[redacted]",
    );

    const scrubbed = scrubPiiFromAlertText(
      "token dtp_0123456789abcdef0123456789abcdef and dtr_fedcba9876543210fedcba9876543210 and eyJldmVudElkIjoiMSJ9.signaturepart1234 and 550e8400-e29b-41d4-a716-446655440000",
    );
    expect(scrubbed).not.toContain("dtp_");
    expect(scrubbed).not.toContain("dtr_");
    expect(scrubbed).not.toContain("eyJ");
    expect(scrubbed).not.toContain("550e8400");
  });

  it("handles malformed <oembed> input in linear time without ReDoS", () => {
    const start = performance.now();
    const out = sanitizeRichHtml(`<p><oembed ${" ".repeat(10_000)}></p>`);
    const elapsedMs = performance.now() - start;
    expect(elapsedMs).toBeLessThan(250);
    expect(out).not.toContain("<oembed");
  });

  it("neutralizes CSV formula prefixes even after leading spaces or newlines", () => {
    expect(escapeCsvCell(" =SUM(A1:A2)")).toBe("' =SUM(A1:A2)");
    expect(escapeCsvCell("\n+cmd|' /C calc'!A0")).toBe(`"'\n+cmd|' /C calc'!A0"`);
    expect(escapeCsvCell("  -1+1")).toBe("'  -1+1");
  });

  it("rejects CSS injection characters in event/page background keys and URLs", () => {
    expect(isValidBackgroundImageKey('https://cdn.example/bg.jpg");background:red;url("x')).toBe(
      false,
    );
    expect(isValidBackgroundImageKey("https://cdn.example/bg.jpg;color:red")).toBe(false);
    expect(isValidBackgroundImageKey("javascript:alert(1)")).toBe(false);
    expect(isValidBackgroundImageKey("editor/hero-2026.jpg")).toBe(true);
    expect(toSafeCssBackgroundUrl('https://cdn.example/a"b;c{d}e.jpg')).toBe(
      "https://cdn.example/a%22b%3Bc%7Bd%7De.jpg",
    );
    expect(toSafeCssBackgroundUrl("javascript:alert(1)")).toBeNull();
  });

  it("rejects unknown or active web extensions on direct uploads (fail-closed)", () => {
    expect(
      validateDirectUploadRequest({
        scope: "archive_public",
        relativeKey: "archive/2026/payload.html",
        contentType: "text/plain",
        sizeBytes: 128,
      }),
    ).toEqual({ ok: false, code: "unsupported_content_type" });

    expect(
      validateDirectUploadRequest({
        scope: "editor",
        relativeKey: "editor/2026/vector.svg",
        contentType: "image/png",
        sizeBytes: 128,
      }),
    ).toEqual({ ok: false, code: "unsupported_content_type" });

    expect(
      validateDirectUploadRequest({
        scope: "archive_public",
        relativeKey: "archive/2026/notes.txt",
        contentType: "text/plain",
        sizeBytes: 128,
      }).ok,
    ).toBe(true);
  });

  it("rejects local, private, credentialed, and non-HTTPS alert webhook URLs", () => {
    expect(isAllowedAlertWebhookUrl("https://hooks.example.org/alerts")).toBe(
      "https://hooks.example.org/alerts",
    );
    expect(isAllowedAlertWebhookUrl("http://hooks.example.org/alerts")).toBeNull();
    expect(isAllowedAlertWebhookUrl("https://user:pass@hooks.example.org/alerts")).toBeNull();
    expect(isAllowedAlertWebhookUrl("https://localhost/hook")).toBeNull();
    expect(isAllowedAlertWebhookUrl("https://127.0.0.1/hook")).toBeNull();
    expect(isAllowedAlertWebhookUrl("https://169.254.169.254/latest/meta-data")).toBeNull();
    expect(isAllowedAlertWebhookUrl("https://10.0.0.1/hook")).toBeNull();
    expect(isAllowedAlertWebhookUrl("https://[::1]/hook")).toBeNull();
  });

  it("pins lunch widget URLs strictly to https://lunchmenu.fi", () => {
    expect(toSafeLunchMenuUrl("https://lunchmenu.fi/sv/lunchlistor/abo/idag")).toBe(
      "https://lunchmenu.fi/sv/lunchlistor/abo/idag",
    );
    expect(toSafeLunchMenuUrl("http://lunchmenu.fi/sv/lunchlistor/abo/idag")).toBeNull();
    expect(toSafeLunchMenuUrl("https://evil.example/lunch")).toBeNull();
    expect(toSafeLunchMenuUrl("javascript:alert(1)")).toBeNull();

    const parsed = parseLunchWidgetPayload({
      day_label: "I dag",
      date: "Fredag 18.12.",
      restaurants: [
        {
          id: 1,
          name: "Unican Kulma",
          url: "https://evil.example/phish",
          distance: "290 m",
          hours: "11:00-14:00",
          price: "2,95€",
          rows: [
            { type: "meal", food: "Soppa", diets: [{ shorthand: "Vgn", description: "Vegansk" }] },
          ],
        },
      ],
      more: {
        link_url: "https://lunchmenu.fi/sv/lunchlistor/abo/studentlunch/",
        text: "All studentlunch i Åbo",
      },
      credit_url: "javascript:alert(1)",
      messages: { title: "Studentlunch", credit: "Lunch i Åbo: lunchmenu.fi" },
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.restaurants[0]?.url).toBeNull();
    expect(parsed?.creditUrl).toBeNull();
    expect(parsed?.moreUrl).toBe("https://lunchmenu.fi/sv/lunchlistor/abo/studentlunch/");
  });

  it("blocks anonymous visitors and freshmen from hideForGulis exam archives", () => {
    const dateAssoc = resolveAssociationConfig("date");
    expect(canActorAccessGulisHiddenExamArchive(null, dateAssoc)).toBe(false);
    expect(
      canActorAccessGulisHiddenExamArchive(
        {
          id: "u1",
          isActive: true,
          isSuperuser: false,
          staffGroups: [],
          permissionProfile: "freshman",
          hasActiveSubscription: true,
          archiveAccessEligible: true,
          twoFactorVerified: false,
        },
        dateAssoc,
      ),
    ).toBe(false);
    expect(
      canActorAccessGulisHiddenExamArchive(
        {
          id: "u2",
          isActive: true,
          isSuperuser: false,
          staffGroups: [],
          permissionProfile: "ordinary",
          hasActiveSubscription: false,
          archiveAccessEligible: true,
          twoFactorVerified: false,
        },
        dateAssoc,
      ),
    ).toBe(true);
  });
});
