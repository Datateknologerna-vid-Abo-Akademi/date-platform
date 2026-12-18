import type { AssociationConfig } from "@associations/schema";
import type { PlatformEnv } from "@/platform/env";
import { isLocalHostname } from "@/platform/routing/local-host";
import { createD1RateLimitStorage } from "./rate-limit";

export function resolveAuthSecurityOptions(
  env: PlatformEnv,
  association: AssociationConfig,
  baseUrl: string,
) {
  const baseOrigin = new URL(baseUrl).origin;
  const isLocalAuthHost = isLocalHostname(new URL(baseUrl).hostname, {
    allowSubdomains: false,
  });
  const trustedOrigins = Array.from(
    new Set(
      [baseOrigin, new URL(association.siteUrl).origin, env.PUBLIC_SITE_URL]
        .filter((origin): origin is string => Boolean(origin))
        .map((origin) => {
          try {
            return new URL(origin).origin;
          } catch {
            return origin;
          }
        }),
    ),
  );
  const secureCookies = baseOrigin.startsWith("https://");
  return {
    trustedOrigins,
    advanced: {
      useSecureCookies: secureCookies,
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
      crossSubDomainCookies: { enabled: false },
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: "lax" as const,
        secure: secureCookies,
        path: "/",
      },
    },
    rateLimit: {
      enabled: !isLocalAuthHost,
      window: 60,
      max: 120,
      customStorage: createD1RateLimitStorage(env),
      customRules: {
        "/sign-in/email": { window: 60, max: 10 },
        "/sign-in/username": { window: 60, max: 10 },
        "/sign-in/passkey": { window: 60, max: 20 },
        "/passkey/verify-authentication": { window: 60, max: 20 },
        "/passkey/generate-authenticate-options": { window: 60, max: 20 },
        "/is-username-available": { window: 60, max: 20 },
        "/two-factor/verify-totp": { window: 60, max: 15 },
        "/two-factor/verify-backup-code": { window: 60, max: 15 },
        "/two-factor/verify-otp": { window: 60, max: 15 },
        "/two-factor/send-otp": { window: 60, max: 5 },
        "/sign-up/email": { window: 60, max: 5 },
        "/request-password-reset": { window: 60, max: 5 },
        "/reset-password": { window: 60, max: 5 },
      },
    },
  };
}
