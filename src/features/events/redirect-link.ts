import { hasControlChar } from "@/platform/security/safe-input";

/**
 * Validates that an event redirect link is a safe http(s) URL or root-relative path.
 * Kept in a Zod-free module so route loaders do not pull Zod into the eager client entry chunk.
 */
export function normalizeSafeEventRedirectLink(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed || hasControlChar(trimmed)) return null;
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
