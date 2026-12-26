import { describe, expect, it } from "vitest";
import {
  applyNoStoreHeader,
  applyPublicCacheHeaders,
  buildEdgeCacheControl,
  buildPublicCacheHeaders,
  eventCacheTag,
  getPublicDocumentCacheTags,
  getPublicFeedCacheTags,
  hasOnlyCacheSafeCookies,
  isCacheablePublicResponse,
  isPublicFeedCachePath,
  newsCacheTag,
  PUBLIC_BROWSER_CACHE_CONTROL,
  PUBLIC_CACHE_TAGS,
  pollCacheTag,
  purgePublicCache,
  resolvePublicDocumentCachePolicy,
  resolvePublicFeedCachePolicy,
} from "@/platform/cache";

describe("edge cache policy", () => {
  it("caches only anonymous public document routes", () => {
    expect(resolvePublicDocumentCachePolicy("/")).toEqual({
      ttlSeconds: 30,
      staleWhileRevalidateSeconds: 120,
    });
    expect(resolvePublicDocumentCachePolicy("/events")).not.toBeNull();
    expect(resolvePublicDocumentCachePolicy("/events/annual-ball")).not.toBeNull();
    expect(resolvePublicDocumentCachePolicy("/news")).toEqual({
      ttlSeconds: 60,
      staleWhileRevalidateSeconds: 300,
    });
    expect(resolvePublicDocumentCachePolicy("/news/hello")).not.toBeNull();
    expect(resolvePublicDocumentCachePolicy("/news/author/alice")).not.toBeNull();
    expect(resolvePublicDocumentCachePolicy("/gallery")).not.toBeNull();
    expect(resolvePublicDocumentCachePolicy("/gallery/2026")).not.toBeNull();
    expect(resolvePublicDocumentCachePolicy("/polls")).not.toBeNull();
    expect(resolvePublicDocumentCachePolicy("/publications/update")).not.toBeNull();
    expect(resolvePublicDocumentCachePolicy("/pages/about")).not.toBeNull();
    expect(resolvePublicDocumentCachePolicy("/members/functionaries")).not.toBeNull();

    expect(resolvePublicDocumentCachePolicy("/admin")).toBeNull();
    expect(resolvePublicDocumentCachePolicy("/members/profile")).toBeNull();
    expect(resolvePublicDocumentCachePolicy("/events/annual-ball/change/token")).toBeNull();
    expect(resolvePublicDocumentCachePolicy("/gallery/upload")).toBeNull();
    expect(resolvePublicDocumentCachePolicy("/gallery/2026/album/photo.jpg")).toBeNull();
    expect(resolvePublicDocumentCachePolicy("/login")).toBeNull();
    expect(resolvePublicDocumentCachePolicy("/api/v1/news")).toBeNull();
  });

  it("resolves public feed cache paths and TTLs", () => {
    expect(isPublicFeedCachePath("/api/v1/events")).toBe(true);
    expect(isPublicFeedCachePath("/api/v1/events/feed.ics")).toBe(true);
    expect(isPublicFeedCachePath("/api/v1/events/annual-ball")).toBe(true);
    expect(isPublicFeedCachePath("/api/v1/news")).toBe(true);
    expect(isPublicFeedCachePath("/api/v1/news/feed.xml")).toBe(true);

    expect(isPublicFeedCachePath("/api/v1/publications/update")).toBe(false);
    expect(isPublicFeedCachePath("/api/auth/get-session")).toBe(false);

    expect(resolvePublicFeedCachePolicy("/api/v1/events")).toEqual({
      ttlSeconds: 30,
      staleWhileRevalidateSeconds: 120,
    });
    expect(resolvePublicFeedCachePolicy("/api/v1/events/feed.ics")).toEqual({
      ttlSeconds: 300,
      staleWhileRevalidateSeconds: 600,
    });
    expect(resolvePublicFeedCachePolicy("/api/v1/news")).toEqual({
      ttlSeconds: 60,
      staleWhileRevalidateSeconds: 300,
    });
    expect(resolvePublicFeedCachePolicy("/api/v1/events/annual-ball")).toEqual({
      ttlSeconds: 30,
      staleWhileRevalidateSeconds: 120,
    });
    expect(resolvePublicFeedCachePolicy("/api/v1/events/annual-ball/change")).toBeNull();
  });

  it("allows only locale cookies in the anonymous cache key", () => {
    expect(hasOnlyCacheSafeCookies(null)).toBe(true);
    expect(hasOnlyCacheSafeCookies("PARAGLIDE_LOCALE=sv")).toBe(true);
    expect(hasOnlyCacheSafeCookies("PARAGLIDE_LOCALE=sv; ADMIN_LOCALE=en; ADMIN_THEME=dark")).toBe(
      true,
    );
    expect(hasOnlyCacheSafeCookies("PARAGLIDE_LOCALE=en; PARAGLIDE_LOCALE=sv")).toBe(true);
    expect(hasOnlyCacheSafeCookies("PARAGLIDE_LOCALE=sv; better-auth.session_token=x")).toBe(false);
    expect(hasOnlyCacheSafeCookies("event_passcode_annual=token")).toBe(false);
    expect(hasOnlyCacheSafeCookies("foo=bar")).toBe(false);
  });

  it("maps documents and feeds to invalidation tags", () => {
    expect(getPublicDocumentCacheTags("/")).toEqual(
      expect.arrayContaining([
        PUBLIC_CACHE_TAGS.navigation,
        PUBLIC_CACHE_TAGS.events,
        PUBLIC_CACHE_TAGS.news,
        PUBLIC_CACHE_TAGS.ads,
        PUBLIC_CACHE_TAGS.instagram,
        PUBLIC_CACHE_TAGS.bookingRooms,
      ]),
    );
    expect(getPublicDocumentCacheTags("/events")).toEqual([
      PUBLIC_CACHE_TAGS.navigation,
      PUBLIC_CACHE_TAGS.events,
    ]);
    expect(getPublicDocumentCacheTags("/events/annual-ball")).toEqual([
      PUBLIC_CACHE_TAGS.navigation,
      eventCacheTag("annual-ball"),
    ]);
    expect(getPublicDocumentCacheTags("/news/hello")).toEqual([
      PUBLIC_CACHE_TAGS.navigation,
      newsCacheTag("hello"),
      PUBLIC_CACHE_TAGS.newsCategories,
    ]);
    expect(getPublicDocumentCacheTags("/news/author/alice")).toEqual([
      PUBLIC_CACHE_TAGS.navigation,
      PUBLIC_CACHE_TAGS.news,
    ]);
    expect(getPublicDocumentCacheTags("/gallery/2026")).toEqual([
      PUBLIC_CACHE_TAGS.navigation,
      PUBLIC_CACHE_TAGS.gallery,
    ]);
    expect(getPublicDocumentCacheTags("/polls")).toEqual([
      PUBLIC_CACHE_TAGS.navigation,
      PUBLIC_CACHE_TAGS.polls,
    ]);
    expect(getPublicDocumentCacheTags("/polls/1")).toEqual([
      PUBLIC_CACHE_TAGS.navigation,
      pollCacheTag("1"),
    ]);
    expect(getPublicDocumentCacheTags("/publications/update")).toEqual([
      PUBLIC_CACHE_TAGS.navigation,
      PUBLIC_CACHE_TAGS.publications,
    ]);
    expect(getPublicDocumentCacheTags("/pages/about")).toEqual([
      PUBLIC_CACHE_TAGS.navigation,
      PUBLIC_CACHE_TAGS.pages,
    ]);
    expect(getPublicDocumentCacheTags("/members/functionaries")).toEqual([
      PUBLIC_CACHE_TAGS.navigation,
      PUBLIC_CACHE_TAGS.functionaries,
    ]);
    expect(getPublicDocumentCacheTags("/admin")).toEqual([]);

    expect(getPublicFeedCacheTags("/api/v1/events")).toEqual([PUBLIC_CACHE_TAGS.events]);
    expect(getPublicFeedCacheTags("/api/v1/events/feed.ics")).toEqual([PUBLIC_CACHE_TAGS.events]);
    expect(getPublicFeedCacheTags("/api/v1/events/annual-ball")).toEqual([
      eventCacheTag("annual-ball"),
    ]);
    expect(getPublicFeedCacheTags("/api/v1/news")).toEqual([PUBLIC_CACHE_TAGS.news]);
    expect(getPublicFeedCacheTags("/api/v1/news/feed.xml")).toEqual([PUBLIC_CACHE_TAGS.news]);
    expect(eventCacheTag("annual ball/1")).toBe("event:annual_ball_1");
    expect(newsCacheTag("hello.there")).toBe("news:hello_there");
    expect(pollCacheTag("poll.1/a")).toBe("poll:poll_1_a");
  });

  it("sets edge and browser cache headers separately", () => {
    expect(buildEdgeCacheControl({ ttlSeconds: 30, staleWhileRevalidateSeconds: 120 })).toBe(
      "public, max-age=30, stale-while-revalidate=120",
    );
    expect(PUBLIC_BROWSER_CACHE_CONTROL).toBe("public, max-age=0");

    const headers = new Headers();
    applyPublicCacheHeaders(headers, { ttlSeconds: 60, staleWhileRevalidateSeconds: 300 }, [
      PUBLIC_CACHE_TAGS.navigation,
      PUBLIC_CACHE_TAGS.news,
    ]);
    expect(headers.get("cloudflare-cdn-cache-control")).toBe(
      "public, max-age=60, stale-while-revalidate=300",
    );
    expect(headers.get("cache-control")).toBe("public, max-age=0");
    expect(headers.get("cache-tag")).toBe("navigation,news");
    expect(headers.get("vary")).toBe("Cookie");
    expect(buildPublicCacheHeaders({ ttlSeconds: 5 }, ["events"])).toEqual({
      "Cloudflare-CDN-Cache-Control": "public, max-age=5",
      "Cache-Control": "public, max-age=0",
      "Cache-Tag": "events",
      Vary: "Cookie",
    });
  });

  it("adds no-store only when no cache policy exists", () => {
    const headers = new Headers();
    applyNoStoreHeader(headers);
    expect(headers.get("cache-control")).toBe("private, no-store");

    const publicHeaders = new Headers({ "Cache-Control": "public, max-age=0" });
    applyNoStoreHeader(publicHeaders);
    expect(publicHeaders.get("cache-control")).toBe("public, max-age=0");
  });

  it("rejects private, cookie-setting, and non-HTML responses", () => {
    const htmlHeaders = { "content-type": "text/html; charset=utf-8" };
    expect(isCacheablePublicResponse(new Response("<html>", { headers: htmlHeaders }))).toBe(true);
    expect(
      isCacheablePublicResponse(
        new Response("<html>", {
          headers: { ...htmlHeaders, "cache-control": "private, no-store" },
        }),
      ),
    ).toBe(false);
    expect(
      isCacheablePublicResponse(
        new Response("<html>", {
          headers: { ...htmlHeaders, "set-cookie": "session=1; Path=/" },
        }),
      ),
    ).toBe(false);
    expect(
      isCacheablePublicResponse(
        new Response("{}", { headers: { "content-type": "application/json" } }),
        { requireHtml: true },
      ),
    ).toBe(false);
    expect(isCacheablePublicResponse(new Response("missing", { status: 404 }))).toBe(false);
  });

  it("treats cache purge as a safe no-op outside the Workers runtime", async () => {
    await expect(purgePublicCache([])).resolves.toBeUndefined();
    await expect(purgePublicCache(["events"])).resolves.toBeUndefined();
  });
});
