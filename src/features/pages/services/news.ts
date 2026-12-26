import { and, count, desc, eq, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { user } from "@/platform/auth/schema";
import { newsCacheTag, PUBLIC_CACHE_TAGS, purgePublicCache } from "@/platform/cache";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import { normalizePagination, runBatchedPaginatedQuery } from "@/platform/database/pagination";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { assertFeatureEnabled } from "@/platform/features";
import { newsCategories, newsPosts } from "../schema";
import { isNewsPostPublished, NewsPostInputSchema } from "../validation";

/**
 * Lists published news posts with stable ordering (`publishedAt DESC, id DESC`),
 * matching Django's `news/views.py`: un-categorized posts on the main index,
 * or filtered by `categorySlug` when provided.
 */
export async function listPublishedNews(
  env: PlatformEnv,
  options?: {
    categorySlug?: string;
    includeCategorized?: boolean;
    limit?: number;
    offset?: number;
  },
) {
  if (!getAssociationConfig(env).features.news) return [];
  const db = createDb(env.DB);
  const now = new Date();
  const limit = options?.limit ?? 10;
  const offset = options?.offset ?? 0;

  if (options?.categorySlug) {
    const category = await db.query.newsCategories.findFirst({
      where: eq(newsCategories.slug, options.categorySlug),
    });
    if (!category) {
      return [];
    }
    return db
      .select()
      .from(newsPosts)
      .where(
        and(
          eq(newsPosts.categoryId, category.id),
          isNotNull(newsPosts.publishedAt),
          lte(newsPosts.publishedAt, now),
        ),
      )
      .orderBy(desc(newsPosts.publishedAt), desc(newsPosts.id))
      .limit(limit)
      .offset(offset);
  }

  const baseCondition = and(isNotNull(newsPosts.publishedAt), lte(newsPosts.publishedAt, now));
  const whereClause = options?.includeCategorized
    ? baseCondition
    : and(baseCondition, isNull(newsPosts.categoryId));

  return db
    .select()
    .from(newsPosts)
    .where(whereClause)
    .orderBy(desc(newsPosts.publishedAt), desc(newsPosts.id))
    .limit(limit)
    .offset(offset);
}

const ALBINS_ANGELS_CATEGORY_NAME = "Albins Angels";

/**
 * Legacy `aa_news_url` resolved the Albins Angels category by name because the
 * slug differs between databases (`aa` in production/QA, `albins-angels` on a
 * fresh database). Fall back to the news index when the category is absent.
 */
export async function getAlbinsAngelsNewsHref(env: PlatformEnv): Promise<string> {
  if (!getAssociationConfig(env).features.news) return "/";
  const db = createDb(env.DB);
  const rows = await db
    .select({ slug: newsCategories.slug })
    .from(newsCategories)
    .where(eq(newsCategories.nameSv, ALBINS_ANGELS_CATEGORY_NAME))
    .limit(1);
  const slug = rows[0]?.slug;
  return slug ? `/news?category=${encodeURIComponent(slug)}` : "/news";
}

const PUBLIC_NEWS_LIST_SELECT = {
  id: sql<string>`${newsPosts.id}`.as("news_post_id"),
  slug: sql<string>`${newsPosts.slug}`.as("news_post_slug"),
  categoryId: newsPosts.categoryId,
  titleSv: newsPosts.titleSv,
  titleEn: newsPosts.titleEn,
  titleFi: newsPosts.titleFi,
  bodySv: newsPosts.bodySv,
  bodyEn: newsPosts.bodyEn,
  bodyFi: newsPosts.bodyFi,
  titleShine: newsPosts.titleShine,
  publishedAt: newsPosts.publishedAt,
  createdAt: sql<Date>`${newsPosts.createdAt}`.as("news_post_created_at"),
  authorName: sql<string | null>`${user.name}`.as("news_author_name"),
  authorUsername: sql<string | null>`${user.username}`.as("news_author_username"),
  categorySlug: sql<string | null>`${newsCategories.slug}`.as("news_category_slug"),
  categoryNameSv: sql<string | null>`${newsCategories.nameSv}`.as("news_category_name_sv"),
  categoryNameEn: sql<string | null>`${newsCategories.nameEn}`.as("news_category_name_en"),
  categoryNameFi: sql<string | null>`${newsCategories.nameFi}`.as("news_category_name_fi"),
};

function normalizeNewsDate<T extends { createdAt: Date | number }>(
  row: T,
): T & { createdAt: Date } {
  return {
    ...row,
    createdAt: row.createdAt instanceof Date ? row.createdAt : new Date(Number(row.createdAt)),
  };
}

function buildPublicNewsListQuery(
  db: ReturnType<typeof createDb>,
  whereClause: ReturnType<typeof and>,
  limit: number,
  offset: number,
) {
  return db
    .select(PUBLIC_NEWS_LIST_SELECT)
    .from(newsPosts)
    .leftJoin(user, eq(user.id, newsPosts.authorId))
    .leftJoin(newsCategories, eq(newsCategories.id, newsPosts.categoryId))
    .where(whereClause)
    .orderBy(desc(newsPosts.publishedAt), desc(newsPosts.id))
    .limit(limit)
    .offset(offset);
}

export async function listPublishedNewsDirectory(
  env: PlatformEnv,
  options?: { categorySlug?: string; page?: number; pageSize?: number },
) {
  const { pageSize } = normalizePagination(options, { defaultPageSize: 10, maxPageSize: 50 });
  const emptyResult = {
    posts: [],
    categories: [] as Array<{
      id: string;
      slug: string;
      nameSv: string;
      nameEn: string | null;
      nameFi: string | null;
    }>,
    activeCategory: null as {
      id: string;
      slug: string;
      nameSv: string;
      nameEn: string | null;
      nameFi: string | null;
    } | null,
    page: 1,
    pageSize,
    totalCount: 0,
    totalPages: 1,
  };
  if (!getAssociationConfig(env).features.news) return emptyResult;
  const db = createDb(env.DB);
  const now = new Date();
  const baseCondition = and(isNotNull(newsPosts.publishedAt), lte(newsPosts.publishedAt, now));
  const categorySlug = options?.categorySlug;
  const whereClause = categorySlug
    ? and(
        baseCondition,
        sql`${newsPosts.categoryId} = (SELECT ${newsCategories.id} FROM ${newsCategories} WHERE ${newsCategories.slug} = ${categorySlug} LIMIT 1)`,
      )
    : and(baseCondition, isNull(newsPosts.categoryId));

  let categories = emptyResult.categories;
  let activeCategory = emptyResult.activeCategory;
  const paged = await runBatchedPaginatedQuery({
    page: options?.page,
    pageSize: options?.pageSize,
    defaultPageSize: 10,
    maxPageSize: 50,
    fetchInitial: async ({ limit, offset }) => {
      if (categorySlug) {
        const [matched, countRows, items] = await db.batch([
          db
            .select({
              id: newsCategories.id,
              slug: newsCategories.slug,
              nameSv: newsCategories.nameSv,
              nameEn: newsCategories.nameEn,
              nameFi: newsCategories.nameFi,
            })
            .from(newsCategories)
            .where(eq(newsCategories.slug, categorySlug))
            .limit(1),
          db.select({ total: count() }).from(newsPosts).where(whereClause),
          buildPublicNewsListQuery(db, whereClause, limit, offset),
        ]);
        activeCategory = matched[0] ?? null;
        categories = activeCategory ? [activeCategory] : [];
        return {
          totalCount: activeCategory ? Number(countRows[0]?.total ?? 0) : 0,
          items: activeCategory ? items : [],
        };
      }
      const [countRows, items] = await db.batch([
        db.select({ total: count() }).from(newsPosts).where(whereClause),
        buildPublicNewsListQuery(db, whereClause, limit, offset),
      ]);
      return { totalCount: Number(countRows[0]?.total ?? 0), items };
    },
    fetchPage: ({ limit, offset }) => buildPublicNewsListQuery(db, whereClause, limit, offset),
  });
  if (categorySlug && !activeCategory) return emptyResult;
  return {
    posts: paged.items.map(normalizeNewsDate),
    categories,
    activeCategory,
    page: paged.page,
    pageSize: paged.pageSize,
    totalCount: paged.totalCount,
    totalPages: paged.totalPages,
  };
}

export async function listPublishedNewsByAuthor(
  env: PlatformEnv,
  authorUsername: string,
  options?: { page?: number; pageSize?: number },
) {
  const { pageSize } = normalizePagination(options, { defaultPageSize: 12, maxPageSize: 50 });
  const trimmedAuthor = authorUsername.trim();
  const emptyAuthorResult = {
    author: { username: trimmedAuthor, name: trimmedAuthor },
    posts: [],
    page: 1,
    pageSize,
    totalCount: 0,
    totalPages: 1,
  };
  if (!getAssociationConfig(env).features.news) return emptyAuthorResult;
  const db = createDb(env.DB);
  const now = new Date();
  const whereClause = and(
    sql`${newsPosts.authorId} = (SELECT ${user.id} FROM ${user} WHERE ${user.username} = ${trimmedAuthor} LIMIT 1)`,
    isNotNull(newsPosts.publishedAt),
    lte(newsPosts.publishedAt, now),
  );

  let authorRow: { id: string; username: string | null; name: string } | undefined;
  const paged = await runBatchedPaginatedQuery({
    page: options?.page,
    pageSize: options?.pageSize,
    defaultPageSize: 12,
    maxPageSize: 50,
    fetchInitial: async ({ limit, offset }) => {
      const [authorRows, countRows, items] = await db.batch([
        db
          .select({ id: user.id, username: user.username, name: user.name })
          .from(user)
          .where(eq(user.username, trimmedAuthor))
          .limit(1),
        db.select({ total: count() }).from(newsPosts).where(whereClause),
        buildPublicNewsListQuery(db, whereClause, limit, offset),
      ]);
      authorRow = authorRows[0];
      return {
        totalCount: authorRow ? Number(countRows[0]?.total ?? 0) : 0,
        items: authorRow ? items : [],
      };
    },
    fetchPage: ({ limit, offset }) => buildPublicNewsListQuery(db, whereClause, limit, offset),
  });
  if (!authorRow || paged.totalCount === 0) return emptyAuthorResult;
  return {
    author: {
      username: authorRow.username ?? trimmedAuthor,
      name: authorRow.name || authorRow.username || trimmedAuthor,
    },
    posts: paged.items.map(normalizeNewsDate),
    page: paged.page,
    pageSize: paged.pageSize,
    totalCount: paged.totalCount,
    totalPages: paged.totalPages,
  };
}

export async function getPublishedNewsBySlug(env: PlatformEnv, slug: string) {
  if (!getAssociationConfig(env).features.news) return null;
  const db = createDb(env.DB);
  const rows = await db
    .select({
      id: newsPosts.id,
      legacyId: newsPosts.legacyId,
      slug: newsPosts.slug,
      categoryId: newsPosts.categoryId,
      titleSv: newsPosts.titleSv,
      titleEn: newsPosts.titleEn,
      titleFi: newsPosts.titleFi,
      bodySv: newsPosts.bodySv,
      bodyEn: newsPosts.bodyEn,
      bodyFi: newsPosts.bodyFi,
      titleShine: newsPosts.titleShine,
      authorId: newsPosts.authorId,
      publishedAt: newsPosts.publishedAt,
      createdAt: newsPosts.createdAt,
      updatedAt: newsPosts.updatedAt,
      authorName: user.name,
      authorUsername: user.username,
      categorySlug: newsCategories.slug,
      categoryNameSv: newsCategories.nameSv,
      categoryNameEn: newsCategories.nameEn,
      categoryNameFi: newsCategories.nameFi,
    })
    .from(newsPosts)
    .leftJoin(user, eq(user.id, newsPosts.authorId))
    .leftJoin(newsCategories, eq(newsCategories.id, newsPosts.categoryId))
    .where(eq(newsPosts.slug, slug))
    .limit(1);
  const post = rows[0];
  if (!post || !isNewsPostPublished(post)) {
    return null;
  }
  return post;
}

export type CreateNewsPostResult =
  { ok: true; id: string; slug: string } | { ok: false; code: "duplicate_slug"; id: ""; slug: "" };

export async function createNewsPost(
  env: PlatformEnv,
  rawInput: unknown,
  authorId: string,
): Promise<CreateNewsPostResult> {
  assertFeatureEnabled(getAssociationConfig(env), "news");
  const input = NewsPostInputSchema.parse(rawInput);
  const db = createDb(env.DB);
  const now = new Date();
  const id = crypto.randomUUID();
  const resolvedPublishedAt =
    input.publishedAt !== undefined
      ? input.publishedAt === null
        ? null
        : new Date(input.publishedAt)
      : input.publishImmediately
        ? now
        : null;

  try {
    await db.insert(newsPosts).values({
      id,
      slug: input.slug,
      categoryId: input.categoryId ?? null,
      titleSv: input.titleSv,
      titleEn: input.titleEn || null,
      titleFi: input.titleFi || null,
      bodySv: input.bodySv,
      bodyEn: input.bodyEn || null,
      bodyFi: input.bodyFi || null,
      titleShine: input.titleShine,
      authorId,
      publishedAt: resolvedPublishedAt,
      createdAt: now,
      updatedAt: now,
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "duplicate_slug", id: "", slug: "" };
    }
    throw error;
  }

  await purgePublicCache([PUBLIC_CACHE_TAGS.news, newsCacheTag(input.slug)]);
  return { ok: true, id, slug: input.slug };
}

export type NewsAdminListParams = {
  query?: string;
  status?: "all" | "published" | "scheduled" | "draft";
  categoryId?: string;
  publishedFrom?: string;
  publishedTo?: string;
  page?: number;
  pageSize?: number;
};

export async function listNewsAdminPage(env: PlatformEnv, params: NewsAdminListParams = {}) {
  assertFeatureEnabled(getAssociationConfig(env), "news");
  const db = createDb(env.DB);
  const nowMs = Date.now();
  const conditions = [];

  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${newsPosts.titleSv}) LIKE ${pattern} OR LOWER(COALESCE(${newsPosts.titleEn}, '')) LIKE ${pattern} OR LOWER(COALESCE(${newsPosts.titleFi}, '')) LIKE ${pattern} OR LOWER(${newsPosts.slug}) LIKE ${pattern})`,
    );
  }
  if (params.status === "published") {
    conditions.push(
      sql`${newsPosts.publishedAt} IS NOT NULL AND ${newsPosts.publishedAt} <= ${nowMs}`,
    );
  } else if (params.status === "scheduled") {
    conditions.push(
      sql`${newsPosts.publishedAt} IS NOT NULL AND ${newsPosts.publishedAt} > ${nowMs}`,
    );
  } else if (params.status === "draft") {
    conditions.push(sql`${newsPosts.publishedAt} IS NULL`);
  }
  if (params.categoryId) {
    conditions.push(eq(newsPosts.categoryId, params.categoryId));
  }
  if (params.publishedFrom) {
    const fromMs = new Date(params.publishedFrom).getTime();
    if (Number.isFinite(fromMs)) {
      conditions.push(
        sql`${newsPosts.publishedAt} IS NOT NULL AND ${newsPosts.publishedAt} >= ${fromMs}`,
      );
    }
  }
  if (params.publishedTo) {
    const toMs = new Date(params.publishedTo).getTime();
    if (Number.isFinite(toMs)) {
      conditions.push(
        sql`${newsPosts.publishedAt} IS NOT NULL AND ${newsPosts.publishedAt} <= ${toMs}`,
      );
    }
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const buildRowsQuery = (limit: number, offset: number) =>
    db
      .select({
        id: sql<string>`${newsPosts.id}`.as("admin_news_id"),
        slug: sql<string>`${newsPosts.slug}`.as("admin_news_slug"),
        categoryId: newsPosts.categoryId,
        categoryName: sql<string | null>`${newsCategories.nameSv}`.as("admin_news_category_name"),
        titleSv: newsPosts.titleSv,
        titleEn: newsPosts.titleEn,
        titleFi: newsPosts.titleFi,
        titleShine: newsPosts.titleShine,
        publishedAt: newsPosts.publishedAt,
        createdAt: newsPosts.createdAt,
        updatedAt: newsPosts.updatedAt,
      })
      .from(newsPosts)
      .leftJoin(newsCategories, eq(newsCategories.id, newsPosts.categoryId))
      .where(whereClause)
      .orderBy(desc(newsPosts.updatedAt), desc(newsPosts.id))
      .limit(limit)
      .offset(offset);

  const paged = await runBatchedPaginatedQuery({
    ...params,
    fetchInitial: async ({ limit, offset }) => {
      const [countRows, items] = await db.batch([
        db.select({ total: count() }).from(newsPosts).where(whereClause),
        buildRowsQuery(limit, offset),
      ]);
      return { totalCount: Number(countRows[0]?.total ?? 0), items };
    },
    fetchPage: ({ limit, offset }) => buildRowsQuery(limit, offset),
  });
  return {
    ...paged,
    items: paged.items.map((row) => ({ ...row, categoryName: row.categoryName ?? null })),
  };
}

export async function getNewsPostAdmin(env: PlatformEnv, id: string) {
  assertFeatureEnabled(getAssociationConfig(env), "news");
  const db = createDb(env.DB);
  const rows = await db
    .select({ post: newsPosts, categoryName: newsCategories.nameSv })
    .from(newsPosts)
    .leftJoin(newsCategories, eq(newsCategories.id, newsPosts.categoryId))
    .where(eq(newsPosts.id, id))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  return { ...row.post, categoryName: row.categoryName ?? null };
}

export type UpdateNewsPostResult =
  { ok: true; id: string; slug: string } | { ok: false; code: "not_found" | "duplicate_slug" };

export async function updateNewsPost(
  env: PlatformEnv,
  id: string,
  rawInput: unknown,
): Promise<UpdateNewsPostResult> {
  assertFeatureEnabled(getAssociationConfig(env), "news");
  const input = NewsPostInputSchema.parse(rawInput);
  const db = createDb(env.DB);
  const now = new Date();
  const existing = await db
    .select({ publishedAt: newsPosts.publishedAt, slug: newsPosts.slug })
    .from(newsPosts)
    .where(eq(newsPosts.id, id))
    .limit(1);
  if (!existing[0]) return { ok: false, code: "not_found" };
  const resolvedPublishedAt =
    input.publishedAt !== undefined
      ? input.publishedAt === null
        ? null
        : new Date(input.publishedAt)
      : input.publishImmediately
        ? (existing[0].publishedAt ?? now)
        : null;
  try {
    const updated = await db
      .update(newsPosts)
      .set({
        slug: input.slug,
        categoryId: input.categoryId ?? null,
        titleSv: input.titleSv,
        titleEn: input.titleEn || null,
        ...(input.titleFi !== undefined ? { titleFi: input.titleFi || null } : {}),
        bodySv: input.bodySv,
        bodyEn: input.bodyEn || null,
        ...(input.bodyFi !== undefined ? { bodyFi: input.bodyFi || null } : {}),
        titleShine: input.titleShine,
        publishedAt: resolvedPublishedAt,
        updatedAt: now,
      })
      .where(eq(newsPosts.id, id))
      .returning({ id: newsPosts.id, slug: newsPosts.slug });
    if (!updated[0]) {
      return { ok: false, code: "not_found" };
    }
    await purgePublicCache([
      PUBLIC_CACHE_TAGS.news,
      newsCacheTag(existing[0].slug),
      newsCacheTag(updated[0].slug),
    ]);
    return { ok: true, id: updated[0].id, slug: updated[0].slug };
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "duplicate_slug" };
    }
    throw error;
  }
}

export async function getNewsPostPublishedAt(env: PlatformEnv, id: string) {
  assertFeatureEnabled(getAssociationConfig(env), "news");
  const db = createDb(env.DB);
  const rows = await db
    .select({ publishedAt: newsPosts.publishedAt })
    .from(newsPosts)
    .where(eq(newsPosts.id, id))
    .limit(1);
  return rows[0]?.publishedAt ?? null;
}

export async function bulkSetNewsPublished(
  env: PlatformEnv,
  postIds: string[],
  published: boolean,
) {
  assertFeatureEnabled(getAssociationConfig(env), "news");
  const db = createDb(env.DB);
  const ids = Array.from(new Set(postIds)).slice(0, 50);
  if (ids.length === 0) return { updated: 0 };
  const existing = await db
    .select({ slug: newsPosts.slug })
    .from(newsPosts)
    .where(inArray(newsPosts.id, ids));
  const now = new Date();
  const updatedRows = await db
    .update(newsPosts)
    .set({ publishedAt: published ? now : null, updatedAt: now })
    .where(inArray(newsPosts.id, ids))
    .returning({ id: newsPosts.id });
  if (updatedRows.length > 0) {
    await purgePublicCache([
      PUBLIC_CACHE_TAGS.news,
      ...existing.map((row) => newsCacheTag(row.slug)),
    ]);
  }
  return { updated: updatedRows.length };
}

export async function deleteNewsPost(env: PlatformEnv, id: string): Promise<boolean> {
  assertFeatureEnabled(getAssociationConfig(env), "news");
  const db = createDb(env.DB);
  const deleted = await db
    .delete(newsPosts)
    .where(eq(newsPosts.id, id))
    .returning({ id: newsPosts.id, slug: newsPosts.slug });
  if (deleted.length > 0) {
    await purgePublicCache([
      PUBLIC_CACHE_TAGS.news,
      ...deleted.map((row) => newsCacheTag(row.slug)),
    ]);
  }
  return deleted.length > 0;
}
