import type { AssociationConfig } from "@associations/schema";
import { isLocalHostname } from "@/platform/routing/local-host";
import {
  constantTimeEqual,
  fromBase64UrlSafe,
  sha256Base64Url,
  toBase64Url,
} from "@/platform/security/encoding";

const PKCE_VERIFIER_RE = /^[A-Za-z0-9._~-]{43,128}$/;

export const DYNAMIC_OAUTH_CLIENT_ID_PREFIX = "dcr_";

export interface OauthRedirectUriDetails {
  uri: string;
  origin: string;
  host: string;
}

export type LookalikeAssociationIdentity = Pick<AssociationConfig, "name" | "shortName"> & {
  fullName?: string;
  fullNameByLocale?: AssociationConfig["fullNameByLocale"];
};

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Returns true when `clientId` uses the reserved RFC 7591 dynamic client
 * registration prefix (`dcr_`, matched case-insensitively to align with
 * SQLite ASCII `LIKE` and prevent manual admin spoofing via uppercase variants).
 */
export function isDynamicOauthClientId(clientId: string): boolean {
  return clientId.trim().toLowerCase().startsWith(DYNAMIC_OAUTH_CLIENT_ID_PREFIX);
}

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
  if (!trimmed || trimmed.includes("#") || hasControlChars(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) return false;
    if (parsed.protocol === "https:") return Boolean(parsed.hostname);
    if (parsed.protocol === "http:") {
      return isLocalHostname(parsed.hostname, { allowSubdomains: false });
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Parses a validated OAuth redirect URI into its normalized string, origin, and host
 * (including any explicit port). Returns null for unsafe or malformed URIs.
 */
export function describeOauthRedirectUri(redirectUri: string): OauthRedirectUriDetails | null {
  const trimmed = redirectUri.trim();
  if (!isSafeOauthRedirectUri(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    return {
      uri: trimmed,
      origin: parsed.origin,
      host: parsed.host,
    };
  } catch {
    return null;
  }
}

function stripDiacriticsAndFormatChars(raw: string): string {
  return raw
    .normalize("NFKD")
    .replace(/[\p{M}\p{Cf}]/gu, "")
    .toLowerCase();
}

function normalizeSpacedTokens(raw: string): string {
  return stripDiacriticsAndFormatChars(raw)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function normalizePunctuationStrippedTokens(raw: string): string {
  return stripDiacriticsAndFormatChars(raw)
    .replace(/[^\p{L}\p{N}\s]+/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeCompact(raw: string): string {
  return stripDiacriticsAndFormatChars(raw).replace(/[^\p{L}\p{N}]+/gu, "");
}

function containsWholePhrase(haystackTokens: string, needleTokens: string): boolean {
  if (!haystackTokens || !needleTokens) return false;
  return ` ${haystackTokens} `.includes(` ${needleTokens} `);
}

/**
 * Checks whether a self-chosen OAuth client display name closely matches or embeds
 * the association's name, shortName, or fullName (case-, diacritic-, and punctuation-insensitive).
 * Uses whole-token matching for short labels so unrelated words like "Update" do not collide
 * with short acronyms like "DaTe".
 */
export function isLookalikeClientName(
  clientName: string,
  association: LookalikeAssociationIdentity,
): boolean {
  const clientCompact = normalizeCompact(clientName);
  if (clientCompact.length < 2) return false;

  const clientSpaced = normalizeSpacedTokens(clientName);
  const clientPunctStripped = normalizePunctuationStrippedTokens(clientName);

  const candidates = [
    association.name,
    association.shortName,
    association.fullName,
    association.fullNameByLocale?.sv,
    association.fullNameByLocale?.en,
    association.fullNameByLocale?.fi,
  ];

  for (const candidate of candidates) {
    if (!candidate) continue;
    const labelCompact = normalizeCompact(candidate);
    if (labelCompact.length < 2) continue;

    if (clientCompact === labelCompact) return true;

    const labelSpaced = normalizeSpacedTokens(candidate);
    if (
      containsWholePhrase(clientSpaced, labelSpaced) ||
      containsWholePhrase(clientPunctStripped, labelSpaced) ||
      containsWholePhrase(clientPunctStripped, labelCompact)
    ) {
      return true;
    }

    if (labelCompact.length >= 5 && clientCompact.includes(labelCompact)) {
      return true;
    }
  }

  return false;
}
