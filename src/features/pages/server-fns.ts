import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import { getCurrentActor, requireAnyPermission, requirePermission } from "@/platform/auth/session";
import { newsCacheTag, PUBLIC_CACHE_TAGS } from "@/platform/cache";
import { cachePublicServerFnResponse } from "@/platform/cache/server-fn";
import { getAssociationConfig, getEnv } from "@/platform/env";
import { hasPermission } from "@/platform/permissions";
import {
  buildBuiltInNavigationTargetSuggestions,
  type NavigationTargetSuggestion,
} from "./navigation-tree";
import {
  bulkSetNewsPublished,
  createNewsCategory,
  createNewsPost,
  deleteAdBanner,
  deleteInstagramEmbed,
  deleteNavigationItem,
  deleteNewsCategory,
  deleteNewsPost,
  deleteStaticPage,
  getAdBannerAdmin,
  getEqualityPlanDocument,
  getInstagramEmbedAdmin,
  getNavigationItemAdmin,
  getNewsCategoryAdmin,
  getNewsCategoryBySlug,
  getNewsPostAdmin,
  getNewsPostPublishedAt,
  getPublishedNewsBySlug,
  getStaticPageAdmin,
  getStaticPageBySlug,
  getStaticPageBySlugAny,
  listAdBannersAdminPage,
  listInstagramEmbedsAdminPage,
  listNavigationAdmin,
  listNavigationAdminPage,
  listNewsAdminPage,
  listNewsCategoriesAdmin,
  listNewsCategoriesAdminPage,
  listPublishedNewsByAuthor,
  listPublishedNewsDirectory,
  listStaticPageSummariesAdmin,
  listStaticPagesAdmin,
  listStaticPagesAdminPage,
  moveNavigationItem,
  reorderNavigationItems,
  resolveStaticPageBackgroundImageUrl,
  saveAdBanner,
  saveInstagramEmbed,
  saveNavigationItem,
  updateNewsCategory,
  updateNewsPost,
  upsertStaticPage,
} from "./service";
import {
  isSafeOptionalHttpOrRelativeUrl,
  isValidInstagramImageUrl,
  NavigationInputSchema,
  normalizeInstagramEmbedUrl,
} from "./validation";

export const listNavigationAdminFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  await requirePermission(env, getRequestHeaders(), "pages.navigation.view");
  return listNavigationAdmin(env);
});

const NavigationAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  audience: z.enum(["all", "everyone", "signed_in"]).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listNavigationAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => NavigationAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "pages.navigation.view");
    return listNavigationAdminPage(env, data);
  });

export const listNavigationTargetSuggestionsFn = createServerFn({ method: "GET" }).handler(
  async (): Promise<NavigationTargetSuggestion[]> => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "pages.navigation.view");
    const canViewPages = hasPermission(actor, "pages.page.view");
    const association = getAssociationConfig(env);
    const staticPageSuggestions: NavigationTargetSuggestion[] = association.features.pages
      ? (await listStaticPagesAdmin(env))
          .filter((page) => canViewPages || (page.published && !page.membersOnly))
          .map((page) => ({
            label: page.titleSv,
            href: `/pages/${page.slug}`,
            group: "Static pages" as const,
            published: page.published,
          }))
      : [];
    const builtInSuggestions = buildBuiltInNavigationTargetSuggestions(association);
    return [...staticPageSuggestions, ...builtInSuggestions];
  },
);

export const getNavigationItemAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "pages.navigation.view");
    return getNavigationItemAdmin(env, data.id);
  });

export const saveNavigationItemFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const rawId =
      data && typeof data === "object" && "id" in data ? (data as { id?: unknown }).id : undefined;
    const isUpdate = typeof rawId === "string" && rawId.length > 0;
    await requirePermission(
      env,
      headers,
      isUpdate ? "pages.navigation.change" : "pages.navigation.add",
    );
    const input = NavigationInputSchema.safeParse(data);
    if (!input.success) return { ok: false as const, reason: "invalid_input" as const };
    return saveNavigationItem(env, input.data);
  });

export const deleteNavigationItemFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.string().min(1).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "pages.navigation.delete");
    return deleteNavigationItem(env, data);
  });

export const reorderNavigationItemsFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        parentKey: z.string().min(1).nullable(),
        orderedIds: z.array(z.string().min(1)).min(1).max(200),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "pages.navigation.change");
    return reorderNavigationItems(env, data.parentKey, data.orderedIds);
  });

