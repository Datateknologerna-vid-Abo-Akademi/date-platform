import { applyD1Migrations, env } from "cloudflare:test";
import { AwsClient } from "aws4fetch";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { galleryAlbums, galleryPhotos } from "@/features/gallery/schema";
import {
  DEFAULT_GALLERY_ALBUMS_PAGE_SIZE,
  listGalleryAlbumsPage,
} from "@/features/gallery/service";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import type { AuthActor } from "@/platform/permissions";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

const memberActor: AuthActor = {
  id: "gallery-page-member",
  isActive: true,
  isSuperuser: false,
  staffGroups: [],
  permissionProfile: "ordinary",
  hasActiveSubscription: true,
  archiveAccessEligible: true,
  twoFactorVerified: true,
};

const gulisActor: AuthActor = {
  id: "gallery-page-gulis",
  isActive: true,
  isSuperuser: false,
  staffGroups: [],
  permissionProfile: "freshman",
  hasActiveSubscription: true,
  archiveAccessEligible: true,
  twoFactorVerified: true,
};

const superuserActor: AuthActor = {
  id: "gallery-page-super",
  isActive: true,
  isSuperuser: true,
  staffGroups: [],
  permissionProfile: "ordinary",
  hasActiveSubscription: true,
  archiveAccessEligible: true,
  twoFactorVerified: true,
};

