import { describe, expect, it } from "vitest";
import { getAllScopeDescriptions, parseAgentScope } from "@/features/agentaccess/policy";
import { isSafeArchiveSlug } from "@/features/archive/validation";
import { evaluateExamBankAccess, isSafeExamArchiveSlug } from "@/features/exambank/validation";
import {
  canUploadGalleryAlbums,
  canViewGalleryAlbum,
  isSafeGallerySlug,
} from "@/features/gallery/policy";
import {
  isSafePublicationCoverKey,
  isSafePublicationFileKey,
  isSafePublicationSlug,
  publicationFileExtensionForMime,
} from "@/features/publications/validation";
import { sanitizeUploadExtension } from "@/lib/uploads";
import type { AuthActor } from "@/platform/permissions";
import {
  type B2StorageConfig,
  buildPublicMediaUrl,
  createPresignedDownloadUrl,
  normalizeCustomDomain,
} from "@/platform/storage";
import { verifyUploadedObjectMetadata } from "@/platform/storage/uploads";
import { TEST_ASSOCIATIONS as ASSOCIATIONS } from "../fixtures/associations";

const baseActor: AuthActor = {
  id: "pass2-batch-b-user",
  isActive: true,
  isSuperuser: false,
  staffGroups: [],
  permissions: new Set(),
  permissionProfile: "ordinary",
  hasActiveSubscription: true,
  archiveAccessEligible: true,
  twoFactorVerified: true,
};

const baseB2Config: B2StorageConfig = {
  B2_ENDPOINT_URL: "https://s3.eu-central-003.backblazeb2.com",
  B2_REGION: "eu-central-003",
  B2_PUBLIC_BUCKET: "date-media-public",
  B2_PRIVATE_BUCKET: "date-media-private",
  B2_PUBLIC_PREFIX: "date/public",
  B2_PRIVATE_PREFIX: "date/media",
  B2_ACCESS_KEY_ID: "003testkeyid000000000001",
  B2_SECRET_ACCESS_KEY: "K003testsecretkeyvalueforunitests000000",
};

