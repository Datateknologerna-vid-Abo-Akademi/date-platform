import { beforeAll, describe, expect, it } from "vitest";
import { archiveCollections, archiveDocuments } from "@/features/archive/schema";
import {
  getArchiveCollectionAdmin,
  listArchiveCollectionsAdminPage,
  listArchiveDocumentsAdminPage,
  updateArchiveDocumentAdmin,
} from "@/features/archive/service";
import { examArchives, examFiles } from "@/features/exambank/schema";
import {
  getExamArchiveAdmin,
  getExamBankPolicy,
  listExamArchivesAdminPage,
  listExamFilesAdminPage,
  updateExamBankPolicy,
  updateExamFileAdmin,
} from "@/features/exambank/service";
import { galleryAlbums, galleryPhotos } from "@/features/gallery/schema";
import {
  getGalleryAlbumAdmin,
  listGalleryAlbumsAdminPage,
  listGalleryPhotosAdminPage,
  listGalleryYearsAdmin,
  updateGalleryPhoto,
} from "@/features/gallery/service";
import { membershipTypes } from "@/features/members/schema";
import {
  publicationCollectionAllowedTypes,
  publicationCollections,
  publications,
} from "@/features/publications/schema";
import {
  getPublicationCollectionAdmin,
  listPublicationCollectionsAdminPage,
  listPublicationMembershipTypesAdmin,
  listPublicationsInCollectionAdminPage,
} from "@/features/publications/service";
import { createDb } from "@/platform/database";
import { buildPublicMediaUrl } from "@/platform/storage";
import { testEnv } from "./setup";

const now = Date.now();
const day = 86_400_000;

