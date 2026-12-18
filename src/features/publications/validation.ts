import type { PermissionProfile } from "@associations/schema";
import { sanitizeUploadExtension } from "@/lib/uploads";
import type { AuthActor } from "@/platform/permissions";
import { isSafeStorageKey } from "@/platform/storage";

export type PublicationAccessMode = "public" | "login" | "membership_types" | "password" | "hidden";

export const PUBLICATION_FILE_KEY_PREFIXES = ["publications/", "pdfs/"] as const;
export const PUBLICATION_COVER_KEY_PREFIXES = [
  "editor/",
  "publication-covers/",
  "publication-collections/",
] as const;

const UNSAFE_SLUG_RE = /[\s/\\?#]|%(?:2e|2f|5c|00)/i;

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Validates that a publication collection or issue slug cannot contain path
 * separators, traversal sequences, query/fragment delimiters, or whitespace.
 */
export function isSafePublicationSlug(slug: string): boolean {
  const trimmed = slug.trim();
  if (!trimmed || trimmed.length > 100) return false;
  if (trimmed === "." || trimmed === ".." || trimmed.includes("..")) return false;
  if (hasControlChar(trimmed)) return false;
  return !UNSAFE_SLUG_RE.test(trimmed);
}

/**
 * Validates that a publication file storage key is safe and lives under a
 * publication prefix (`publications/` for DaTe 3.0 uploads or `pdfs/` for
 * legacy Django imports), never under sibling private prefixes.
 */
export function isSafePublicationFileKey(key: string): boolean {
  const trimmed = key.trim();
  if (!isSafeStorageKey(trimmed)) return false;
  return PUBLICATION_FILE_KEY_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}

/**
 * Validates that a publication cover image key is safe and lives under an
 * allowed cover prefix (`editor/` for DaTe 3.0 uploads or legacy Django cover
 * prefixes), never under private or sibling prefixes.
 */
export function isSafePublicationCoverKey(key: string): boolean {
  const trimmed = key.trim();
  if (!isSafeStorageKey(trimmed)) return false;
  return PUBLICATION_COVER_KEY_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}

const MIME_TO_EXTENSION: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

/**
 * Resolves a safe download filename extension matching the served MIME type
 * (or the storage key extension when falling back to `application/octet-stream`).
 */
export function publicationFileExtensionForMime(
  mimeType: string | null | undefined,
  storageKey?: string | null,
): string {
  const normalized = (mimeType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (normalized && normalized in MIME_TO_EXTENSION) {
    return MIME_TO_EXTENSION[normalized] as string;
  }
  if (storageKey) {
    return sanitizeUploadExtension(storageKey, "bin");
  }
  return "bin";
}

/**
 * Each allowed-membership-type row binds three columns (id, collection_id,
 * membership_type_id), so chunks of 30 stay under D1's 100 bound parameters.
 */
export const PUBLICATION_ALLOWED_TYPE_INSERT_CHUNK_SIZE = 30;

export function chunkPublicationMembershipTypeIds(ids: readonly string[]): string[][] {
  const unique = Array.from(new Set(ids));
  const chunks: string[][] = [];
  for (let index = 0; index < unique.length; index += PUBLICATION_ALLOWED_TYPE_INSERT_CHUNK_SIZE) {
    chunks.push(unique.slice(index, index + PUBLICATION_ALLOWED_TYPE_INSERT_CHUNK_SIZE));
  }
  return chunks;
}

/**
 * Publication PDFs use the private `publications` upload scope. Covers are
 * uploaded through the public `editor` scope and served with public media URLs.
 */
export function publicationAssetVisibility(kind: "file" | "cover"): "public" | "private" {
  return kind === "file" ? "private" : "public";
}

export interface AllowedMembershipTypeRef {
  id: string;
  permissionProfile: PermissionProfile | string;
}

export type PublicationAccessDecision =
  | { allowed: true }
  | { allowed: false; reason: "not_found" | "login_required" | "password_required" };

/**
 * Parity rule (`publications/views.py` & `docs/dev/members.md`):
 * - Inactive or hidden collections return `not_found` (404) to prevent discovery.
 * - Selected-membership collections prompt anonymous visitors to log in (`login_required`),
 *   admit active members whose `membershipTypeId` is in the allowlist, and return `not_found`
 *   (404) for authenticated members who do not match.
 * - Profile-level widening: if the allowlist includes ANY type with `permissionProfile === "ordinary"`,
 *   members with `permissionProfile === "non_voting"` (SF `Extra medlem`) are also admitted.
 */
export function evaluatePublicationCollectionAccess(params: {
  actor: AuthActor | null;
  actorMembershipTypeId?: string | null;
  accessMode: PublicationAccessMode | string;
  isActive?: boolean;
  passwordHash?: string | null;
  sessionPasswordHash?: string | null;
  allowedMembershipTypes: AllowedMembershipTypeRef[];
}): PublicationAccessDecision {
  const {
    actor,
    actorMembershipTypeId,
    accessMode,
    isActive = true,
    passwordHash,
    sessionPasswordHash,
    allowedMembershipTypes,
  } = params;

  if (!isActive || accessMode === "hidden") {
    return { allowed: false, reason: "not_found" };
  }

  switch (accessMode) {
    case "public":
      return { allowed: true };
    case "login":
      return actor?.isActive ? { allowed: true } : { allowed: false, reason: "login_required" };
    case "password":
      if (passwordHash && sessionPasswordHash && sessionPasswordHash === passwordHash) {
        return { allowed: true };
      }
      return { allowed: false, reason: "password_required" };
    case "membership_types": {
      if (!actor?.isActive) {
        return { allowed: false, reason: "login_required" };
      }
      if (
        actorMembershipTypeId &&
        allowedMembershipTypes.some((item) => item.id === actorMembershipTypeId)
      ) {
        return { allowed: true };
      }
      const allowsOrdinaryProfile = allowedMembershipTypes.some(
        (item) => item.permissionProfile === "ordinary",
      );
      if (allowsOrdinaryProfile && actor.permissionProfile === "non_voting") {
        return { allowed: true };
      }
      return { allowed: false, reason: "not_found" };
    }
    default:
      return { allowed: false, reason: "not_found" };
  }
}

/**
 * Parity with Django `_collection_is_visible` (`publications/views.py`):
 * - Inactive and hidden collections are never listed.
 * - `public` and `password` collections are listed for everyone.
 * - `login` and `membership_types` collections are listed only for active authenticated
 *   members who satisfy the access rule.
 */
export function isPublicationCollectionVisibleOnIndex(params: {
  actor: AuthActor | null;
  actorMembershipTypeId?: string | null;
  accessMode: PublicationAccessMode | string;
  isActive?: boolean;
  allowedMembershipTypes: AllowedMembershipTypeRef[];
}): boolean {
  const { isActive = true, accessMode } = params;
  if (!isActive || accessMode === "hidden") {
    return false;
  }
  if (accessMode === "public" || accessMode === "password") {
    return true;
  }
  const decision = evaluatePublicationCollectionAccess({
    ...params,
    passwordHash: null,
    sessionPasswordHash: null,
  });
  return decision.allowed;
}

export function publicationPreview(description: string, wordLimit: 18 | 22) {
  const words = description.trim().split(/\s+/);
  return words.slice(0, wordLimit).join(" ") + (words.length > wordLimit ? "…" : "");
}
