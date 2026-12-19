import { and, asc, count, eq, sql } from "drizzle-orm";
import { PUBLIC_CACHE_TAGS, purgePublicCache } from "@/platform/cache";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { assertFeatureEnabled } from "@/platform/features";
import { newsCategories, newsPosts } from "../schema";

export async function getNewsCategoryBySlug(env: PlatformEnv, slug: string) {
  if (!getAssociationConfig(env).features.news) return null;
  const db = createDb(env.DB);
  const normalized = slug.trim().toLowerCase();
  const rows = await db
    .select({ id: newsCategories.id, slug: newsCategories.slug })
    .from(newsCategories)
    .where(eq(newsCategories.slug, normalized))
    .limit(1);
  return rows[0] ?? null;
}

export type NewsCategoryAdminListParams = {
  query?: string;
  page?: number;
  pageSize?: number;
};

export async function listNewsCategoriesAdminPage(
  env: PlatformEnv,
  params: NewsCategoryAdminListParams = {},
) {
  assertFeatureEnabled(getAssociationConfig(env), "news");
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${newsCategories.nameSv}) LIKE ${pattern} OR LOWER(COALESCE(${newsCategories.nameEn}, '')) LIKE ${pattern} OR LOWER(COALESCE(${newsCategories.nameFi}, '')) LIKE ${pattern} OR LOWER(${newsCategories.slug}) LIKE ${pattern})`,
    );
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [countRow] = await db.select({ total: count() }).from(newsCategories).where(whereClause);
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;

  const rows = await db
    .select({
      id: newsCategories.id,
      slug: newsCategories.slug,
      nameSv: newsCategories.nameSv,
      nameEn: newsCategories.nameEn,
      nameFi: newsCategories.nameFi,
      postCount: count(newsPosts.id),
    })
    .from(newsCategories)
    .leftJoin(newsPosts, eq(newsPosts.categoryId, newsCategories.id))
    .where(whereClause)
    .groupBy(newsCategories.id)
    .orderBy(asc(newsCategories.nameSv))
    .limit(pageSize)
    .offset(offset);

  return {
    items: rows.map((row) => ({ ...row, postCount: Number(row.postCount) })),
    totalCount,
    page,
    pageSize,
    totalPages,
  };
}

export async function getNewsCategoryAdmin(env: PlatformEnv, id: string) {
  assertFeatureEnabled(getAssociationConfig(env), "news");
  const db = createDb(env.DB);
  const [category] = await db
    .select()
    .from(newsCategories)
    .where(eq(newsCategories.id, id))
    .limit(1);
  if (!category) return null;
  const [countRow] = await db
    .select({ total: count() })
    .from(newsPosts)
    .where(eq(newsPosts.categoryId, id));
  return { ...category, postCount: Number(countRow?.total ?? 0) };
}

export async function listNewsCategoriesAdmin(env: PlatformEnv) {
  assertFeatureEnabled(getAssociationConfig(env), "news");
  const db = createDb(env.DB);
  return db.select().from(newsCategories).orderBy(newsCategories.nameSv);
}

export async function createNewsCategory(
  env: PlatformEnv,
  input: { slug: string; nameSv: string; nameEn?: string | null; nameFi?: string | null },
): Promise<{ ok: true; id: string } | { ok: false; code: "duplicate_slug" }> {
  assertFeatureEnabled(getAssociationConfig(env), "news");
  const db = createDb(env.DB);
  const slug = input.slug.trim().toLowerCase();

  const id = crypto.randomUUID();
  try {
    await db.insert(newsCategories).values({
      id,
      slug,
      nameSv: input.nameSv.trim(),
      nameEn: input.nameEn?.trim() || null,
      nameFi: input.nameFi?.trim() || null,
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "duplicate_slug" };
    }
    throw error;
  }
  await purgePublicCache([PUBLIC_CACHE_TAGS.news, PUBLIC_CACHE_TAGS.newsCategories]);
  return { ok: true, id };
}

export async function updateNewsCategory(
  env: PlatformEnv,
  id: string,
  input: { slug: string; nameSv: string; nameEn?: string | null; nameFi?: string | null },
): Promise<{ ok: true } | { ok: false; code: "not_found" | "duplicate_slug" }> {
  assertFeatureEnabled(getAssociationConfig(env), "news");
  const db = createDb(env.DB);
  const slug = input.slug.trim().toLowerCase();

  try {
    const updated = await db
      .update(newsCategories)
      .set({
        slug,
        nameSv: input.nameSv.trim(),
        nameEn: input.nameEn?.trim() || null,
        nameFi: input.nameFi?.trim() || null,
      })
      .where(eq(newsCategories.id, id))
      .returning({ id: newsCategories.id });
    if (updated.length > 0) {
      await purgePublicCache([PUBLIC_CACHE_TAGS.news, PUBLIC_CACHE_TAGS.newsCategories]);
    }
    return updated.length > 0 ? { ok: true } : { ok: false, code: "not_found" };
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "duplicate_slug" };
    }
    throw error;
  }
}

export async function deleteNewsCategory(env: PlatformEnv, id: string): Promise<boolean> {
  assertFeatureEnabled(getAssociationConfig(env), "news");
  const db = createDb(env.DB);
  const deleted = await db
    .delete(newsCategories)
    .where(eq(newsCategories.id, id))
    .returning({ id: newsCategories.id });
  if (deleted.length > 0) {
    await purgePublicCache([PUBLIC_CACHE_TAGS.news, PUBLIC_CACHE_TAGS.newsCategories]);
  }
  return deleted.length > 0;
}
