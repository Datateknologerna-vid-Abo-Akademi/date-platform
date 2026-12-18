import { describe, expect, it } from "vitest";
import { resolveAuthSecurityOptions } from "@/platform/auth/security-options";
import type { PlatformEnv } from "@/platform/env";
import { TEST_ASSOCIATIONS as ASSOCIATIONS } from "../fixtures/associations";

const env = {
  DB: {} as D1Database,
  PUBLIC_SITE_URL: "https://www.example.org",
} as unknown as PlatformEnv;

describe("Better Auth security options", () => {
  it("pins trusted origins, secure cookies, Cloudflare IP header, and public rate limits", () => {
    const options = resolveAuthSecurityOptions(
      env,
      { ...ASSOCIATIONS.date, siteUrl: "https://datateknologerna.org" },
      "https://datateknologerna.org",
    );
    expect(options.trustedOrigins).toEqual(
      expect.arrayContaining(["https://datateknologerna.org", "https://www.example.org"]),
    );
    expect(options.advanced.useSecureCookies).toBe(true);
    expect(options.advanced.ipAddress.ipAddressHeaders).toEqual(["cf-connecting-ip"]);
    expect(options.advanced.crossSubDomainCookies).toEqual({ enabled: false });
    expect(options.advanced.defaultCookieAttributes).toEqual({
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      path: "/",
    });
    expect(options.rateLimit.enabled).toBe(true);
    expect(options.rateLimit.window).toBe(60);
    expect(options.rateLimit.max).toBe(120);
    expect(options.rateLimit.customStorage.consume).toBeTypeOf("function");
    expect(options.rateLimit.customRules["/sign-in/email"]).toEqual({ window: 60, max: 10 });
    expect(options.rateLimit.customRules["/passkey/verify-authentication"]).toEqual({
      window: 60,
      max: 20,
    });
    expect(options.rateLimit.customRules["/passkey/generate-authenticate-options"]).toEqual({
      window: 60,
      max: 20,
    });
    expect(options.rateLimit.customRules["/is-username-available"]).toEqual({
      window: 60,
      max: 20,
    });
    expect(options.rateLimit.customRules["/two-factor/verify-otp"]).toEqual({
      window: 60,
      max: 15,
    });
    expect(options.rateLimit.customRules["/two-factor/send-otp"]).toEqual({
      window: 60,
      max: 5,
    });
    expect(options.rateLimit.customRules["/request-password-reset"]).toEqual({
      window: 60,
      max: 5,
    });
  });

  it("disables environment-specific HTTPS and rate-limit settings on local HTTP", () => {
    const options = resolveAuthSecurityOptions(env, ASSOCIATIONS.date, "http://localhost:5174");
    expect(options.trustedOrigins).toContain("http://localhost:5174");
    expect(options.advanced.useSecureCookies).toBe(false);
    expect(options.advanced.defaultCookieAttributes.secure).toBe(false);
    expect(options.rateLimit.enabled).toBe(false);
  });
});
