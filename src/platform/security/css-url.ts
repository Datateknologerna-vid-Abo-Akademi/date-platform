import { type B2StorageConfig, buildPublicMediaUrl, isSafeStorageKey } from "@/platform/storage";

const UNSAFE_BG_CHARS_RE = /[\s"'()\\;{}]/;
const SCHEME_PREFIX_RE = /^[a-z][a-z0-9+.-]*:/i;

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Strictly validates a stored background image key:
 * allows empty string, a valid `http(s)://` URL without CSS-breaking/control chars,
 * a safe root-relative `/...` path (not `//`, no `\`, no `..` traversal),
 * or a safe B2 storage key without a URL scheme.
 */
export function isValidBackgroundImageKey(val: string): boolean {
  if (hasControlChar(val)) return false;
  const trimmed = val.trim();
  if (trimmed === "") return true;
  if (trimmed.length > 500 || UNSAFE_BG_CHARS_RE.test(trimmed)) {
    return false;
  }
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (
        (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
        !parsed.hostname ||
        hasControlChar(parsed.toString()) ||
        UNSAFE_BG_CHARS_RE.test(parsed.toString())
      ) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }
  if (trimmed.startsWith("/")) {
    if (trimmed.startsWith("//")) return false;
    const pathOnly = trimmed.split(/[?#]/, 1)[0] ?? "";
    const segments = pathOnly.split("/");
    if (segments.some((segment) => segment === "." || segment === "..")) return false;
    return true;
  }
  if (SCHEME_PREFIX_RE.test(trimmed)) return false;
  return (
    isSafeStorageKey(trimmed, "pages/") ||
    isSafeStorageKey(trimmed, "editor/") ||
    isSafeStorageKey(trimmed)
  );
}

/**
 * Validates and escapes a resolved background image URL before interpolating into CSS `url("...")`.
 */
export function toSafeCssBackgroundUrl(url: string | null | undefined): string | null {
  if (!url || hasControlChar(url)) return null;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  if (/[\s\\]/.test(trimmed)) return null;
  const encodeCssUrlChars = (value: string) =>
    value
      .replaceAll('"', "%22")
      .replaceAll("'", "%27")
      .replaceAll("(", "%28")
      .replaceAll(")", "%29")
      .replaceAll(";", "%3B")
      .replaceAll("{", "%7B")
      .replaceAll("}", "%7D");

  if (trimmed.startsWith("/")) {
    if (trimmed.startsWith("//")) return null;
    return encodeCssUrlChars(trimmed);
  }
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || !parsed.hostname) {
      return null;
    }
    return encodeCssUrlChars(parsed.toString());
  } catch {
    return null;
  }
}

/**
 * Resolves a stored background image key to a safe CSS-ready URL without throwing.
 */
export function resolveBackgroundImageUrlFromConfig(
  env: B2StorageConfig,
  key: string | null | undefined,
): string | null {
  if (!key) return null;
  const trimmed = key.trim();
  if (!trimmed || !isValidBackgroundImageKey(trimmed)) return null;
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith("/")) {
    return toSafeCssBackgroundUrl(trimmed);
  }
  try {
    return toSafeCssBackgroundUrl(buildPublicMediaUrl(env, trimmed));
  } catch {
    return null;
  }
}