describe("Gallery admin list and change data", () => {
  beforeAll(async () => {
    const db = createDb(testEnv.DB);
    await db.insert(galleryAlbums).values([
      {
        id: "gal_spring",
        slug: "spring-2026",
        titleSv: "Vårfest",
        titleEn: "Spring party",
        year: 2026,
        coverPhotoKey: "gallery/2026/spring/b.jpg",
        membersOnly: false,
        hideForGulis: false,
        publishedAt: new Date(now - day),
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "gal_autumn",
        slug: "autumn-2025",
        titleSv: "Höstfest",
        year: 2025,
        membersOnly: true,
        hideForGulis: true,
        publishedAt: null,
        createdAt: new Date(now - 3 * day),
      },
      {
        id: "gal_winter",
        slug: "winter-draft",
        titleSv: "Vinter",
        year: 2026,
        membersOnly: true,
        hideForGulis: false,
        publishedAt: null,
        createdAt: new Date(now - day),
      },
    ]);
    await db.insert(galleryPhotos).values([
      {
        id: "gal_photo_1",
        albumId: "gal_spring",
        storageKey: "gallery/2026/spring/a.jpg",
        captionSv: "First photo",
        captionEn: "First photo EN",
        sortOrder: 0,
        createdAt: new Date(now),
      },
      {
        id: "gal_photo_2",
        albumId: "gal_spring",
        storageKey: "gallery/2026/spring/b.jpg",
        captionSv: "Second photo",
        sortOrder: 1,
        createdAt: new Date(now + 1),
      },
      {
        id: "gal_photo_3",
        albumId: "gal_spring",
        storageKey: "gallery/2026/spring/c.jpg",
        captionSv: "Third photo",
        sortOrder: 2,
        createdAt: new Date(now + 2),
      },
      {
        id: "gal_photo_4",
        albumId: "gal_autumn",
        storageKey: "gallery/2025/autumn/a.jpg",
        sortOrder: 0,
        createdAt: new Date(now + 3),
      },
    ]);
  });

  it("pages, searches, and filters albums on the server", async () => {
    const page = await listGalleryAlbumsAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(3);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["gal_winter", "gal_spring"]);

    const secondPage = await listGalleryAlbumsAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items).toHaveLength(1);
    expect(secondPage.items[0]?.id).toBe("gal_autumn");
    expect(secondPage.items[0]?.photoCount).toBe(1);

    const spring = await listGalleryAlbumsAdminPage(testEnv, { query: "spring party" });
    expect(spring.totalCount).toBe(1);
    expect(spring.items[0]?.photoCount).toBe(3);

    const bySlug = await listGalleryAlbumsAdminPage(testEnv, { query: "AUTUMN" });
    expect(bySlug.totalCount).toBe(1);
    expect(bySlug.items[0]?.id).toBe("gal_autumn");

    const published = await listGalleryAlbumsAdminPage(testEnv, { status: "published" });
    expect(published.items.map((item) => item.id)).toEqual(["gal_spring"]);

    const drafts = await listGalleryAlbumsAdminPage(testEnv, { status: "draft" });
    expect(drafts.items.map((item) => item.id)).toEqual(["gal_winter", "gal_autumn"]);

    const year2026 = await listGalleryAlbumsAdminPage(testEnv, { year: 2026 });
    expect(year2026.items.map((item) => item.id)).toEqual(["gal_winter", "gal_spring"]);

    const years = await listGalleryYearsAdmin(testEnv);
    expect(years).toEqual([2026, 2025]);

    const clamped = await listGalleryAlbumsAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);
  });

  it("loads one album and pages, searches, and edits photos", async () => {
    const album = await getGalleryAlbumAdmin(testEnv, "gal_spring");
    expect(album?.slug).toBe("spring-2026");
    expect(album?.photoCount).toBe(3);
    expect(album?.membersOnly).toBe(false);
    expect(await getGalleryAlbumAdmin(testEnv, "missing-album")).toBeNull();

    const photos = await listGalleryPhotosAdminPage(testEnv, "gal_spring", { pageSize: 2 });
    expect(photos?.totalCount).toBe(3);
    expect(photos?.totalPages).toBe(2);
    expect(photos?.items.map((item) => item.id)).toEqual(["gal_photo_1", "gal_photo_2"]);
    expect(photos?.items[1]?.isCover).toBe(true);
    expect(photos?.items[0]?.isCover).toBe(false);
    expect(photos?.items[0]?.url).toContain("gallery");

    const secondPage = await listGalleryPhotosAdminPage(testEnv, "gal_spring", {
      page: 2,
      pageSize: 2,
    });
    expect(secondPage?.items.map((item) => item.id)).toEqual(["gal_photo_3"]);

    const byCaption = await listGalleryPhotosAdminPage(testEnv, "gal_spring", {
      query: "SECOND PHOTO",
    });
    expect(byCaption?.totalCount).toBe(1);
    expect(byCaption?.items[0]?.id).toBe("gal_photo_2");

    const byStorageKey = await listGalleryPhotosAdminPage(testEnv, "gal_spring", {
      query: "c.jpg",
    });
    expect(byStorageKey?.totalCount).toBe(1);
    expect(byStorageKey?.items[0]?.id).toBe("gal_photo_3");

    expect(await listGalleryPhotosAdminPage(testEnv, "missing-album")).toBeNull();

    expect(
      await updateGalleryPhoto(testEnv, "gal_spring", "gal_photo_1", {
        captionSv: "  Updated caption  ",
        captionEn: "Updated EN",
        captionFi: "Updated FI",
      }),
    ).toBe(true);
    expect(await updateGalleryPhoto(testEnv, "gal_spring", "gal_photo_1", { captionSv: "" })).toBe(
      true,
    );
    const updated = await listGalleryPhotosAdminPage(testEnv, "gal_spring", { query: "Updated" });
    expect(updated?.totalCount).toBe(1);
    expect(updated?.items[0]?.captionSv).toBeNull();
    expect(updated?.items[0]?.captionEn).toBe("Updated EN");
    expect(updated?.items[0]?.captionFi).toBe("Updated FI");

    expect(
      await updateGalleryPhoto(testEnv, "gal_winter", "gal_photo_1", { captionSv: "Wrong album" }),
    ).toBe(false);
  });
});

