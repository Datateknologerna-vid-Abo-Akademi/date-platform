import type { PlatformEnv } from "@/platform/env";
import { getCookieNames } from "@/platform/security/cookies";

export interface CacheOptions {
  /** Cache TTL in seconds. */
  ttlSeconds: number;
  /** Optional stale-while-revalidate window in seconds for edge cache headers. */
  staleWhileRevalidateSeconds?: number;
}

/**
 * Edge TTL directive for Workers Caching. It is consumed by Cloudflare before the
 * response reaches the client, so browsers are not told to hold stale HTML.
 */
export function buildEdgeCacheControl(options: CacheOptions): string {
  const parts = ["public", `max-age=${options.ttlSeconds}`];
  if (options.staleWhileRevalidateSeconds) {
    parts.push(`stale-while-revalidate=${options.staleWhileRevalidateSeconds}`);
  }
  return parts.join(", ");
}

/**
 * Browser responses stay revalidatable so an admin purge is visible on the next
 * navigation instead of waiting for a browser cache entry to expire.
 */
export const PUBLIC_BROWSER_CACHE_CONTROL = "public, max-age=0";

export const PUBLIC_CACHE_TAGS = {
  ads: "ads",
  bookingRooms: "booking-rooms",
  events: "events",
  functionaries: "functionaries",
  gallery: "gallery",
  instagram: "instagram",
  navigation: "navigation",
  news: "news",
  newsCategories: "news-categories",
  pages: "pages",
  polls: "polls",
  publications: "publications",
} as const;

export type PublicCacheTag = (typeof PUBLIC_CACHE_TAGS)[keyof typeof PUBLIC_CACHE_TAGS];

function sanitizeTagSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, "_");
}

