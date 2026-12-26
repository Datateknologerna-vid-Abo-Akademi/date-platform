import type { AssociationConfig } from "@associations/schema";
import { and, desc, eq, isNotNull, lte } from "drizzle-orm";
import {
  PAST_EVENTS_INDEXABLE_COUNT,
  shouldExcludeEventFromIndexing,
} from "@/features/events/display";
import { events } from "@/features/events/schema";
import { galleryAlbums } from "@/features/gallery/schema";
import { newsPosts, staticPages } from "@/features/pages/schema";
import { pollQuestions } from "@/features/polls/schema";
import { publicationCollections } from "@/features/publications/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { resolveRootRedirectPath } from "@/platform/features";

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function normalizeOrigin(origin: string): string {
  return origin.replace(/\/+$/, "");
}

function formatLastMod(value: Date | number | null | undefined): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

/**
 * Builds per-association `robots.txt` blocking private, admin, auth, and
 * internal server-function paths while advertising the dynamic sitemap.
 */
export function buildRobotsTxt(origin: string): string {
  const base = normalizeOrigin(origin);
  return [
    "User-agent: *",
    "Allow: /",
    "Disallow: /admin/",
    "Disallow: /api/",
    "Disallow: /_serverFn/",
    "Disallow: /members/profile",
    "Disallow: /members/security",
    "Disallow: /members/cert",
    "Disallow: /members/verify-email",
    "Disallow: /members/agent-access",
    "Disallow: /oauth/",
    "Disallow: /reset-password",
    "Disallow: /forgot-password",
    "Disallow: /expenses/",
    "",
    `Sitemap: ${base}/sitemap.xml`,
    "",
  ].join("\n");
}

export interface SitemapEntry {
  path: string;
  lastmod?: string | null;
}

export function renderSitemapXml(origin: string, entries: readonly SitemapEntry[]): string {
  const base = normalizeOrigin(origin);
  const seen = new Set<string>();
  const urls: string[] = [];

  for (const entry of entries) {
    const cleanPath = entry.path.startsWith("/") ? entry.path : `/${entry.path}`;
    if (seen.has(cleanPath)) continue;
    seen.add(cleanPath);
    const loc = escapeXml(`${base}${cleanPath}`);
    const lastmodTag = entry.lastmod ? `<lastmod>${escapeXml(entry.lastmod)}</lastmod>` : "";
    urls.push(`  <url><loc>${loc}</loc>${lastmodTag}</url>`);
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    "</urlset>",
    "",
  ].join("\n");
}

/**
 * Queries bounded, public-only published records from D1 to assemble the
 * per-association XML sitemap. Members-only, draft, and disabled-feature
 * content is excluded so private URLs are never advertised to crawlers.
 */