describe("Archive admin list and change data", () => {
  beforeAll(async () => {
    const db = createDb(testEnv.DB);
    await db.insert(archiveCollections).values([
      {
        id: "arc_docs",
        slug: "documents-a",
        titleSv: "Documents A",
        titleEn: "Documents A EN",
        collectionType: "documents",
        hideForGulis: false,
        publishedAt: new Date(now - day),
        createdAt: new Date(now - 4 * day),
      },
      {
        id: "arc_hidden",
        slug: "hidden-b",
        titleSv: "Hidden B",
        collectionType: "documents",
        hideForGulis: true,
        publishedAt: new Date(now - 2 * day),
        createdAt: new Date(now - 3 * day),
      },
      {
        id: "arc_public",
        slug: "public-c",
        titleSv: "Public C",
        collectionType: "public_files",
        hideForGulis: false,
        publishedAt: new Date(now - 3 * day),
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "arc_other",
        slug: "documents-d",
        titleSv: "Documents D",
        collectionType: "documents",
        hideForGulis: false,
        publishedAt: new Date(now - 4 * day),
        createdAt: new Date(now - day),
      },
    ]);
    await db.insert(archiveDocuments).values([
      {
        id: "doc_one",
        collectionId: "arc_docs",
        title: "Annual report 2026",
        storageKey: "archive/documents-a/one.pdf",
        isPublicFile: false,
        createdAt: new Date(now),
      },
      {
        id: "doc_two",
        collectionId: "arc_docs",
        title: "Minutes January",
        storageKey: "archive/documents-a/two.pdf",
        isPublicFile: false,
        createdAt: new Date(now - day),
      },
      {
        id: "doc_three",
        collectionId: "arc_docs",
        title: "Minutes February",
        storageKey: "archive/documents-a/three.pdf",
        isPublicFile: false,
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "doc_hidden",
        collectionId: "arc_hidden",
        title: "Hidden list",
        storageKey: "archive/hidden-b/list.pdf",
        isPublicFile: false,
        createdAt: new Date(now),
      },
      {
        id: "doc_public",
        collectionId: "arc_public",
        title: "Public brochure",
        storageKey: "archive/public-c/brochure.pdf",
        isPublicFile: true,
        createdAt: new Date(now),
      },
    ]);
  });

  it("pages, searches, and filters archive collections with document counts", async () => {
    const page = await listArchiveCollectionsAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["arc_docs", "arc_hidden"]);
    expect(page.items[0]?.documentCount).toBe(3);
    expect(page.items[1]?.documentCount).toBe(1);

    const secondPage = await listArchiveCollectionsAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["arc_public", "arc_other"]);

    const byTitle = await listArchiveCollectionsAdminPage(testEnv, { query: "HIDDEN B" });
    expect(byTitle.items.map((item) => item.id)).toEqual(["arc_hidden"]);

    const byEnglish = await listArchiveCollectionsAdminPage(testEnv, { query: "documents a en" });
    expect(byEnglish.items.map((item) => item.id)).toEqual(["arc_docs"]);

    const bySlug = await listArchiveCollectionsAdminPage(testEnv, { query: "documents-d" });
    expect(bySlug.items.map((item) => item.id)).toEqual(["arc_other"]);

    const publicFiles = await listArchiveCollectionsAdminPage(testEnv, { type: "public_files" });
    expect(publicFiles.items.map((item) => item.id)).toEqual(["arc_public"]);

    const documents = await listArchiveCollectionsAdminPage(testEnv, { type: "documents" });
    expect(documents.items.map((item) => item.id)).toEqual(["arc_docs", "arc_hidden", "arc_other"]);

    const hidden = await listArchiveCollectionsAdminPage(testEnv, { freshmen: "hidden" });
    expect(hidden.items.map((item) => item.id)).toEqual(["arc_hidden"]);

    const visible = await listArchiveCollectionsAdminPage(testEnv, { freshmen: "visible" });
    expect(visible.items.map((item) => item.id)).toEqual(["arc_docs", "arc_public", "arc_other"]);

    const clamped = await listArchiveCollectionsAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);
  });

  it("loads one collection and pages its documents with search", async () => {
    const detail = await getArchiveCollectionAdmin(testEnv, "arc_docs");
    expect(detail?.slug).toBe("documents-a");
    expect(detail?.documentCount).toBe(3);
    expect(await getArchiveCollectionAdmin(testEnv, "missing-collection")).toBeNull();

    const page = await listArchiveDocumentsAdminPage(testEnv, "arc_docs", { pageSize: 2 });
    expect(page.totalCount).toBe(3);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["doc_one", "doc_two"]);

    const secondPage = await listArchiveDocumentsAdminPage(testEnv, "arc_docs", {
      page: 2,
      pageSize: 2,
    });
    expect(secondPage.items.map((item) => item.id)).toEqual(["doc_three"]);

    const byTitle = await listArchiveDocumentsAdminPage(testEnv, "arc_docs", { query: "minutes" });
    expect(byTitle.items.map((item) => item.id)).toEqual(["doc_two", "doc_three"]);

    const byKey = await listArchiveDocumentsAdminPage(testEnv, "arc_docs", { query: "one.pdf" });
    expect(byKey.items.map((item) => item.id)).toEqual(["doc_one"]);

    const missing = await listArchiveDocumentsAdminPage(testEnv, "missing-collection");
    expect(missing.totalCount).toBe(0);
    expect(missing.items).toEqual([]);
  });

  it("resolves public_files URLs, presigned private URLs, and renames archive documents", async () => {
    const publicPage = await listArchiveDocumentsAdminPage(testEnv, "arc_public");
    expect(publicPage.items).toHaveLength(1);
    expect(publicPage.items[0]?.fileUrl).toBe(
      buildPublicMediaUrl(testEnv, "archive/public-c/brochure.pdf"),
    );

    const privateWithoutCreds = await listArchiveDocumentsAdminPage(
      { ...testEnv, B2_ACCESS_KEY_ID: undefined, B2_SECRET_ACCESS_KEY: undefined },
      "arc_docs",
      { pageSize: 1 },
    );
    expect(privateWithoutCreds.items[0]?.fileUrl).toBeNull();

    const privateWithCreds = await listArchiveDocumentsAdminPage(
      {
        ...testEnv,
        B2_ACCESS_KEY_ID: "test-key-id",
        B2_SECRET_ACCESS_KEY: "test-secret-key",
      },
      "arc_docs",
      { pageSize: 1 },
    );
    expect(privateWithCreds.items[0]?.fileUrl).toContain("X-Amz-Signature=");
    expect(privateWithCreds.items[0]?.fileUrl).toContain("X-Amz-Expires=300");

    expect(
      await updateArchiveDocumentAdmin(testEnv, "doc_public", { title: "  Updated brochure  " }),
    ).toEqual({ ok: true });
    const renamedPage = await listArchiveDocumentsAdminPage(testEnv, "arc_public");
    expect(renamedPage.items[0]?.title).toBe("Updated brochure");

    expect(await updateArchiveDocumentAdmin(testEnv, "doc_public", { title: "   " })).toEqual({
      ok: false,
      code: "title_required",
    });
    expect(
      await updateArchiveDocumentAdmin(testEnv, "missing-doc", { title: "Does not exist" }),
    ).toEqual({ ok: false, code: "not_found" });
  });
});

