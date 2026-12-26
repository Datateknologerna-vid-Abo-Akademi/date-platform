import { isSafeOptionalHttpOrRelativeUrl } from "@/platform/security/safe-input";

/**
 * Validates optional Lucia URLs (`imgUrl`, `pollUrl`): accepts empty string,
 * an absolute `http://`/`https://` URL with a hostname, or a safe root-relative
 * path starting with `/` (rejecting `//`, backslashes, and control characters).
 */
export function isSafeLuciaUrl(val: string): boolean {
  return isSafeOptionalHttpOrRelativeUrl(val);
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
