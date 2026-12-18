export interface CookiePair {
  name: string;
  rawValue: string;
}

/**
 * Parses a Cookie header into trimmed name/value pairs without decoding values.
 * Entries without a name or without `=` are skipped for value reads.
 */
export function parseCookiePairs(cookieHeader: string | null): CookiePair[] {
  if (!cookieHeader) return [];
  const pairs: CookiePair[] = [];
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const separator = trimmed.indexOf("=");
    if (separator <= 0) continue;
    const name = trimmed.slice(0, separator).trim();
    if (!name) continue;
    pairs.push({
      name,
      rawValue: trimmed.slice(separator + 1).trim(),
    });
  }
  return pairs;
}

/**
 * Returns every non-empty cookie name, including malformed entries without `=`,
 * so presence checks such as cache-safety allowlists fail closed.
 */
export function getCookieNames(cookieHeader: string | null): string[] {
  if (!cookieHeader) return [];
  const names: string[] = [];
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const separator = trimmed.indexOf("=");
    const name = (separator === -1 ? trimmed : trimmed.slice(0, separator)).trim();
    if (name) names.push(name);
  }
  return names;
}

/**
 * Reads and percent-decodes a named cookie. Malformed percent-encoding returns null
 * instead of throwing.
 */
export function readCookieValue(cookieHeader: string | null, name: string): string | null {
  const pair = parseCookiePairs(cookieHeader).find((candidate) => candidate.name === name);
  if (!pair) return null;
  try {
    return decodeURIComponent(pair.rawValue);
  } catch {
    return null;
  }
}
