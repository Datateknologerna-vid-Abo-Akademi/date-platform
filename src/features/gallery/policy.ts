import type { AssociationConfig } from "@associations/schema";
import { type AuthActor, canAccessAdmin, hasPermission } from "@/platform/permissions";
import { isSafePathSlug } from "@/platform/security/safe-input";

/**
 * Validates that a gallery album slug cannot contain path separators,
 * traversal sequences, query/fragment delimiters, or whitespace.
 */
export function isSafeGallerySlug(slug: string): boolean {
  return isSafePathSlug(slug);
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

export { parseSafeGalleryRedirectUrl } from "./redirect-url";
