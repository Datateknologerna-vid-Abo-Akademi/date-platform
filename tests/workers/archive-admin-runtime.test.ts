import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { archiveCollections, archiveDocuments } from "@/features/archive/schema";
import {
  getArchiveCollectionAdmin,
  listArchiveCollectionsAdminPage,
  listArchiveDocumentsAdminPage,
  updateArchiveDocumentAdmin,
} from "@/features/archive/service";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { buildPublicMediaUrl } from "@/platform/storage";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

describe("Archive admin list and change data", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    const now = Date.now();
    const day = 86_400_000;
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

    const secondPage = await listArchiveCollectionsAdminPage(testEnv, {
      page: 2,
      pageSize: 2,
    });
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
