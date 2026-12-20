import { isLocalHostname } from "@/platform/routing/local-host";
import {
  constantTimeEqual,
  fromBase64UrlSafe,
  sha256Base64Url,
  toBase64Url,
} from "@/platform/security/encoding";

const PKCE_VERIFIER_RE = /^[A-Za-z0-9._~-]{43,128}$/;

/**
 * Verifies OAuth 2.1 PKCE S256 (`BASE64URL(SHA256(code_verifier)) === code_challenge`).
 */
export async function verifyPkceS256(
  codeVerifier: string,
  codeChallenge: string,
): Promise<boolean> {
  if (!codeVerifier || !codeChallenge) return false;
  if (!PKCE_VERIFIER_RE.test(codeVerifier)) return false;
  return constantTimeEqual(await sha256Base64Url(codeVerifier), codeChallenge);
}

export function encodeMcpCursor(offset: number): string {
  const safeOffset = Math.max(0, Math.floor(offset));
  return toBase64Url(new TextEncoder().encode(JSON.stringify({ o: safeOffset })));
}

export function decodeMcpCursor(cursor: unknown): number | null {
  if (cursor === undefined || cursor === null || cursor === "") return 0;
  if (typeof cursor !== "string" || cursor.length > 256) return null;
  const decoded = fromBase64UrlSafe(cursor.trim());
  if (!decoded) return null;
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(decoded));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const offset = (parsed as { o?: unknown }).o;
    if (typeof offset !== "number" || !Number.isInteger(offset) || offset < 0 || offset > 100_000) {
      return null;
    }
    return offset;
  } catch {
    return null;
  }
}

export function getCanonicalMcpResourceUrl(originOrSiteUrl: string): string {
  const parsed = new URL(originOrSiteUrl);
  return `${parsed.origin}/mcp`;
}

function normalizeResourceIndicator(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes("#") || /\s/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!parsed.hostname || parsed.search || parsed.hash) return null;
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return null;
  }
}

/**
 * Validates RFC 8707 `resource` indicator(s) against the canonical MCP resource URL.
 * When `rawResource` is `undefined`, the indicator is omitted and treated as valid.
 * When supplied (including empty string or array), every value must match `canonicalResourceUrl`.
 */
export function isValidMcpResourceIndicator(
  rawResource: string | readonly string[] | undefined,
  canonicalResourceUrl: string,
): boolean {
  if (rawResource === undefined) return true;
  const canonical = normalizeResourceIndicator(canonicalResourceUrl);
  if (!canonical) return false;
  const values = typeof rawResource === "string" ? [rawResource] : rawResource;
  if (values.length === 0) return false;
  return values.every((value) => normalizeResourceIndicator(value) === canonical);
}

export function isSafeOauthRedirectUri(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes("#")) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:") return Boolean(parsed.hostname);
    if (parsed.protocol === "http:") {
      return isLocalHostname(parsed.hostname, { allowSubdomains: false });
    }
    return false;
  } catch {
    return false;
  }
}
