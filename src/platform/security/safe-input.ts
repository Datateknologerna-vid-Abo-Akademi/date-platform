const UNSAFE_PATH_SLUG_RE = /[\s/\\?#]|%(?:2e|2f|5c|00)/i;

/**
 * Returns true if `value` contains any ASCII C0 control character (0x00-0x1f) or DEL (0x7f).
 */
export function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Validates that a URL path slug cannot contain path separators, traversal
 * sequences, query/fragment delimiters, encoded separators, control chars, or whitespace.
 */
export function isSafePathSlug(slug: string, maxLength = 100): boolean {
  const trimmed = slug.trim();
  if (!trimmed || trimmed.length > maxLength) return false;
  if (trimmed === "." || trimmed === ".." || trimmed.includes("..")) return false;
  if (hasControlChar(trimmed)) return false;
  return !UNSAFE_PATH_SLUG_RE.test(trimmed);
}

/**
 * Validates optional URL fields that accept an empty string, an absolute `http(s)://` URL
 * with a hostname, or a safe root-relative path starting with `/`. Rejects `//`,
 * backslashes, and control characters.
 */
export function isSafeOptionalHttpOrRelativeUrl(val: string): boolean {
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
 * Builds a readable lowercase ASCII URL slug from a title, stripping diacritics
 * and falling back to `fallback` when no alphanumeric characters remain.
 */
export function slugifyTitle(title: string, fallback: string, maxLength = 80): string {
  const normalized = title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLength)
    .replace(/-+$/g, "");
  return normalized || fallback;
}
