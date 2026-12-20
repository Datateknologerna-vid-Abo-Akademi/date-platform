import { and, count, desc, eq, sql } from "drizzle-orm";
import { PUBLIC_CACHE_TAGS, purgePublicCache } from "@/platform/cache";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import type { PlatformEnv } from "@/platform/env";
import { hasB2Credentials, isSafeStorageKey } from "@/platform/storage";
import { galleryAlbums, galleryPhotos } from "../schema";
import { deleteGalleryObjectsBestEffort, resolveMediaUrl } from "./shared";

export async function listGalleryAlbumsAdmin(env: PlatformEnv) {
  const db = createDb(env.DB);
  const [albums, counts] = await Promise.all([
    db
      .select()
      .from(galleryAlbums)
      .orderBy(desc(galleryAlbums.year), desc(galleryAlbums.createdAt)),
    db
      .select({ albumId: galleryPhotos.albumId, photos: count() })
      .from(galleryPhotos)
      .groupBy(galleryPhotos.albumId),
  ]);
  const countMap = new Map(counts.map((row) => [row.albumId, Number(row.photos)]));
  return albums.map((album) => ({ ...album, photoCount: countMap.get(album.id) ?? 0 }));
}

export type GalleryAdminListParams = {
  query?: string;
  status?: "all" | "published" | "draft";
  year?: number;
  page?: number;
  pageSize?: number;
};