describe("Gallery public pagination and server-side year filtering", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    const baseMs = Date.parse("2026-06-01T12:00:00.000Z");

    const albumRows: Array<typeof galleryAlbums.$inferInsert> = [];
    const photoRows: Array<typeof galleryPhotos.$inferInsert> = [];

    // 15 public albums in 2026
    for (let i = 1; i <= 15; i++) {
      const id = `gp_2026_${String(i).padStart(2, "0")}`;
      const ts = new Date(baseMs - i * 86_400_000);
      albumRows.push({
        id,
        slug: `album-2026-${i}`,
        titleSv: `Album 2026 #${i}`,
        year: 2026,
        coverPhotoKey: i % 2 === 0 ? `gallery/2026/album-${i}/cover.jpg` : null,
        membersOnly: false,
        hideForGulis: false,
        publishedAt: ts,
        createdAt: ts,
      });
      photoRows.push({
        id: `${id}_p1`,
        albumId: id,
        storageKey: `gallery/2026/album-${i}/p1.jpg`,
        thumbnailKey: `gallery/2026/album-${i}/thumbs/p1.jpg`,
        sortOrder: 0,
        createdAt: ts,
      });
    }

    // 14 members-only albums in 2025 (visible to members and gulis, hidden from anonymous)
    for (let i = 1; i <= 14; i++) {
      const id = `gp_2025_${String(i).padStart(2, "0")}`;
      const ts = new Date(Date.parse("2025-10-01T12:00:00.000Z") - i * 86_400_000);
      albumRows.push({
        id,
        slug: `album-2025-${i}`,
        titleSv: `Album 2025 #${i}`,
        year: 2025,
        coverPhotoKey: `gallery/2025/album-${i}/cover.jpg`,
        membersOnly: true,
        hideForGulis: false,
        publishedAt: ts,
        createdAt: ts,
      });
      photoRows.push(
        {
          id: `${id}_p1`,
          albumId: id,
          storageKey: `gallery/2025/album-${i}/p1.jpg`,
          sortOrder: 0,
          createdAt: ts,
        },
        {
          id: `${id}_p2`,
          albumId: id,
          storageKey: `gallery/2025/album-${i}/p2.jpg`,
          sortOrder: 1,
          createdAt: ts,
        },
      );
    }

    // 1 hideForGulis album in 2024 (visible to ordinary member, hidden from gulis and anonymous)
    albumRows.push({
      id: "gp_2024_secret",
      slug: "album-2024-secret",
      titleSv: "Album 2024 Secret",
      year: 2024,
      coverPhotoKey: "gallery/2024/secret/cover.jpg",
      membersOnly: true,
      hideForGulis: true,
      publishedAt: new Date("2024-09-01T12:00:00.000Z"),
      createdAt: new Date("2024-09-01T12:00:00.000Z"),
    });

    // 1 unpublished draft in 2023 (visible only to superuser)
    albumRows.push({
      id: "gp_2023_draft",
      slug: "album-2023-draft",
      titleSv: "Album 2023 Draft",
      year: 2023,
      coverPhotoKey: "gallery/2023/draft/cover.jpg",
      membersOnly: false,
      hideForGulis: false,
      publishedAt: null,
      createdAt: new Date("2023-05-01T12:00:00.000Z"),
    });

    for (let i = 0; i < albumRows.length; i += 5) {
      await db.insert(galleryAlbums).values(albumRows.slice(i, i + 5));
    }
    for (let i = 0; i < photoRows.length; i += 5) {
      await db.insert(galleryPhotos).values(photoRows.slice(i, i + 5));
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("paginates visible albums with default page size 24, bounds clamping, and distinct years", async () => {
    // Ordinary member sees 15 (2026) + 14 (2025) + 1 (2024) = 30 albums.
    const page1 = await listGalleryAlbumsPage(testEnv, memberActor);
    expect(page1.pageSize).toBe(DEFAULT_GALLERY_ALBUMS_PAGE_SIZE);
    expect(page1.totalCount).toBe(30);
    expect(page1.totalPages).toBe(2);
    expect(page1.page).toBe(1);
    expect(page1.hasPrev).toBe(false);
    expect(page1.hasNext).toBe(true);
    expect(page1.selectedYear).toBeNull();
    expect(page1.years).toEqual([2026, 2025, 2024]);
    expect(page1.albums).toHaveLength(24);
    expect(page1.albums[0]?.id).toBe("gp_2026_01");
    expect(page1.albums[0]?.photoCount).toBe(1);
    expect(page1.albums[0]?.coverUrl).toContain("thumbs/p1.jpg");

    const page2 = await listGalleryAlbumsPage(testEnv, memberActor, { page: 2 });
    expect(page2.page).toBe(2);
    expect(page2.hasPrev).toBe(true);
    expect(page2.hasNext).toBe(false);
    expect(page2.albums).toHaveLength(6);
    expect(page2.albums.at(-1)?.id).toBe("gp_2024_secret");

    // Out-of-bounds page values clamp cleanly.
    const clampedHigh = await listGalleryAlbumsPage(testEnv, memberActor, {
      page: 99,
      pageSize: 5,
    });
    expect(clampedHigh.totalPages).toBe(6);
    expect(clampedHigh.page).toBe(6);
    expect(clampedHigh.hasPrev).toBe(true);
    expect(clampedHigh.hasNext).toBe(false);
    expect(clampedHigh.albums).toHaveLength(5);

    const clampedLow = await listGalleryAlbumsPage(testEnv, memberActor, { page: 0, pageSize: 5 });
    expect(clampedLow.page).toBe(1);
    expect(clampedLow.hasPrev).toBe(false);
    expect(clampedLow.hasNext).toBe(true);
  });

  it("filters by year on the server while keeping the full visible years list", async () => {
    const year2025Page1 = await listGalleryAlbumsPage(testEnv, memberActor, {
      year: 2025,
      page: 1,
      pageSize: 6,
    });
    expect(year2025Page1.selectedYear).toBe(2025);
    expect(year2025Page1.years).toEqual([2026, 2025, 2024]);
    expect(year2025Page1.totalCount).toBe(14);
    expect(year2025Page1.totalPages).toBe(3);
    expect(year2025Page1.albums).toHaveLength(6);
    expect(year2025Page1.albums.every((album) => album.year === 2025)).toBe(true);
    expect(year2025Page1.albums[0]?.photoCount).toBe(2);

    const emptyYear = await listGalleryAlbumsPage(testEnv, memberActor, { year: 1999 });
    expect(emptyYear.selectedYear).toBe(1999);
    expect(emptyYear.years).toEqual([2026, 2025, 2024]);
    expect(emptyYear.totalCount).toBe(0);
    expect(emptyYear.totalPages).toBe(1);
    expect(emptyYear.albums).toEqual([]);
  });

  it("scopes distinct years and totals by visitor visibility", async () => {
    const anon = await listGalleryAlbumsPage(testEnv, null);
    expect(anon.years).toEqual([2026]);
    expect(anon.totalCount).toBe(15);

    const gulis = await listGalleryAlbumsPage(testEnv, gulisActor);
    expect(gulis.years).toEqual([2026, 2025]);
    expect(gulis.totalCount).toBe(29);

    const superuser = await listGalleryAlbumsPage(testEnv, superuserActor);
    expect(superuser.years).toEqual([2026, 2025, 2024, 2023]);
    expect(superuser.totalCount).toBe(31);
  });

  it("only resolves cover URLs and photo queries for the requested page slice", async () => {
    const b2Env: PlatformEnv = {
      ...testEnv,
      B2_ENDPOINT_URL: "https://s3.eu-central-003.backblazeb2.com",
      B2_REGION: "eu-central-003",
      B2_PUBLIC_BUCKET: "date-public",
      B2_PRIVATE_BUCKET: "date-private",
      B2_PUBLIC_PREFIX: "date/public",
      B2_PRIVATE_PREFIX: "date/media",
      B2_ACCESS_KEY_ID: "003testkeyid000000000001",
      B2_SECRET_ACCESS_KEY: "K003testsecretkeyvalueforgallery000",
    };

    const signSpy = vi.spyOn(AwsClient.prototype, "sign");
    const page = await listGalleryAlbumsPage(b2Env, memberActor, {
      page: 1,
      pageSize: 4,
    });

    expect(page.totalCount).toBe(30);
    expect(page.albums).toHaveLength(4);
    // Cover URL presigning must run ONLY for the 4 visible albums on the page, never all 30.
    expect(signSpy).toHaveBeenCalledTimes(4);
    for (const album of page.albums) {
      expect(album.coverUrl).toContain("X-Amz-Signature=");
    }
  });
});