export const moveNavigationItemFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        itemId: z.string().min(1),
        targetParentKey: z.string().min(1).nullable(),
        orderedIds: z.array(z.string().min(1)).min(1).max(200),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "pages.navigation.change");
    return moveNavigationItem(env, data);
  });

export const getStaticPageFn = createServerFn({ method: "GET" })
  .validator((slug: string) => z.string().trim().min(1).max(200).parse(slug))
  .handler(async ({ data: slug }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const page = await getStaticPageBySlug(env, slug);
    if (!page) {
      return { status: "not_found" as const, page: null };
    }
    if (page.membersOnly) {
      const current = await getCurrentActor(env, headers).catch(() => null);
      if (!current) {
        return { status: "auth_required" as const, page: null };
      }
    }
    cachePublicServerFnResponse({
      ttlSeconds: 60,
      staleWhileRevalidateSeconds: 300,
      tags: [PUBLIC_CACHE_TAGS.pages],
    });
    return {
      status: "ok" as const,
      page: {
        ...page,
        backgroundImageUrl: resolveStaticPageBackgroundImageUrl(env, page.backgroundImageKey),
      },
    };
  });

export const listPublishedNewsDirectoryFn = createServerFn({ method: "GET" })
  .validator((input?: { categorySlug?: string; page?: number }) =>
    z
      .object({
        categorySlug: z.string().trim().min(1).max(120).optional(),
        page: z.number().int().min(1).max(1000).optional(),
      })
      .parse(input ?? {}),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const directory = await listPublishedNewsDirectory(env, {
      categorySlug: data.categorySlug,
      page: data.page,
      pageSize: 10,
    });
    cachePublicServerFnResponse({
      ttlSeconds: 60,
      staleWhileRevalidateSeconds: 300,
      tags: [PUBLIC_CACHE_TAGS.news],
    });
    return directory;
  });

export const resolveNewsSlugOrCategoryFn = createServerFn({ method: "GET" })
  .validator((slug: string) => z.string().trim().min(1).max(200).parse(slug))
  .handler(async ({ data: slug }) => {
    const env = getEnv();
    const post = await getPublishedNewsBySlug(env, slug);
    if (post) {
      cachePublicServerFnResponse({
        ttlSeconds: 60,
        staleWhileRevalidateSeconds: 300,
        tags: [newsCacheTag(slug), PUBLIC_CACHE_TAGS.newsCategories],
      });
      return { kind: "post" as const, post };
    }
    const category = await getNewsCategoryBySlug(env, slug);
    if (category) {
      cachePublicServerFnResponse({
        ttlSeconds: 60,
        staleWhileRevalidateSeconds: 300,
        tags: [newsCacheTag(slug), PUBLIC_CACHE_TAGS.newsCategories],
      });
      return { kind: "category" as const, categorySlug: category.slug };
    }
    cachePublicServerFnResponse({
      ttlSeconds: 60,
      staleWhileRevalidateSeconds: 300,
      tags: [newsCacheTag(slug), PUBLIC_CACHE_TAGS.newsCategories],
    });
    return { kind: "not_found" as const };
  });

export const listPublishedNewsByAuthorFn = createServerFn({ method: "GET" })
  .validator((input: { author: string; page?: number }) =>
    z
      .object({
        author: z.string().trim().min(1).max(150),
        page: z.number().int().min(1).max(1000).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const result = await listPublishedNewsByAuthor(env, data.author, {
      page: data.page,
      pageSize: 12,
    });
    cachePublicServerFnResponse({
      ttlSeconds: 60,
      staleWhileRevalidateSeconds: 300,
      tags: [PUBLIC_CACHE_TAGS.news],
    });
    return result;
  });

export const getEqualityPlanFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  const document = await getEqualityPlanDocument(env);
  cachePublicServerFnResponse({
    ttlSeconds: 60,
    staleWhileRevalidateSeconds: 300,
    tags: [PUBLIC_CACHE_TAGS.pages],
  });
  return document;
});

const StaticPageAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  status: z.enum(["all", "published", "draft"]).optional(),
  audience: z.enum(["all", "public", "members_only"]).optional(),
  menu: z.enum(["all", "in_menu", "standalone"]).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listStaticPagesAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => StaticPageAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "pages.page.view");
    return listStaticPagesAdminPage(env, data);
  });

