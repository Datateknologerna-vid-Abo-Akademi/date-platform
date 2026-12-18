import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lte,
  notExists,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { user } from "@/platform/auth/schema";
import { newsCacheTag, PUBLIC_CACHE_TAGS, purgePublicCache } from "@/platform/cache";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { assertFeatureEnabled, isPublicFeaturePathEnabled } from "@/platform/features";
import { renderMarkdownToHtml } from "@/platform/security/render-markdown";
import { deleteMediaObject, isSafeStorageKey } from "@/platform/storage";
import { extractStaticPageSlugFromHref } from "./navigation-tree";
import {
  adBanners,
  instagramEmbeds,
  navigationItems,
  newsCategories,
  newsPosts,
  staticPages,
} from "./schema";
import {
  extractPublicMediaStorageKey,
  filterNavigationForActor,
  isNewsPostPublished,
  NavigationInputSchema,
  NewsPostInputSchema,
  resolveInstagramImageUrl,
  resolveStaticPageBackgroundImageUrlFromConfig,
  StaticPageInputSchema,
} from "./validation";

function hasB2Credentials(env: PlatformEnv): boolean {
  return Boolean(env.B2_ACCESS_KEY_ID && env.B2_SECRET_ACCESS_KEY);
}

async function deletePublicMediaBestEffort(
  env: PlatformEnv,
  value: string | null | undefined,
  label: string,
  requiredPrefix: string,
): Promise<void> {
  if (!hasB2Credentials(env)) return;
  const key = extractPublicMediaStorageKey(env, value, requiredPrefix);
  if (!key || !isSafeStorageKey(key, requiredPrefix)) return;
  try {
    await deleteMediaObject(env, "public", key);
  } catch (error) {
    console.error(`Failed to delete ${label} storage object`, {
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

export function resolveStaticPageBackgroundImageUrl(
  env: PlatformEnv,
  key: string | null | undefined,
): string | null {
  return resolveStaticPageBackgroundImageUrlFromConfig(env, key);
}

export async function getStaticPageBySlug(env: PlatformEnv, slug: string) {
  if (!getAssociationConfig(env).features.pages) return null;
  const db = createDb(env.DB);
  const page = await db.query.staticPages.findFirst({
    where: and(eq(staticPages.slug, slug), eq(staticPages.published, true)),
  });
  return page ?? null;
}

export async function getStaticPageBySlugAny(env: PlatformEnv, slug: string) {
  assertFeatureEnabled(getAssociationConfig(env), "pages");
  const db = createDb(env.DB);
  const rows = await db
    .select({ id: staticPages.id, slug: staticPages.slug, published: staticPages.published })
    .from(staticPages)
    .where(eq(staticPages.slug, slug))
    .limit(1);
  return rows[0] ?? null;
}

export async function listStaticPagesAdmin(env: PlatformEnv) {
  assertFeatureEnabled(getAssociationConfig(env), "pages");
  const db = createDb(env.DB);
  return db.select().from(staticPages).orderBy(asc(staticPages.slug)).limit(200);
}

export async function listStaticPageSummariesAdmin(env: PlatformEnv) {
  assertFeatureEnabled(getAssociationConfig(env), "pages");
  const db = createDb(env.DB);
  return db
    .select({
      id: staticPages.id,
      slug: staticPages.slug,
      titleSv: staticPages.titleSv,
      published: staticPages.published,
      membersOnly: staticPages.membersOnly,
    })
    .from(staticPages)
    .orderBy(asc(staticPages.slug))
    .limit(500);
}

export type StaticPageAdminListParams = {
  query?: string;
  status?: "all" | "published" | "draft";
  audience?: "all" | "public" | "members_only";
  menu?: "all" | "in_menu" | "standalone";
  page?: number;
  pageSize?: number;
};

export async function listStaticPagesAdminPage(
  env: PlatformEnv,
  params: StaticPageAdminListParams = {},
) {
  assertFeatureEnabled(getAssociationConfig(env), "pages");
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];

  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${staticPages.titleSv}) LIKE ${pattern} OR LOWER(COALESCE(${staticPages.titleEn}, '')) LIKE ${pattern} OR LOWER(COALESCE(${staticPages.titleFi}, '')) LIKE ${pattern} OR LOWER(${staticPages.slug}) LIKE ${pattern})`,
    );
  }
  if (params.status === "published") {
    conditions.push(eq(staticPages.published, true));
  } else if (params.status === "draft") {
    conditions.push(eq(staticPages.published, false));
  }
  if (params.audience === "members_only") {
    conditions.push(eq(staticPages.membersOnly, true));
  } else if (params.audience === "public") {
    conditions.push(eq(staticPages.membersOnly, false));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  if (params.menu === "in_menu" || params.menu === "standalone") {
    const [navRows, allMatchingPages] = await Promise.all([
      db.select({ href: navigationItems.href }).from(navigationItems),
      db
        .select({
          id: staticPages.id,
          slug: staticPages.slug,
          titleSv: staticPages.titleSv,
          titleEn: staticPages.titleEn,
          titleFi: staticPages.titleFi,
          membersOnly: staticPages.membersOnly,
          published: staticPages.published,
          backgroundImageKey: staticPages.backgroundImageKey,
          updatedAt: staticPages.updatedAt,
        })
        .from(staticPages)
        .where(whereClause)
        .orderBy(asc(staticPages.slug)),
    ]);
    const linkedSlugs = new Set<string>();
    for (const row of navRows) {
      const slug = extractStaticPageSlugFromHref(row.href);
      if (slug) linkedSlugs.add(slug);
    }
    const filtered = allMatchingPages.filter((row) =>
      params.menu === "in_menu" ? linkedSlugs.has(row.slug) : !linkedSlugs.has(row.slug),
    );
    const totalCount = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
    const page = Math.min(requestedPage, totalPages);
    const offset = (page - 1) * pageSize;
    return {
      items: filtered.slice(offset, offset + pageSize),
      totalCount,
      page,
      pageSize,
      totalPages,
    };
  }

  const [countRow] = await db.select({ total: count() }).from(staticPages).where(whereClause);
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;

  const rows = await db
    .select({
      id: staticPages.id,
      slug: staticPages.slug,
      titleSv: staticPages.titleSv,
      titleEn: staticPages.titleEn,
      titleFi: staticPages.titleFi,
      membersOnly: staticPages.membersOnly,
      published: staticPages.published,
      backgroundImageKey: staticPages.backgroundImageKey,
      updatedAt: staticPages.updatedAt,
    })
    .from(staticPages)
    .where(whereClause)
    .orderBy(asc(staticPages.slug))
    .limit(pageSize)
    .offset(offset);

  return { items: rows, totalCount, page, pageSize, totalPages };
}

export async function getStaticPageAdmin(env: PlatformEnv, id: string) {
  assertFeatureEnabled(getAssociationConfig(env), "pages");
  const db = createDb(env.DB);
  const rows = await db.select().from(staticPages).where(eq(staticPages.id, id)).limit(1);
  return rows[0] ?? null;
}

export type UpsertStaticPageResult =
  | { ok: true; id: string; slug: string }
  | { ok: false; code: "not_found" | "duplicate_slug"; id: ""; slug: "" };

export async function upsertStaticPage(
  env: PlatformEnv,
  rawInput: unknown,
  options?: { allowOverwriteBySlug?: boolean },
): Promise<UpsertStaticPageResult> {
  assertFeatureEnabled(getAssociationConfig(env), "pages");
  const input = StaticPageInputSchema.parse(rawInput);
  const db = createDb(env.DB);
  const now = new Date();
  if (input.id) {
    try {
      const updated = await db
        .update(staticPages)
        .set({
          slug: input.slug,
          titleSv: input.titleSv,
          titleEn: input.titleEn || null,
          ...(input.titleFi !== undefined ? { titleFi: input.titleFi || null } : {}),
          bodySv: input.bodySv,
          bodyEn: input.bodyEn || null,
          ...(input.bodyFi !== undefined ? { bodyFi: input.bodyFi || null } : {}),
          membersOnly: input.membersOnly,
          published: input.published,
          ...(input.backgroundImageKey !== undefined
            ? { backgroundImageKey: input.backgroundImageKey?.trim() || null }
            : {}),
          updatedAt: now,
        })
        .where(eq(staticPages.id, input.id))
        .returning({ id: staticPages.id, slug: staticPages.slug });
      if (!updated[0]) {
        return { ok: false, code: "not_found", id: "", slug: "" };
      }
      await purgePublicCache([PUBLIC_CACHE_TAGS.pages]);
      return { ok: true, id: updated[0].id, slug: updated[0].slug };
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        return { ok: false, code: "duplicate_slug", id: "", slug: "" };
      }
      throw error;
    }
  }
  const id = crypto.randomUUID();
  const allowOverwriteBySlug = options?.allowOverwriteBySlug ?? true;

  try {
    const values = {
      id,
      slug: input.slug,
      titleSv: input.titleSv,
      titleEn: input.titleEn || null,
      ...(input.titleFi !== undefined ? { titleFi: input.titleFi || null } : {}),
      bodySv: input.bodySv,
      bodyEn: input.bodyEn || null,
      ...(input.bodyFi !== undefined ? { bodyFi: input.bodyFi || null } : {}),
      membersOnly: input.membersOnly,
      published: input.published,
      backgroundImageKey: input.backgroundImageKey?.trim() || null,
      updatedAt: now,
    };

    const persisted = allowOverwriteBySlug
      ? await db
          .insert(staticPages)
          .values(values)
          .onConflictDoUpdate({
            target: staticPages.slug,
            set: {
              titleSv: input.titleSv,
              titleEn: input.titleEn || null,
              ...(input.titleFi !== undefined ? { titleFi: input.titleFi || null } : {}),
              bodySv: input.bodySv,
              bodyEn: input.bodyEn || null,
              ...(input.bodyFi !== undefined ? { bodyFi: input.bodyFi || null } : {}),
              membersOnly: input.membersOnly,
              published: input.published,
              backgroundImageKey: input.backgroundImageKey?.trim() || null,
              updatedAt: now,
            },
          })
          .returning({ id: staticPages.id, slug: staticPages.slug })
      : await db
          .insert(staticPages)
          .values(values)
          .returning({ id: staticPages.id, slug: staticPages.slug });

    const row = persisted[0];
    if (!row) {
      return { ok: false, code: "not_found", id: "", slug: "" };
    }
    await purgePublicCache([PUBLIC_CACHE_TAGS.pages]);
    return { ok: true, id: row.id, slug: row.slug };
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "duplicate_slug", id: "", slug: "" };
    }
    throw error;
  }
}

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

export async function listPublishedNewsDirectory(
  env: PlatformEnv,
  options?: {
    categorySlug?: string;
    page?: number;
    pageSize?: number;
  },
) {
  if (!getAssociationConfig(env).features.news) {
    return {
      posts: [],
      categories: [],
      activeCategory: null,
      page: 1,
      pageSize: Math.min(Math.max(options?.pageSize ?? 10, 1), 50),
      totalCount: 0,
      totalPages: 1,
    };
  }
  const db = createDb(env.DB);
  const now = new Date();
  const pageSize = Math.min(Math.max(options?.pageSize ?? 10, 1), 50);
  const requestedPage = Math.max(options?.page ?? 1, 1);

  let categories: Array<{
    id: string;
    slug: string;
    nameSv: string;
    nameEn: string | null;
    nameFi: string | null;
  }> = [];
  let activeCategory: (typeof categories)[number] | null = null;

  if (options?.categorySlug) {
    const matched = await db
      .select({
        id: newsCategories.id,
        slug: newsCategories.slug,
        nameSv: newsCategories.nameSv,
        nameEn: newsCategories.nameEn,
        nameFi: newsCategories.nameFi,
      })
      .from(newsCategories)
      .where(eq(newsCategories.slug, options.categorySlug))
      .limit(1);
    activeCategory = matched[0] ?? null;
    categories = activeCategory ? [activeCategory] : [];
  }

  if (options?.categorySlug && !activeCategory) {
    return {
      posts: [],
      categories,
      activeCategory: null,
      page: 1,
      pageSize,
      totalCount: 0,
      totalPages: 1,
    };
  }

  const baseCondition = and(isNotNull(newsPosts.publishedAt), lte(newsPosts.publishedAt, now));
  const whereClause = activeCategory
    ? and(baseCondition, eq(newsPosts.categoryId, activeCategory.id))
    : and(baseCondition, isNull(newsPosts.categoryId));

  const [countRow] = await db.select({ total: count() }).from(newsPosts).where(whereClause);
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;

  const rows = await db
    .select({
      id: newsPosts.id,
      slug: newsPosts.slug,
      categoryId: newsPosts.categoryId,
      titleSv: newsPosts.titleSv,
      titleEn: newsPosts.titleEn,
      titleFi: newsPosts.titleFi,
      bodySv: newsPosts.bodySv,
      bodyEn: newsPosts.bodyEn,
      bodyFi: newsPosts.bodyFi,
      titleShine: newsPosts.titleShine,
      publishedAt: newsPosts.publishedAt,
      createdAt: newsPosts.createdAt,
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
    .where(whereClause)
    .orderBy(desc(newsPosts.publishedAt), desc(newsPosts.id))
    .limit(pageSize)
    .offset(offset);

  return {
    posts: rows,
    categories,
    activeCategory,
    page,
    pageSize,
    totalCount,
    totalPages,
  };
}

export async function listPublishedNewsByAuthor(
  env: PlatformEnv,
  authorUsername: string,
  options?: {
    page?: number;
    pageSize?: number;
  },
) {
  if (!getAssociationConfig(env).features.news) {
    return {
      author: { username: authorUsername.trim(), name: authorUsername.trim() },
      posts: [],
      page: 1,
      pageSize: Math.min(Math.max(options?.pageSize ?? 12, 1), 50),
      totalCount: 0,
      totalPages: 1,
    };
  }
  const db = createDb(env.DB);
  const now = new Date();
  const pageSize = Math.min(Math.max(options?.pageSize ?? 12, 1), 50);
  const requestedPage = Math.max(options?.page ?? 1, 1);
  const trimmedAuthor = authorUsername.trim();

  const [authorRow] = await db
    .select({
      id: user.id,
      username: user.username,
      name: user.name,
    })
    .from(user)
    .where(eq(user.username, trimmedAuthor))
    .limit(1);

  if (!authorRow) {
    return {
      author: { username: trimmedAuthor, name: trimmedAuthor },
      posts: [],
      page: 1,
      pageSize,
      totalCount: 0,
      totalPages: 1,
    };
  }

  const whereClause = and(
    eq(newsPosts.authorId, authorRow.id),
    isNotNull(newsPosts.publishedAt),
    lte(newsPosts.publishedAt, now),
  );

  const [countRow] = await db.select({ total: count() }).from(newsPosts).where(whereClause);
  const totalCount = Number(countRow?.total ?? 0);
  if (totalCount === 0) {
    return {
      author: { username: trimmedAuthor, name: trimmedAuthor },
      posts: [],
      page: 1,
      pageSize,
      totalCount: 0,
      totalPages: 1,
    };
  }
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;

  const rows = await db
    .select({
      id: newsPosts.id,
      slug: newsPosts.slug,
      categoryId: newsPosts.categoryId,
      titleSv: newsPosts.titleSv,
      titleEn: newsPosts.titleEn,
      titleFi: newsPosts.titleFi,
      bodySv: newsPosts.bodySv,
      bodyEn: newsPosts.bodyEn,
      bodyFi: newsPosts.bodyFi,
      titleShine: newsPosts.titleShine,
      publishedAt: newsPosts.publishedAt,
      createdAt: newsPosts.createdAt,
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
    .where(whereClause)
    .orderBy(desc(newsPosts.publishedAt), desc(newsPosts.id))
    .limit(pageSize)
    .offset(offset);

  return {
    author: {
      username: authorRow.username ?? trimmedAuthor,
      name: authorRow.name || authorRow.username || trimmedAuthor,
    },
    posts: rows,
    page,
    pageSize,
    totalCount,
    totalPages,
  };
}

export const EQUALITY_PLAN_RAW_URL =
  "https://raw.githubusercontent.com/Datateknologerna-vid-Abo-Akademi/styrdocs/refs/heads/main/j%C3%A4mlikhetsplan.md";
export const EQUALITY_PLAN_GITHUB_URL =
  "https://github.com/Datateknologerna-vid-Abo-Akademi/styrdocs/blob/main/j%C3%A4mlikhetsplan.md";
const EQUALITY_PLAN_CACHE_KEY = "policy:equality-plan:v1";

export async function getEqualityPlanDocument(env: PlatformEnv): Promise<{
  enabled: boolean;
  title: string;
  html: string;
  fetchError: string | null;
  sourceUrl: string;
}> {
  const association = getAssociationConfig(env);
  const plan = association.equalityPlan;
  if (!plan) {
    return {
      enabled: false,
      title: "Jämlikhetsplan",
      html: "",
      fetchError: null,
      sourceUrl: EQUALITY_PLAN_GITHUB_URL,
    };
  }

  try {
    const cached = await env.CACHE.get(EQUALITY_PLAN_CACHE_KEY);
    if (cached) {
      return {
        enabled: true,
        title: plan.title,
        html: renderMarkdownToHtml(cached),
        fetchError: null,
        sourceUrl: plan.sourceUrl,
      };
    }

    const response = await fetch(plan.rawUrl, {
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const markdown = await response.text();
    if (!markdown.trim()) {
      throw new Error("Empty equality plan document");
    }
    await env.CACHE.put(EQUALITY_PLAN_CACHE_KEY, markdown, { expirationTtl: 900 });
    return {
      enabled: true,
      title: plan.title,
      html: renderMarkdownToHtml(markdown),
      fetchError: null,
      sourceUrl: plan.sourceUrl,
    };
  } catch {
    const fallbackMarkdown =
      "Jämlikhetsplanen kunde inte hämtas just nu.\n\nFörsök igen om en stund eller öppna originaldokumentet direkt på GitHub.";
    return {
      enabled: true,
      title: plan.title,
      html: renderMarkdownToHtml(fallbackMarkdown),
      fetchError: plan.sourceUrl,
      sourceUrl: plan.sourceUrl,
    };
  }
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

export function listNavigationAdmin(env: PlatformEnv) {
  assertFeatureEnabled(getAssociationConfig(env), "navigation");
  return createDb(env.DB)
    .select()
    .from(navigationItems)
    .orderBy(
      asc(navigationItems.parentKey),
      asc(navigationItems.sortOrder),
      asc(navigationItems.id),
    );
}

export type NavigationAdminListParams = {
  query?: string;
  audience?: "all" | "everyone" | "signed_in";
  page?: number;
  pageSize?: number;
};

export async function listNavigationAdminPage(
  env: PlatformEnv,
  params: NavigationAdminListParams = {},
) {
  assertFeatureEnabled(getAssociationConfig(env), "navigation");
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${navigationItems.labelSv}) LIKE ${pattern} OR LOWER(COALESCE(${navigationItems.labelEn}, '')) LIKE ${pattern} OR LOWER(COALESCE(${navigationItems.labelFi}, '')) LIKE ${pattern} OR LOWER(${navigationItems.href}) LIKE ${pattern})`,
    );
  }
  if (params.audience === "everyone") {
    conditions.push(eq(navigationItems.membersOnly, false));
  } else if (params.audience === "signed_in") {
    conditions.push(eq(navigationItems.membersOnly, true));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const [countRow] = await db.select({ total: count() }).from(navigationItems).where(whereClause);
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;
  const parent = alias(navigationItems, "navigation_parent");
  const rows = await db
    .select({
      id: navigationItems.id,
      legacyId: navigationItems.legacyId,
      parentKey: navigationItems.parentKey,
      parentLabelSv: parent.labelSv,
      labelSv: navigationItems.labelSv,
      labelEn: navigationItems.labelEn,
      labelFi: navigationItems.labelFi,
      href: navigationItems.href,
      sortOrder: navigationItems.sortOrder,
      membersOnly: navigationItems.membersOnly,
    })
    .from(navigationItems)
    .leftJoin(parent, eq(parent.id, navigationItems.parentKey))
    .where(whereClause)
    .orderBy(asc(navigationItems.sortOrder), asc(navigationItems.labelSv))
    .limit(pageSize)
    .offset(offset);
  return { items: rows, totalCount, page, pageSize, totalPages };
}

