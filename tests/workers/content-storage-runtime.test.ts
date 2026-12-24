import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { archiveCollections, archiveDocuments } from "@/features/archive/schema";
import {
  createArchiveCollection,
  deleteArchiveCollection,
  deleteArchiveDocument,
  getArchiveCollectionBySlug,
  listArchiveCollections,
  listArchiveCollectionsAdmin,
  listArchiveDocuments,
  listArchiveDocumentsAdmin,
  updateArchiveCollection,
} from "@/features/archive/service";
import { examArchives } from "@/features/exambank/schema";
import {
  addExamFile,
  checkAndRecordExamBankPasswordAttempt,
  createExamArchive,
  deleteExamArchive,
  deleteExamFile,
  getExamArchiveBySlug,
  isExamBankPasswordLocked,
  listExamArchives,
  listExamArchivesAdmin,
  listExamFilesAdmin,
  updateExamArchive,
  updateExamBankPolicy,
} from "@/features/exambank/service";
import {
  addGalleryPhoto,
  createGalleryAlbum,
  deleteGalleryAlbum,
  deleteGalleryPhoto,
  getGalleryAlbumAdmin,
  listGalleryPhotosAdminPage,
  setGalleryAlbumCover,
} from "@/features/gallery/service";
import { membershipTypes } from "@/features/members/schema";
import {
  addPublicationAdmin,
  createPublicationCollectionAdmin,
  deletePublicationAdmin,
  deletePublicationCollectionAdmin,
  findLegacyIssueCollection,
  getPublicationCollectionAdmin,
  getPublicationCollectionDetail,
  resolvePublicationIssueFileAccess,
  updatePublicationCollectionAdmin,
  verifyPublicationCollectionPassword,
} from "@/features/publications/service";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import type { AuthActor } from "@/platform/permissions";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

function unwrapOk<T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> {
  if (!result.ok) {
    throw new Error("Expected an ok result");
  }
  return result as Extract<T, { ok: true }>;
}

const member: AuthActor = {
  id: "audit-content-member",
  isActive: true,
  isSuperuser: false,
  staffGroups: [],
  permissionProfile: "ordinary",
  hasActiveSubscription: true,
  archiveAccessEligible: true,
  twoFactorVerified: true,
};

