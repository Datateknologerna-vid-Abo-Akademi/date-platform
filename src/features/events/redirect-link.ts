function hasControlCharacters(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Validates that an event redirect link is a safe http(s) URL or root-relative path.
 * Kept in a Zod-free module so route loaders do not pull Zod into the eager client entry chunk.
 */
export function normalizeSafeEventRedirectLink(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed || hasControlCharacters(trimmed)) return null;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    if (trimmed.includes("\\")) return null;
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}
