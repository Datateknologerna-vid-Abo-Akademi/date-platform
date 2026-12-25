/**
 * Validates that an album redirect URL uses an explicit http:// or https:// scheme.
 * Kept separate from `@/features/gallery/policy` so route loaders do not pull the
 * full permissions catalogue into the eager client entry chunk.
 */
export function parseSafeGalleryRedirectUrl(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}