export const listStaticPageSummariesAdminFn = createServerFn({ method: "GET" }).handler(
  async () => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "pages.page.view");
    return listStaticPageSummariesAdmin(env);
  },
);

export const getStaticPageAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "pages.page.view");
    return getStaticPageAdmin(env, data.id);
  });

export const upsertStaticPageFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const { actor } = await requireAnyPermission(env, headers, [
      "pages.page.add",
      "pages.page.change",
    ]);
    const raw = (data && typeof data === "object" ? data : {}) as { id?: string; slug?: string };
    const existingBySlug =
      !raw.id && typeof raw.slug === "string" && raw.slug.trim().length > 0
        ? await getStaticPageBySlugAny(env, raw.slug.trim())
        : null;
    const isUpdate = Boolean(raw.id) || Boolean(existingBySlug);
    await requirePermission(env, headers, isUpdate ? "pages.page.change" : "pages.page.add");
    return upsertStaticPage(env, data, {
      allowOverwriteBySlug: hasPermission(actor, "pages.page.change"),
    });
  });

export const createNewsPostFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => input)
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const { actor } = await requirePermission(env, headers, "news.post.add");
    const raw = (data && typeof data === "object" ? data : {}) as {
      publishImmediately?: boolean;
      publishedAt?: string | null;
    };
    const wantsPublished =
      raw.publishedAt !== undefined
        ? raw.publishedAt !== null && String(raw.publishedAt).trim().length > 0
        : raw.publishImmediately !== false;
    if (wantsPublished) {
      await requirePermission(env, headers, "news.post.publish");
    }
    return createNewsPost(env, data, actor.id);
  });

const NewsAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  status: z.enum(["all", "published", "scheduled", "draft"]).optional(),
  categoryId: z.string().trim().max(120).optional(),
  publishedFrom: z.string().datetime().optional(),
  publishedTo: z.string().datetime().optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listNewsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => NewsAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "news.post.view");
    return listNewsAdminPage(env, data);
  });

export const getNewsPostAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requireAnyPermission(env, getRequestHeaders(), [
      "news.post.view",
      "news.post.change",
      "news.post.publish",
    ]);
    return getNewsPostAdmin(env, data.id);
  });

const NewsCategoryPageSchema = z.object({
  query: z.string().trim().max(200).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listNewsCategoriesAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => NewsCategoryPageSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "news.category.view");
    return listNewsCategoriesAdminPage(env, data);
  });

export const getNewsCategoryAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "news.category.view");
    return getNewsCategoryAdmin(env, data.id);
  });

export const updateNewsPostFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ id: z.string().min(1), data: z.unknown() }).parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    await requirePermission(env, headers, "news.post.change");
    const next = (data.data && typeof data.data === "object" ? data.data : {}) as {
      publishImmediately?: boolean;
      publishedAt?: string | null;
    };
    const current = await getNewsPostPublishedAt(env, data.id);
    if (next.publishedAt !== undefined) {
      const trimmed = next.publishedAt === null ? "" : String(next.publishedAt).trim();
      const parsedNext = trimmed ? new Date(trimmed) : null;
      const nextIso =
        parsedNext && !Number.isNaN(parsedNext.getTime()) ? parsedNext.toISOString() : null;
      const currentIso = current ? current.toISOString() : null;
      if (nextIso !== currentIso) {
        await requirePermission(env, headers, "news.post.publish");
      }
    } else {
      const desiredPublished = next.publishImmediately !== false;
      if (desiredPublished !== (current !== null)) {
        await requirePermission(env, headers, "news.post.publish");
      }
    }
    const result = await updateNewsPost(env, data.id, data.data);
    return result.ok
      ? { ok: true as const, slug: result.slug }
      : { ok: false as const, code: result.code };
  });

export const listNewsCategoriesAdminFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  await requirePermission(env, getRequestHeaders(), "news.category.view");
  return listNewsCategoriesAdmin(env);
});

export const bulkSetNewsPublishedFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        postIds: z.array(z.string().min(1)).min(1).max(50),
        published: z.boolean(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "news.post.publish");
    return bulkSetNewsPublished(env, data.postIds, data.published);
  });

