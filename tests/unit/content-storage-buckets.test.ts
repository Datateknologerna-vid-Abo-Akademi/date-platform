import { describe, expect, it } from "vitest";
import { archiveDocumentStorageVisibility } from "@/features/archive/validation";
import { canUploadGalleryAlbums } from "@/features/gallery/policy";
import {
  chunkPublicationMembershipTypeIds,
  PUBLICATION_ALLOWED_TYPE_INSERT_CHUNK_SIZE,
  publicationAssetVisibility,
} from "@/features/publications/validation";
import type { AuthActor } from "@/platform/permissions";
import { TEST_ASSOCIATIONS as ASSOCIATIONS } from "../fixtures/associations";

const baseActor: AuthActor = {
  id: "audit-content-user",
  isActive: true,
  isSuperuser: false,
  staffGroups: [],
  permissionProfile: "ordinary",
  hasActiveSubscription: true,
  archiveAccessEligible: true,
  twoFactorVerified: true,
};

describe("Content and storage bucket regressions", () => {
  it("maps archive document storage visibility to the same bucket as the upload scope", () => {
    expect(archiveDocumentStorageVisibility(true)).toBe("public");
    expect(archiveDocumentStorageVisibility(false)).toBe("private");
  });

  it("maps publication assets to their upload buckets", () => {
    expect(publicationAssetVisibility("file")).toBe("private");
    expect(publicationAssetVisibility("cover")).toBe("public");
  });

  it("deduplicates and chunks publication membership-type allowlists under the D1 bound parameter limit", () => {
    const ids = Array.from({ length: 130 }, (_, index) => `membership_type_${index}`);
    const withDuplicates = [...ids, ...ids.slice(0, 20)];
    const chunks = chunkPublicationMembershipTypeIds(withDuplicates);

    expect(PUBLICATION_ALLOWED_TYPE_INSERT_CHUNK_SIZE * 3).toBeLessThan(100);
    expect(chunks.length).toBe(Math.ceil(ids.length / PUBLICATION_ALLOWED_TYPE_INSERT_CHUNK_SIZE));
    expect(
      chunks.every((chunk) => chunk.length <= PUBLICATION_ALLOWED_TYPE_INSERT_CHUNK_SIZE),
    ).toBe(true);
    expect(chunks.flat()).toEqual(ids);
    expect(new Set(chunks.flat()).size).toBe(ids.length);
    expect(chunkPublicationMembershipTypeIds(["a", "b", "a"])).toEqual([["a", "b"]]);
    expect(chunkPublicationMembershipTypeIds([])).toEqual([]);
  });

  it("requires both gallery.album.add and gallery.photo.add, not archive.collection.add, to upload gallery albums", () => {
    const archiveOnly: AuthActor = {
      ...baseActor,
      permissions: new Set(["archive.collection.add"]),
    };
    const albumOnly: AuthActor = {
      ...baseActor,
      permissions: new Set(["gallery.album.add"]),
    };
    const galleryUploader: AuthActor = {
      ...baseActor,
      permissions: new Set(["gallery.album.add", "gallery.photo.add"]),
    };

    expect(canUploadGalleryAlbums(archiveOnly, ASSOCIATIONS.date)).toBe(false);
    expect(canUploadGalleryAlbums(albumOnly, ASSOCIATIONS.date)).toBe(false);
    expect(canUploadGalleryAlbums(null, ASSOCIATIONS.date)).toBe(false);
    expect(canUploadGalleryAlbums(galleryUploader, ASSOCIATIONS.date)).toBe(true);
    expect(canUploadGalleryAlbums(galleryUploader, ASSOCIATIONS.pulterit)).toBe(false);
  });
});