export async function listGalleryAlbumsAdminPage(
  env: PlatformEnv,
  params: GalleryAdminListParams = {},
) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];

  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${galleryAlbums.titleSv}) LIKE ${pattern} OR LOWER(COALESCE(${galleryAlbums.titleEn}, '')) LIKE ${pattern} OR LOWER(COALESCE(${galleryAlbums.titleFi}, '')) LIKE ${pattern} OR LOWER(${galleryAlbums.slug}) LIKE ${pattern})`,
    );
  }
  if (params.status === "published") {
    conditions.push(sql`${galleryAlbums.publishedAt} IS NOT NULL`);
  } else if (params.status === "draft") {
    conditions.push(sql`${galleryAlbums.publishedAt} IS NULL`);
  }
  if (params.year !== undefined && Number.isFinite(params.year)) {
    conditions.push(eq(galleryAlbums.year, params.year));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [countRow] = await db.select({ total: count() }).from(galleryAlbums).where(whereClause);
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;

  const rows = await db
    .select({
      id: galleryAlbums.id,
      slug: galleryAlbums.slug,
      titleSv: galleryAlbums.titleSv,
      titleEn: galleryAlbums.titleEn,
      titleFi: galleryAlbums.titleFi,
      year: galleryAlbums.year,
      coverPhotoKey: galleryAlbums.coverPhotoKey,
      redirectUrl: galleryAlbums.redirectUrl,
      membersOnly: galleryAlbums.membersOnly,
      hideForGulis: galleryAlbums.hideForGulis,
      publishedAt: galleryAlbums.publishedAt,
      createdAt: galleryAlbums.createdAt,
      photoCount: count(galleryPhotos.id),
    })
    .from(galleryAlbums)
    .leftJoin(galleryPhotos, eq(galleryPhotos.albumId, galleryAlbums.id))
    .where(whereClause)
    .groupBy(galleryAlbums.id)
    .orderBy(desc(galleryAlbums.year), desc(galleryAlbums.createdAt), desc(galleryAlbums.id))
    .limit(pageSize)
    .offset(offset);

  return {
    items: rows.map((row) => ({ ...row, photoCount: Number(row.photoCount) })),
    totalCount,
    page,
    pageSize,
    totalPages,
  };
}

export async function getGalleryAlbumAdmin(env: PlatformEnv, id: string) {
  const db = createDb(env.DB);
  const [album] = await db.select().from(galleryAlbums).where(eq(galleryAlbums.id, id)).limit(1);
  if (!album) return null;
  const [countRow] = await db
    .select({ total: count() })
    .from(galleryPhotos)
    .where(eq(galleryPhotos.albumId, id));
  const coverUrl = await resolveMediaUrl(env, album.coverPhotoKey, hasB2Credentials(env));
  return { ...album, photoCount: Number(countRow?.total ?? 0), coverUrl };
}

export async function listGalleryYearsAdmin(env: PlatformEnv) {
  const db = createDb(env.DB);
  const rows = await db
    .select({ year: galleryAlbums.year })
    .from(galleryAlbums)
    .groupBy(galleryAlbums.year)
    .orderBy(desc(galleryAlbums.year));
  return rows.map((row) => row.year);
}

export async function createGalleryAlbum(
  env: PlatformEnv,
  input: {
    slug: string;
    titleSv: string;
    titleEn?: string;
    titleFi?: string;
    year: number;
    coverPhotoKey?: string | null;
    redirectUrl?: string | null;
    membersOnly: boolean;
    hideForGulis: boolean;
    publishImmediately: boolean;
    publishedAt?: Date | null;
  },
): Promise<{ ok: true; id: string; slug: string } | { ok: false; code: "slug_conflict" }> {
  const db = createDb(env.DB);
  const now = new Date();
  const id = crypto.randomUUID();
  const coverPhotoKey =
    input.coverPhotoKey && isSafeStorageKey(input.coverPhotoKey, "gallery/")
      ? input.coverPhotoKey.trim()
      : null;
  const resolvedPublishedAt =
    input.publishedAt !== undefined ? input.publishedAt : input.publishImmediately ? now : null;
  try {
    await db.insert(galleryAlbums).values({
      id,
      slug: input.slug,
      titleSv: input.titleSv,
      titleEn: input.titleEn || null,
      titleFi: input.titleFi || null,
      year: input.year,
      coverPhotoKey,
      redirectUrl: input.redirectUrl?.trim() || null,
      membersOnly: input.membersOnly,
      hideForGulis: input.hideForGulis,
      publishedAt: resolvedPublishedAt,
      createdAt: now,
    });
    await purgePublicCache([PUBLIC_CACHE_TAGS.gallery]);
    return { ok: true, id, slug: input.slug };
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "slug_conflict" };
    }
    throw error;
  }
}

export async function updateGalleryAlbum(
  env: PlatformEnv,
  id: string,
  patch: {
    titleSv?: string;
    titleEn?: string;
    titleFi?: string;
    year?: number;
    coverPhotoKey?: string | null;
    redirectUrl?: string | null;
    membersOnly?: boolean;
    hideForGulis?: boolean;
    published?: boolean;
    publishedAt?: Date | null;
  },
) {
  const db = createDb(env.DB);
  let normalizedCoverPhotoKey: string | null | undefined;
  let previousStandaloneCoverKey: string | null = null;
  if (patch.coverPhotoKey !== undefined) {
    const trimmed = patch.coverPhotoKey?.trim() || null;
    if (trimmed !== null && !isSafeStorageKey(trimmed, "gallery/")) {
      return false;
    }
    normalizedCoverPhotoKey = trimmed;
    const [existingAlbum] = await db
      .select({ coverPhotoKey: galleryAlbums.coverPhotoKey })
      .from(galleryAlbums)
      .where(eq(galleryAlbums.id, id))
      .limit(1);
    if (!existingAlbum) {
      return false;
    }
    if (
      existingAlbum.coverPhotoKey?.startsWith("gallery/covers/") &&
      existingAlbum.coverPhotoKey !== normalizedCoverPhotoKey
    ) {
      previousStandaloneCoverKey = existingAlbum.coverPhotoKey;
    }
  }

  const publishedAtPatch =
    patch.publishedAt !== undefined
      ? { publishedAt: patch.publishedAt }
      : patch.published !== undefined
        ? {
            publishedAt: patch.published
              ? sql<Date | null>`COALESCE(${galleryAlbums.publishedAt}, ${Date.now()})`
              : null,
          }
        : {};

  const set = {
    ...(patch.titleSv !== undefined ? { titleSv: patch.titleSv } : {}),
    ...(patch.titleEn !== undefined ? { titleEn: patch.titleEn || null } : {}),
    ...(patch.titleFi !== undefined ? { titleFi: patch.titleFi || null } : {}),
    ...(patch.year !== undefined ? { year: patch.year } : {}),
    ...(normalizedCoverPhotoKey !== undefined ? { coverPhotoKey: normalizedCoverPhotoKey } : {}),
    ...(patch.redirectUrl !== undefined ? { redirectUrl: patch.redirectUrl?.trim() || null } : {}),
    ...(patch.membersOnly !== undefined ? { membersOnly: patch.membersOnly } : {}),
    ...(patch.hideForGulis !== undefined ? { hideForGulis: patch.hideForGulis } : {}),
    ...publishedAtPatch,
  };
  if (Object.keys(set).length === 0) {
    const existing = await db
      .select({ id: galleryAlbums.id })
      .from(galleryAlbums)
      .where(eq(galleryAlbums.id, id))
      .limit(1);
    return existing.length > 0;
  }
  const updated = await db
    .update(galleryAlbums)
    .set(set)
    .where(eq(galleryAlbums.id, id))
    .returning({ id: galleryAlbums.id });
  if (updated.length > 0) {
    if (previousStandaloneCoverKey) {
      await deleteGalleryObjectsBestEffort(env, [previousStandaloneCoverKey]);
    }
    await purgePublicCache([PUBLIC_CACHE_TAGS.gallery]);
  }
  return updated.length > 0;
}

export async function deleteGalleryAlbum(env: PlatformEnv, id: string): Promise<boolean> {
  const db = createDb(env.DB);
  const [deletedPhotos, deletedAlbums] = await db.batch([
    db.delete(galleryPhotos).where(eq(galleryPhotos.albumId, id)).returning({
      storageKey: galleryPhotos.storageKey,
      thumbnailKey: galleryPhotos.thumbnailKey,
    }),
    db
      .delete(galleryAlbums)
      .where(eq(galleryAlbums.id, id))
      .returning({ id: galleryAlbums.id, coverPhotoKey: galleryAlbums.coverPhotoKey }),
  ]);
  if (deletedAlbums.length === 0) return false;
  const keys: Array<string | null | undefined> = [];
  for (const photo of deletedPhotos) {
    keys.push(photo.storageKey, photo.thumbnailKey);
  }
  for (const album of deletedAlbums) {
    keys.push(album.coverPhotoKey);
  }
  await deleteGalleryObjectsBestEffort(env, keys);
  await purgePublicCache([PUBLIC_CACHE_TAGS.gallery]);
  return true;
}
