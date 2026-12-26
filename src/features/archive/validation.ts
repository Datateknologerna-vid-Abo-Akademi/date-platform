import { z } from "zod";
import { isSafePathSlug } from "@/platform/security/safe-input";

/**
 * Validates that an archive collection slug cannot contain path separators,
 * traversal sequences, query/fragment delimiters, or whitespace.
 */
export function isSafeArchiveSlug(slug: string): boolean {
  return isSafePathSlug(slug);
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
