import { and, asc, count, desc, eq, sql } from "drizzle-orm";
import { PUBLIC_CACHE_TAGS, purgePublicCache } from "@/platform/cache";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { assertFeatureEnabled } from "@/platform/features";
import { adBanners, instagramEmbeds } from "../schema";
import { resolveInstagramImageUrl } from "../validation";
import { deletePublicMediaBestEffort } from "./shared";

export async function listActiveAdBanners(env: PlatformEnv) {
  if (!getAssociationConfig(env).features.ads) return [];
  const db = createDb(env.DB);
  return db
    .select()
    .from(adBanners)
    .where(eq(adBanners.isActive, true))
    .orderBy(asc(adBanners.sortOrder))
    .limit(50);
}

export async function listRecentInstagramEmbeds(env: PlatformEnv, limit = 16) {
  if (!getAssociationConfig(env).features.instagram) return [];
  const db = createDb(env.DB);
  const rows = await db
    .select()
    .from(instagramEmbeds)
    .orderBy(desc(instagramEmbeds.publishedAt))
    .limit(limit);
  return rows.map((row) => ({
    ...row,
    imageUrl: resolveInstagramImageUrl(env, row.imageUrl),
  }));
}

export async function listAdBannersAdmin(env: PlatformEnv) {
  assertFeatureEnabled(getAssociationConfig(env), "ads");
  const db = createDb(env.DB);
  return db
    .select()
    .from(adBanners)
    .orderBy(asc(adBanners.sortOrder), desc(adBanners.createdAt))
    .limit(200);
}

export type AdBannerAdminListParams = {
  query?: string;
  active?: "all" | "active" | "hidden";
  page?: number;
  pageSize?: number;
};

