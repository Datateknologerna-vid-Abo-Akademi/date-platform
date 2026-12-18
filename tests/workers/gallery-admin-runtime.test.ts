import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { galleryAlbums, galleryPhotos } from "@/features/gallery/schema";
import {
  getGalleryAlbumAdmin,
  listGalleryAlbumsAdminPage,
  listGalleryPhotosAdminPage,
  listGalleryYearsAdmin,
  updateGalleryPhoto,
} from "@/features/gallery/service";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

describe("Gallery admin list and change data", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    const now = Date.now();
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
        publishedAt: new Date(now - 86_400_000),
        createdAt: new Date(now - 2 * 86_400_000),
      },
      {
        id: "gal_autumn",
        slug: "autumn-2025",
        titleSv: "Höstfest",
        year: 2025,
        membersOnly: true,
        hideForGulis: true,
        publishedAt: null,
        createdAt: new Date(now - 3 * 86_400_000),
      },
      {
        id: "gal_winter",
        slug: "winter-draft",
        titleSv: "Vinter",
        year: 2026,
        membersOnly: true,
        hideForGulis: false,
        publishedAt: null,
        createdAt: new Date(now - 86_400_000),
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