export const deleteStaticPageFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "pages.page.delete");
    const ok = await deleteStaticPage(env, data.id);
    return { ok };
  });

export const deleteNewsPostFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "news.post.delete");
    const ok = await deleteNewsPost(env, data.id);
    return { ok };
  });

const NewsCategoryInputSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9-]+$/i, "Slug may only contain letters, digits, and hyphens."),
  nameSv: z.string().trim().min(1).max(120),
  nameEn: z.string().trim().max(120).optional(),
  nameFi: z.string().trim().max(120).optional(),
});

export const createNewsCategoryFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => NewsCategoryInputSchema.parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "news.category.add");
    return createNewsCategory(env, data);
  });

export const updateNewsCategoryFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    NewsCategoryInputSchema.extend({ id: z.string().min(1) }).parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "news.category.change");
    const { id, ...fields } = data;
    return updateNewsCategory(env, id, fields);
  });

export const deleteNewsCategoryFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "news.category.delete");
    const ok = await deleteNewsCategory(env, data.id);
    return { ok };
  });

const AdBannerAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  active: z.enum(["all", "active", "hidden"]).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listAdBannersAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => AdBannerAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "ads.banner.view");
    return {
      directory: await listAdBannersAdminPage(env, data),
      canManage: hasPermission(actor, "ads.banner.change"),
    };
  });

export const getAdBannerAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "ads.banner.view");
    return getAdBannerAdmin(env, data.id);
  });

const InstagramEmbedAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listInstagramEmbedsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => InstagramEmbedAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    if (!getAssociationConfig(env).features.instagram) {
      return { enabled: false as const };
    }
    await requirePermission(env, getRequestHeaders(), "instagram.embed.view");
    return { enabled: true as const, directory: await listInstagramEmbedsAdminPage(env, data) };
  });

export const getInstagramEmbedAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    if (!getAssociationConfig(env).features.instagram) {
      return { enabled: false as const };
    }
    await requirePermission(env, getRequestHeaders(), "instagram.embed.view");
    return { enabled: true as const, embed: await getInstagramEmbedAdmin(env, data.id) };
  });

export const saveAdBannerFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        id: z.string().min(1).optional(),
        name: z.string().trim().min(1).max(160),
        targetUrl: z
          .string()
          .trim()
          .max(500)
          .refine(
            (val) => {
              if (val === "") return true;
              try {
                const parsed = new URL(val);
                return parsed.protocol === "http:" || parsed.protocol === "https:";
              } catch {
                return false;
              }
            },
            { message: "Target URL must be empty or use http:// or https://." },
          ),
        imageUrl: z
          .string()
          .trim()
          .max(500)
          .refine((val) => isSafeOptionalHttpOrRelativeUrl(val), {
            message: "Image URL must be an http(s) URL or safe relative path.",
          })
          .default(""),
        isActive: z.boolean().default(true),
        sortOrder: z.number().int().min(0).max(10_000).default(0),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "ads.banner.change");
    return saveAdBanner(env, data);
  });

export const deleteAdBannerFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "ads.banner.change");
    const ok = await deleteAdBanner(env, data.id);
    return { ok };
  });

export const saveInstagramEmbedFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        id: z.string().min(1).optional(),
        embedUrl: z
          .string()
          .trim()
          .min(1)
          .max(500)
          .transform((val, ctx) => {
            const normalized = normalizeInstagramEmbedUrl(val);
            if (!normalized) {
              ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: "Embed URL must be a valid http(s) URL or Instagram shortcode.",
              });
              return z.NEVER;
            }
            return normalized;
          }),
        imageUrl: z.string().trim().max(500).default("").refine(isValidInstagramImageUrl, {
          message: "Image URL must be a valid http(s) URL, root-relative path, or storage key.",
        }),
        caption: z.string().trim().max(500).default(""),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    if (!getAssociationConfig(env).features.instagram) {
      throw new Error("Instagram is not enabled for this association.");
    }
    await requirePermission(env, getRequestHeaders(), "instagram.embed.change");
    return saveInstagramEmbed(env, data);
  });

export const deleteInstagramEmbedFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    if (!getAssociationConfig(env).features.instagram) {
      throw new Error("Instagram is not enabled for this association.");
    }
    await requirePermission(env, getRequestHeaders(), "instagram.embed.change");
    const ok = await deleteInstagramEmbed(env, data.id);
    return { ok };
  });