describe("Exam bank admin list and change data", () => {
  beforeAll(async () => {
    const db = createDb(testEnv.DB);
    await db.insert(examArchives).values([
      {
        id: "ex_math",
        slug: "mat111-2026",
        title: "Mathematics 2026",
        courseCode: "MAT111",
        hideForGulis: false,
        publishedAt: new Date(now - day),
        createdAt: new Date(now - 3 * day),
      },
      {
        id: "ex_hidden",
        slug: "phy101-2026",
        title: "Hidden Physics",
        courseCode: "PHY101",
        hideForGulis: true,
        publishedAt: new Date(now - 2 * day),
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "ex_chem",
        slug: "chem101",
        title: "Chemistry 2026",
        courseCode: "CHEM101",
        hideForGulis: false,
        publishedAt: new Date(now - 3 * day),
        createdAt: new Date(now - day),
      },
      {
        id: "ex_bio",
        slug: "bio101",
        title: "Biology 2026",
        courseCode: null,
        hideForGulis: false,
        publishedAt: new Date(now - 4 * day),
        createdAt: new Date(now),
      },
    ]);
    await db.insert(examFiles).values([
      {
        id: "file_final",
        archiveId: "ex_math",
        title: "Final exam",
        storageKey: "exambank/mat111-2026/final.pdf",
        createdAt: new Date(now),
      },
      {
        id: "file_retake",
        archiveId: "ex_math",
        title: "Retake",
        storageKey: "exambank/mat111-2026/retake.pdf",
        createdAt: new Date(now - day),
      },
      {
        id: "file_solutions",
        archiveId: "ex_math",
        title: "Solutions",
        storageKey: "exambank/mat111-2026/solutions.pdf",
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "file_hidden",
        archiveId: "ex_hidden",
        title: "Hidden exam",
        storageKey: "exambank/phy101-2026/hidden.pdf",
        createdAt: new Date(now),
      },
    ]);
  });

  it("pages, searches, and filters exam archives with file counts", async () => {
    const page = await listExamArchivesAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["ex_math", "ex_hidden"]);
    expect(page.items[0]?.fileCount).toBe(3);
    expect(page.items[1]?.fileCount).toBe(1);

    const secondPage = await listExamArchivesAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["ex_chem", "ex_bio"]);

    const byCourse = await listExamArchivesAdminPage(testEnv, { query: "MAT111" });
    expect(byCourse.items.map((item) => item.id)).toEqual(["ex_math"]);

    const byTitle = await listExamArchivesAdminPage(testEnv, { query: "hidden physics" });
    expect(byTitle.items.map((item) => item.id)).toEqual(["ex_hidden"]);

    const bySlug = await listExamArchivesAdminPage(testEnv, { query: "bio101" });
    expect(bySlug.items.map((item) => item.id)).toEqual(["ex_bio"]);

    const hidden = await listExamArchivesAdminPage(testEnv, { freshmen: "hidden" });
    expect(hidden.items.map((item) => item.id)).toEqual(["ex_hidden"]);

    const visible = await listExamArchivesAdminPage(testEnv, { freshmen: "visible" });
    expect(visible.items.map((item) => item.id)).toEqual(["ex_math", "ex_chem", "ex_bio"]);

    const clamped = await listExamArchivesAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);
  });

  it("loads one archive and pages its exam files with search", async () => {
    const detail = await getExamArchiveAdmin(testEnv, "ex_math");
    expect(detail?.title).toBe("Mathematics 2026");
    expect(detail?.fileCount).toBe(3);
    expect(await getExamArchiveAdmin(testEnv, "missing-archive")).toBeNull();

    const page = await listExamFilesAdminPage(testEnv, "ex_math", { pageSize: 2 });
    expect(page.totalCount).toBe(3);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["file_final", "file_retake"]);

    const secondPage = await listExamFilesAdminPage(testEnv, "ex_math", { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["file_solutions"]);

    const byTitle = await listExamFilesAdminPage(testEnv, "ex_math", { query: "retake" });
    expect(byTitle.items.map((item) => item.id)).toEqual(["file_retake"]);

    const byKey = await listExamFilesAdminPage(testEnv, "ex_math", { query: "solutions.pdf" });
    expect(byKey.items.map((item) => item.id)).toEqual(["file_solutions"]);

    const missing = await listExamFilesAdminPage(testEnv, "missing-archive");
    expect(missing.totalCount).toBe(0);
    expect(missing.items).toEqual([]);
  });

  it("resolves presigned download URLs, renames exam files, and clears shared passwords", async () => {
    const withoutCreds = await listExamFilesAdminPage(
      { ...testEnv, B2_ACCESS_KEY_ID: undefined, B2_SECRET_ACCESS_KEY: undefined },
      "ex_math",
      { pageSize: 1 },
    );
    expect(withoutCreds.items[0]?.downloadUrl).toBeNull();

    const withCreds = await listExamFilesAdminPage(
      {
        ...testEnv,
        B2_ACCESS_KEY_ID: "test-key-id",
        B2_SECRET_ACCESS_KEY: "test-secret-key",
      },
      "ex_math",
      { pageSize: 1 },
    );
    expect(withCreds.items[0]?.downloadUrl).toContain("X-Amz-Signature=");
    expect(withCreds.items[0]?.downloadUrl).toContain("X-Amz-Expires=300");

    expect(
      await updateExamFileAdmin(testEnv, "file_final", { title: "  MAT111 Final 2026  " }),
    ).toEqual({ ok: true });
    const updatedPage = await listExamFilesAdminPage(testEnv, "ex_math", {
      query: "MAT111 Final 2026",
    });
    expect(updatedPage.items.map((item) => item.id)).toEqual(["file_final"]);

    expect(await updateExamFileAdmin(testEnv, "file_final", { title: "  " })).toEqual({
      ok: false,
      code: "title_required",
    });
    expect(await updateExamFileAdmin(testEnv, "missing-file", { title: "Missing file" })).toEqual({
      ok: false,
      code: "not_found",
    });

    await updateExamBankPolicy(testEnv, { requireSignIn: false, password: "secret-exam-password" });
    const withPassword = await getExamBankPolicy(testEnv);
    expect(withPassword.requireSignIn).toBe(false);
    expect(withPassword.passwordHash).toBeTruthy();

    await updateExamBankPolicy(testEnv, { requireSignIn: true, password: undefined });
    const keptPassword = await getExamBankPolicy(testEnv);
    expect(keptPassword.requireSignIn).toBe(true);
    expect(keptPassword.passwordHash).toBe(withPassword.passwordHash);

    await updateExamBankPolicy(testEnv, { requireSignIn: false, password: "" });
    const clearedPassword = await getExamBankPolicy(testEnv);
    expect(clearedPassword.requireSignIn).toBe(false);
    expect(clearedPassword.passwordHash).toBeNull();
  });
});

