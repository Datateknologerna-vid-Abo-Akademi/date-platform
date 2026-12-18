const SAFE_HTTP_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Validates `Origin` (exact scheme + host + port) on WebSocket upgrade requests.
 * Rejects scheme downgrades (e.g. `http://` targeting `https://`) and cross-origin upgrades.
 */
export function isAllowedSameOriginHeader(request: Request, url?: URL): boolean {
  const origin = request.headers.get("Origin");
  if (!origin) return true;
  try {
    const requestUrl = url ?? new URL(request.url);
    return new URL(origin).origin === requestUrl.origin;
  } catch {
    return false;
  }
}

/**
 * Checks whether a state-changing HTTP request (`POST`, `PUT`, `PATCH`, `DELETE`)
 * to cookie-authenticated app surfaces (`/_serverFn/*`, `/api/v1/uploads/*`, etc.)
 * originates from the exact same origin.
 *
 * Defends against cross-site and cross-subdomain (`same-site`) CSRF even where
 * `SameSite=Lax` cookies would otherwise be attached by the browser.
 *
 * Exempts Better Auth (`/api/auth/*`, guarded by Better Auth `trustedOrigins`) and
 * non-cookie OAuth endpoints (`/api/v1/oauth/*`).
 */
export function isAllowedStateChangingRequest(request: Request, url?: URL): boolean {
  const method = request.method.toUpperCase();
  if (SAFE_HTTP_METHODS.has(method)) {
    return true;
  }

  const requestUrl = url ?? new URL(request.url);
  if (
    requestUrl.pathname.startsWith("/api/auth/") ||
    requestUrl.pathname === "/api/auth" ||
    requestUrl.pathname.startsWith("/api/v1/oauth/")
  ) {
    return true;
  }

  const secFetchSite = request.headers.get("Sec-Fetch-Site")?.trim().toLowerCase();
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    return false;
  }

  const origin = request.headers.get("Origin")?.trim();
  if (origin) {
    try {
      return new URL(origin).origin === requestUrl.origin;
    } catch {
      return false;
    }
  }

  const referer = request.headers.get("Referer")?.trim();
  if (referer) {
    try {
      return new URL(referer).origin === requestUrl.origin;
    } catch {
      return false;
    }
  }

  return true;
}

/**
 * Resolves a trusted canonical site origin for outbound links (emails, alerts, etc.).
 * Never trusts request `Origin` or `Host` headers; when an optional `candidate` URL
 * is provided (e.g. from a queued job), it is accepted only if its origin matches
 * either `env.PUBLIC_SITE_URL` or `fallbackSiteUrl`.
 */
export function resolveTrustedSiteOrigin(
  env: { PUBLIC_SITE_URL?: string },
  fallbackSiteUrl: string,
  candidate?: string | null,
): string {
  const allowed = new Set<string>();
  const addCanonical = (raw: string | undefined): string | null => {
    if (!raw?.trim()) return null;
    try {
      const parsed = new URL(raw.trim());
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
      allowed.add(parsed.origin);
      return parsed.origin;
    } catch {
      return null;
    }
  };
  const publicOrigin = addCanonical(env.PUBLIC_SITE_URL);
  const fallbackOrigin = addCanonical(fallbackSiteUrl);
  const preferred = publicOrigin ?? fallbackOrigin ?? fallbackSiteUrl.replace(/\/+$/, "");

  if (candidate?.trim()) {
    try {
      const parsed = new URL(candidate.trim());
      if (
        (parsed.protocol === "https:" || parsed.protocol === "http:") &&
        allowed.has(parsed.origin)
      ) {
        return parsed.origin;
      }
    } catch {
      // Fall back to canonical server-configured origin.
    }
  }
  return preferred;
}