describe("Content visibility, storage cleanup, chunking, and lockout regressions", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  });

  it("hides unpublished and future archive collections from public surfaces while admin lists all", async () => {
    unwrapOk(
      await createArchiveCollection(testEnv, {
        slug: "audit-arc-published",
        titleSv: "Published",
        collectionType: "documents",
        hideForGulis: false,
        publishImmediately: true,
      }),
    );
    const draft = unwrapOk(
      await createArchiveCollection(testEnv, {
        slug: "audit-arc-draft",
        titleSv: "Draft",
        collectionType: "documents",
        hideForGulis: false,
        publishImmediately: false,
      }),
    );
    const db = createDb(testEnv.DB);
    await db.insert(archiveCollections).values({
      id: "audit_arc_future",
      slug: "audit-arc-future",
      titleSv: "Future",
      collectionType: "documents",
      hideForGulis: false,
      publishedAt: new Date(Date.now() + 3_600_000),
      createdAt: new Date(),
    });

    const publicSlugs = (await listArchiveCollections(testEnv, member)).map((row) => row.slug);
    expect(publicSlugs).toContain("audit-arc-published");
    expect(publicSlugs).not.toContain("audit-arc-draft");
    expect(publicSlugs).not.toContain("audit-arc-future");
    expect(await getArchiveCollectionBySlug(testEnv, "audit-arc-published", member)).not.toBeNull();
    expect(await getArchiveCollectionBySlug(testEnv, "audit-arc-draft", member)).toBeNull();
    expect(await getArchiveCollectionBySlug(testEnv, "audit-arc-future", member)).toBeNull();

    const adminSlugs = (await listArchiveCollectionsAdmin(testEnv)).map((row) => row.slug);
    expect(adminSlugs).toEqual(
      expect.arrayContaining(["audit-arc-published", "audit-arc-draft", "audit-arc-future"]),
    );

    await testEnv.DB.prepare(
      `INSERT INTO archive_documents (id, collection_id, title, storage_key, is_public_file, created_at) VALUES (?, ?, ?, ?, 0, ?)`,
    )
      .bind(
        "audit_arc_draft_doc",
        draft.id,
        "Draft doc",
        "archive/audit-arc-draft/doc.pdf",
        Date.now(),
      )
      .run();
    expect((await listArchiveDocuments(testEnv, member, {}))?.documents).toEqual([]);
  });

  it("hides unpublished and future exam archives from public surfaces while admin lists all", async () => {
    const published = unwrapOk(
      await createExamArchive(testEnv, {
        slug: "audit-exam-published",
        title: "Published exam",
        hideForGulis: false,
        publishImmediately: true,
      }),
    );
    unwrapOk(
      await createExamArchive(testEnv, {
        slug: "audit-exam-draft",
        title: "Draft exam",
        hideForGulis: false,
        publishImmediately: false,
      }),
    );
    const db = createDb(testEnv.DB);
    await db.insert(examArchives).values({
      id: "audit_exam_future",
      slug: "audit-exam-future",
      title: "Future exam",
      hideForGulis: false,
      publishedAt: new Date(Date.now() + 3_600_000),
      createdAt: new Date(),
    });

    const publicSlugs = (await listExamArchives(testEnv, member)).archives.map((row) => row.slug);
    expect(publicSlugs).toContain("audit-exam-published");
    expect(publicSlugs).not.toContain("audit-exam-draft");
    expect(publicSlugs).not.toContain("audit-exam-future");
    expect((await getExamArchiveBySlug(testEnv, "audit-exam-published", member)).archive?.id).toBe(
      published.id,
    );
    expect((await getExamArchiveBySlug(testEnv, "audit-exam-draft", member)).archive).toBeNull();
    expect((await getExamArchiveBySlug(testEnv, "audit-exam-future", member)).archive).toBeNull();

    const adminSlugs = (await listExamArchivesAdmin(testEnv)).map((row) => row.slug);
    expect(adminSlugs).toEqual(
      expect.arrayContaining(["audit-exam-published", "audit-exam-draft", "audit-exam-future"]),
    );
  });

  it("hides scheduled publication issues and never resolves legacy slugs of hidden or inactive collections", async () => {
    const collection = unwrapOk(
      await createPublicationCollectionAdmin(testEnv, {
        slug: "audit-pub-collection",
        titleSv: "Audit collection",
        accessMode: "public",
      }),
    );
    const hidden = unwrapOk(
      await createPublicationCollectionAdmin(testEnv, {
        slug: "audit-pub-hidden",
        titleSv: "Hidden collection",
        accessMode: "hidden",
      }),
    );
    const inactive = unwrapOk(
      await createPublicationCollectionAdmin(testEnv, {
        slug: "audit-pub-inactive",
        titleSv: "Inactive collection",
        accessMode: "public",
        isActive: false,
      }),
    );
    unwrapOk(
      await addPublicationAdmin(testEnv, {
        collectionId: collection.id,
        slug: "audit-issue-published",
        titleSv: "Published issue",
        storageKey: "publications/audit-published.pdf",
        publishedAt: new Date(Date.now() - 60_000),
      }),
    );
    unwrapOk(
      await addPublicationAdmin(testEnv, {
        collectionId: collection.id,
        slug: "audit-issue-future",
        titleSv: "Future issue",
        storageKey: "publications/audit-future.pdf",
        publishedAt: new Date(Date.now() + 3_600_000),
      }),
    );
    unwrapOk(
      await addPublicationAdmin(testEnv, {
        collectionId: hidden.id,
        slug: "audit-issue-hidden",
        titleSv: "Hidden issue",
        publishedAt: new Date(Date.now() - 60_000),
      }),
    );
    unwrapOk(
      await addPublicationAdmin(testEnv, {
        collectionId: inactive.id,
        slug: "audit-issue-inactive",
        titleSv: "Inactive issue",
        publishedAt: new Date(Date.now() - 60_000),
      }),
    );

    const detail = await getPublicationCollectionDetail(testEnv, "audit-pub-collection", null);
    expect(detail.status).toBe("ok");
    expect(detail.items.map((item) => item.slug)).toEqual(["audit-issue-published"]);
    expect(
      (
        await resolvePublicationIssueFileAccess(
          testEnv,
          "audit-pub-collection",
          "audit-issue-future",
          null,
        )
      ).status,
    ).toBe("not_found");
    expect(
      (
        await resolvePublicationIssueFileAccess(
          testEnv,
          "audit-pub-collection",
          "audit-issue-published",
          null,
        )
      ).status,
    ).toBe("ok");

    expect(await findLegacyIssueCollection(testEnv, "audit-issue-published")).toBe(
      "audit-pub-collection",
    );
    expect(await findLegacyIssueCollection(testEnv, "audit-issue-future")).toBeNull();
    expect(await findLegacyIssueCollection(testEnv, "audit-issue-hidden")).toBeNull();
    expect(await findLegacyIssueCollection(testEnv, "audit-issue-inactive")).toBeNull();
  });

  it("cleans up archive documents and syncs child visibility when collectionType toggles", async () => {
    const collection = unwrapOk(
      await createArchiveCollection(testEnv, {
        slug: "audit-arc-cleanup",
        titleSv: "Cleanup",
        collectionType: "documents",
        hideForGulis: false,
        publishImmediately: true,
      }),
    );
    const db = createDb(testEnv.DB);
    await db.insert(archiveDocuments).values([
      {
        id: "audit_arc_doc_1",
        collectionId: collection.id,
        title: "Doc 1",
        storageKey: "archive/audit-arc-cleanup/doc-1.pdf",
        isPublicFile: false,
        createdAt: new Date(),
      },
      {
        id: "audit_arc_doc_2",
        collectionId: collection.id,
        title: "Doc 2",
        storageKey: "archive/audit-arc-cleanup/doc-2.pdf",
        isPublicFile: false,
        createdAt: new Date(),
      },
    ]);

    expect(
      await updateArchiveCollection(testEnv, collection.id, { collectionType: "public_files" }),
    ).toEqual({
      ok: true,
    });
    expect(
      (await listArchiveDocumentsAdmin(testEnv, collection.id)).every((doc) => doc.isPublicFile),
    ).toBe(true);
    expect(
      await updateArchiveCollection(testEnv, collection.id, { collectionType: "documents" }),
    ).toEqual({
      ok: true,
    });
    expect(
      (await listArchiveDocumentsAdmin(testEnv, collection.id)).every((doc) => !doc.isPublicFile),
    ).toBe(true);

    expect(await deleteArchiveDocument(testEnv, "audit_arc_doc_1")).toBe(true);
    expect((await listArchiveDocumentsAdmin(testEnv, collection.id)).map((doc) => doc.id)).toEqual([
      "audit_arc_doc_2",
    ]);
    expect(await deleteArchiveCollection(testEnv, collection.id)).toBe(true);
    expect(await listArchiveDocumentsAdmin(testEnv, collection.id)).toEqual([]);
  });

  it("deletes exam files, gallery photos and albums, and publications without leaving dangling rows", async () => {
    const exam = unwrapOk(
      await createExamArchive(testEnv, {
        slug: "audit-exam-cleanup",
        title: "Cleanup exam",
        hideForGulis: false,
        publishImmediately: true,
      }),
    );
    await addExamFile(testEnv, {
      archiveId: exam.id,
      title: "File one",
      storageKey: "exambank/audit-exam-cleanup/one.pdf",
    });
    await addExamFile(testEnv, {
      archiveId: exam.id,
      title: "File two",
      storageKey: "exambank/audit-exam-cleanup/two.pdf",
    });
    const examFiles = await listExamFilesAdmin(testEnv, exam.id);
    expect(await deleteExamFile(testEnv, examFiles[0]?.id ?? "")).toBe(true);
    expect((await listExamFilesAdmin(testEnv, exam.id)).map((file) => file.id)).toEqual([
      examFiles[1]?.id,
    ]);
    expect(await deleteExamArchive(testEnv, exam.id)).toBe(true);
    expect(await listExamFilesAdmin(testEnv, exam.id)).toEqual([]);

    const album = unwrapOk(
      await createGalleryAlbum(testEnv, {
        slug: "audit-gallery-cleanup",
        titleSv: "Cleanup album",
        year: 2026,
        membersOnly: false,
        hideForGulis: false,
        publishImmediately: true,
      }),
    );
    await addGalleryPhoto(testEnv, {
      albumId: album.id,
      storageKey: "gallery/2026/audit-cleanup/one.jpg",
    });
    await addGalleryPhoto(testEnv, {
      albumId: album.id,
      storageKey: "gallery/2026/audit-cleanup/two.jpg",
    });
    const photos =
      (await listGalleryPhotosAdminPage(testEnv, album.id, { pageSize: 100 }))?.items ?? [];
    const coverPhoto = photos[0];
    expect(coverPhoto).toBeDefined();
    if (!coverPhoto) throw new Error("missing gallery photo");
    expect(await setGalleryAlbumCover(testEnv, album.id, coverPhoto.id)).toBe(true);
    expect((await getGalleryAlbumAdmin(testEnv, album.id))?.coverPhotoKey).toBe(
      coverPhoto.storageKey,
    );
    expect(await deleteGalleryPhoto(testEnv, album.id, coverPhoto.id)).toBe(true);
    expect((await getGalleryAlbumAdmin(testEnv, album.id))?.coverPhotoKey).toBeNull();
    expect(await deleteGalleryAlbum(testEnv, album.id)).toBe(true);
    expect((await listGalleryPhotosAdminPage(testEnv, album.id))?.items ?? []).toEqual([]);
  });

  it("keeps the publication collection has_items guard and removes issues with their collection cover", async () => {
    const collection = unwrapOk(
      await createPublicationCollectionAdmin(testEnv, {
        slug: "audit-pub-delete",
        titleSv: "Delete collection",
        coverImageKey: "editor/audit-cover.jpg",
        accessMode: "public",
      }),
    );
    const issue = unwrapOk(
      await addPublicationAdmin(testEnv, {
        collectionId: collection.id,
        slug: "audit-delete-issue",
        titleSv: "Delete issue",
        storageKey: "publications/audit-delete.pdf",
        coverImageKey: "editor/audit-issue-cover.jpg",
      }),
    );
    expect(await deletePublicationCollectionAdmin(testEnv, collection.id)).toEqual({
      ok: false,
      code: "has_items",
    });
    expect(await deletePublicationAdmin(testEnv, issue.id)).toEqual({ ok: true });
    expect(await deletePublicationCollectionAdmin(testEnv, collection.id)).toEqual({ ok: true });
    expect(await deletePublicationCollectionAdmin(testEnv, collection.id)).toEqual({
      ok: false,
      code: "not_found",
    });
  });

  it("stores exam bank and publication password attempts atomically in D1", async () => {
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        checkAndRecordExamBankPasswordAttempt(testEnv, "audit-client-ip", false),
      ),
    );
    expect(results.map((result) => result.attempts).sort((a, b) => a - b)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8,
    ]);
    expect(results.filter((result) => result.locked)).toHaveLength(4);
    expect(await isExamBankPasswordLocked(testEnv, "audit-client-ip")).toBe(true);
    expect(await checkAndRecordExamBankPasswordAttempt(testEnv, "audit-client-ip", true)).toEqual({
      locked: false,
      attempts: 0,
    });
    expect(await isExamBankPasswordLocked(testEnv, "audit-client-ip")).toBe(false);

    const passwordCollection = unwrapOk(
      await createPublicationCollectionAdmin(testEnv, {
        slug: "audit-password-collection",
        titleSv: "Password collection",
        accessMode: "password",
        password: "audit-correct-password",
      }),
    );
    expect(passwordCollection.id).toBeTruthy();
    for (let attempt = 1; attempt <= 4; attempt++) {
      expect(
        await verifyPublicationCollectionPassword(
          testEnv,
          "audit-password-collection",
          "wrong-password",
          "audit-pub-client",
        ),
      ).toEqual({ ok: false, code: "invalid_password" });
    }
    expect(
      await verifyPublicationCollectionPassword(
        testEnv,
        "audit-password-collection",
        "wrong-password",
        "audit-pub-client",
      ),
    ).toEqual({ ok: false, code: "rate_limited" });
    expect(
      await verifyPublicationCollectionPassword(
        testEnv,
        "audit-password-collection",
        "audit-correct-password",
        "audit-pub-client",
      ),
    ).toEqual({ ok: false, code: "rate_limited" });

    expect(
      await verifyPublicationCollectionPassword(
        testEnv,
        "audit-password-collection",
        "wrong-password",
        "audit-pub-client-2",
      ),
    ).toEqual({ ok: false, code: "invalid_password" });
    const success = await verifyPublicationCollectionPassword(
      testEnv,
      "audit-password-collection",
      "audit-correct-password",
      "audit-pub-client-2",
    );
    expect(success.ok).toBe(true);
    expect(
      await verifyPublicationCollectionPassword(
        testEnv,
        "audit-password-collection",
        "wrong-password",
        "audit-pub-client-2",
      ),
    ).toEqual({ ok: false, code: "invalid_password" });
  });

  it("chunks large membership-type allowlists and returns typed slug conflicts", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date();
    const typeIds = Array.from({ length: 70 }, (_, index) => `audit_mt_${index}`);
    for (let index = 0; index < typeIds.length; index += 20) {
      const chunk = typeIds.slice(index, index + 20);
      await db.insert(membershipTypes).values(
        chunk.map((id) => ({
          id,
          name: `Audit type ${id}`,
          permissionProfile: "ordinary",
          createdAt: now,
        })),
      );
    }

    const collection = unwrapOk(
      await createPublicationCollectionAdmin(testEnv, {
        slug: "audit-chunked-collection",
        titleSv: "Chunked collection",
        accessMode: "membership_types",
        allowedMembershipTypeIds: [...typeIds, ...typeIds.slice(0, 10)],
      }),
    );
    const detail = await getPublicationCollectionAdmin(testEnv, collection.id);
    expect(detail?.collection.allowedMembershipTypeIds.sort()).toEqual([...typeIds].sort());

    const reordered = [...typeIds].reverse();
    expect(
      await createPublicationCollectionAdmin(testEnv, {
        slug: "audit-chunked-collection",
        titleSv: "Duplicate",
        accessMode: "public",
      }),
    ).toEqual({ ok: false, code: "slug_conflict" });
    expect(
      await addPublicationAdmin(testEnv, {
        collectionId: collection.id,
        slug: "audit-unique-issue",
        titleSv: "One",
      }),
    ).toEqual({ ok: true, id: expect.any(String) });
    expect(
      await addPublicationAdmin(testEnv, {
        collectionId: collection.id,
        slug: "audit-unique-issue",
        titleSv: "Two",
      }),
    ).toEqual({ ok: false, code: "slug_conflict" });
    expect(
      await createArchiveCollection(testEnv, {
        slug: "audit-unique-archive",
        titleSv: "One",
        collectionType: "documents",
        hideForGulis: false,
        publishImmediately: true,
      }),
    ).toMatchObject({ ok: true });
    expect(
      await createArchiveCollection(testEnv, {
        slug: "audit-unique-archive",
        titleSv: "Two",
        collectionType: "documents",
        hideForGulis: false,
        publishImmediately: true,
      }),
    ).toEqual({ ok: false, code: "slug_conflict" });
    const secondArchive = unwrapOk(
      await createArchiveCollection(testEnv, {
        slug: "audit-unique-archive-2",
        titleSv: "Second",
        collectionType: "documents",
        hideForGulis: false,
        publishImmediately: true,
      }),
    );
    expect(
      await updateArchiveCollection(testEnv, secondArchive.id, { slug: "audit-unique-archive" }),
    ).toEqual({ ok: false, code: "slug_conflict" });

    expect(
      await createExamArchive(testEnv, {
        slug: "audit-unique-exam",
        title: "Exam one",
        hideForGulis: false,
        publishImmediately: true,
      }),
    ).toMatchObject({ ok: true });
    expect(
      await createExamArchive(testEnv, {
        slug: "audit-unique-exam",
        title: "Exam two",
        hideForGulis: false,
        publishImmediately: true,
      }),
    ).toEqual({ ok: false, code: "slug_conflict" });
    const secondExam = unwrapOk(
      await createExamArchive(testEnv, {
        slug: "audit-unique-exam-2",
        title: "Exam second",
        hideForGulis: false,
        publishImmediately: true,
      }),
    );
    expect(await updateExamArchive(testEnv, secondExam.id, { slug: "audit-unique-exam" })).toEqual({
      ok: false,
      code: "slug_conflict",
    });

    expect(
      await createGalleryAlbum(testEnv, {
        slug: "audit-unique-album",
        titleSv: "Album one",
        year: 2026,
        membersOnly: false,
        hideForGulis: false,
        publishImmediately: true,
      }),
    ).toMatchObject({ ok: true });
    expect(
      await createGalleryAlbum(testEnv, {
        slug: "audit-unique-album",
        titleSv: "Album two",
        year: 2026,
        membersOnly: false,
        hideForGulis: false,
        publishImmediately: true,
      }),
    ).toEqual({ ok: false, code: "slug_conflict" });

    const updated = await updatePublicationCollectionAdmin(testEnv, collection.id, {
      allowedMembershipTypeIds: reordered,
    });
    expect(updated).toEqual({ ok: true });
    const updatedDetail = await getPublicationCollectionAdmin(testEnv, collection.id);
    expect(updatedDetail?.collection.allowedMembershipTypeIds.sort()).toEqual(
      [...reordered].sort(),
    );

    await Promise.all([
      updateExamBankPolicy(testEnv, { requireSignIn: false }),
      updateExamBankPolicy(testEnv, { requireSignIn: true }),
    ]);
    expect((await listExamArchives(testEnv, member)).access).toBeDefined();
  });
});
