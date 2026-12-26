import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { readCookieValue } from "@/platform/security/cookies";

const HMAC_SHA256_ALGORITHM = { name: "HMAC", hash: "SHA-256" } as const;
const TEXT_ENCODER = new TextEncoder();

/**
 * Resolves a Better Auth cookie name for the current environment
 * (`__Secure-better-auth.<suffix>` for HTTPS origins, `better-auth.<suffix>`
 * for local HTTP origins).
 */
export function resolveBetterAuthCookieName(env: PlatformEnv, suffix: string): string {
  const association = getAssociationConfig(env);
  const baseUrl = env.BETTER_AUTH_URL ?? association.siteUrl;
  const useSecureCookies = new URL(baseUrl).origin.startsWith("https://");
  return useSecureCookies ? `__Secure-better-auth.${suffix}` : `better-auth.${suffix}`;
}

/**
 * Resolves the exact session cookie name Better Auth uses for the current
 * environment (`__Secure-better-auth.session_token` for HTTPS origins,
 * `better-auth.session_token` for local HTTP origins).
 */
export function resolveBetterAuthSessionCookieName(env: PlatformEnv): string {
  return resolveBetterAuthCookieName(env, "session_token");
}

/**
 * Cryptographically verifies a Better Auth HMAC-SHA256 signed cookie locally
 * via Web Crypto without incurring a D1 round trip.
 */
export async function verifyBetterAuthSignedCookie(
  env: PlatformEnv,
  headers: Headers,
  suffix: string,
): Promise<string | null> {
  const secret = env.BETTER_AUTH_SECRET;
  if (!secret) return null;

  const cookieName = resolveBetterAuthCookieName(env, suffix);
  const signedCookie = readCookieValue(headers.get("cookie"), cookieName);
  if (!signedCookie) return null;

  const signatureStartPos = signedCookie.lastIndexOf(".");
  if (signatureStartPos < 1) return null;

  const value = signedCookie.slice(0, signatureStartPos);
  const base64Signature = signedCookie.slice(signatureStartPos + 1);
  if (base64Signature.length !== 44 || !base64Signature.endsWith("=")) {
    return null;
  }

  let signatureBytes: Uint8Array<ArrayBuffer>;
  try {
    const binStr = atob(base64Signature);
    if (binStr.length !== 32) return null;
    signatureBytes = new Uint8Array(32);
    for (let i = 0; i < 32; i++) {
      signatureBytes[i] = binStr.charCodeAt(i);
    }
  } catch {
    return null;
  }

  try {
    const key = await crypto.subtle.importKey(
      "raw",
      TEXT_ENCODER.encode(secret),
      HMAC_SHA256_ALGORITHM,
      false,
      ["verify"],
    );
    const valid = await crypto.subtle.verify(
      HMAC_SHA256_ALGORITHM,
      key,
      signatureBytes,
      TEXT_ENCODER.encode(value),
    );
    return valid ? value : null;
  } catch {
    return null;
  }
}

/**
 * Cryptographically verifies Better Auth's HMAC-SHA256 signed session cookie
 * locally via Web Crypto without incurring a D1 round trip. Callers MUST still
 * verify live `session.expires_at >= now` and `user.is_active = 1` in D1.
 */
export async function verifyBetterAuthSessionCookieToken(
  env: PlatformEnv,
  headers: Headers,
): Promise<string | null> {
  return verifyBetterAuthSignedCookie(env, headers, "session_token");
}

/**
 * Returns true when the request carries Better Auth's signed `dont_remember`
 * cookie (set on `rememberMe: false` sign-ins so sliding session extension is skipped).
 */
export async function hasBetterAuthDontRememberCookie(
  env: PlatformEnv,
  headers: Headers,
): Promise<boolean> {
  return (await verifyBetterAuthSignedCookie(env, headers, "dont_remember")) !== null;
}
