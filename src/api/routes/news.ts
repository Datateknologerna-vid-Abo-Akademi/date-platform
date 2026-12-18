import { and, desc, eq, isNotNull, isNull, lte } from "drizzle-orm";
import { Hono } from "hono";
import { newsCategories, newsPosts } from "@/features/pages/schema";
import { buildNewsAtomFeedXml } from "@/features/pages/validation";
import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";

const PUBLIC_NEWS_POST_COLUMNS = {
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
  updatedAt: newsPosts.updatedAt,
};

export const newsApiRoutes = new Hono<{ Bindings: PlatformEnv }>()
  .use("*", async (c, next) => {
    if (!getAssociationConfig(c.env).features.news) {
      return c.json({ error: "Not found" }, 404);
    }
    await next();
  })
  .get("/", async (c) => {
    const category = c.req.query("category")?.trim();
    const db = createDb(c.env.DB);
    const now = new Date();
    const publishedCondition = and(
      isNotNull(newsPosts.publishedAt),
      lte(newsPosts.publishedAt, now),
    );
    const items = category
      ? await db
          .select(PUBLIC_NEWS_POST_COLUMNS)
          .from(newsPosts)
          .innerJoin(newsCategories, eq(newsPosts.categoryId, newsCategories.id))
          .where(and(publishedCondition, eq(newsCategories.slug, category)))
          .orderBy(desc(newsPosts.publishedAt), desc(newsPosts.id))
          .limit(20)
      : await db
          .select(PUBLIC_NEWS_POST_COLUMNS)
          .from(newsPosts)
          .where(and(publishedCondition, isNull(newsPosts.categoryId)))
          .orderBy(desc(newsPosts.publishedAt), desc(newsPosts.id))
          .limit(20);
    return c.json({ posts: items });
  })
  .get("/feed.xml", async (c) => {
    const association = getAssociationConfig(c.env);
    const db = createDb(c.env.DB);
    const now = new Date();
    const items = await db
      .select({
        id: newsPosts.id,
        slug: newsPosts.slug,
        titleSv: newsPosts.titleSv,
        bodySv: newsPosts.bodySv,
        publishedAt: newsPosts.publishedAt,
        updatedAt: newsPosts.updatedAt,
      })
      .from(newsPosts)
      .where(and(isNotNull(newsPosts.publishedAt), lte(newsPosts.publishedAt, now)))
      .orderBy(desc(newsPosts.publishedAt), desc(newsPosts.id))
      .limit(25);
    const xml = buildNewsAtomFeedXml({
      siteUrl: association.siteUrl,
      associationName: association.name,
      posts: items
        .filter((post): post is typeof post & { publishedAt: Date } => post.publishedAt !== null)
        .map((post) => ({
          id: post.id,
          slug: post.slug,
          title: post.titleSv,
          summary: post.bodySv,
          publishedAt: post.publishedAt,
          updatedAt: post.updatedAt,
        })),
    });
    c.header("Content-Type", "application/atom+xml; charset=utf-8");
    return c.body(xml);
  });
