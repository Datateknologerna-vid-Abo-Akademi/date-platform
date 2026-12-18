import { and, asc, count, desc, eq, isNotNull, lte, sql } from "drizzle-orm";
import { PUBLIC_CACHE_TAGS, purgePublicCache } from "@/platform/cache";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import type { AuthActor } from "@/platform/permissions";
import {
  buildPublicMediaUrl,
  createPresignedDownloadUrl,
  deleteMediaObjectsBestEffort,
  hasB2Credentials,
  isSafeStorageKey,
} from "@/platform/storage";
import { canViewGalleryAlbum, hasGalleryMemberAccess } from "./policy";
import { galleryAlbums, galleryPhotos } from "./schema";

export { canViewGalleryAlbum };

async function deleteGalleryObjectsBestEffort(
  env: PlatformEnv,
  keys: Array<string | null | undefined>,
): Promise<void> {
  await deleteMediaObjectsBestEffort(
    env,
    keys.map((key) => ({ visibility: "private" as const, key })),
    { requiredPrefix: "gallery/" },
  );
}

export type GalleryAlbumAccessResult =
  | { status: "disabled" | "not_found" | "login_required" | "gulis_hidden" | "forbidden" }
  | {
      status: "ok";
      album: typeof galleryAlbums.$inferSelect;
      photos: Array<typeof galleryPhotos.$inferSelect & { url: string; thumbnailUrl: string }>;
      totalCount: number;
      page: number;
      pageSize: number;
      totalPages: number;
      hasNext: boolean;
    };

