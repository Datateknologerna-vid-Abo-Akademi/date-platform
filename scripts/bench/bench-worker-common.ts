import { makeSignature } from "better-auth/crypto";
import { resolveBetterAuthSessionCookieName } from "@/platform/auth/cookies";
import type { PlatformEnv } from "@/platform/env";
import { constantTimeEqualHashedStrings } from "@/platform/security/encoding";
import { getClientIp, type HeaderLookup } from "@/platform/security/headers";

export interface BaseBenchEnv extends PlatformEnv {
  BENCH_TOKEN?: string;
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export function isOverloadError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes("overload") ||
    lower.includes("too many requests") ||
    lower.includes("sqlite_busy") ||
    lower.includes("database is locked") ||
    lower.includes("timeout") ||
    lower.includes("timed out") ||
    lower.includes("rate limit") ||
    lower.includes("exceeded")
  );
}

export function benchErrorResponse(error: unknown, startedAt: number, mode: string): Response {
  const serverMs = Number((performance.now() - startedAt).toFixed(2));
  const message = error instanceof Error ? error.message : String(error);
  const overloaded = isOverloadError(message);
  return jsonResponse(
    { ok: false, error: message, overloaded, serverMs, mode },
    overloaded ? 503 : 500,
  );
}

export function createBaseBenchPlatformEnv(
  env: PlatformEnv,
  overrides: Partial<PlatformEnv> = {},
): PlatformEnv {
  const publicSiteUrl = env.PUBLIC_SITE_URL || "https://bench.example.invalid";
  return {
    ...env,
    ASSOCIATION_ID: env.ASSOCIATION_ID || "default",
    ENABLE_LANGUAGE_FEATURES: env.ENABLE_LANGUAGE_FEATURES || "true",
    PUBLIC_SITE_URL: publicSiteUrl,
    BETTER_AUTH_URL: env.BETTER_AUTH_URL || publicSiteUrl,
    BETTER_AUTH_SECRET:
      env.BETTER_AUTH_SECRET || "bench-ephemeral-better-auth-secret-do-not-use-in-prod",
    SIGNING_SECRET: env.SIGNING_SECRET || "bench-ephemeral-signing-secret",
    ...overrides,
  };
}

export function resolveBenchClientKey(headers: HeaderLookup, explicitClientKey?: string): string {
  const explicit = explicitClientKey?.trim();
  if (explicit) return explicit;
  const benchHeader = headers.get("x-bench-client-key")?.trim();
  if (benchHeader) return benchHeader;
  return getClientIp(headers);
}

export async function authorizeBenchRequest(
  request: Request,
  env: { BENCH_TOKEN?: string },
  options?: { allowQueryToken?: boolean },
): Promise<Response | null> {
  const expectedToken = env.BENCH_TOKEN?.trim();
  if (!expectedToken) {
    return jsonResponse({ ok: false, error: "BENCH_TOKEN is not configured" }, 503);
  }
  let candidateToken = "";
  const authHeader = request.headers.get("authorization") ?? "";
  if (authHeader.startsWith("Bearer ")) {
    candidateToken = authHeader.slice("Bearer ".length).trim();
  } else if (options?.allowQueryToken) {
    candidateToken = new URL(request.url).searchParams.get("token")?.trim() ?? "";
  }
  if (!candidateToken) {
    return jsonResponse({ ok: false, error: "Unauthorized" }, 401);
  }
  const valid = await constantTimeEqualHashedStrings(candidateToken, expectedToken);
  if (!valid) {
    return jsonResponse({ ok: false, error: "Unauthorized" }, 401);
  }
  return null;
}

export async function buildSignedBenchSessionCookie(
  platformEnv: PlatformEnv,
  sessionToken: string,
): Promise<string> {
  const secret = platformEnv.BETTER_AUTH_SECRET ?? "";
  const cookieName = resolveBetterAuthSessionCookieName(platformEnv);
  const signature = await makeSignature(sessionToken, secret);
  const signedValue = encodeURIComponent(`${sessionToken}.${signature}`);
  return `${cookieName}=${signedValue}`;
}
