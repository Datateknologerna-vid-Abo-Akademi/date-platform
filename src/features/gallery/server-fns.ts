import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import { adminAnyHandler, adminHandler } from "@/platform/auth/admin-server-fn";
import { getCurrentActor } from "@/platform/auth/session";
import { PUBLIC_CACHE_TAGS } from "@/platform/cache";
import { cachePublicServerFnResponse } from "@/platform/cache/server-fn";
import { AdminIdSchema, AdminListPageSchema } from "@/platform/database/pagination";
import { getAssociationConfig, getEnv, getRequestWaitUntil } from "@/platform/env";
import { assertFeatureEnabled } from "@/platform/features";
import { isSafeStorageKey } from "@/platform/storage";
import { canUploadGalleryAlbums, isSafeGallerySlug } from "./policy";
import {
  addGalleryPhoto,
  createGalleryAlbum,
  createPublicGalleryAlbum,
  deleteGalleryAlbum,
  deleteGalleryPhoto,
  getGalleryAlbumAccessBySlug,
  getGalleryAlbumAdmin,
  listGalleryAlbumsAdminPage,
  listGalleryAlbumsPage,
  listGalleryPhotosAdminPage,
  listGalleryYearsAdmin,
  setGalleryAlbumCover,
  updateGalleryAlbum,
} from "./service";

const PublicGalleryAlbumsListSchema = z.object({
  year: z.number().int().min(1900).max(3000).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
});

export const listGalleryAlbumsFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => PublicGalleryAlbumsListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    const association = getAssociationConfig(env);
    assertFeatureEnabled(association, "gallery");
    const headers = getRequestHeaders();
    const current = await getCurrentActor(env, headers).catch(() => null);
    const actor = current?.actor ?? null;
    const result = await listGalleryAlbumsPage(env, actor, {
      year: data.year,
      page: data.page,
    });
    cachePublicServerFnResponse({
      ttlSeconds: 60,
      staleWhileRevalidateSeconds: 300,
      tags: [PUBLIC_CACHE_TAGS.gallery],
    });
    return {
      ...result,
      canUpload: actor ? canUploadGalleryAlbums(actor, association) : false,
    };
  });

export const getGalleryAlbumFn = createServerFn({ method: "GET" })
  .validator((input: unknown) =>
    z
      .union([
        z.string().min(1),
        z.object({
          slug: z.string().min(1),
          page: z.number().int().min(1).optional(),
        }),
      ])
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    assertFeatureEnabled(getAssociationConfig(env), "gallery");
    const headers = getRequestHeaders();
    const current = await getCurrentActor(env, headers).catch(() => null);
    const slug = typeof data === "string" ? data : data.slug;
    const page = typeof data === "string" ? 1 : (data.page ?? 1);
    const album = await getGalleryAlbumAccessBySlug(env, slug, current?.actor ?? null, page);
    cachePublicServerFnResponse({
      ttlSeconds: 60,
      staleWhileRevalidateSeconds: 300,
      tags: [PUBLIC_CACHE_TAGS.gallery],
    });
    return album;
  });

export const getGalleryUploadAccessFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  const association = getAssociationConfig(env);
  assertFeatureEnabled(association, "gallery");
  const current = await getCurrentActor(env, getRequestHeaders()).catch(() => null);
  return {
    authenticated: Boolean(current),
    canUpload: canUploadGalleryAlbums(current?.actor ?? null, association),
  };
});

const SafeGalleryStorageKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .refine((val) => isSafeStorageKey(val, "gallery/"), {
    message: "Invalid gallery storage key.",
  });

const IsoDateTimeSchema = z
  .string()
  .trim()
  .refine((val) => Number.isFinite(Date.parse(val)), {
    message: "Invalid date/time.",
  });

const PublicGalleryPhotoItemSchema = z.object({
  storageKey: SafeGalleryStorageKeySchema,
  thumbnailKey: SafeGalleryStorageKeySchema.nullable().optional(),
  width: z.number().int().positive().max(20_000).nullable().optional(),
  height: z.number().int().positive().max(20_000).nullable().optional(),
});

export const uploadPublicGalleryAlbumFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        title: z
          .string()
          .trim()
          .min(1)
          .max(200)
          .refine((value) => !value.includes("/"), {
            message: "Title cannot contain a slash.",
          }),
        year: z.number().int().min(1900).max(3000),
        storageKeys: z.array(SafeGalleryStorageKeySchema).min(1).max(200).optional(),
        photos: z.array(PublicGalleryPhotoItemSchema).min(1).max(200).optional(),
      })
      .refine(
        (data) =>
          (data.photos && data.photos.length > 0) ||
          (data.storageKeys && data.storageKeys.length > 0),
        {
          message: "At least one photo is required.",
        },
      )
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const current = await getCurrentActor(env, getRequestHeaders()).catch(() => null);
    if (!current) return { ok: false as const, code: "unauthorized" as const };
    const association = getAssociationConfig(env);
    if (!association.features.gallery) {
      return { ok: false as const, code: "gallery_disabled" as const };
    }
    if (!canUploadGalleryAlbums(current.actor, association)) {
      return { ok: false as const, code: "forbidden" as const };
    }
    return createPublicGalleryAlbum(env, data, { waitUntil: getRequestWaitUntil() });
  });