export async function getGalleryAlbumAccessBySlug(
  env: PlatformEnv,
  slug: string,
  actor: AuthActor | null,
  requestedPage = 1,
): Promise<GalleryAlbumAccessResult> {
  const association = getAssociationConfig(env);
  if (!association.features.gallery) {
    return { status: "disabled" };
  }
  const db = createDb(env.DB);
  const album = await db.query.galleryAlbums.findFirst({
    where: eq(galleryAlbums.slug, slug),
  });
  const now = new Date();
  if (
    !album ||
    ((album.publishedAt === null || album.publishedAt.getTime() > now.getTime()) &&
      !actor?.isSuperuser)
  ) {
    return { status: "not_found" };
  }
  if (!canViewGalleryAlbum(actor, album, association, now)) {
    if (!actor?.isActive) {
      return { status: "login_required" };
    }
    if (album.hideForGulis && actor.permissionProfile === "freshman") {
      return { status: "gulis_hidden" };
    }
    return { status: "forbidden" };
  }

  const pageSize = 12;
  const [countRow] = await db
    .select({ total: count() })
    .from(galleryPhotos)
    .where(eq(galleryPhotos.albumId, album.id));
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(Math.max(1, requestedPage), totalPages);
  const photos = await db
    .select()
    .from(galleryPhotos)
    .where(eq(galleryPhotos.albumId, album.id))
    .orderBy(asc(galleryPhotos.sortOrder), asc(galleryPhotos.createdAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  const usePrivatePresigned = hasB2Credentials(env);
  const resolvedPhotos = await Promise.all(
    photos.map(async (photo) => {
      const url = (await resolveMediaUrl(env, photo.storageKey, usePrivatePresigned)) ?? "";
      const thumbnailUrl =
        photo.thumbnailKey && photo.thumbnailKey !== photo.storageKey
          ? ((await resolveMediaUrl(env, photo.thumbnailKey, usePrivatePresigned)) ?? url)
          : url;
      return {
        ...photo,
        url,
        thumbnailUrl,
      };
    }),
  );

  return {
    status: "ok",
    album,
    photos: resolvedPhotos,
    totalCount,
    page,
    pageSize,
    totalPages,
    hasNext: page < totalPages,
  };
}

export function resolveMediaUrl(
  env: PlatformEnv,
  key: string | null,
  usePrivatePresigned: boolean,
): Promise<string | null> {
  if (!key) return Promise.resolve(null);
  if (key.startsWith("//")) {
    return Promise.resolve(null);
  }
  if (
    key.startsWith("http://") ||
    key.startsWith("https://") ||
    (key.startsWith("/") && !key.startsWith("//"))
  ) {
    return Promise.resolve(key);
  }
  if (usePrivatePresigned) {
    return createPresignedDownloadUrl(env, key, 900);
  }
  return Promise.resolve(buildPublicMediaUrl(env, key));
}

export async function listGalleryAlbums(
  env: PlatformEnv,
  actor: AuthActor | null,
  options?: { year?: number; limit?: number },
) {
  const association = getAssociationConfig(env);
  if (!association.features.gallery) {
    return [];
  }
  const now = new Date();
  const isSuperuser = Boolean(actor?.isSuperuser);
  const memberAccess = hasGalleryMemberAccess(actor, association);

  if (!isSuperuser && association.features.archiveRequiresEligibility && !memberAccess) {
    return [];
  }

  const conditions = [];
  if (!isSuperuser) {
    conditions.push(isNotNull(galleryAlbums.publishedAt), lte(galleryAlbums.publishedAt, now));
    if (!memberAccess) {
      conditions.push(eq(galleryAlbums.membersOnly, false), eq(galleryAlbums.hideForGulis, false));
    } else if (actor?.permissionProfile === "freshman") {
      conditions.push(eq(galleryAlbums.hideForGulis, false));
    }
  }
  if (options?.year !== undefined && Number.isInteger(options.year)) {
    conditions.push(eq(galleryAlbums.year, options.year));
  }

  const limit = Math.min(Math.max(options?.limit ?? 500, 1), 500);
  const db = createDb(env.DB);
  const rows = await db
    .select()
    .from(galleryAlbums)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(galleryAlbums.year), desc(galleryAlbums.publishedAt))
    .limit(limit);

  const visible = rows.filter((album) => canViewGalleryAlbum(actor, album, association, now));
  if (visible.length === 0) {
    return [];
  }

  // Fetch photo counts and fallback first photo per album in D1-safe chunks (<= 50 params),
  // batched in a single round-trip via D1 batch.
  const countMap = new Map<string, number>();
  const firstPhotoKeyMap = new Map<string, string>();
  const albumIds = visible.map((album) => album.id);
  const needsFallbackIds = visible.filter((album) => !album.coverPhotoKey).map((album) => album.id);

  const countChunks: string[][] = [];
  for (let i = 0; i < albumIds.length; i += 50) {
    countChunks.push(albumIds.slice(i, i + 50));
  }
  const fallbackChunks: string[][] = [];
  for (let i = 0; i < needsFallbackIds.length; i += 50) {
    fallbackChunks.push(needsFallbackIds.slice(i, i + 50));
  }

  const batchStatements: D1PreparedStatement[] = [
    ...countChunks.map((chunk) => {
      const placeholders = chunk.map(() => "?").join(", ");
      return env.DB.prepare(
        `SELECT album_id, COUNT(*) AS total FROM gallery_photos WHERE album_id IN (${placeholders}) GROUP BY album_id`,
      ).bind(...chunk);
    }),
    ...fallbackChunks.map((chunk) => {
      const placeholders = chunk.map(() => "?").join(", ");
      return env.DB.prepare(
        `SELECT album_id, cover_key FROM (
           SELECT album_id,
                  CASE WHEN thumbnail_key IS NOT NULL AND thumbnail_key != '' THEN thumbnail_key ELSE storage_key END AS cover_key,
                  ROW_NUMBER() OVER (PARTITION BY album_id ORDER BY sort_order ASC, created_at ASC) AS rn
           FROM gallery_photos
           WHERE album_id IN (${placeholders})
         ) WHERE rn = 1`,
      ).bind(...chunk);
    }),
  ];

  if (batchStatements.length > 0) {
    const batchResults = await env.DB.batch(batchStatements);
    for (let i = 0; i < countChunks.length; i++) {
      const resultRows = (batchResults[i]?.results ?? []) as Array<{
        album_id: string;
        total: number;
      }>;
      for (const row of resultRows) {
        countMap.set(row.album_id, Number(row.total));
      }
    }
    for (let i = 0; i < fallbackChunks.length; i++) {
      const resultRows = (batchResults[countChunks.length + i]?.results ?? []) as Array<{
        album_id: string;
        cover_key: string;
      }>;
      for (const photo of resultRows) {
        firstPhotoKeyMap.set(photo.album_id, photo.cover_key);
      }
    }
  }

  const hasPrivateCreds = hasB2Credentials(env);

  return Promise.all(
    visible.map(async (album) => {
      const effectiveKey = album.coverPhotoKey || firstPhotoKeyMap.get(album.id) || null;
      const coverUrl = await resolveMediaUrl(env, effectiveKey, hasPrivateCreds);
      return {
        ...album,
        coverUrl,
        photoCount: countMap.get(album.id) ?? 0,
      };
    }),
  );
}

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
  const album = await db.query.galleryAlbums.findFirst({ where: eq(galleryAlbums.id, albumId) });
  if (!album) return null;
  const pageSize = Math.min(Math.max(params.pageSize ?? 24, 1), 60);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [eq(galleryPhotos.albumId, albumId)];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(COALESCE(${galleryPhotos.captionSv}, '')) LIKE ${pattern} OR LOWER(COALESCE(${galleryPhotos.captionEn}, '')) LIKE ${pattern} OR LOWER(COALESCE(${galleryPhotos.captionFi}, '')) LIKE ${pattern} OR LOWER(${galleryPhotos.storageKey}) LIKE ${pattern})`,
    );
  }
  const whereClause = and(...conditions);
  const [countRow] = await db.select({ total: count() }).from(galleryPhotos).where(whereClause);
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;

  const photos = await db
    .select()
    .from(galleryPhotos)
    .where(whereClause)
    .orderBy(asc(galleryPhotos.sortOrder), asc(galleryPhotos.createdAt), asc(galleryPhotos.id))
    .limit(pageSize)
    .offset(offset);

  const usePrivatePresigned = hasB2Credentials(env);
  const items = await Promise.all(
    photos.map(async (photo) => ({
      ...photo,
      url:
        (await resolveMediaUrl(env, photo.thumbnailKey ?? photo.storageKey, usePrivatePresigned)) ??
        "",
      isCover: Boolean(album.coverPhotoKey) && photo.storageKey === album.coverPhotoKey,
    })),
  );

  return { items, totalCount, page, pageSize, totalPages };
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

export async function listGalleryPhotosAdmin(env: PlatformEnv, albumId: string) {
  const db = createDb(env.DB);
  return db
    .select()
    .from(galleryPhotos)
    .where(eq(galleryPhotos.albumId, albumId))
    .orderBy(asc(galleryPhotos.sortOrder), asc(galleryPhotos.createdAt));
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

export function slugifyGalleryTitle(title: string): string {
  const normalized = title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
  return normalized || "album";
}

export interface PublicGalleryPhotoInput {
  storageKey: string;
  thumbnailKey?: string | null;
  width?: number | null;
  height?: number | null;
}

export async function createPublicGalleryAlbum(
  env: PlatformEnv,
  input: {
    title: string;
    year: number;
    storageKeys?: string[];
    photos?: PublicGalleryPhotoInput[];
  },
): Promise<
  { ok: true; id: string; slug: string } | { ok: false; code: "slug_conflict" | "invalid_photos" }
> {
  const normalizedPhotos: PublicGalleryPhotoInput[] = input.photos
    ? input.photos
    : (input.storageKeys ?? []).map((storageKey) => ({ storageKey }));

  if (normalizedPhotos.length === 0 || normalizedPhotos.length > 200) {
    return { ok: false, code: "invalid_photos" };
  }
  for (const photo of normalizedPhotos) {
    if (!isSafeStorageKey(photo.storageKey, "gallery/")) {
      return { ok: false, code: "invalid_photos" };
    }
    if (photo.thumbnailKey && !isSafeStorageKey(photo.thumbnailKey, "gallery/")) {
      return { ok: false, code: "invalid_photos" };
    }
  }
  const db = createDb(env.DB);
  const baseSlug = slugifyGalleryTitle(input.title);
  const now = new Date();
  for (let attempt = 0; attempt < 20; attempt++) {
    const slug = attempt === 0 ? baseSlug : `${baseSlug}-${attempt + 1}`;
    const id = crypto.randomUUID();
    const inserted = await db
      .insert(galleryAlbums)
      .values({
        id,
        slug,
        titleSv: input.title,
        year: input.year,
        membersOnly: true,
        hideForGulis: false,
        publishedAt: now,
        createdAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: galleryAlbums.id });
    if (!inserted[0]) continue;
    const statements = normalizedPhotos.map((photo, index) =>
      db.insert(galleryPhotos).values({
        id: crypto.randomUUID(),
        albumId: id,
        storageKey: photo.storageKey,
        thumbnailKey: photo.thumbnailKey || null,
        width: photo.width ?? null,
        height: photo.height ?? null,
        sortOrder: index,
        createdAt: now,
      }),
    );
    for (let i = 0; i < statements.length; i += 40) {
      const chunk = statements.slice(i, i + 40);
      if (chunk.length > 0) {
        const [first, ...rest] = chunk;
        if (first) await db.batch([first, ...rest]);
      }
    }
    await purgePublicCache([PUBLIC_CACHE_TAGS.gallery]);
    return { ok: true, id, slug };
  }
  return { ok: false, code: "slug_conflict" };
}