describe("Media storage keys, upload extensions, and visibility rules", () => {
  it("enforces strict publication file and cover storage key prefixes (BUG-52)", () => {
    expect(isSafePublicationFileKey("publications/issue-1.pdf")).toBe(true);
    expect(isSafePublicationFileKey("pdfs/stadgar/stadgar.pdf")).toBe(true);
    expect(isSafePublicationFileKey("expenses/receipts/2026/secret.pdf")).toBe(false);
    expect(isSafePublicationFileKey("archive/board/minutes.pdf")).toBe(false);
    expect(isSafePublicationFileKey("exambank/mat101/exam.pdf")).toBe(false);
    expect(isSafePublicationFileKey("gallery/2026/photo.jpg")).toBe(false);
    expect(isSafePublicationFileKey("publications/../expenses/secret.pdf")).toBe(false);

    expect(isSafePublicationCoverKey("editor/pub-cover-123.jpg")).toBe(true);
    expect(isSafePublicationCoverKey("publication-covers/issue-1/cover.png")).toBe(true);
    expect(isSafePublicationCoverKey("publication-collections/bladet/cover.webp")).toBe(true);
    expect(isSafePublicationCoverKey("expenses/receipts/a.jpg")).toBe(false);
    expect(isSafePublicationCoverKey("gallery/2026/a.jpg")).toBe(false);
    expect(isSafePublicationCoverKey("editor/../expenses/a.jpg")).toBe(false);
  });

  it("derives Content-Disposition filename extensions matching served MIME types (BUG-105)", () => {
    expect(publicationFileExtensionForMime("application/pdf", "publications/a.bin")).toBe("pdf");
    expect(publicationFileExtensionForMime("image/png", "publications/a.pdf")).toBe("png");
    expect(publicationFileExtensionForMime("image/jpeg; charset=binary")).toBe("jpg");
    expect(publicationFileExtensionForMime("image/webp")).toBe("webp");
    expect(publicationFileExtensionForMime(null, "publications/archive.zip")).toBe("zip");
    expect(publicationFileExtensionForMime(null, "publications/trailing.")).toBe("bin");
  });

  it("normalizes B2 custom domains with or without https:// scheme (BUG-56)", async () => {
    expect(normalizeCustomDomain("media.datateknologerna.org")).toBe("media.datateknologerna.org");
    expect(normalizeCustomDomain("https://media.datateknologerna.org/")).toBe(
      "media.datateknologerna.org",
    );
    expect(normalizeCustomDomain("http://private.example.org:8443/")).toBe(
      "private.example.org:8443",
    );

    const publicUrl = buildPublicMediaUrl(
      { ...baseB2Config, B2_PUBLIC_CUSTOM_DOMAIN: "https://media.datateknologerna.org/" },
      "editor/cover.jpg",
    );
    expect(publicUrl).toBe("https://media.datateknologerna.org/date/public/editor/cover.jpg");

    const privateUrl = await createPresignedDownloadUrl(
      { ...baseB2Config, B2_PRIVATE_CUSTOM_DOMAIN: "https://private.datateknologerna.org/" },
      "archive/doc.pdf",
      120,
    );
    expect(new URL(privateUrl).host).toBe("private.datateknologerna.org");
  });

  it("sanitizes browser upload extensions and enforces maxBytes on HEAD verification", () => {
    expect(sanitizeUploadExtension("photo.JPG", "jpg")).toBe("jpg");
    expect(sanitizeUploadExtension("my file (1).png", "jpg")).toBe("png");
    expect(sanitizeUploadExtension("trailing.", "pdf")).toBe("pdf");
    expect(sanitizeUploadExtension("no-extension", "pdf")).toBe("pdf");
    expect(sanitizeUploadExtension("bad.pdf (1)", "pdf")).toBe("pdf");
    expect(sanitizeUploadExtension("evil.pdf/../../x", "pdf")).toBe("pdf");

    expect(
      verifyUploadedObjectMetadata(
        { contentType: "application/pdf", maxBytes: 1000 },
        { contentType: "application/pdf", contentLength: 1001 },
      ),
    ).toEqual({ ok: false, code: "size_mismatch" });
    expect(
      verifyUploadedObjectMetadata(
        { contentType: "application/pdf", maxBytes: 1000 },
        { contentType: "application/pdf", contentLength: null },
      ),
    ).toEqual({ ok: false, code: "size_mismatch" });
    expect(
      verifyUploadedObjectMetadata(
        { contentType: "application/pdf", sizeBytes: 500, maxBytes: 1000 },
        { contentType: "application/pdf", contentLength: 500 },
      ),
    ).toEqual({ ok: true });
  });

  it("gates MCP ads scopes behind the association ads feature flag (BUG-60)", () => {
    const adsDisabled = {
      ...ASSOCIATIONS.date,
      features: { ...ASSOCIATIONS.date.features, ads: false },
    };
    expect(parseAgentScope("write:ads", ASSOCIATIONS.date)).toEqual({
      action: "write",
      app: "ads",
    });
    expect(parseAgentScope("write:ads", adsDisabled)).toBeNull();
    expect(getAllScopeDescriptions(adsDisabled)["write:ads"]).toBeUndefined();
  });

  it("enforces supporting-member exclusion on exambank even when archive feature is disabled (BUG-65)", () => {
    const supporting: AuthActor = { ...baseActor, permissionProfile: "supporting" };
    const ordinary: AuthActor = { ...baseActor, permissionProfile: "ordinary" };
    const signInPolicy = { requireSignIn: true, passwordHash: null };

    expect(ASSOCIATIONS.pulterit.features.archive).toBe(false);
    expect(
      evaluateExamBankAccess({
        actor: supporting,
        association: ASSOCIATIONS.pulterit,
        policy: signInPolicy,
      }),
    ).toEqual({ allowed: false, reason: "eligibility_required" });
    expect(
      evaluateExamBankAccess({
        actor: ordinary,
        association: ASSOCIATIONS.pulterit,
        policy: signInPolicy,
      }),
    ).toEqual({ allowed: true });
  });

  it("enforces gallery publishedAt, hideForGulis for anonymous users, and decouples from features.archive (BUG-66)", () => {
    const now = new Date("2026-12-17T12:00:00Z");
    const past = new Date("2026-12-16T12:00:00Z");
    const future = new Date("2026-12-18T12:00:00Z");
    const galleryNoArchive = {
      ...ASSOCIATIONS.date,
      features: { ...ASSOCIATIONS.date.features, archive: false, gallery: true },
    };

    // Future-scheduled album is hidden from non-superusers
    expect(
      canViewGalleryAlbum(
        baseActor,
        { membersOnly: false, hideForGulis: false, publishedAt: future },
        ASSOCIATIONS.date,
        now,
      ),
    ).toBe(false);
    expect(
      canViewGalleryAlbum(
        { ...baseActor, isSuperuser: true },
        { membersOnly: false, hideForGulis: false, publishedAt: future },
        ASSOCIATIONS.date,
        now,
      ),
    ).toBe(true);

    // Anonymous visitors cannot bypass hideForGulis on public albums
    expect(
      canViewGalleryAlbum(
        null,
        { membersOnly: false, hideForGulis: true, publishedAt: past },
        ASSOCIATIONS.date,
        now,
      ),
    ).toBe(false);
    expect(
      canViewGalleryAlbum(
        baseActor,
        { membersOnly: false, hideForGulis: true, publishedAt: past },
        ASSOCIATIONS.date,
        now,
      ),
    ).toBe(true);

    // Member-only gallery works even when features.archive is disabled
    expect(
      canViewGalleryAlbum(
        baseActor,
        { membersOnly: true, hideForGulis: false, publishedAt: past },
        galleryNoArchive,
        now,
      ),
    ).toBe(true);
    expect(
      canViewGalleryAlbum(
        { ...baseActor, permissionProfile: "supporting" },
        { membersOnly: true, hideForGulis: false, publishedAt: past },
        galleryNoArchive,
        now,
      ),
    ).toBe(false);

    // Upload requires both gallery.album.add and gallery.photo.add
    expect(
      canUploadGalleryAlbums(
        { ...baseActor, permissions: new Set(["gallery.album.add"]) },
        ASSOCIATIONS.date,
      ),
    ).toBe(false);
    expect(
      canUploadGalleryAlbums(
        {
          ...baseActor,
          permissions: new Set(["gallery.album.add", "gallery.photo.add"]),
        },
        ASSOCIATIONS.date,
      ),
    ).toBe(true);
  });

  it("rejects path separators, traversal, query/fragment, and whitespace in media slugs (BUG-97)", () => {
    const validators = [
      isSafeArchiveSlug,
      isSafeExamArchiveSlug,
      isSafeGallerySlug,
      isSafePublicationSlug,
    ];
    for (const validate of validators) {
      expect(validate("valid-slug_2026")).toBe(true);
      expect(validate("bad/slug")).toBe(false);
      expect(validate("..")).toBe(false);
      expect(validate("a..b")).toBe(false);
      expect(validate("bad?query=1")).toBe(false);
      expect(validate("bad#frag")).toBe(false);
      expect(validate("has space")).toBe(false);
      expect(validate("encoded%2fslash")).toBe(false);
    }
  });
});
