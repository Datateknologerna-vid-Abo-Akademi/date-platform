import { getRequestHeaders, setResponseHeader } from "@tanstack/react-start/server";
import { buildPublicCacheHeaders, type CacheOptions, hasOnlyCacheSafeCookies } from "./index";

/**
 * Marks a public read-only GET server function response as edge-cacheable when the
 * request is anonymous. Vary: Cookie keeps cached anonymous results separate from
 * authenticated responses, which always fall through to no-store.
 */
export function cachePublicServerFnResponse(
  options: CacheOptions & { tags: readonly string[] },
): void {
  const requestHeaders = getRequestHeaders();
  if (!hasOnlyCacheSafeCookies(requestHeaders.get("cookie") ?? null)) {
    return;
  }
  const cacheHeaders = buildPublicCacheHeaders(options, options.tags);
  for (const [name, value] of Object.entries(cacheHeaders)) {
    setResponseHeader(name, value);
  }
  setResponseHeader("Vary", "Cookie");
}