export async function buildAssociationSitemapXml(
  env: PlatformEnv,
  association: AssociationConfig,
  origin: string,
): Promise<string> {
  const db = createDb(env.DB);
  const now = new Date();
  const { features } = association;

  const entries: SitemapEntry[] = resolveRootRedirectPath(association) ? [] : [{ path: "/" }];
  if (features.news) entries.push({ path: "/news" });
  if (features.events) entries.push({ path: "/events" });
  if (features.gallery) entries.push({ path: "/gallery" });
  if (features.polls) entries.push({ path: "/polls" });
  if (features.publications) entries.push({ path: "/publications" });
  if (features.booking) entries.push({ path: "/booking" });
  if (features.archive) entries.push({ path: "/archive" });
  if (features.ctf) entries.push({ path: "/ctf" });
  if (features.functionaries) entries.push({ path: "/members/functionaries" });
  if (features.feedback) entries.push({ path: "/forms" });
  if (features.harassment) entries.push({ path: "/social/harassment" });
  if (features.klotterplanket) entries.push({ path: "/klotterplanket" });
  if (features.lucia) entries.push({ path: "/lucia" });
  if (association.equalityPlan) entries.push({ path: "/equality-plan" });

  const pageQuery = features.pages
    ? db
        .select({ slug: staticPages.slug, updatedAt: staticPages.updatedAt })
        .from(staticPages)
        .where(and(eq(staticPages.published, true), eq(staticPages.membersOnly, false)))
        .limit(250)
    : null;
  const newsQuery = features.news
    ? db
        .select({ slug: newsPosts.slug, updatedAt: newsPosts.updatedAt })
        .from(newsPosts)
        .where(and(isNotNull(newsPosts.publishedAt), lte(newsPosts.publishedAt, now)))
        .orderBy(desc(newsPosts.publishedAt))
        .limit(250)
    : null;
  const eventQuery = features.events
    ? db
        .select({
          id: events.id,
          slug: events.slug,
          updatedAt: events.updatedAt,
          eventDateEnd: events.eventDateEnd,
          signUpMembersOnly: events.signUpMembersOnly,
          passcode: events.passcode,
        })
        .from(events)
        .where(and(isNotNull(events.publishedAt), lte(events.publishedAt, now)))
        .orderBy(desc(events.eventDateEnd), desc(events.id))
        .limit(250)
    : null;
  const albumQuery = features.gallery
    ? db
        .select({ slug: galleryAlbums.slug, createdAt: galleryAlbums.createdAt })
        .from(galleryAlbums)
        .where(
          and(
            isNotNull(galleryAlbums.publishedAt),
            lte(galleryAlbums.publishedAt, now),
            eq(galleryAlbums.membersOnly, false),
          ),
        )
        .orderBy(desc(galleryAlbums.createdAt))
        .limit(200)
    : null;
  const pubQuery = features.publications
    ? db
        .select({
          slug: publicationCollections.slug,
          createdAt: publicationCollections.createdAt,
        })
        .from(publicationCollections)
        .where(
          and(
            eq(publicationCollections.isActive, true),
            eq(publicationCollections.accessMode, "public"),
          ),
        )
        .limit(100)
    : null;
  const pollQuery = features.polls
    ? db
        .select({ id: pollQuestions.id, createdAt: pollQuestions.createdAt })
        .from(pollQuestions)
        .where(
          and(
            isNotNull(pollQuestions.publishedAt),
            lte(pollQuestions.publishedAt, now),
            eq(pollQuestions.restriction, "anyone"),
          ),
        )
        .orderBy(desc(pollQuestions.createdAt))
        .limit(100)
    : null;

  let pageRows: Array<{ slug: string; updatedAt: Date }> = [];
  let newsRows: Array<{ slug: string; updatedAt: Date }> = [];
  let eventRows: Array<{
    id: string;
    slug: string;
    updatedAt: Date;
    eventDateEnd: Date;
    signUpMembersOnly: boolean;
    passcode: string | null;
  }> = [];
  let albumRows: Array<{ slug: string; createdAt: Date }> = [];
  let pubRows: Array<{ slug: string; createdAt: Date }> = [];
  let pollRows: Array<{ id: string; createdAt: Date }> = [];

  const batchQueries = [pageQuery, newsQuery, eventQuery, albumQuery, pubQuery, pollQuery].filter(
    (query): query is NonNullable<typeof query> => query !== null,
  );

  const [firstQuery, ...restQueries] = batchQueries;
  if (firstQuery) {
    const assignResults = (results: unknown[]) => {
      let idx = 0;
      if (pageQuery) pageRows = (results[idx++] as typeof pageRows) ?? [];
      if (newsQuery) newsRows = (results[idx++] as typeof newsRows) ?? [];
      if (eventQuery) eventRows = (results[idx++] as typeof eventRows) ?? [];
      if (albumQuery) albumRows = (results[idx++] as typeof albumRows) ?? [];
      if (pubQuery) pubRows = (results[idx++] as typeof pubRows) ?? [];
      if (pollQuery) pollRows = (results[idx++] as typeof pollRows) ?? [];
    };
    try {
      const results = await db.batch([firstQuery, ...restQueries]);
      assignResults(results);
    } catch {
      // Fall back to independent queries so a single failing or unmigrated
      // feature table only omits its own entries rather than emptying the sitemap.
      const fallbackResults = await Promise.all(
        batchQueries.map((query) => Promise.resolve(query).catch(() => [])),
      );
      assignResults(fallbackResults);
    }
  }

  for (const row of pageRows) {
    entries.push({
      path: `/pages/${encodeURIComponent(row.slug)}`,
      lastmod: formatLastMod(row.updatedAt),
    });
  }
  for (const row of newsRows) {
    entries.push({
      path: `/news/${encodeURIComponent(row.slug)}`,
      lastmod: formatLastMod(row.updatedAt),
    });
  }
  const nowMs = now.getTime();
  const recentPastEventIds = new Set(
    eventRows
      .filter((row) => row.eventDateEnd.getTime() <= nowMs)
      .slice(0, PAST_EVENTS_INDEXABLE_COUNT)
      .map((row) => row.id),
  );
  for (const row of eventRows) {
    if (row.signUpMembersOnly || (row.passcode && row.passcode.length > 0)) continue;
    if (
      shouldExcludeEventFromIndexing(row.eventDateEnd, {
        inPastEventList: recentPastEventIds.has(row.id),
        now,
      })
    ) {
      continue;
    }
    entries.push({
      path: `/events/${encodeURIComponent(row.slug)}`,
      lastmod: formatLastMod(row.updatedAt),
    });
  }
  for (const row of albumRows) {
    entries.push({
      path: `/gallery/${encodeURIComponent(row.slug)}`,
      lastmod: formatLastMod(row.createdAt),
    });
  }
  for (const row of pubRows) {
    entries.push({
      path: `/publications/${encodeURIComponent(row.slug)}`,
      lastmod: formatLastMod(row.createdAt),
    });
  }
  for (const row of pollRows) {
    entries.push({
      path: `/polls/${encodeURIComponent(row.id)}`,
      lastmod: formatLastMod(row.createdAt),
    });
  }

  return renderSitemapXml(origin, entries);
}
