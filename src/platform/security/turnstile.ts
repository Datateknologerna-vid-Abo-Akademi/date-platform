import type { PlatformEnv } from "@/platform/env";

const SITEVERIFY_ENDPOINT = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const SITEVERIFY_TIMEOUT_MS = 8_000;

export type TurnstileResult =
  { ok: true; skipped: boolean } | { ok: false; reason: "missing_token" | "rejected" };

/**
 * Verifies a Turnstile token before a public write is accepted.
 *
 * The secret is optional so local development and tests can run without
 * Cloudflare credentials. A deployment that exposes public forms must set
 * TURNSTILE_SECRET_KEY and TURNSTILE_SITE_KEY; without the secret this guard
 * cannot reject anything.
 */
export async function verifyTurnstile(
  env: PlatformEnv,
  token: string | undefined,
  remoteIp?: string | null,
): Promise<TurnstileResult> {
  if (!env.TURNSTILE_SECRET_KEY) {
    return { ok: true, skipped: true };
  }

  const responseToken = token?.trim();
  if (!responseToken) {
    return { ok: false, reason: "missing_token" };
  }

  const body = new URLSearchParams({
    secret: env.TURNSTILE_SECRET_KEY,
    response: responseToken,
  });
  if (remoteIp) {
    body.set("remoteip", remoteIp);
  }

  const response = await fetch(SITEVERIFY_ENDPOINT, {
    method: "POST",
    body,
    signal: AbortSignal.timeout(SITEVERIFY_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`Turnstile verification failed with status ${response.status}`);
  }

  const result = (await response.json().catch(() => null)) as { success?: unknown } | null;
  return result?.success === true
    ? { ok: true, skipped: false }
    : { ok: false, reason: "rejected" };
}
