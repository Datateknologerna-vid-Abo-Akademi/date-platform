import { and, desc, eq, isNotNull, isNull, lte } from "drizzle-orm";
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

function newsDisabledResponse(env: PlatformEnv): Response | null {
  if (!getAssociationConfig(env).features.news) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }
  return null;
}

export async function handleNewsListRequest(request: Request, env: PlatformEnv): Promise<Response> {
  const disabled = newsDisabledResponse(env);
  if (disabled) return disabled;

  const category = new URL(request.url).searchParams.get("category")?.trim();
  const db = createDb(env.DB);
  const now = new Date();
  const publishedCondition = and(isNotNull(newsPosts.publishedAt), lte(newsPosts.publishedAt, now));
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
  return Response.json({ posts: items });
}

export async function handleNewsAtomFeedRequest(
  _request: Request,
  env: PlatformEnv,
): Promise<Response> {
  const disabled = newsDisabledResponse(env);
  if (disabled) return disabled;

  const association = getAssociationConfig(env);
  const db = createDb(env.DB);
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
  return new Response(xml, {
    status: 200,
    headers: { "Content-Type": "application/atom+xml; charset=utf-8" },
  });
}
