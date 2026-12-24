import { asc, desc, eq } from "drizzle-orm";
import {
  adBanners,
  instagramEmbeds,
  navigationItems,
  newsPosts,
  staticPages,
} from "@/features/pages/schema";
import {
  createNewsPost,
  deleteAdBanner,
  deleteInstagramEmbed,
  deleteNewsPost,
  deleteStaticPage,
  saveAdBanner,
  saveInstagramEmbed,
  updateNewsPost,
  upsertStaticPage,
} from "@/features/pages/service";
import { isValidInstagramImageUrl, normalizeInstagramEmbedUrl } from "@/features/pages/validation";
import { hasPermission } from "@/platform/permissions";
import { isValidHttpUrl } from "../shared";
import {
  createDeleteByIdHandler,
  createTableGetHandler,
  createTableListHandler,
  denyResult,
  failResult,
  type McpToolHandler,
  okResult,
  optBoolArg,
  optIntArg,
  rawStrArg,
  strArg,
  toIsoOrNull,
} from "./context";

function extractLocalizedContent(args: Record<string, unknown>) {
  return {
    slug: rawStrArg(args, "slug"),
    titleSv: rawStrArg(args, "title_sv"),
    titleEn: rawStrArg(args, "title_en"),
    titleFi: rawStrArg(args, "title_fi"),
    bodySv: rawStrArg(args, "body_sv"),
    bodyEn: rawStrArg(args, "body_en"),
    bodyFi: rawStrArg(args, "body_fi"),
  };
}

const AD_BANNER_SELECT = {
  id: adBanners.id,
  name: adBanners.name,
  targetUrl: adBanners.targetUrl,
  imageUrl: adBanners.imageUrl,
  isActive: adBanners.isActive,
  sortOrder: adBanners.sortOrder,
};

const INSTAGRAM_SELECT = {
  id: instagramEmbeds.id,
  embedUrl: instagramEmbeds.embedUrl,
  imageUrl: instagramEmbeds.imageUrl,
  caption: instagramEmbeds.caption,
  publishedAt: instagramEmbeds.publishedAt,
};

function serializeBanner(row: {
  id: string;
  name: string;
  targetUrl: string;
  imageUrl: string;
  isActive: boolean;
  sortOrder: number;
}) {
  return {
    id: row.id,
    name: row.name,
    target_url: row.targetUrl,
    image_url: row.imageUrl,
    is_active: row.isActive,
    sort_order: row.sortOrder,
  };
}

function serializeInstagram(row: {
  id: string;
  embedUrl: string;
  imageUrl: string;
  caption: string;
  publishedAt: Date;
}) {
  return {
    id: row.id,
    embed_url: row.embedUrl,
    image_url: row.imageUrl,
    caption: row.caption,
    published_at: row.publishedAt.toISOString(),
  };
}