export async function listAdBannersAdminPage(
  env: PlatformEnv,
  params: AdBannerAdminListParams = {},
) {
  assertFeatureEnabled(getAssociationConfig(env), "ads");
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${adBanners.name}) LIKE ${pattern} OR LOWER(${adBanners.targetUrl}) LIKE ${pattern})`,
    );
  }
  if (params.active === "active") {
    conditions.push(eq(adBanners.isActive, true));
  } else if (params.active === "hidden") {
    conditions.push(eq(adBanners.isActive, false));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const [countRow] = await db.select({ total: count() }).from(adBanners).where(whereClause);
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;
  const items = await db
    .select()
    .from(adBanners)
    .where(whereClause)
    .orderBy(asc(adBanners.sortOrder), desc(adBanners.createdAt))
    .limit(pageSize)
    .offset(offset);
  return { items, totalCount, page, pageSize, totalPages };
}

export async function getAdBannerAdmin(env: PlatformEnv, id: string) {
  assertFeatureEnabled(getAssociationConfig(env), "ads");
  const db = createDb(env.DB);
  const rows = await db.select().from(adBanners).where(eq(adBanners.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function saveAdBanner(
  env: PlatformEnv,
  input: {
    id?: string;
    name: string;
    targetUrl: string;
    imageUrl: string;
    isActive: boolean;
    sortOrder: number;
  },
): Promise<{ ok: true; id: string } | { ok: false; code: "not_found" }> {
  assertFeatureEnabled(getAssociationConfig(env), "ads");
  const db = createDb(env.DB);
  if (input.id) {
    const updated = await db
      .update(adBanners)
      .set({
        name: input.name.trim(),
        targetUrl: input.targetUrl.trim(),
        imageUrl: input.imageUrl.trim(),
        isActive: input.isActive,
        sortOrder: input.sortOrder,
      })
      .where(eq(adBanners.id, input.id))
      .returning({ id: adBanners.id });
    if (updated[0]) {
      await purgePublicCache([PUBLIC_CACHE_TAGS.ads]);
      return { ok: true, id: updated[0].id };
    }
    return { ok: false, code: "not_found" };
  }
  const id = crypto.randomUUID();
  await db.insert(adBanners).values({
    id,
    name: input.name.trim(),
    targetUrl: input.targetUrl.trim(),
    imageUrl: input.imageUrl.trim(),
    isActive: input.isActive,
    sortOrder: input.sortOrder,
    createdAt: new Date(),
  });
  await purgePublicCache([PUBLIC_CACHE_TAGS.ads]);
  return { ok: true, id };
}

export async function deleteAdBanner(env: PlatformEnv, id: string): Promise<boolean> {
  assertFeatureEnabled(getAssociationConfig(env), "ads");
  const db = createDb(env.DB);
  const deleted = await db
    .delete(adBanners)
    .where(eq(adBanners.id, id))
    .returning({ id: adBanners.id, imageUrl: adBanners.imageUrl });
  if (deleted.length > 0) {
    await purgePublicCache([PUBLIC_CACHE_TAGS.ads]);
    await deletePublicMediaBestEffort(env, deleted[0]?.imageUrl, "ad banner", "editor/sponsor-");
  }
  return deleted.length > 0;
}

export type InstagramEmbedAdminListParams = {
  query?: string;
  page?: number;
  pageSize?: number;
};

export async function listInstagramEmbedsAdminPage(
  env: PlatformEnv,
  params: InstagramEmbedAdminListParams = {},
) {
  assertFeatureEnabled(getAssociationConfig(env), "instagram");
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${instagramEmbeds.embedUrl}) LIKE ${pattern} OR LOWER(${instagramEmbeds.caption}) LIKE ${pattern})`,
    );
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const [countRow] = await db.select({ total: count() }).from(instagramEmbeds).where(whereClause);
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const items = await db
    .select()
    .from(instagramEmbeds)
    .where(whereClause)
    .orderBy(desc(instagramEmbeds.publishedAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return {
    items: items.map((row) => ({
      ...row,
      resolvedImageUrl: resolveInstagramImageUrl(env, row.imageUrl),
    })),
    totalCount,
    page,
    pageSize,
    totalPages,
  };
}

export async function getInstagramEmbedAdmin(env: PlatformEnv, id: string) {
  assertFeatureEnabled(getAssociationConfig(env), "instagram");
  const db = createDb(env.DB);
  const rows = await db.select().from(instagramEmbeds).where(eq(instagramEmbeds.id, id)).limit(1);
  const row = rows[0];
  if (!row) return null;
  return {
    ...row,
    resolvedImageUrl: resolveInstagramImageUrl(env, row.imageUrl),
  };
}

export async function listInstagramEmbedsAdmin(env: PlatformEnv) {
  assertFeatureEnabled(getAssociationConfig(env), "instagram");
  const db = createDb(env.DB);
  return db.select().from(instagramEmbeds).orderBy(desc(instagramEmbeds.publishedAt)).limit(100);
}

export async function saveInstagramEmbed(
  env: PlatformEnv,
  input: { id?: string; embedUrl: string; imageUrl?: string; caption: string; publishedAt?: Date },
): Promise<{ ok: true; id: string } | { ok: false; code: "not_found" | "duplicate_url" }> {
  assertFeatureEnabled(getAssociationConfig(env), "instagram");
  const db = createDb(env.DB);
  const embedUrl = input.embedUrl.trim();
  const imageUrl = (input.imageUrl ?? "").trim();

  if (input.id) {
    const existingRows = await db
      .select({ id: instagramEmbeds.id, imageUrl: instagramEmbeds.imageUrl })
      .from(instagramEmbeds)
      .where(eq(instagramEmbeds.id, input.id))
      .limit(1);
    const existing = existingRows[0];
    if (!existing) {
      return { ok: false, code: "not_found" };
    }
    try {
      const updated = await db
        .update(instagramEmbeds)
        .set({
          embedUrl,
          imageUrl,
          caption: input.caption.trim(),
          ...(input.publishedAt ? { publishedAt: input.publishedAt } : {}),
        })
        .where(eq(instagramEmbeds.id, input.id))
        .returning({ id: instagramEmbeds.id });
      if (updated[0]) {
        await purgePublicCache([PUBLIC_CACHE_TAGS.instagram]);
        if (existing.imageUrl && existing.imageUrl !== imageUrl) {
          await deletePublicMediaBestEffort(
            env,
            existing.imageUrl,
            "instagram embed",
            "instagram/",
          );
        }
        return { ok: true, id: updated[0].id };
      }
      return { ok: false, code: "not_found" };
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        return { ok: false, code: "duplicate_url" };
      }
      throw error;
    }
  }
  const id = crypto.randomUUID();
  try {
    await db.insert(instagramEmbeds).values({
      id,
      embedUrl,
      imageUrl,
      caption: input.caption.trim(),
      publishedAt: input.publishedAt ?? new Date(),
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "duplicate_url" };
    }
    throw error;
  }
  await purgePublicCache([PUBLIC_CACHE_TAGS.instagram]);
  return { ok: true, id };
}

export async function deleteInstagramEmbed(env: PlatformEnv, id: string): Promise<boolean> {
  assertFeatureEnabled(getAssociationConfig(env), "instagram");
  const db = createDb(env.DB);
  const deleted = await db
    .delete(instagramEmbeds)
    .where(eq(instagramEmbeds.id, id))
    .returning({ id: instagramEmbeds.id, imageUrl: instagramEmbeds.imageUrl });
  if (deleted.length > 0) {
    await purgePublicCache([PUBLIC_CACHE_TAGS.instagram]);
    await deletePublicMediaBestEffort(env, deleted[0]?.imageUrl, "instagram embed", "instagram/");
  }
  return deleted.length > 0;
}