function decodePathSlug(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function eventCacheTag(slug: string): string {
  return `event:${sanitizeTagSegment(slug)}`;
}

export function newsCacheTag(slug: string): string {
  return `news:${sanitizeTagSegment(slug)}`;
}

const PUBLIC_FEED_CACHE_PATHS = new Set([
  "/api/v1/events",
  "/api/v1/events/feed.ics",
  "/api/v1/news",
  "/api/v1/news/feed.xml",
]);

const CACHE_SAFE_COOKIE_NAMES = new Set(["PARAGLIDE_LOCALE", "ADMIN_LOCALE", "ADMIN_THEME"]);

function normalizePathname(pathname: string): string {
  const normalized = pathname.replace(/\/+$/, "");
  return normalized === "" ? "/" : normalized;
}

/**
 * Returns the edge cache policy for an anonymous public document path, or null when
 * the path is personalized, mutating, or outside the public cache allowlist.
 */
export function resolvePublicDocumentCachePolicy(pathname: string): CacheOptions | null {
  const path = normalizePathname(pathname);

  if (path === "/" || path === "/events" || /^\/events\/[^/]+$/.test(path)) {
    return { ttlSeconds: 30, staleWhileRevalidateSeconds: 120 };
  }
  if (path === "/news" || path.startsWith("/news/")) {
    return { ttlSeconds: 60, staleWhileRevalidateSeconds: 300 };
  }
  if (path === "/gallery" || /^\/gallery\/[^/]+$/.test(path)) {
    if (path === "/gallery/upload") return null;
    return { ttlSeconds: 60, staleWhileRevalidateSeconds: 300 };
  }
  if (path === "/polls" || /^\/polls\/[^/]+$/.test(path)) {
    return { ttlSeconds: 30, staleWhileRevalidateSeconds: 120 };
  }
  if (path === "/publications" || /^\/publications\/[^/]+$/.test(path)) {
    return { ttlSeconds: 60, staleWhileRevalidateSeconds: 300 };
  }
  if (/^\/pages\/[^/]+$/.test(path) || path === "/members/functionaries") {
    return { ttlSeconds: 60, staleWhileRevalidateSeconds: 300 };
  }
  return null;
}

/**
 * Public API feed routes whose response depends only on the URL, never on session,
 * passcode grants, or request cookies.
 */
export function resolvePublicFeedCachePolicy(pathname: string): CacheOptions | null {
  const path = normalizePathname(pathname);
  if (!PUBLIC_FEED_CACHE_PATHS.has(path) && !/^\/api\/v1\/events\/[^/]+$/.test(path)) {
    return null;
  }
  if (path === "/api/v1/events/feed.ics") {
    return { ttlSeconds: 300, staleWhileRevalidateSeconds: 600 };
  }
  if (path === "/api/v1/events" || /^\/api\/v1\/events\/[^/]+$/.test(path)) {
    return { ttlSeconds: 30, staleWhileRevalidateSeconds: 120 };
  }
  if (path === "/api/v1/news") {
    return { ttlSeconds: 60, staleWhileRevalidateSeconds: 300 };
  }
  return { ttlSeconds: 300, staleWhileRevalidateSeconds: 600 };
}

export function isPublicFeedCachePath(pathname: string): boolean {
  return resolvePublicFeedCachePolicy(pathname) !== null;
}

/**
 * Anonymous HTML can only be shared at the edge when the only cookie is the locale
 * preference. Any auth, passcode, upload, or booking cookie forces a fresh render.
 */
export function hasOnlyCacheSafeCookies(cookieHeader: string | null): boolean {
  if (!cookieHeader) return true;
  for (const name of getCookieNames(cookieHeader)) {
    if (!CACHE_SAFE_COOKIE_NAMES.has(name)) return false;
  }
  return true;
}

export function getPublicDocumentCacheTags(pathname: string): string[] {
  const path = normalizePathname(pathname);
  const navigation = PUBLIC_CACHE_TAGS.navigation;

  if (path === "/") {
    return [
      navigation,
      PUBLIC_CACHE_TAGS.events,
      PUBLIC_CACHE_TAGS.news,
      PUBLIC_CACHE_TAGS.ads,
      PUBLIC_CACHE_TAGS.instagram,
      PUBLIC_CACHE_TAGS.bookingRooms,
    ];
  }
  if (path === "/events") {
    return [navigation, PUBLIC_CACHE_TAGS.events];
  }
  const eventMatch = /^\/events\/([^/]+)$/.exec(path);
  if (eventMatch?.[1]) {
    return [navigation, eventCacheTag(decodePathSlug(eventMatch[1]))];
  }
  if (path === "/news" || path.startsWith("/news/author/")) {
    return [navigation, PUBLIC_CACHE_TAGS.news];
  }
  const newsMatch = /^\/news\/([^/]+)$/.exec(path);
  if (newsMatch?.[1]) {
    return [
      navigation,
      newsCacheTag(decodePathSlug(newsMatch[1])),
      PUBLIC_CACHE_TAGS.newsCategories,
    ];
  }
  if (path === "/gallery" || /^\/gallery\/[^/]+$/.test(path)) {
    return [navigation, PUBLIC_CACHE_TAGS.gallery];
  }
  if (path === "/polls" || /^\/polls\/[^/]+$/.test(path)) {
    return [navigation, PUBLIC_CACHE_TAGS.polls];
  }
  if (path === "/publications" || /^\/publications\/[^/]+$/.test(path)) {
    return [navigation, PUBLIC_CACHE_TAGS.publications];
  }
  if (/^\/pages\/[^/]+$/.test(path)) {
    return [navigation, PUBLIC_CACHE_TAGS.pages];
  }
  if (path === "/members/functionaries") {
    return [navigation, PUBLIC_CACHE_TAGS.functionaries];
  }
  return [];
}

export function getPublicFeedCacheTags(pathname: string): string[] {
  const path = normalizePathname(pathname);
  if (path === "/api/v1/events/feed.ics") {
    return [PUBLIC_CACHE_TAGS.events];
  }
  const eventMatch = /^\/api\/v1\/events\/([^/]+)$/.exec(path);
  if (eventMatch?.[1]) {
    return [eventCacheTag(decodePathSlug(eventMatch[1]))];
  }
  return path.startsWith("/api/v1/events") ? [PUBLIC_CACHE_TAGS.events] : [PUBLIC_CACHE_TAGS.news];
}

export function isCacheablePublicResponse(
  response: Response,
  options: { requireHtml?: boolean } = {},
): boolean {
  if (response.status !== 200) return false;
  if (response.headers.has("set-cookie")) return false;
  const cacheControl = response.headers.get("cache-control") ?? "";
  if (/no-store|private/i.test(cacheControl)) return false;
  if (
    options.requireHtml &&
    !(response.headers.get("content-type") ?? "").toLowerCase().includes("text/html")
  ) {
    return false;
  }
  return true;
}

export function applyPublicCacheHeaders(
  headers: Headers,
  policy: CacheOptions,
  tags: readonly string[],
): void {
  const values = buildPublicCacheHeaders(policy, tags);
  for (const [name, value] of Object.entries(values)) {
    if (name.toLowerCase() === "vary") {
      const existing = headers.get("Vary");
      if (existing) {
        const parts = existing
          .split(",")
          .map((part) => part.trim())
          .filter(Boolean);
        if (!parts.some((part) => part.toLowerCase() === value.toLowerCase())) {
          headers.set("Vary", [...parts, value].join(", "));
        }
        continue;
      }
    }
    headers.set(name, value);
  }
}

export function buildPublicCacheHeaders(
  policy: CacheOptions,
  tags: readonly string[],
): Record<string, string> {
  return {
    "Cloudflare-CDN-Cache-Control": buildEdgeCacheControl(policy),
    "Cache-Control": PUBLIC_BROWSER_CACHE_CONTROL,
    "Cache-Tag": tags.join(","),
    Vary: "Cookie",
  };
}

export function applyNoStoreHeader(headers: Headers): void {
  if (!headers.has("Cache-Control")) {
    headers.set("Cache-Control", "private, no-store");
  }
}

type PurgeCache = (options: {
  tags?: string[];
  pathPrefixes?: string[];
  purgeEverything?: boolean;
}) => Promise<{
  success: boolean;
  errors: Array<{ code: number; message: string }>;
}>;

let purgeLoader: Promise<PurgeCache | null> | null = null;

function loadWorkerPurge(): Promise<PurgeCache | null> {
  if (!purgeLoader) {
    purgeLoader = import("cloudflare:workers")
      .then((mod) => {
        const cache = (mod as { cache?: { purge?: PurgeCache } }).cache;
        return cache?.purge ? cache.purge.bind(cache) : null;
      })
      .catch(() => null);
  }
  return purgeLoader;
}

/**
 * Purges Workers Caching entries by tag across all data centers. Outside the Workers
 * runtime (for example, Node unit tests) this is a no-op.
 */
export async function purgePublicCache(tags: readonly string[]): Promise<void> {
  const uniqueTags = Array.from(new Set(tags.filter((tag) => tag.trim().length > 0)));
  if (uniqueTags.length === 0) {
    return;
  }
  const purge = await loadWorkerPurge();
  if (!purge) {
    return;
  }
  try {
    const result = await purge({ tags: uniqueTags });
    if (!result.success) {
      console.error("Public cache purge failed", {
        tags: uniqueTags,
        errors: result.errors,
      });
    }
  } catch (error) {
    console.error("Public cache purge failed", {
      tags: uniqueTags,
      error: String(error),
    });
  }
}

/**
 * KV-backed JSON read-through cache for read-heavy, infrequently mutated domain snapshots
 * (navigation menus, published event feeds, lunch widget results).
 */
export async function getOrSetKvJson<T>(
  env: Pick<PlatformEnv, "CACHE">,
  key: string,
  ttlSeconds: number,
  loader: () => Promise<T>,
): Promise<T> {
  const cached = await env.CACHE.get<T>(key, "json");
  if (cached !== null) {
    return cached;
  }

  const fresh = await loader();
  await env.CACHE.put(key, JSON.stringify(fresh), {
    expirationTtl: Math.max(60, ttlSeconds),
  });
  return fresh;
}

export async function invalidateKvKey(env: Pick<PlatformEnv, "CACHE">, key: string): Promise<void> {
  await env.CACHE.delete(key);
}
