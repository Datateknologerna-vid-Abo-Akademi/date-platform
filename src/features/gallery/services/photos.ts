import { and, asc, count, eq, sql } from "drizzle-orm";
import { PUBLIC_CACHE_TAGS, purgePublicCache } from "@/platform/cache";
import { createDb } from "@/platform/database";
import { runBatchedPaginatedQuery } from "@/platform/database/pagination";
import type { PlatformEnv } from "@/platform/env";
import { hasB2Credentials } from "@/platform/storage";
import { galleryAlbums, galleryPhotos } from "../schema";
import { deleteGalleryObjectsBestEffort, resolveMediaUrl } from "./shared";

export type GalleryPhotoAdminPageParams = {
  query?: string;
  page?: number;
  pageSize?: number;
};

export async function listGalleryPhotosAdminPage(
  env: PlatformEnv,
  albumId: string,
  params: GalleryPhotoAdminPageParams = {},
) {
  const db = createDb(env.DB);
  const conditions = [eq(galleryPhotos.albumId, albumId)];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(COALESCE(${galleryPhotos.captionSv}, '')) LIKE ${pattern} OR LOWER(COALESCE(${galleryPhotos.captionEn}, '')) LIKE ${pattern} OR LOWER(COALESCE(${galleryPhotos.captionFi}, '')) LIKE ${pattern} OR LOWER(${galleryPhotos.storageKey}) LIKE ${pattern})`,
    );
  }
  const whereClause = and(...conditions);
  const usePrivatePresigned = hasB2Credentials(env);

  let album: typeof galleryAlbums.$inferSelect | undefined;
  const buildPhotosQuery = (limit: number, offset: number) =>
    db
      .select()
      .from(galleryPhotos)
      .where(whereClause)
      .orderBy(asc(galleryPhotos.sortOrder), asc(galleryPhotos.createdAt), asc(galleryPhotos.id))
      .limit(limit)
      .offset(offset);

  const paged = await runBatchedPaginatedQuery({
    ...params,
    defaultPageSize: 24,
    maxPageSize: 60,
    fetchInitial: async ({ limit, offset }) => {
      const [albumRows, countRows, items] = await db.batch([
        db.select().from(galleryAlbums).where(eq(galleryAlbums.id, albumId)).limit(1),
        db.select({ total: count() }).from(galleryPhotos).where(whereClause),
        buildPhotosQuery(limit, offset),
      ]);
      album = albumRows[0];
      return {
        totalCount: album ? Number(countRows[0]?.total ?? 0) : 0,
        items: album ? items : [],
      };
    },
    fetchPage: ({ limit, offset }) => buildPhotosQuery(limit, offset),
  });

  if (!album) return null;
  const coverPhotoKey = album.coverPhotoKey;
  const items = await Promise.all(
    paged.items.map(async (photo) => ({
      ...photo,
      url:
        (await resolveMediaUrl(env, photo.thumbnailKey ?? photo.storageKey, usePrivatePresigned)) ??
        "",
      isCover: Boolean(coverPhotoKey) && photo.storageKey === coverPhotoKey,
    })),
  );
  return { ...paged, items };
}

export async function updateGalleryPhoto(
  env: PlatformEnv,
  albumId: string,
  photoId: string,
  patch: { captionSv?: string | null; captionEn?: string | null; captionFi?: string | null },
): Promise<boolean> {
  const db = createDb(env.DB);
  const set = {
    ...(patch.captionSv !== undefined ? { captionSv: patch.captionSv?.trim() || null } : {}),
    ...(patch.captionEn !== undefined ? { captionEn: patch.captionEn?.trim() || null } : {}),
    ...(patch.captionFi !== undefined ? { captionFi: patch.captionFi?.trim() || null } : {}),
  };
  if (Object.keys(set).length === 0) {
    const existing = await db
      .select({ id: galleryPhotos.id })
      .from(galleryPhotos)
      .where(and(eq(galleryPhotos.id, photoId), eq(galleryPhotos.albumId, albumId)))
      .limit(1);
    return existing.length > 0;
  }
  const updated = await db
    .update(galleryPhotos)
    .set(set)
    .where(and(eq(galleryPhotos.id, photoId), eq(galleryPhotos.albumId, albumId)))
    .returning({ id: galleryPhotos.id });
  if (updated.length > 0) {
    await purgePublicCache([PUBLIC_CACHE_TAGS.gallery]);
  }
  return updated.length > 0;
}

export async function addGalleryPhoto(
  env: PlatformEnv,
  input: {
    albumId: string;
    storageKey: string;
    thumbnailKey?: string | null;
    sortOrder?: number;
    captionSv?: string;
    width?: number | null;
    height?: number | null;
  },
) {
  const db = createDb(env.DB);
  const now = new Date();
  await db.insert(galleryPhotos).values({
    id: crypto.randomUUID(),
    albumId: input.albumId,
    storageKey: input.storageKey,
    thumbnailKey: input.thumbnailKey || null,
    sortOrder: input.sortOrder ?? 0,
    captionSv: input.captionSv || null,
    width: input.width ?? null,
    height: input.height ?? null,
    createdAt: now,
  });
  await purgePublicCache([PUBLIC_CACHE_TAGS.gallery]);
  return { ok: true as const };
}

export async function deleteGalleryPhoto(env: PlatformEnv, albumId: string, photoId: string) {
  const db = createDb(env.DB);
  const [, deletedPhotos] = await db.batch([
    db
      .update(galleryAlbums)
      .set({ coverPhotoKey: null })
      .where(
        and(
          eq(galleryAlbums.id, albumId),
          sql`${galleryAlbums.coverPhotoKey} IN (SELECT storage_key FROM gallery_photos WHERE id = ${photoId} AND album_id = ${albumId})`,
        ),
      ),
    db
      .delete(galleryPhotos)
      .where(and(eq(galleryPhotos.id, photoId), eq(galleryPhotos.albumId, albumId)))
      .returning({
        storageKey: galleryPhotos.storageKey,
        thumbnailKey: galleryPhotos.thumbnailKey,
      }),
  ]);
  if (deletedPhotos.length === 0) return false;
  await deleteGalleryObjectsBestEffort(
    env,
    deletedPhotos.flatMap((photo) => [photo.storageKey, photo.thumbnailKey]),
  );
  await purgePublicCache([PUBLIC_CACHE_TAGS.gallery]);
  return true;
}

export async function setGalleryAlbumCover(env: PlatformEnv, albumId: string, photoId: string) {
  const db = createDb(env.DB);
  const updated = await db
    .update(galleryAlbums)
    .set({
      coverPhotoKey: sql`(SELECT storage_key FROM gallery_photos WHERE id = ${photoId} AND album_id = ${albumId} LIMIT 1)`,
    })
    .where(
      and(
        eq(galleryAlbums.id, albumId),
        sql`EXISTS (SELECT 1 FROM gallery_photos WHERE id = ${photoId} AND album_id = ${albumId})`,
      ),
    )
    .returning({ id: galleryAlbums.id });
  if (updated.length > 0) {
    await purgePublicCache([PUBLIC_CACHE_TAGS.gallery]);
  }
  return updated.length > 0;
}
