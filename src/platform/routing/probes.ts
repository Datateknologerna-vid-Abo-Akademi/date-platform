const APP_ROUTE_PREFIXES = [
  "/admin",
  "/api",
  "/archive",
  "/attendance",
  "/booking",
  "/ctf",
  "/events",
  "/expenses",
  "/forms",
  "/gallery",
  "/klotterplanket",
  "/lucia",
  "/members",
  "/news",
  "/pages",
  "/polls",
  "/publications",
  "/social",
  "/ws",
];

const KNOWN_PROBE_PATTERNS = [
  /^\/(?:wp-admin|wp-login|wp-content|wp-includes|wordpress)(?:\/|$)/,
  /^\/(?:xmlrpc\.php|phpmyadmin|cgi-bin|vendor\/phpunit|___proxy_subdomain)/,
];

/**
 * Legitimate root static files that may be served from `public/` (for example
 * robots.txt or favicon.ico). Missing static files still fall through to the
 * normal 404 path instead of being classified as scanner probes.
 */
const PUBLIC_ROOT_STATIC_FILES = new Set([
  "/robots.txt",
  "/favicon.ico",
  "/sitemap.xml",
  "/security.txt",
  "/ads.txt",
  "/manifest.json",
  "/manifest.webmanifest",
  "/site.webmanifest",
  "/apple-touch-icon.png",
  "/browserconfig.xml",
]);

/** Static asset directories served from Workers Static Assets (`public/` and staged `/branding/`). */
const PUBLIC_STATIC_PREFIXES = ["/branding/", "/associations/"];

/**
 * Heuristic for scanner and missing-static-file probes that should not pay for a
 * full TanStack server render. Real application routes do not contain dotfile
 * segments or file extensions.
 */
export function isObviousProbePath(pathname: string): boolean {
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return true;
  }
  const lower = decoded.toLowerCase();
  if (lower.includes("\0")) return true;
  if (lower.split("/").some((segment) => segment.startsWith(".") && segment.length > 1)) {
    return true;
  }
  if (KNOWN_PROBE_PATTERNS.some((pattern) => pattern.test(lower))) {
    return true;
  }
  const hasAppPrefix = APP_ROUTE_PREFIXES.some(
    (prefix) => lower === prefix || lower.startsWith(`${prefix}/`),
  );
  const isPublicStaticAsset = PUBLIC_STATIC_PREFIXES.some((prefix) => lower.startsWith(prefix));
  if (
    !hasAppPrefix &&
    !isPublicStaticAsset &&
    !PUBLIC_ROOT_STATIC_FILES.has(lower) &&
    /\.[a-z0-9]{1,8}$/i.test(lower)
  ) {
    return true;
  }
  return false;
}