export async function getNavigationItemAdmin(env: PlatformEnv, id: string) {
  assertFeatureEnabled(getAssociationConfig(env), "navigation");
  const db = createDb(env.DB);
  const rows = await db.select().from(navigationItems).where(eq(navigationItems.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function saveNavigationItem(env: PlatformEnv, rawInput: unknown) {
  assertFeatureEnabled(getAssociationConfig(env), "navigation");
  const { id, ...input } = NavigationInputSchema.parse(rawInput);
  const db = createDb(env.DB);
  const items = await listNavigationAdmin(env);
  const byId = new Map(items.map((item) => [item.id, item]));
  const visited = new Set(id ? [id] : []);
  for (let cursor = input.parentKey; cursor !== null; ) {
    const parent = byId.get(cursor);
    if (!parent || visited.has(cursor)) {
      return { ok: false as const, reason: "invalid_parent" as const };
    }
    visited.add(cursor);
    cursor = parent.parentKey;
  }
  const values = { ...input, labelEn: input.labelEn || null, labelFi: input.labelFi || null };
  if (id) {
    const result = await db.update(navigationItems).set(values).where(eq(navigationItems.id, id));
    if (!result.meta.changes) return { ok: false as const, reason: "missing" as const };
  } else {
    await db.insert(navigationItems).values({ ...values, id: crypto.randomUUID() });
  }
  await invalidateNavigationCache(env);
  return { ok: true as const };
}

export async function deleteNavigationItem(env: PlatformEnv, id: string) {
  assertFeatureEnabled(getAssociationConfig(env), "navigation");
  const db = createDb(env.DB);
  const children = alias(navigationItems, "children");
  const result = await db
    .delete(navigationItems)
    .where(
      and(
        eq(navigationItems.id, id),
        notExists(db.select({ id: children.id }).from(children).where(eq(children.parentKey, id))),
      ),
    );
  if (!result.meta.changes)
    return { ok: false as const, reason: "has_children_or_missing" as const };
  await invalidateNavigationCache(env);
  return { ok: true as const };
}

export async function reorderNavigationItems(
  env: PlatformEnv,
  parentKey: string | null,
  orderedIds: string[],
) {
  assertFeatureEnabled(getAssociationConfig(env), "navigation");
  const db = createDb(env.DB);
  const siblings = await db
    .select({ id: navigationItems.id })
    .from(navigationItems)
    .where(
      parentKey === null
        ? isNull(navigationItems.parentKey)
        : eq(navigationItems.parentKey, parentKey),
    )
    .orderBy(asc(navigationItems.sortOrder), asc(navigationItems.id));

  const siblingIds = new Set(siblings.map((row) => row.id));
  const validOrdered = orderedIds.filter((id) => siblingIds.has(id));
  const remaining = siblings.map((row) => row.id).filter((id) => !validOrdered.includes(id));
  const finalOrder = [...validOrdered, ...remaining];
  if (finalOrder.length === 0) return { ok: true as const, count: 0 };

  const chunkSize = 40;
  for (let offset = 0; offset < finalOrder.length; offset += chunkSize) {
    const chunk = finalOrder.slice(offset, offset + chunkSize);
    const statements = chunk.map((itemId, idx) =>
      db
        .update(navigationItems)
        .set({ sortOrder: (offset + idx + 1) * 10 })
        .where(eq(navigationItems.id, itemId)),
    );
    const [first, ...rest] = statements;
    if (first) {
      await db.batch([first, ...rest]);
    }
  }
  await invalidateNavigationCache(env);
  return { ok: true as const, count: finalOrder.length };
}

export async function moveNavigationItem(
  env: PlatformEnv,
  input: {
    itemId: string;
    targetParentKey: string | null;
    orderedIds: string[];
  },
) {
  assertFeatureEnabled(getAssociationConfig(env), "navigation");
  const items = await listNavigationAdmin(env);
  const byId = new Map(items.map((item) => [item.id, item]));
  const dragged = byId.get(input.itemId);
  if (!dragged) return { ok: false as const, reason: "missing" as const };

  const visited = new Set<string>([input.itemId]);
  for (let cursor = input.targetParentKey; cursor !== null; ) {
    const parent = byId.get(cursor);
    if (!parent || visited.has(cursor)) {
      return { ok: false as const, reason: "invalid_parent" as const };
    }
    visited.add(cursor);
    cursor = parent.parentKey;
  }

  const targetSiblings = items
    .filter((item) => item.parentKey === input.targetParentKey && item.id !== input.itemId)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id))
    .map((item) => item.id);

  const validPool = new Set<string>([...targetSiblings, input.itemId]);
  const seenOrdered = new Set<string>();
  const validOrdered: string[] = [];
  for (const id of input.orderedIds) {
    if (validPool.has(id) && !seenOrdered.has(id)) {
      seenOrdered.add(id);
      validOrdered.push(id);
    }
  }
  const remaining = [...targetSiblings, input.itemId].filter((id) => !seenOrdered.has(id));
  const finalOrder = [...validOrdered, ...remaining];

  const db = createDb(env.DB);
  const chunkSize = 40;
  for (let offset = 0; offset < finalOrder.length; offset += chunkSize) {
    const chunk = finalOrder.slice(offset, offset + chunkSize);
    const statements = chunk.map((id, idx) =>
      id === input.itemId
        ? db
            .update(navigationItems)
            .set({ parentKey: input.targetParentKey, sortOrder: (offset + idx + 1) * 10 })
            .where(eq(navigationItems.id, id))
        : db
            .update(navigationItems)
            .set({ sortOrder: (offset + idx + 1) * 10 })
            .where(eq(navigationItems.id, id)),
    );
    const [first, ...rest] = statements;
    if (first) {
      await db.batch([first, ...rest]);
    }
  }

  await invalidateNavigationCache(env);
  return { ok: true as const, count: finalOrder.length };
}

export async function loadNavigationItemsForVisitor(
  env: PlatformEnv,
): Promise<Array<typeof navigationItems.$inferSelect>> {
  if (!getAssociationConfig(env).features.navigation) return [];
  return listNavigationAdmin(env);
}

export function filterPreloadedNavigationForVisitor(
  env: Pick<PlatformEnv, "ASSOCIATION_ID">,
  items: Array<typeof navigationItems.$inferSelect>,
  isAuthenticated: boolean,
) {
  const association = getAssociationConfig(env);
  return filterNavigationForActor(items, {
    isAuthenticated,
    archiveEnabled: association.features.archive,
    exambankEnabled: association.features.exambank,
    isPathEnabled: (href) => {
      if (!href.startsWith("/")) return true;
      const pathname = href.split(/[?#]/, 1)[0] || "/";
      return isPublicFeaturePathEnabled(association, pathname);
    },
  });
}

export async function listNavigationForVisitor(env: PlatformEnv, isAuthenticated: boolean) {
  const items = await loadNavigationItemsForVisitor(env);
  return filterPreloadedNavigationForVisitor(env, items, isAuthenticated);
}

export async function invalidateNavigationCache(env: PlatformEnv): Promise<void> {
  void env;
  await purgePublicCache([PUBLIC_CACHE_TAGS.navigation]);
}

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
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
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

  const [countRow] = await db.select({ total: count() }).from(newsPosts).where(whereClause);
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;

  const rows = await db
    .select({
      id: newsPosts.id,
      slug: newsPosts.slug,
      categoryId: newsPosts.categoryId,
      categoryName: newsCategories.nameSv,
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
    .limit(pageSize)
    .offset(offset);

  return {
    items: rows.map((row) => ({ ...row, categoryName: row.categoryName ?? null })),
    totalCount,
    page,
    pageSize,
    totalPages,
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

export async function listNewsCategoriesAdmin(env: PlatformEnv) {
  assertFeatureEnabled(getAssociationConfig(env), "news");
  const db = createDb(env.DB);
  return db.select().from(newsCategories).orderBy(newsCategories.nameSv);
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

export async function deleteStaticPage(env: PlatformEnv, id: string): Promise<boolean> {
  assertFeatureEnabled(getAssociationConfig(env), "pages");
  const db = createDb(env.DB);
  const deleted = await db
    .delete(staticPages)
    .where(eq(staticPages.id, id))
    .returning({ id: staticPages.id, backgroundImageKey: staticPages.backgroundImageKey });
  if (deleted.length > 0) {
    await purgePublicCache([PUBLIC_CACHE_TAGS.pages]);
    await deletePublicMediaBestEffort(env, deleted[0]?.backgroundImageKey, "static page", "pages/");
  }
  return deleted.length > 0;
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