describe("Publications admin list and change data", () => {
  beforeAll(async () => {
    const db = createDb(testEnv.DB);
    await db.insert(membershipTypes).values([
      {
        id: "pub_mt_member",
        name: "E2E Member",
        permissionProfile: "ordinary",
        createdAt: new Date(now),
      },
      {
        id: "pub_mt_other",
        name: "E2E Other",
        permissionProfile: "senior",
        createdAt: new Date(now),
      },
    ]);
    await db.insert(publicationCollections).values([
      {
        id: "col_alpha",
        slug: "alpha",
        titleSv: "Alfa",
        titleEn: "Alpha",
        description: "Alpha collection",
        coverImageKey: "editor/alpha.jpg",
        accessMode: "public",
        isActive: true,
        sortOrder: 0,
        createdAt: new Date(now),
      },
      {
        id: "col_beta",
        slug: "beta",
        titleSv: "Beta",
        accessMode: "password",
        passwordHash: "hash",
        isActive: true,
        sortOrder: 1,
        createdAt: new Date(now),
      },
      {
        id: "col_gamma",
        slug: "gamma",
        titleSv: "Gamma",
        accessMode: "hidden",
        isActive: false,
        sortOrder: 2,
        createdAt: new Date(now),
      },
      {
        id: "col_delta",
        slug: "delta",
        titleSv: "Delta",
        accessMode: "membership_types",
        isActive: true,
        sortOrder: 3,
        createdAt: new Date(now),
      },
    ]);
    await db
      .insert(publicationCollectionAllowedTypes)
      .values([
        { id: "col_delta_mt", collectionId: "col_delta", membershipTypeId: "pub_mt_member" },
      ]);
    await db.insert(publications).values([
      {
        id: "issue_one",
        collectionId: "col_alpha",
        slug: "issue-one",
        titleSv: "Issue One",
        titleEn: "Issue One EN",
        description: "First issue",
        storageKey: "publications/issue-one.pdf",
        isPublic: true,
        requiresLogin: false,
        publishedAt: new Date(now - day),
        createdAt: new Date(now - day),
      },
      {
        id: "issue_two",
        collectionId: "col_alpha",
        slug: "issue-two",
        titleSv: "Issue Two",
        redirectUrl: "https://example.org/issue-two",
        isPublic: false,
        requiresLogin: true,
        publishedAt: new Date(now - 2 * day),
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "issue_three",
        collectionId: "col_alpha",
        slug: "issue-three",
        titleSv: "Issue Three",
        isPublic: true,
        requiresLogin: true,
        publishedAt: new Date(now - 3 * day),
        createdAt: new Date(now - 3 * day),
      },
    ]);
  });

  it("pages, searches, and filters publication collections on the server", async () => {
    const page = await listPublicationCollectionsAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.slug)).toEqual(["alpha", "beta"]);

    const secondPage = await listPublicationCollectionsAdminPage(testEnv, {
      page: 2,
      pageSize: 2,
    });
    expect(secondPage.items.map((item) => item.slug)).toEqual(["gamma", "delta"]);

    const alpha = await listPublicationCollectionsAdminPage(testEnv, { query: "ALPHA" });
    expect(alpha.totalCount).toBe(1);
    expect(alpha.items[0]?.id).toBe("col_alpha");
    expect(alpha.items[0]?.itemCount).toBe(3);

    const bySlug = await listPublicationCollectionsAdminPage(testEnv, { query: "delta" });
    expect(bySlug.items[0]?.id).toBe("col_delta");

    const password = await listPublicationCollectionsAdminPage(testEnv, { access: "password" });
    expect(password.items.map((item) => item.id)).toEqual(["col_beta"]);
    expect(password.items[0]?.hasPassword).toBe(true);

    const active = await listPublicationCollectionsAdminPage(testEnv, { active: "active" });
    expect(active.items.map((item) => item.id)).toEqual(["col_alpha", "col_beta", "col_delta"]);

    const inactive = await listPublicationCollectionsAdminPage(testEnv, { active: "inactive" });
    expect(inactive.items.map((item) => item.id)).toEqual(["col_gamma"]);

    const clamped = await listPublicationCollectionsAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);
  });

  it("loads one collection with membership types and pages collection issues", async () => {
    const detail = await getPublicationCollectionAdmin(testEnv, "col_delta");
    expect(detail?.collection.slug).toBe("delta");
    expect(detail?.collection.allowedMembershipTypeIds).toEqual(["pub_mt_member"]);
    expect(detail?.membershipTypes.map((type) => type.id)).toEqual([
      "pub_mt_member",
      "pub_mt_other",
    ]);
    expect(await getPublicationCollectionAdmin(testEnv, "missing-collection")).toBeNull();

    const betaDetail = await getPublicationCollectionAdmin(testEnv, "col_beta");
    expect(betaDetail?.collection.hasPassword).toBe(true);
    expect("passwordHash" in (betaDetail?.collection ?? {})).toBe(false);

    const types = await listPublicationMembershipTypesAdmin(testEnv);
    expect(types.length).toBeGreaterThanOrEqual(2);

    const issues = await listPublicationsInCollectionAdminPage(testEnv, "col_alpha", {
      pageSize: 2,
    });
    expect(issues.totalCount).toBe(3);
    expect(issues.totalPages).toBe(2);
    expect(issues.items.map((item) => item.id)).toEqual(["issue_one", "issue_two"]);

    const secondPage = await listPublicationsInCollectionAdminPage(testEnv, "col_alpha", {
      page: 2,
      pageSize: 2,
    });
    expect(secondPage.items.map((item) => item.id)).toEqual(["issue_three"]);

    const byTitle = await listPublicationsInCollectionAdminPage(testEnv, "col_alpha", {
      query: "issue two",
    });
    expect(byTitle.items.map((item) => item.id)).toEqual(["issue_two"]);

    const publicIssues = await listPublicationsInCollectionAdminPage(testEnv, "col_alpha", {
      visibility: "public",
    });
    expect(publicIssues.items.map((item) => item.id)).toEqual(["issue_one", "issue_three"]);

    const hiddenIssues = await listPublicationsInCollectionAdminPage(testEnv, "col_alpha", {
      visibility: "hidden",
    });
    expect(hiddenIssues.items.map((item) => item.id)).toEqual(["issue_two"]);

    const loginIssues = await listPublicationsInCollectionAdminPage(testEnv, "col_alpha", {
      login: "required",
    });
    expect(loginIssues.items.map((item) => item.id)).toEqual(["issue_two", "issue_three"]);

    const openIssues = await listPublicationsInCollectionAdminPage(testEnv, "col_alpha", {
      login: "not_required",
    });
    expect(openIssues.items.map((item) => item.id)).toEqual(["issue_one"]);
  });
});
