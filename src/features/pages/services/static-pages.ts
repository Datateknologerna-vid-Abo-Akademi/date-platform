import { and, asc, count, eq, sql } from "drizzle-orm";
import { PUBLIC_CACHE_TAGS, purgePublicCache } from "@/platform/cache";
import { getD1CacheText, setD1CacheText } from "@/platform/cache/d1-cache";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { assertFeatureEnabled } from "@/platform/features";
import { renderMarkdownToHtml } from "@/platform/security/render-markdown";
import { extractStaticPageSlugFromHref } from "../navigation-tree";
import { navigationItems, staticPages } from "../schema";
import {
  resolveStaticPageBackgroundImageUrlFromConfig,
  StaticPageInputSchema,
} from "../validation";
import { deletePublicMediaBestEffort } from "./shared";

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

export const EQUALITY_PLAN_RAW_URL =
  "https://raw.githubusercontent.com/Datateknologerna-vid-Abo-Akademi/styrdocs/refs/heads/main/j%C3%A4mlikhetsplan.md";
export const EQUALITY_PLAN_GITHUB_URL =
  "https://github.com/Datateknologerna-vid-Abo-Akademi/styrdocs/blob/main/j%C3%A4mlikhetsplan.md";
const EQUALITY_PLAN_CACHE_KEY = "policy:equality-plan:v1";
const EQUALITY_PLAN_CACHE_TTL_SECONDS = 900;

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
    const cached = await getD1CacheText(env, EQUALITY_PLAN_CACHE_KEY).catch(() => null);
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
    await setD1CacheText(
      env,
      EQUALITY_PLAN_CACHE_KEY,
      markdown,
      EQUALITY_PLAN_CACHE_TTL_SECONDS,
    ).catch(() => undefined);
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
