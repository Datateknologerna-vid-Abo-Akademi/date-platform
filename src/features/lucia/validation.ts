export const RESERVED_LUCIA_SLUGS = new Set(["candidates"]);

export function isReservedLuciaSlug(slug: string): boolean {
  return RESERVED_LUCIA_SLUGS.has(slug.trim().toLowerCase());
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Validates optional Lucia URLs (`imgUrl`, `pollUrl`): accepts empty string,
 * an absolute `http://`/`https://` URL with a hostname, or a safe root-relative
 * path starting with `/` (rejecting `//`, backslashes, and control characters).
 */
export function isSafeLuciaUrl(val: string): boolean {
  if (hasControlChar(val)) return false;
  const trimmed = val.trim();
  if (trimmed === "") return true;
  if (trimmed.includes("\\")) return false;
  if (trimmed.startsWith("/")) {
    return !trimmed.startsWith("//");
  }
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") && Boolean(parsed.hostname)
    );
  } catch {
    return false;
  }
}

/**
 * Returns a safe non-empty `http(s):` or root-relative URL for rendering, or `null` if unsafe.
 */
export function toSafeRenderedLuciaUrl(val: string | null | undefined): string | null {
  if (!val) return null;
  const trimmed = val.trim();
  if (!trimmed || !isSafeLuciaUrl(trimmed)) return null;
  return trimmed;
}
