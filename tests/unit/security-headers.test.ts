import { describe, expect, it } from "vitest";
import {
  applySecurityHeaders,
  buildContentSecurityPolicy,
  buildSecurityHeaders,
} from "@/platform/security/headers";

const env = {
  B2_ENDPOINT_URL: "https://s3.eu-central-003.backblazeb2.com",
  B2_PUBLIC_CUSTOM_DOMAIN: "media.example.org",
  B2_PRIVATE_CUSTOM_DOMAIN: "private.example.org",
};

describe("security headers", () => {
  it("includes baseline headers and scoped CSP directives", () => {
    const headers = buildSecurityHeaders(new Request("https://example.org/admin"), env);
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(headers["X-Frame-Options"]).toBe("DENY");
    expect(headers["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["Strict-Transport-Security"]).toBe("max-age=31536000; includeSubDomains");
    expect(headers["Content-Security-Policy"]).toContain("default-src 'self'");
    expect(headers["Content-Security-Policy"]).toContain("frame-ancestors 'none'");
    expect(headers["Content-Security-Policy"]).toContain("upgrade-insecure-requests");
    expect(headers["Content-Security-Policy"]).toContain("https://challenges.cloudflare.com");
    expect(headers["Content-Security-Policy"]).toContain("https://fonts.googleapis.com");
    expect(headers["Content-Security-Policy"]).toContain(
      "https://s3.eu-central-003.backblazeb2.com",
    );
    expect(headers["Content-Security-Policy"]).toContain("https://media.example.org");
    expect(headers["Content-Security-Policy"]).toContain("https://private.example.org");
    // lunchmenu.fi must never be allowed on /admin or non-homepage routes
    expect(headers["Content-Security-Policy"]).not.toContain("https://lunchmenu.fi");
    expect(headers["Content-Security-Policy"]).toContain(
      "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com https://static.cloudflareinsights.com",
    );
    expect(headers["Content-Security-Policy"]).toContain("https://cloudflareinsights.com");

    const homeHeaders = buildSecurityHeaders(new Request("https://example.org/"), {
      ...env,
      ASSOCIATION_ID: "date",
    });
    // lunchmenu.fi data is fetched server-side and rendered natively in React, never loaded as third-party JS
    expect(homeHeaders["Content-Security-Policy"]).not.toContain("https://lunchmenu.fi");
    expect(homeHeaders["Content-Security-Policy"]).not.toContain("frame-src 'self'");

    const noLunchHomeHeaders = buildSecurityHeaders(new Request("https://example.org/"), {
      ...env,
      ASSOCIATION_ID: "kk",
    });
    expect(noLunchHomeHeaders["Content-Security-Policy"]).not.toContain("https://lunchmenu.fi");
    expect(noLunchHomeHeaders["Content-Security-Policy"]).not.toContain("frame-src 'self'");
  });

  it("omits HTTPS-only directives on local HTTP requests", () => {
    const headers = buildSecurityHeaders(new Request("http://localhost:5174/login"), env);
    expect(headers["Strict-Transport-Security"]).toBeUndefined();
    expect(headers["Content-Security-Policy"]).not.toContain("upgrade-insecure-requests");
    expect(headers["Content-Security-Policy"]).toContain("ws://localhost:5174");
  });

  it("allows 101 WebSocket upgrades to pass through unchanged while still securing 200 responses", () => {
    const upgradeResponse = Object.create(Response.prototype, {
      status: { value: 101 },
      headers: { value: new Headers() },
    }) as Response;
    const upgradeResult = applySecurityHeaders(
      upgradeResponse,
      new Request("https://example.org/ws/events/a", {
        headers: { Upgrade: "websocket" },
      }),
      env,
    );
    expect(upgradeResult).toBe(upgradeResponse);
    expect(upgradeResult.headers.get("Content-Security-Policy")).toBeNull();

    const normalResponse = new Response("ok", { status: 200 });
    const secured = applySecurityHeaders(
      normalResponse,
      new Request("https://example.org/events", {
        headers: { Upgrade: "websocket" },
      }),
      env,
    );
    expect(secured).not.toBe(normalResponse);
    expect(secured.headers.get("Content-Security-Policy")).toContain("default-src 'self'");
    expect(secured.headers.get("X-Frame-Options")).toBe("DENY");
  });

  it("adds headers without overwriting an existing policy header", () => {
    const response = new Response("ok", {
      headers: { "Content-Security-Policy": "default-src 'none'" },
    });
    const result = applySecurityHeaders(response, new Request("https://example.org/"), env);
    expect(result.headers.get("Content-Security-Policy")).toBe("default-src 'none'");
    expect(result.headers.get("X-Frame-Options")).toBe("DENY");
  });

  it("keeps the CSP explicit and parseable", () => {
    const policy = buildContentSecurityPolicy(new Request("https://example.org/"), env);
    const names = policy.split("; ").map((directive) => directive.split(" ")[0]);
    expect(names).toEqual(
      expect.arrayContaining([
        "default-src",
        "script-src",
        "style-src",
        "connect-src",
        "frame-ancestors",
        "object-src",
        "base-uri",
        "form-action",
      ]),
    );
  });
});
