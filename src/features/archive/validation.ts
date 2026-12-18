import { z } from "zod";

const UNSAFE_SLUG_RE = /[\s/\\?#]|%(?:2e|2f|5c|00)/i;

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Validates that an archive collection slug cannot contain path separators,
 * traversal sequences, query/fragment delimiters, or whitespace.
 */
export function isSafeArchiveSlug(slug: string): boolean {
  const trimmed = slug.trim();
  if (!trimmed || trimmed.length > 100) return false;
  if (trimmed === "." || trimmed === ".." || trimmed.includes("..")) return false;
  if (hasControlChar(trimmed)) return false;
  return !UNSAFE_SLUG_RE.test(trimmed);
}

/**
 * Archive documents uploaded for `public_files` collections use the public
 * `archive_public` upload scope, while member archive documents use the
 * private `archive` scope. Storage cleanup must use the same bucket.
 */
export function archiveDocumentStorageVisibility(isPublicFile: boolean): "public" | "private" {
  return isPublicFile ? "public" : "private";
}

export const documentSearchSchema = z.object({
  title__contains: z.string().trim().max(150).optional().catch(undefined),
  collection: z
    .union([z.string().max(120), z.number().int()])
    .transform(String)
    .optional()
    .catch(undefined),
  sort: z
    .enum(["title", "-title", "collection", "-collection", "date", "-date"])
    .optional()
    .catch(undefined),
  page: z.coerce.number().int().positive().optional().catch(undefined),
});
export type DocumentSearch = z.infer<typeof documentSearchSchema>;
