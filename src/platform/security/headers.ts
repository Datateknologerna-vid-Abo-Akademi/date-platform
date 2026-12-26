import type { PlatformEnv } from "@/platform/env";

type HeaderEnv = Pick<PlatformEnv, "B2_ENDPOINT_URL" | "B2_PUBLIC_CUSTOM_DOMAIN"> &
  Partial<Pick<PlatformEnv, "B2_PRIVATE_CUSTOM_DOMAIN" | "ASSOCIATION_ID">>;

function addOrigin(origins: Set<string>, raw: string | undefined) {
  if (!raw) return;
  const candidate = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    origins.add(new URL(candidate).origin);
  } catch {
    // Ignore malformed optional configuration instead of dropping the whole policy.
  }
}

/**
 * Builds the Content-Security-Policy for rendered pages and API responses.
 *
 * Inline script and style allowances remain required by the TanStack Start
 * hydration/bootstrap output and CKEditor style injection. External script
 * access is limited to Turnstile (the student lunch widget is fetched server-side
 * and rendered natively in React), Google Fonts is allowlisted for theme
 * typography, and upload connections are limited to the configured B2 origins.
 */
export function buildContentSecurityPolicy(request: Request, env: HeaderEnv): string {
  const url = new URL(request.url);
  const isHttps = url.protocol === "https:";
  const connectOrigins = new Set<string>([
    "'self'",
    "https://challenges.cloudflare.com",
    "https://cloudflareinsights.com",
  ]);
  addOrigin(connectOrigins, env.B2_ENDPOINT_URL);
  addOrigin(connectOrigins, env.B2_PUBLIC_CUSTOM_DOMAIN);
  addOrigin(connectOrigins, env.B2_PRIVATE_CUSTOM_DOMAIN);
  connectOrigins.add(isHttps ? `wss://${url.host}` : `ws://${url.host}`);

  const scriptSources = [
    "'self'",
    "'unsafe-inline'",
    "https://challenges.cloudflare.com",
    "https://static.cloudflareinsights.com",
  ];

  const directives = [
    "default-src 'self'",
    `script-src ${scriptSources.join(" ")}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https:",
    "media-src 'self' data: blob: https:",
    `connect-src ${Array.from(connectOrigins).join(" ")}`,
    "frame-src https://challenges.cloudflare.com https://www.youtube-nocookie.com https://www.youtube.com https://player.vimeo.com",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];
  if (isHttps) directives.push("upgrade-insecure-requests");
  return directives.join("; ");
}

export function buildSecurityHeaders(request: Request, env: HeaderEnv): Record<string, string> {
  const url = new URL(request.url);
  const isHttps = url.protocol === "https:";
  return {
    "Content-Security-Policy": buildContentSecurityPolicy(request, env),
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(self), microphone=(), geolocation=(), payment=(), usb=()",
    "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
    ...(isHttps ? { "Strict-Transport-Security": "max-age=31536000; includeSubDomains" } : {}),
  };
}

export function applySecurityHeaders(
  response: Response,
  request: Request,
  env: HeaderEnv,
): Response {
  if (response.status === 101) {
    return response;
  }
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(buildSecurityHeaders(request, env))) {
    if (!headers.has(name)) headers.set(name, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export interface HeaderLookup {
  get(name: string): string | null;
}

/**
 * Extracts the client IP address from Cloudflare's `cf-connecting-ip` header,
 * falling back to the first address in `x-forwarded-for`, or `null` if absent.
 */
export function getClientIpOrNull(headers: HeaderLookup): string | null {
  const direct = headers.get("cf-connecting-ip")?.trim();
  if (direct) return direct;
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || null;
}

/**
 * Extracts a normalized client IP key for rate limiting and audit logging.
 */
export function getClientIp(headers: HeaderLookup, fallback = "unknown"): string {
  return getClientIpOrNull(headers) ?? fallback;
}