const SafeRedirectUrlSchema = z
  .string()
  .trim()
  .url()
  .max(500)
  .refine((val) => /^https?:\/\//i.test(val), { message: "URL must use http:// or https://." });

const SafeGallerySlugSchema = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine((val) => isSafeGallerySlug(val), { message: "Invalid slug." });

const AlbumInputSchema = z.object({
  slug: SafeGallerySlugSchema,
  titleSv: z.string().trim().min(1).max(200),
  titleEn: z.string().trim().max(200).optional(),
  titleFi: z.string().trim().max(200).optional(),
  year: z.number().int().min(1900).max(3000),
  coverPhotoKey: SafeGalleryStorageKeySchema.nullable().optional(),
  membersOnly: z.boolean().default(true),
  hideForGulis: z.boolean().default(false),
  redirectUrl: SafeRedirectUrlSchema.nullable().optional(),
  publishImmediately: z.boolean().default(true),
  publishedAt: IsoDateTimeSchema.nullable().optional(),
});

const GalleryAdminListSchema = AdminListPageSchema.extend({
  status: z.enum(["all", "published", "draft"]).optional(),
  year: z.number().int().min(1900).max(3000).optional(),
});

export const listGalleryAlbumsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => GalleryAdminListSchema.parse(input ?? {}))
  .handler(
    adminHandler("gallery.album.view", ({ env, data }) => listGalleryAlbumsAdminPage(env, data)),
  );

export const listGalleryYearsAdminFn = createServerFn({ method: "GET" }).handler(
  adminHandler("gallery.album.view", ({ env }) => listGalleryYearsAdmin(env)),
);

export const getGalleryAlbumAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => AdminIdSchema.parse(input))
  .handler(
    adminHandler("gallery.album.view", ({ env, data }) => getGalleryAlbumAdmin(env, data.id)),
  );

const GalleryPhotoPageSchema = AdminListPageSchema.extend({
  albumId: z.string().min(1),
  pageSize: z.number().int().min(1).max(60).optional(),
});

export const listGalleryPhotosAdminPageFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => GalleryPhotoPageSchema.parse(input))
  .handler(
    adminHandler("gallery.photo.view", ({ env, data }) =>
      listGalleryPhotosAdminPage(env, data.albumId, {
        query: data.query,
        page: data.page,
        pageSize: data.pageSize,
      }),
    ),
  );

export const createGalleryAlbumFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => AlbumInputSchema.parse(input))
  .handler(
    adminHandler("gallery.album.add", ({ env, data }) =>
      createGalleryAlbum(env, {
        ...data,
        publishedAt:
          data.publishedAt === undefined
            ? undefined
            : data.publishedAt === null
              ? null
              : new Date(data.publishedAt),
      }),
    ),
  );

export const updateGalleryAlbumFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        id: z.string().min(1),
        titleSv: z.string().trim().min(1).max(200).optional(),
        titleEn: z.string().trim().max(200).optional(),
        titleFi: z.string().trim().max(200).optional(),
        year: z.number().int().min(1900).max(3000).optional(),
        coverPhotoKey: SafeGalleryStorageKeySchema.nullable().optional(),
        membersOnly: z.boolean().optional(),
        hideForGulis: z.boolean().optional(),
        redirectUrl: SafeRedirectUrlSchema.nullable().optional(),
        published: z.boolean().optional(),
        publishedAt: IsoDateTimeSchema.nullable().optional(),
      })
      .parse(input),
  )
  .handler(
    adminHandler("gallery.album.change", async ({ env, data }) => {
      const { id, publishedAt, ...rest } = data;
      const updated = await updateGalleryAlbum(env, id, {
        ...rest,
        ...(publishedAt !== undefined
          ? { publishedAt: publishedAt === null ? null : new Date(publishedAt) }
          : {}),
      });
      return updated ? { ok: true as const } : { ok: false as const };
    }),
  );

export const deleteGalleryAlbumFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => AdminIdSchema.parse(input))
  .handler(
    adminHandler("gallery.album.delete", async ({ env, data }) => ({
      ok: await deleteGalleryAlbum(env, data.id),
    })),
  );

export const addGalleryPhotoFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        albumId: z.string().min(1),
        storageKey: SafeGalleryStorageKeySchema,
        thumbnailKey: SafeGalleryStorageKeySchema.nullable().optional(),
        sortOrder: z.number().int().min(0).default(0),
        captionSv: z.string().trim().max(500).optional(),
        width: z.number().int().positive().max(20_000).nullable().optional(),
        height: z.number().int().positive().max(20_000).nullable().optional(),
      })
      .parse(input),
  )
  .handler(adminHandler("gallery.photo.add", ({ env, data }) => addGalleryPhoto(env, data)));

export const deleteGalleryPhotoFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ albumId: z.string().min(1), photoId: z.string().min(1) }).parse(input),
  )
  .handler(
    adminHandler("gallery.photo.delete", async ({ env, data }) => ({
      ok: await deleteGalleryPhoto(env, data.albumId, data.photoId),
    })),
  );

export const setGalleryAlbumCoverFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ albumId: z.string().min(1), photoId: z.string().min(1) }).parse(input),
  )
  .handler(
    adminAnyHandler(["gallery.album.change", "gallery.photo.change"], async ({ env, data }) => ({
      ok: await setGalleryAlbumCover(env, data.albumId, data.photoId),
    })),
  );