export const contentToolHandlers: Record<string, McpToolHandler> = {
  news_post_list: createTableListHandler({
    table: newsPosts,
    select: {
      id: newsPosts.id,
      slug: newsPosts.slug,
      titleSv: newsPosts.titleSv,
      publishedAt: newsPosts.publishedAt,
    },
    searchCols: [newsPosts.titleSv, newsPosts.slug, newsPosts.titleEn],
    orderBy: [desc(newsPosts.publishedAt), asc(newsPosts.id)],
    mapRow: (r) => ({
      id: r.id,
      slug: r.slug,
      title: r.titleSv,
      published_at: toIsoOrNull(r.publishedAt),
    }),
  }),

  news_post_get: createTableGetHandler({
    table: newsPosts,
    select: {
      id: newsPosts.id,
      slug: newsPosts.slug,
      titleSv: newsPosts.titleSv,
      titleEn: newsPosts.titleEn,
      titleFi: newsPosts.titleFi,
      bodySv: newsPosts.bodySv,
      bodyEn: newsPosts.bodyEn,
      bodyFi: newsPosts.bodyFi,
      publishedAt: newsPosts.publishedAt,
      createdAt: newsPosts.createdAt,
      updatedAt: newsPosts.updatedAt,
    },
    idCol: newsPosts.id,
    secondary: { col: newsPosts.slug },
    missingMessage: "Missing news post id or slug",
    notFoundMessage: "News post not found",
    serialize: (row) => ({
      id: row.id,
      slug: row.slug,
      title_sv: row.titleSv,
      title_en: row.titleEn,
      title_fi: row.titleFi,
      body_sv: row.bodySv,
      body_en: row.bodyEn,
      body_fi: row.bodyFi,
      published_at: toIsoOrNull(row.publishedAt),
      created_at: row.createdAt.toISOString(),
      updated_at: row.updatedAt.toISOString(),
    }),
  }),

  news_post_create: async ({ env, resolved, args }) => {
    const publish = args.publish === true;
    if (publish && !hasPermission(resolved.actor, "news.post.publish")) {
      return denyResult("Missing news.post.publish permission");
    }
    const created = await createNewsPost(
      env,
      { ...extractLocalizedContent(args), publishImmediately: publish },
      resolved.userId,
    );
    if (!created.ok) return failResult("Duplicate news slug");
    return okResult({ created: true, id: created.id, slug: created.slug });
  },

  news_post_update: async ({ env, db, resolved, args }) => {
    const postId = strArg(args, "id");
    if (!postId) return failResult("Missing news post id");
    const [existing] = await db
      .select({ id: newsPosts.id, publishedAt: newsPosts.publishedAt })
      .from(newsPosts)
      .where(eq(newsPosts.id, postId))
      .limit(1);
    if (!existing) return failResult("News post not found");
    const wasPublished = existing.publishedAt !== null;
    const nextPublished = optBoolArg(args, "publish") ?? wasPublished;
    if (nextPublished !== wasPublished && !hasPermission(resolved.actor, "news.post.publish")) {
      return denyResult("Missing news.post.publish permission");
    }
    const updated = await updateNewsPost(env, postId, {
      ...extractLocalizedContent(args),
      publishImmediately: nextPublished,
    });
    if (!updated.ok) {
      return failResult(
        updated.code === "not_found" ? "News post not found" : "Duplicate news slug",
      );
    }
    return okResult({ updated: true, id: updated.id, slug: updated.slug });
  },

  news_post_delete: createDeleteByIdHandler(
    deleteNewsPost,
    "Missing news post id",
    "News post not found",
  ),

  staticpages_staticpage_list: createTableListHandler({
    table: staticPages,
    select: {
      id: staticPages.id,
      slug: staticPages.slug,
      titleSv: staticPages.titleSv,
      published: staticPages.published,
      membersOnly: staticPages.membersOnly,
    },
    searchCols: [staticPages.titleSv, staticPages.slug, staticPages.titleEn],
    orderBy: [asc(staticPages.slug), asc(staticPages.id)],
    mapRow: (r) => ({
      id: r.id,
      slug: r.slug,
      title: r.titleSv,
      published: r.published,
      members_only: r.membersOnly,
    }),
  }),

  staticpages_page_get: createTableGetHandler({
    table: staticPages,
    select: {
      id: staticPages.id,
      slug: staticPages.slug,
      titleSv: staticPages.titleSv,
      titleEn: staticPages.titleEn,
      titleFi: staticPages.titleFi,
      bodySv: staticPages.bodySv,
      bodyEn: staticPages.bodyEn,
      bodyFi: staticPages.bodyFi,
      published: staticPages.published,
      membersOnly: staticPages.membersOnly,
      updatedAt: staticPages.updatedAt,
    },
    idCol: staticPages.id,
    secondary: { col: staticPages.slug },
    missingMessage: "Missing static page id or slug",
    notFoundMessage: "Static page not found",
    serialize: (row) => ({
      id: row.id,
      slug: row.slug,
      title_sv: row.titleSv,
      title_en: row.titleEn,
      title_fi: row.titleFi,
      body_sv: row.bodySv,
      body_en: row.bodyEn,
      body_fi: row.bodyFi,
      published: row.published,
      members_only: row.membersOnly,
      updated_at: row.updatedAt.toISOString(),
    }),
  }),

  staticpages_navigation_list: createTableListHandler({
    table: navigationItems,
    select: {
      id: navigationItems.id,
      parentKey: navigationItems.parentKey,
      labelSv: navigationItems.labelSv,
      labelEn: navigationItems.labelEn,
      href: navigationItems.href,
      sortOrder: navigationItems.sortOrder,
      membersOnly: navigationItems.membersOnly,
    },
    searchCols: [navigationItems.labelSv, navigationItems.labelEn, navigationItems.href],
    orderBy: [asc(navigationItems.sortOrder), asc(navigationItems.id)],
    mapRow: (r) => ({
      id: r.id,
      parent_key: r.parentKey,
      label_sv: r.labelSv,
      label_en: r.labelEn,
      href: r.href,
      sort_order: r.sortOrder,
      members_only: r.membersOnly,
    }),
  }),

  staticpages_staticpage_create: async ({ env, args }) => {
    const created = await upsertStaticPage(
      env,
      {
        ...extractLocalizedContent(args),
        membersOnly: args.members_only === true,
        published: args.published !== false,
      },
      { allowOverwriteBySlug: false },
    );
    if (!created.ok) return failResult("Duplicate static page slug");
    return okResult({ created: true, id: created.id, slug: created.slug });
  },

  staticpages_staticpage_update: async ({ env, args }) => {
    const pageId = strArg(args, "id");
    if (!pageId) return failResult("Missing static page id");
    const updated = await upsertStaticPage(env, {
      id: pageId,
      ...extractLocalizedContent(args),
      membersOnly: args.members_only === true,
      published: args.published !== false,
    });
    if (!updated.ok) {
      return failResult(
        updated.code === "not_found" ? "Static page not found" : "Duplicate static page slug",
      );
    }
    return okResult({ updated: true, id: updated.id, slug: updated.slug });
  },

  staticpages_staticpage_delete: createDeleteByIdHandler(
    deleteStaticPage,
    "Missing static page id",
    "Static page not found",
  ),

  ads_banner_list: createTableListHandler({
    table: adBanners,
    select: AD_BANNER_SELECT,
    searchCols: [adBanners.name, adBanners.targetUrl],
    orderBy: [asc(adBanners.sortOrder), desc(adBanners.createdAt), asc(adBanners.id)],
    mapRow: serializeBanner,
  }),

  ads_banner_get: createTableGetHandler({
    table: adBanners,
    select: { ...AD_BANNER_SELECT, createdAt: adBanners.createdAt },
    idCol: adBanners.id,
    missingMessage: "Missing banner id",
    notFoundMessage: "Sponsor banner not found",
    serialize: (row) => ({ ...serializeBanner(row), created_at: row.createdAt.toISOString() }),
  }),

  ads_adurl_create: async ({ env, args }) => {
    const adUrl = strArg(args, "ad_url");
    const targetUrl = strArg(args, "target_url") || adUrl;
    if (!isValidHttpUrl(adUrl) || !isValidHttpUrl(targetUrl)) return failResult("Invalid ad_url");
    const saved = await saveAdBanner(env, {
      name: (strArg(args, "title") || adUrl).slice(0, 160),
      targetUrl,
      imageUrl: adUrl,
      isActive: true,
      sortOrder: 0,
    });
    if (!saved.ok) return failResult("Could not create sponsor banner");
    return okResult({ created: true, id: saved.id });
  },

  ads_banner_update: async ({ env, db, args }) => {
    const bannerId = strArg(args, "id");
    if (!bannerId) return failResult("Missing banner id");
    const [existing] = await db
      .select(AD_BANNER_SELECT)
      .from(adBanners)
      .where(eq(adBanners.id, bannerId))
      .limit(1);
    if (!existing) return failResult("Sponsor banner not found");
    const nextTargetUrl = strArg(args, "target_url") || existing.targetUrl;
    const nextImageUrl = strArg(args, "image_url") || existing.imageUrl;
    if (!isValidHttpUrl(nextTargetUrl) || !isValidHttpUrl(nextImageUrl)) {
      return failResult("Invalid banner URL");
    }
    const saved = await saveAdBanner(env, {
      id: existing.id,
      name: (strArg(args, "name") || existing.name).slice(0, 160),
      targetUrl: nextTargetUrl,
      imageUrl: nextImageUrl,
      isActive: optBoolArg(args, "is_active") ?? existing.isActive,
      sortOrder: optIntArg(args, "sort_order") ?? existing.sortOrder,
    });
    if (!saved.ok) return failResult("Sponsor banner not found");
    return okResult({ updated: true, id: saved.id });
  },

  ads_banner_delete: createDeleteByIdHandler(
    deleteAdBanner,
    "Missing banner id",
    "Sponsor banner not found",
  ),

  instagram_embed_list: createTableListHandler({
    table: instagramEmbeds,
    select: INSTAGRAM_SELECT,
    searchCols: [instagramEmbeds.embedUrl, instagramEmbeds.caption],
    orderBy: [desc(instagramEmbeds.publishedAt), asc(instagramEmbeds.id)],
    mapRow: serializeInstagram,
  }),

  instagram_embed_get: createTableGetHandler({
    table: instagramEmbeds,
    select: INSTAGRAM_SELECT,
    idCol: instagramEmbeds.id,
    missingMessage: "Missing Instagram embed id",
    notFoundMessage: "Instagram embed not found",
    serialize: serializeInstagram,
  }),

  instagram_embed_create: async ({ env, args }) => {
    const normalizedEmbedUrl = normalizeInstagramEmbedUrl(rawStrArg(args, "embed_url"));
    if (!normalizedEmbedUrl) return failResult("Invalid Instagram embed_url");
    const imageUrl = strArg(args, "image_url");
    if (!isValidInstagramImageUrl(imageUrl)) return failResult("Invalid Instagram image_url");
    const saved = await saveInstagramEmbed(env, {
      embedUrl: normalizedEmbedUrl,
      imageUrl,
      caption: rawStrArg(args, "caption"),
    });
    if (!saved.ok) {
      return failResult(
        saved.code === "duplicate_url"
          ? "Duplicate Instagram embed URL"
          : "Could not create Instagram embed",
      );
    }
    return okResult({ created: true, id: saved.id, embed_url: normalizedEmbedUrl });
  },

  instagram_embed_delete: createDeleteByIdHandler(
    deleteInstagramEmbed,
    "Missing Instagram embed id",
    "Instagram embed not found",
  ),
};
