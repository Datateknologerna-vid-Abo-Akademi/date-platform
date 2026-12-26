import { and, asc, count, desc, eq, isNotNull, lte, type SQL, sql } from "drizzle-orm";
import { PUBLIC_CACHE_TAGS, purgePublicCache } from "@/platform/cache";
import { createDb } from "@/platform/database";
import {
  normalizePagination,
  resolvePaginationBounds,
  runBatchedPaginatedQuery,
} from "@/platform/database/pagination";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import type { AuthActor } from "@/platform/permissions";
import { hasB2Credentials, isSafeStorageKey } from "@/platform/storage";
import { canViewGalleryAlbum, hasGalleryMemberAccess } from "../policy";
import { galleryAlbums, galleryPhotos } from "../schema";
import { resolveMediaUrl, slugifyGalleryTitle } from "./shared";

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
  const { requestedPage: safeRequestedPage, pageSize } = normalizePagination(
    { page: requestedPage, pageSize: 12 },
    { defaultPageSize: 12, maxPageSize: 12 },
  );
  const albumIdSubquery = sql`(SELECT ${galleryAlbums.id} FROM ${galleryAlbums} WHERE ${galleryAlbums.slug} = ${slug} LIMIT 1)`;
  const [albumRows, countRows, initialPhotos] = await db.batch([
    db.select().from(galleryAlbums).where(eq(galleryAlbums.slug, slug)).limit(1),
    db
      .select({ total: count() })
      .from(galleryPhotos)
      .where(eq(galleryPhotos.albumId, albumIdSubquery)),
    db
      .select()
      .from(galleryPhotos)
      .where(eq(galleryPhotos.albumId, albumIdSubquery))
      .orderBy(asc(galleryPhotos.sortOrder), asc(galleryPhotos.createdAt))
      .limit(pageSize)
      .offset((safeRequestedPage - 1) * pageSize),
  ]);
  const album = albumRows[0];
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

  const usePrivatePresigned = hasB2Credentials(env);
  const paged = await runBatchedPaginatedQuery({
    page: safeRequestedPage,
    pageSize,
    defaultPageSize: 12,
    maxPageSize: 12,
    fetchInitial: async () => ({
      totalCount: Number(countRows[0]?.total ?? 0),
      items: initialPhotos,
    }),
    fetchPage: ({ limit, offset }) =>
      db
        .select()
        .from(galleryPhotos)
        .where(eq(galleryPhotos.albumId, album.id))
        .orderBy(asc(galleryPhotos.sortOrder), asc(galleryPhotos.createdAt))
        .limit(limit)
        .offset(offset),
  });
  const photos = await Promise.all(
    paged.items.map(async (photo) => {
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
    photos,
    totalCount: paged.totalCount,
    page: paged.page,
    pageSize: paged.pageSize,
    totalPages: paged.totalPages,
    hasNext: paged.page < paged.totalPages,
  };
}

export const DEFAULT_GALLERY_ALBUMS_PAGE_SIZE = 24;
const MAX_GALLERY_ALBUMS_PAGE_SIZE = 100;

export type PublicGalleryAlbumItem = typeof galleryAlbums.$inferSelect & {
  coverUrl: string | null;
  photoCount: number;
};

export interface GalleryAlbumsPageOptions {
  year?: number;
  page?: number;
  pageSize?: number;
}

export interface GalleryAlbumsPageResult {
  albums: PublicGalleryAlbumItem[];
  years: number[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  hasPrev: boolean;
  hasNext: boolean;
  selectedYear: number | null;
}

function buildVisibleGalleryAlbumConditions(
  actor: AuthActor | null,
  association: ReturnType<typeof getAssociationConfig>,
  now: Date,
): { allowed: false } | { allowed: true; conditions: SQL[] } {
  if (!association.features.gallery) {
    return { allowed: false };
  }
  const isSuperuser = Boolean(actor?.isSuperuser);
  const memberAccess = hasGalleryMemberAccess(actor, association);
  if (!isSuperuser && association.features.archiveRequiresEligibility && !memberAccess) {
    return { allowed: false };
  }

  const conditions: SQL[] = [];
  if (!isSuperuser) {
    conditions.push(isNotNull(galleryAlbums.publishedAt), lte(galleryAlbums.publishedAt, now));
    if (!memberAccess) {
      conditions.push(eq(galleryAlbums.membersOnly, false), eq(galleryAlbums.hideForGulis, false));
    } else if (actor?.permissionProfile === "freshman") {
      conditions.push(eq(galleryAlbums.hideForGulis, false));
    }
  }
  return { allowed: true, conditions };
}

async function hydrateGalleryAlbums(
  env: PlatformEnv,
  visible: Array<typeof galleryAlbums.$inferSelect>,
): Promise<PublicGalleryAlbumItem[]> {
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

export async function listGalleryAlbumsPage(
  env: PlatformEnv,
  actor: AuthActor | null,
  options?: GalleryAlbumsPageOptions,
): Promise<GalleryAlbumsPageResult> {
  const { requestedPage, pageSize } = normalizePagination(options, {
    defaultPageSize: DEFAULT_GALLERY_ALBUMS_PAGE_SIZE,
    maxPageSize: MAX_GALLERY_ALBUMS_PAGE_SIZE,
  });
  const selectedYear =
    options?.year !== undefined && Number.isInteger(options.year) ? options.year : null;

  const association = getAssociationConfig(env);
  const now = new Date();
  const visibility = buildVisibleGalleryAlbumConditions(actor, association, now);
  if (!visibility.allowed) {
    return {
      albums: [],
      years: [],
      totalCount: 0,
      page: 1,
      pageSize,
      totalPages: 1,
      hasPrev: false,
      hasNext: false,
      selectedYear: null,
    };
  }

  const visibilityWhere =
    visibility.conditions.length > 0 ? and(...visibility.conditions) : undefined;
  const filteredConditions =
    selectedYear !== null
      ? [...visibility.conditions, eq(galleryAlbums.year, selectedYear)]
      : visibility.conditions;
  const filteredWhere = filteredConditions.length > 0 ? and(...filteredConditions) : undefined;

  const db = createDb(env.DB);
  const [yearRows, countRows] = await db.batch([
    db
      .selectDistinct({ year: galleryAlbums.year })
      .from(galleryAlbums)
      .where(visibilityWhere)
      .orderBy(desc(galleryAlbums.year)),
    db.select({ total: count() }).from(galleryAlbums).where(filteredWhere),
  ]);

  const years = yearRows.map((row) => row.year);
  const { totalCount, page, totalPages, offset } = resolvePaginationBounds(
    Number(countRows[0]?.total ?? 0),
    { page: requestedPage, pageSize },
    {
      defaultPageSize: DEFAULT_GALLERY_ALBUMS_PAGE_SIZE,
      maxPageSize: MAX_GALLERY_ALBUMS_PAGE_SIZE,
    },
  );

  if (totalCount === 0) {
    return {
      albums: [],
      years,
      totalCount: 0,
      page: 1,
      pageSize,
      totalPages: 1,
      hasPrev: false,
      hasNext: false,
      selectedYear,
    };
  }

  const rows = await db
    .select()
    .from(galleryAlbums)
    .where(filteredWhere)
    .orderBy(desc(galleryAlbums.year), desc(galleryAlbums.publishedAt), desc(galleryAlbums.id))
    .limit(pageSize)
    .offset(offset);

  const visible = rows.filter((album) => canViewGalleryAlbum(actor, album, association, now));
  const albums = await hydrateGalleryAlbums(env, visible);

  return {
    albums,
    years,
    totalCount,
    page,
    pageSize,
    totalPages,
    hasPrev: page > 1,
    hasNext: page < totalPages,
    selectedYear,
  };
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
  options?: { waitUntil?: ((promise: Promise<unknown>) => void) | null },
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
    const purgeWork = purgePublicCache([PUBLIC_CACHE_TAGS.gallery]);
    if (options?.waitUntil) {
      options.waitUntil(purgeWork);
    } else {
      await purgeWork;
    }
    return { ok: true, id, slug };
  }
  return { ok: false, code: "slug_conflict" };
}
