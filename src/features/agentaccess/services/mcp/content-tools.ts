import { asc, desc, eq, like, or } from "drizzle-orm";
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
import { isValidHttpUrl, paginateRows } from "../shared";
import { denyResult, failResult, type McpToolHandler, okResult } from "./context";

export const contentToolHandlers: Record<string, McpToolHandler> = {
  news_post_list: async ({ db, limit, offset, searchPattern }) => {
    const whereClause = searchPattern
      ? or(
          like(newsPosts.titleSv, searchPattern),
          like(newsPosts.slug, searchPattern),
          like(newsPosts.titleEn, searchPattern),
        )
      : undefined;
    const rows = await db
      .select({
        id: newsPosts.id,
        slug: newsPosts.slug,
        titleSv: newsPosts.titleSv,
        publishedAt: newsPosts.publishedAt,
      })
      .from(newsPosts)
      .where(whereClause)
      .orderBy(desc(newsPosts.publishedAt), asc(newsPosts.id))
      .limit(limit + 1)
      .offset(offset);
    const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
    return okResult({
      count: pageRows.length,
      items: pageRows.map((r) => ({
        id: r.id,
        slug: r.slug,
        title: r.titleSv,
        published_at: r.publishedAt ? r.publishedAt.toISOString() : null,
      })),
      nextCursor,
    });
  },

  news_post_get: async ({ db, args }) => {
    const idArg = typeof args.id === "string" ? args.id.trim() : "";
    const slugArg = typeof args.slug === "string" ? args.slug.trim() : "";
    if (!idArg && !slugArg) return failResult("Missing news post id or slug");
    const rows = await db
      .select({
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
      })
      .from(newsPosts)
      .where(idArg ? eq(newsPosts.id, idArg) : eq(newsPosts.slug, slugArg))
      .limit(1);
    const row = rows[0];
    if (!row) return failResult("News post not found");
    return okResult({
      id: row.id,
      slug: row.slug,
      title_sv: row.titleSv,
      title_en: row.titleEn,
      title_fi: row.titleFi,
      body_sv: row.bodySv,
      body_en: row.bodyEn,
      body_fi: row.bodyFi,
      published_at: row.publishedAt ? row.publishedAt.toISOString() : null,
      created_at: row.createdAt.toISOString(),
      updated_at: row.updatedAt.toISOString(),
    });
  },

  news_post_create: async ({ env, resolved, args }) => {
    const publish = args.publish === true;
    if (publish && !hasPermission(resolved.actor, "news.post.publish")) {
      return denyResult("Missing news.post.publish permission");
    }
    const created = await createNewsPost(
      env,
      {
        slug: typeof args.slug === "string" ? args.slug : "",
        titleSv: typeof args.title_sv === "string" ? args.title_sv : "",
        titleEn: typeof args.title_en === "string" ? args.title_en : "",
        titleFi: typeof args.title_fi === "string" ? args.title_fi : "",
        bodySv: typeof args.body_sv === "string" ? args.body_sv : "",
        bodyEn: typeof args.body_en === "string" ? args.body_en : "",
        bodyFi: typeof args.body_fi === "string" ? args.body_fi : "",
        publishImmediately: publish,
      },
      resolved.userId,
    );
    if (!created.ok) {
      return failResult("Duplicate news slug");
    }
    return okResult({ created: true, id: created.id, slug: created.slug });
  },

  news_post_update: async ({ env, db, resolved, args }) => {
    const postId = typeof args.id === "string" ? args.id.trim() : "";
    if (!postId) return failResult("Missing news post id");
    const existingRows = await db
      .select({ id: newsPosts.id, publishedAt: newsPosts.publishedAt })
      .from(newsPosts)
      .where(eq(newsPosts.id, postId))
      .limit(1);
    const existing = existingRows[0];
    if (!existing) return failResult("News post not found");
    const wasPublished = existing.publishedAt !== null;
    const nextPublished = typeof args.publish === "boolean" ? args.publish : wasPublished;
    if (nextPublished !== wasPublished && !hasPermission(resolved.actor, "news.post.publish")) {
      return denyResult("Missing news.post.publish permission");
    }
    const updated = await updateNewsPost(env, postId, {
      slug: typeof args.slug === "string" ? args.slug : "",
      titleSv: typeof args.title_sv === "string" ? args.title_sv : "",
      titleEn: typeof args.title_en === "string" ? args.title_en : "",
      titleFi: typeof args.title_fi === "string" ? args.title_fi : "",
      bodySv: typeof args.body_sv === "string" ? args.body_sv : "",
      bodyEn: typeof args.body_en === "string" ? args.body_en : "",
      bodyFi: typeof args.body_fi === "string" ? args.body_fi : "",
      publishImmediately: nextPublished,
    });
    if (!updated.ok) {
      return failResult(
        updated.code === "not_found" ? "News post not found" : "Duplicate news slug",
      );
    }
    return okResult({ updated: true, id: updated.id, slug: updated.slug });
  },

  news_post_delete: async ({ env, args }) => {
    const postId = typeof args.id === "string" ? args.id.trim() : "";
    if (!postId) return failResult("Missing news post id");
    const deleted = await deleteNewsPost(env, postId);
    if (!deleted) return failResult("News post not found");
    return okResult({ deleted: true, id: postId });
  },

  staticpages_staticpage_list: async ({ db, limit, offset, searchPattern }) => {
    const whereClause = searchPattern
      ? or(
          like(staticPages.titleSv, searchPattern),
          like(staticPages.slug, searchPattern),
          like(staticPages.titleEn, searchPattern),
        )
      : undefined;
    const rows = await db
      .select({
        id: staticPages.id,
        slug: staticPages.slug,
        titleSv: staticPages.titleSv,
        published: staticPages.published,
        membersOnly: staticPages.membersOnly,
      })
      .from(staticPages)
      .where(whereClause)
      .orderBy(asc(staticPages.slug), asc(staticPages.id))
      .limit(limit + 1)
      .offset(offset);
    const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
    return okResult({
      count: pageRows.length,
      items: pageRows.map((r) => ({
        id: r.id,
        slug: r.slug,
        title: r.titleSv,
        published: r.published,
        members_only: r.membersOnly,
      })),
      nextCursor,
    });
  },

  staticpages_page_get: async ({ db, args }) => {
    const idArg = typeof args.id === "string" ? args.id.trim() : "";
    const slugArg = typeof args.slug === "string" ? args.slug.trim() : "";
    if (!idArg && !slugArg) return failResult("Missing static page id or slug");
    const rows = await db
      .select({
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
      })
      .from(staticPages)
      .where(idArg ? eq(staticPages.id, idArg) : eq(staticPages.slug, slugArg))
      .limit(1);
    const row = rows[0];
    if (!row) return failResult("Static page not found");
    return okResult({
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
    });
  },

  staticpages_navigation_list: async ({ db, limit, offset, searchPattern }) => {
    const whereClause = searchPattern
      ? or(
          like(navigationItems.labelSv, searchPattern),
          like(navigationItems.labelEn, searchPattern),
          like(navigationItems.href, searchPattern),
        )
      : undefined;
    const rows = await db
      .select({
        id: navigationItems.id,
        parentKey: navigationItems.parentKey,
        labelSv: navigationItems.labelSv,
        labelEn: navigationItems.labelEn,
        href: navigationItems.href,
        sortOrder: navigationItems.sortOrder,
        membersOnly: navigationItems.membersOnly,
      })
      .from(navigationItems)
      .where(whereClause)
      .orderBy(asc(navigationItems.sortOrder), asc(navigationItems.id))
      .limit(limit + 1)
      .offset(offset);
    const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
    return okResult({
      count: pageRows.length,
      items: pageRows.map((r) => ({
        id: r.id,
        parent_key: r.parentKey,
        label_sv: r.labelSv,
        label_en: r.labelEn,
        href: r.href,
        sort_order: r.sortOrder,
        members_only: r.membersOnly,
      })),
      nextCursor,
    });
  },

  staticpages_staticpage_create: async ({ env, args }) => {
    const created = await upsertStaticPage(
      env,
      {
        slug: typeof args.slug === "string" ? args.slug : "",
        titleSv: typeof args.title_sv === "string" ? args.title_sv : "",
        titleEn: typeof args.title_en === "string" ? args.title_en : "",
        titleFi: typeof args.title_fi === "string" ? args.title_fi : "",
        bodySv: typeof args.body_sv === "string" ? args.body_sv : "",
        bodyEn: typeof args.body_en === "string" ? args.body_en : "",
        bodyFi: typeof args.body_fi === "string" ? args.body_fi : "",
        membersOnly: args.members_only === true,
        published: args.published !== false,
      },
      { allowOverwriteBySlug: false },
    );
    if (!created.ok) {
      return failResult("Duplicate static page slug");
    }
    return okResult({ created: true, id: created.id, slug: created.slug });
  },

  staticpages_staticpage_update: async ({ env, args }) => {
    const pageId = typeof args.id === "string" ? args.id.trim() : "";
    if (!pageId) return failResult("Missing static page id");
    const updated = await upsertStaticPage(env, {
      id: pageId,
      slug: typeof args.slug === "string" ? args.slug : "",
      titleSv: typeof args.title_sv === "string" ? args.title_sv : "",
      titleEn: typeof args.title_en === "string" ? args.title_en : "",
      titleFi: typeof args.title_fi === "string" ? args.title_fi : "",
      bodySv: typeof args.body_sv === "string" ? args.body_sv : "",
      bodyEn: typeof args.body_en === "string" ? args.body_en : "",
      bodyFi: typeof args.body_fi === "string" ? args.body_fi : "",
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

  staticpages_staticpage_delete: async ({ env, args }) => {
    const pageId = typeof args.id === "string" ? args.id.trim() : "";
    if (!pageId) return failResult("Missing static page id");
    const deleted = await deleteStaticPage(env, pageId);
    if (!deleted) return failResult("Static page not found");
    return okResult({ deleted: true, id: pageId });
  },

  ads_banner_list: async ({ db, limit, offset, searchPattern }) => {
    const whereClause = searchPattern
      ? or(like(adBanners.name, searchPattern), like(adBanners.targetUrl, searchPattern))
      : undefined;
    const rows = await db
      .select({
        id: adBanners.id,
        name: adBanners.name,
        targetUrl: adBanners.targetUrl,
        imageUrl: adBanners.imageUrl,
        isActive: adBanners.isActive,
        sortOrder: adBanners.sortOrder,
      })
      .from(adBanners)
      .where(whereClause)
      .orderBy(asc(adBanners.sortOrder), desc(adBanners.createdAt), asc(adBanners.id))
      .limit(limit + 1)
      .offset(offset);
    const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
    return okResult({
      count: pageRows.length,
      items: pageRows.map((row) => ({
        id: row.id,
        name: row.name,
        target_url: row.targetUrl,
        image_url: row.imageUrl,
        is_active: row.isActive,
        sort_order: row.sortOrder,
      })),
      nextCursor,
    });
  },

  ads_banner_get: async ({ db, args }) => {
    const bannerId = typeof args.id === "string" ? args.id.trim() : "";
    if (!bannerId) return failResult("Missing banner id");
    const rows = await db
      .select({
        id: adBanners.id,
        name: adBanners.name,
        targetUrl: adBanners.targetUrl,
        imageUrl: adBanners.imageUrl,
        isActive: adBanners.isActive,
        sortOrder: adBanners.sortOrder,
        createdAt: adBanners.createdAt,
      })
      .from(adBanners)
      .where(eq(adBanners.id, bannerId))
      .limit(1);
    const row = rows[0];
    if (!row) return failResult("Sponsor banner not found");
    return okResult({
      id: row.id,
      name: row.name,
      target_url: row.targetUrl,
      image_url: row.imageUrl,
      is_active: row.isActive,
      sort_order: row.sortOrder,
      created_at: row.createdAt.toISOString(),
    });
  },

  ads_adurl_create: async ({ env, args }) => {
    const adUrl = typeof args.ad_url === "string" ? args.ad_url.trim() : "";
    const rawTargetUrl =
      typeof args.target_url === "string" && args.target_url.trim()
        ? args.target_url.trim()
        : adUrl;
    if (!isValidHttpUrl(adUrl) || !isValidHttpUrl(rawTargetUrl)) {
      return failResult("Invalid ad_url");
    }
    const rawTitle = typeof args.title === "string" ? args.title.trim() : "";
    const name = (rawTitle || adUrl).slice(0, 160);
    const saved = await saveAdBanner(env, {
      name,
      targetUrl: rawTargetUrl,
      imageUrl: adUrl,
      isActive: true,
      sortOrder: 0,
    });
    if (!saved.ok) {
      return failResult("Could not create sponsor banner");
    }
    return okResult({ created: true, id: saved.id });
  },

  ads_banner_update: async ({ env, db, args }) => {
    const bannerId = typeof args.id === "string" ? args.id.trim() : "";
    if (!bannerId) return failResult("Missing banner id");
    const existingRows = await db
      .select({
        id: adBanners.id,
        name: adBanners.name,
        targetUrl: adBanners.targetUrl,
        imageUrl: adBanners.imageUrl,
        isActive: adBanners.isActive,
        sortOrder: adBanners.sortOrder,
      })
      .from(adBanners)
      .where(eq(adBanners.id, bannerId))
      .limit(1);
    const existing = existingRows[0];
    if (!existing) return failResult("Sponsor banner not found");
    const nextName =
      typeof args.name === "string" && args.name.trim()
        ? args.name.trim().slice(0, 160)
        : existing.name;
    const nextTargetUrl =
      typeof args.target_url === "string" && args.target_url.trim()
        ? args.target_url.trim()
        : existing.targetUrl;
    const nextImageUrl =
      typeof args.image_url === "string" && args.image_url.trim()
        ? args.image_url.trim()
        : existing.imageUrl;
    if (!isValidHttpUrl(nextTargetUrl) || !isValidHttpUrl(nextImageUrl)) {
      return failResult("Invalid banner URL");
    }
    const nextActive = typeof args.is_active === "boolean" ? args.is_active : existing.isActive;
    const nextSortOrder =
      typeof args.sort_order === "number" && Number.isInteger(args.sort_order)
        ? args.sort_order
        : existing.sortOrder;
    const saved = await saveAdBanner(env, {
      id: existing.id,
      name: nextName,
      targetUrl: nextTargetUrl,
      imageUrl: nextImageUrl,
      isActive: nextActive,
      sortOrder: nextSortOrder,
    });
    if (!saved.ok) return failResult("Sponsor banner not found");
    return okResult({ updated: true, id: saved.id });
  },

  ads_banner_delete: async ({ env, args }) => {
    const bannerId = typeof args.id === "string" ? args.id.trim() : "";
    if (!bannerId) return failResult("Missing banner id");
    const deleted = await deleteAdBanner(env, bannerId);
    if (!deleted) return failResult("Sponsor banner not found");
    return okResult({ deleted: true, id: bannerId });
  },

  instagram_embed_list: async ({ db, limit, offset, searchPattern }) => {
    const whereClause = searchPattern
      ? or(
          like(instagramEmbeds.embedUrl, searchPattern),
          like(instagramEmbeds.caption, searchPattern),
        )
      : undefined;
    const rows = await db
      .select({
        id: instagramEmbeds.id,
        embedUrl: instagramEmbeds.embedUrl,
        imageUrl: instagramEmbeds.imageUrl,
        caption: instagramEmbeds.caption,
        publishedAt: instagramEmbeds.publishedAt,
      })
      .from(instagramEmbeds)
      .where(whereClause)
      .orderBy(desc(instagramEmbeds.publishedAt), asc(instagramEmbeds.id))
      .limit(limit + 1)
      .offset(offset);
    const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
    return okResult({
      count: pageRows.length,
      items: pageRows.map((row) => ({
        id: row.id,
        embed_url: row.embedUrl,
        image_url: row.imageUrl,
        caption: row.caption,
        published_at: row.publishedAt.toISOString(),
      })),
      nextCursor,
    });
  },

  instagram_embed_get: async ({ db, args }) => {
    const embedId = typeof args.id === "string" ? args.id.trim() : "";
    if (!embedId) return failResult("Missing Instagram embed id");
    const rows = await db
      .select({
        id: instagramEmbeds.id,
        embedUrl: instagramEmbeds.embedUrl,
        imageUrl: instagramEmbeds.imageUrl,
        caption: instagramEmbeds.caption,
        publishedAt: instagramEmbeds.publishedAt,
      })
      .from(instagramEmbeds)
      .where(eq(instagramEmbeds.id, embedId))
      .limit(1);
    const row = rows[0];
    if (!row) return failResult("Instagram embed not found");
    return okResult({
      id: row.id,
      embed_url: row.embedUrl,
      image_url: row.imageUrl,
      caption: row.caption,
      published_at: row.publishedAt.toISOString(),
    });
  },

  instagram_embed_create: async ({ env, args }) => {
    const rawEmbedUrl = typeof args.embed_url === "string" ? args.embed_url : "";
    const normalizedEmbedUrl = normalizeInstagramEmbedUrl(rawEmbedUrl);
    if (!normalizedEmbedUrl) return failResult("Invalid Instagram embed_url");
    const imageUrl = typeof args.image_url === "string" ? args.image_url.trim() : "";
    if (!isValidInstagramImageUrl(imageUrl)) {
      return failResult("Invalid Instagram image_url");
    }
    const caption = typeof args.caption === "string" ? args.caption : "";
    const saved = await saveInstagramEmbed(env, {
      embedUrl: normalizedEmbedUrl,
      imageUrl,
      caption,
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

  instagram_embed_delete: async ({ env, args }) => {
    const embedId = typeof args.id === "string" ? args.id.trim() : "";
    if (!embedId) return failResult("Missing Instagram embed id");
    const deleted = await deleteInstagramEmbed(env, embedId);
    if (!deleted) return failResult("Instagram embed not found");
    return okResult({ deleted: true, id: embedId });
  },
};
