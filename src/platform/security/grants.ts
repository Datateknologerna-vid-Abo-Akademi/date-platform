import type { PlatformEnv } from "@/platform/env";
import {
  constantTimeEqualBytes,
  fromBase64UrlSafe,
  hmacSha256,
  toBase64Url,
} from "@/platform/security/encoding";

export type AccessGrantScope = "event_passcode" | "publication" | "exambank";

const GRANT_VERSION = "v1";
const GRANT_DOMAIN_PREFIX = "date-platform:access-grant:v1:";
const BASE64URL_SEGMENT_RE = /^[A-Za-z0-9_-]+$/;
const MAX_GRANT_TOKEN_LENGTH = 2048;

export interface SignAccessGrantInput {
  scope: AccessGrantScope;
  resource: string;
  passwordHash: string;
  ttlSeconds: number;
  nowMs?: number;
}

export interface VerifyAccessGrantExpected {
  scope: AccessGrantScope;
  resource: string;
  nowMs?: number;
}

interface AccessGrantPayload {
  s: AccessGrantScope;
  r: string;
  h: string;
  exp: number;
}

function resolveGrantSecret(
  env: Pick<PlatformEnv, "SIGNING_SECRET" | "BETTER_AUTH_SECRET">,
): string | null {
  const secret = env.SIGNING_SECRET?.trim() || env.BETTER_AUTH_SECRET?.trim() || "";
  return secret || null;
}

/**
 * Signs a stateless HMAC-SHA256 access grant cookie for passcode/password-protected
 * resources (`event_passcode`, `publication`, `exambank`). Embedding the current
 * `passwordHash` preserves immediate invalidation when the underlying secret changes.
 */
export async function signAccessGrantToken(
  env: Pick<PlatformEnv, "SIGNING_SECRET" | "BETTER_AUTH_SECRET">,
  input: SignAccessGrantInput,
): Promise<string> {
  const secret = resolveGrantSecret(env);
  if (!secret) {
    throw new Error("SIGNING_SECRET or BETTER_AUTH_SECRET must be configured for access grants.");
  }
  if (!Number.isFinite(input.ttlSeconds)) {
    throw new Error("Access grant ttlSeconds must be a finite number.");
  }
  const nowMs = input.nowMs ?? Date.now();
  const payload: AccessGrantPayload = {
    s: input.scope,
    r: input.resource,
    h: input.passwordHash,
    exp: Math.floor(nowMs + input.ttlSeconds * 1000),
  };
  const encodedPayload = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const signingInput = `${GRANT_VERSION}.${encodedPayload}`;
  const signature = await hmacSha256(`${GRANT_DOMAIN_PREFIX}${secret}`, signingInput);
  return `${signingInput}.${toBase64Url(signature)}`;
}

/**
 * Verifies a stateless HMAC-SHA256 access grant cookie and returns the embedded
 * `passwordHash` when the version, signature, scope, resource, and expiry are valid.
 */
export async function verifyAccessGrantToken(
  env: Pick<PlatformEnv, "SIGNING_SECRET" | "BETTER_AUTH_SECRET">,
  rawToken: string | null | undefined,
  expected: VerifyAccessGrantExpected,
): Promise<string | null> {
  if (!rawToken || typeof rawToken !== "string" || rawToken.length > MAX_GRANT_TOKEN_LENGTH) {
    return null;
  }
  const secret = resolveGrantSecret(env);
  if (!secret) {
    return null;
  }

  const parts = rawToken.split(".");
  if (parts.length !== 3) {
    return null;
  }
  const [version, encodedPayload, encodedSignature] = parts;
  if (
    version !== GRANT_VERSION ||
    !encodedPayload ||
    !encodedSignature ||
    !BASE64URL_SEGMENT_RE.test(encodedPayload) ||
    !BASE64URL_SEGMENT_RE.test(encodedSignature)
  ) {
    return null;
  }

  const signatureBytes = fromBase64UrlSafe(encodedSignature);
  if (!signatureBytes) {
    return null;
  }

  const signingInput = `${version}.${encodedPayload}`;
  const expectedSignature = await hmacSha256(`${GRANT_DOMAIN_PREFIX}${secret}`, signingInput);
  if (!constantTimeEqualBytes(signatureBytes, expectedSignature)) {
    return null;
  }

  const payloadBytes = fromBase64UrlSafe(encodedPayload);
  if (!payloadBytes) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(payloadBytes));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") {
    return null;
  }

  const record = parsed as Partial<AccessGrantPayload>;
  if (
    record.s !== expected.scope ||
    typeof record.r !== "string" ||
    record.r !== expected.resource ||
    typeof record.h !== "string" ||
    record.h.length === 0 ||
    typeof record.exp !== "number" ||
    !Number.isFinite(record.exp)
  ) {
    return null;
  }

  const nowMs = expected.nowMs ?? Date.now();
  if (record.exp <= nowMs) {
    return null;
  }

  return record.h;
}
