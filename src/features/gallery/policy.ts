import type { AssociationConfig } from "@associations/schema";
import { type AuthActor, canAccessAdmin, hasPermission } from "@/platform/permissions";

const UNSAFE_SLUG_RE = /[\s/\\?#]|%(?:2e|2f|5c|00)/i;

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Validates that a gallery album slug cannot contain path separators,
 * traversal sequences, query/fragment delimiters, or whitespace.
 */
export function isSafeGallerySlug(slug: string): boolean {
  const trimmed = slug.trim();
  if (!trimmed || trimmed.length > 100) return false;
  if (trimmed === "." || trimmed === ".." || trimmed.includes("..")) return false;
  if (hasControlChar(trimmed)) return false;
  return !UNSAFE_SLUG_RE.test(trimmed);
}

/**
 * Evaluates member eligibility for member-gated gallery albums directly from the
 * actor's membership profile and SF eligibility flag, decoupled from `features.archive`.
 */
export function hasGalleryMemberAccess(
  actor: AuthActor | null,
  association: AssociationConfig,
): boolean {
  if (!actor?.isActive) {
    return false;
  }
  if (actor.isSuperuser) {
    return true;
  }
  if (association.features.archiveRequiresEligibility && !actor.archiveAccessEligible) {
    return false;
  }
  return (
    actor.permissionProfile === "ordinary" ||
    actor.permissionProfile === "non_voting" ||
    actor.permissionProfile === "freshman" ||
    actor.permissionProfile === "senior"
  );
}

export function canViewGalleryAlbum(
  actor: AuthActor | null,
  album: { membersOnly: boolean; hideForGulis: boolean; publishedAt?: Date | null },
  association: AssociationConfig,
  now: Date = new Date(),
): boolean {
  if (!association.features.gallery) {
    return false;
  }
  if (actor?.isSuperuser) {
    return true;
  }
  if (album.publishedAt === null) {
    return false;
  }
  if (album.publishedAt && album.publishedAt.getTime() > now.getTime()) {
    return false;
  }
  if (album.hideForGulis) {
    // An unauthenticated visitor could be a logged-out freshman; require an
    // active, eligible non-freshman member whenever hideForGulis is enabled.
    if (!actor?.isActive || actor.permissionProfile === "freshman") {
      return false;
    }
    return hasGalleryMemberAccess(actor, association);
  }
  if (association.features.archiveRequiresEligibility) {
    return hasGalleryMemberAccess(actor, association);
  }
  if (album.membersOnly) {
    return hasGalleryMemberAccess(actor, association);
  }
  return true;
}

/**
 * Public gallery album creation and photo uploads are a gallery permission,
 * never an archive permission, and require both album and photo add rights.
 */
export function canUploadGalleryAlbums(
  actor: AuthActor | null,
  association: AssociationConfig,
): boolean {
  return Boolean(
    actor &&
      association.features.gallery &&
      canAccessAdmin(actor) &&
      hasPermission(actor, "gallery.album.add") &&
      hasPermission(actor, "gallery.photo.add"),
  );
}

/**
 * Validates that an album redirect URL uses an explicit http:// or https:// scheme.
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
