import { bundledAssociationConfig, bundledAssociations } from "virtual:association-bundle";
import {
  AssociationIdSchema,
  isRegisteredAssociationId,
  registerBundledAssociations,
  resolveAssociationConfig,
} from "@associations/index";
import tanstackHandler from "@tanstack/react-start/server-entry";
import { handleAgentAccessRootRequest } from "@/api/routes/agentaccess";
import { resolveEventLiveSocketAccess } from "@/features/events/service";
import { paraglideMiddleware } from "@/paraglide/server";
import { getCurrentActor } from "@/platform/auth/session";
import {
  applyNoStoreHeader,
  applyPublicCacheHeaders,
  getPublicDocumentCacheTags,
  getPublicFeedCacheTags,
  hasOnlyCacheSafeCookies,
  isCacheablePublicResponse,
  resolvePublicDocumentCachePolicy,
  resolvePublicFeedCachePolicy,
} from "@/platform/cache";
import {
  getAssociationConfig,
  isLanguageFeaturesEnabled,
  type PlatformEnv,
  runWithRequestEnv,
} from "@/platform/env";
import { isPublicFeaturePathEnabled } from "@/platform/features";
import {
  ADMIN_LOCALE_COOKIE,
  isAdminPathname,
  resolveAdminLocale,
  resolveAssociationLocale,
  SITE_LOCALE_COOKIE,
} from "@/platform/i18n";
import { handleQueueBatch, handleScheduledEvent } from "@/platform/jobs/consumer";
import {
  normalizeRouteForTelemetry,
  notifyOperationalAlert,
  scrubPiiFromAlertText,
} from "@/platform/observability/alerts";
import { canAccessAdmin, hasPermission } from "@/platform/permissions";
import { getLegacyRedirect } from "@/platform/routing/legacy-redirects";
import { hostnameFromHostHeader, isLocalHostname } from "@/platform/routing/local-host";
import { isObviousProbePath } from "@/platform/routing/probes";
import { parseCookiePairs, readCookieValue } from "@/platform/security/cookies";
import { applySecurityHeaders } from "@/platform/security/headers";
import {
  isAllowedSameOriginHeader,
  isAllowedStateChangingRequest,
} from "@/platform/security/origin";
import { buildAssociationSitemapXml, buildRobotsTxt } from "@/platform/seo/crawl";

registerBundledAssociations(bundledAssociationConfig, bundledAssociations);

export { EventRegistrationRoom } from "@/features/events/room.do";

const LIVE_EVENT_WS_PATTERN = /^\/ws\/events\/([^/]+)$/;
const LIVE_ATTENDANCE_WS_PATTERN = /^\/ws\/attendance\/([^/]+)\/?$/;

function isAllowedWsOrigin(request: Request): boolean {
  return isAllowedSameOriginHeader(request);
}

function safeDecodeUriComponent(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

function withOverriddenCookie(request: Request, name: string, value: string): Request {
  const kept = parseCookiePairs(request.headers.get("cookie"))
    .filter((pair) => pair.name !== name)
    .map((pair) => `${pair.name}=${pair.rawValue}`);
  kept.push(`${name}=${encodeURIComponent(value)}`);
  const headers = new Headers(request.headers);
  headers.set("cookie", kept.join("; "));
  return new Request(request, { headers });
}

function resolveRequestAssociation(request: Request, url: URL, env: PlatformEnv) {
  const hostname = hostnameFromHostHeader(request.headers.get("host") ?? url.host);
  const preview = url.searchParams.get("assoc");
  if (isLocalHostname(hostname) && preview) {
    const parsed = AssociationIdSchema.safeParse(preview);
    if (parsed.success && isRegisteredAssociationId(parsed.data)) {
      return resolveAssociationConfig(parsed.data);
    }
  }
  return getAssociationConfig(env);
}

function ensureNoStore(response: Response): Response {
  if (response.headers.has("cache-control")) {
    return response;
  }
  const headers = new Headers(response.headers);
  applyNoStoreHeader(headers);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function withPublicCacheHeaders(
  response: Response,
  policy: NonNullable<ReturnType<typeof resolvePublicDocumentCachePolicy>>,
  tags: readonly string[],
): Response {
  const headers = new Headers(response.headers);
  applyPublicCacheHeaders(headers, policy, tags);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function handleRequest(
  request: Request,
  env: PlatformEnv,
  ctx: ExecutionContext,
): Promise<Response> {
  const url = new URL(request.url);
  const isLocalRequest = isLocalHostname(url.hostname);

  // 0. MCP & OAuth2 well-known discovery endpoints (Bearer-only, POST /mcp).
  const agentResponse = await handleAgentAccessRootRequest(request, env);
  if (agentResponse) {
    return ensureNoStore(agentResponse);
  }

  // 0b. Same-origin CSRF guard on state-changing requests to cookie-authenticated surfaces.
  if (!isAllowedStateChangingRequest(request, url)) {
    return ensureNoStore(
      new Response("Forbidden origin", {
        status: 403,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      }),
    );
  }

  // Vite-emitted hashed assets that miss Workers Static Assets (for example during brief
  // post-deploy asset propagation) must return a cheap non-cacheable 404 so Cloudflare's
  // edge cache never pins a transient 404 over a newly deployed chunk.
  if (
    (request.method === "GET" || request.method === "HEAD") &&
    url.pathname.startsWith("/assets/")
  ) {
    return ensureNoStore(
      new Response(request.method === "HEAD" ? null : "Not Found", {
        status: 404,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
        },
      }),
    );
  }

  if ((request.method === "GET" || request.method === "HEAD") && url.pathname === "/robots.txt") {
    const association = resolveRequestAssociation(request, url, env);
    const origin = isLocalRequest ? url.origin : env.PUBLIC_SITE_URL || association.siteUrl;
    const body = buildRobotsTxt(origin);
    return new Response(request.method === "HEAD" ? null : body, {
      status: 200,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "public, max-age=3600",
      },
    });
  }

  if ((request.method === "GET" || request.method === "HEAD") && url.pathname === "/sitemap.xml") {
    const association = resolveRequestAssociation(request, url, env);
    const origin = isLocalRequest ? url.origin : env.PUBLIC_SITE_URL || association.siteUrl;
    const xml = await buildAssociationSitemapXml(env, association, origin);
    return new Response(request.method === "HEAD" ? null : xml, {
      status: 200,
      headers: {
        "Content-Type": "application/xml; charset=utf-8",
        "Cache-Control": "public, max-age=300, stale-while-revalidate=1800",
      },
    });
  }

  if ((request.method === "GET" || request.method === "HEAD") && isObviousProbePath(url.pathname)) {
    return new Response(request.method === "HEAD" ? null : "Not Found", {
      status: 404,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "public, max-age=300",
      },
    });
  }

  const useReadSession =
    request.method === "GET" &&
    !isLocalRequest &&
    hasOnlyCacheSafeCookies(request.headers.get("cookie")) &&
    (resolvePublicDocumentCachePolicy(url.pathname) !== null ||
      resolvePublicFeedCachePolicy(url.pathname) !== null ||
      url.pathname.startsWith("/_serverFn/"));
  const dbWithSession = env.DB as D1Database & {
    withSession?: D1Database["withSession"];
  };
  const requestEnv: PlatformEnv =
    useReadSession && typeof dbWithSession.withSession === "function"
      ? ({
          ...env,
          DB: dbWithSession.withSession("first-primary"),
        } as unknown as PlatformEnv)
      : env;

  // 1. External API & Better Auth routes handled by TanStack Start Server Routes
  // (bypassing Paraglide i18n middleware so API endpoints avoid locale/SSR overhead).
  if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
    const response = await runWithRequestEnv(requestEnv, () => tanstackHandler.fetch(request), ctx);
    const feedPolicy =
      !isLocalRequest &&
      request.method === "GET" &&
      hasOnlyCacheSafeCookies(request.headers.get("cookie"))
        ? resolvePublicFeedCachePolicy(url.pathname)
        : null;
    if (feedPolicy && isCacheablePublicResponse(response)) {
      return withPublicCacheHeaders(response, feedPolicy, getPublicFeedCacheTags(url.pathname));
    }
    return ensureNoStore(response);
  }

  // 2. Live attendee WebSocket upgrades routed directly to the event's Durable Object.
  const wsMatch = LIVE_EVENT_WS_PATTERN.exec(url.pathname);
  if (wsMatch?.[1]) {
    if (!isAllowedWsOrigin(request)) {
      return new Response("Forbidden origin", { status: 403 });
    }
    const assoc = resolveRequestAssociation(request, url, env);
    if (!assoc.features.events) {
      return new Response("Not Found", { status: 404 });
    }
    const eventKey = safeDecodeUriComponent(wsMatch[1]);
    if (!eventKey) {
      return new Response("Bad Request", { status: 400 });
    }
    const access = await resolveEventLiveSocketAccess(env, eventKey, request.headers.get("cookie"));
    if (!access.allowed) {
      return new Response("Forbidden", { status: 403 });
    }
    const stub = env.EVENT_ROOM.getByName(access.storageEventId);
    const taggedUrl = new URL(request.url);
    taggedUrl.searchParams.set("eventSlug", access.eventSlug);
    const wsHeaders = new Headers(request.headers);
    wsHeaders.set("x-ws-event-id", access.eventId);
    wsHeaders.set("x-ws-storage-event-id", access.storageEventId);
    if (access.eventId !== access.storageEventId) wsHeaders.set("x-ws-is-child", "1");
    if (access.requiresAuth) wsHeaders.set("x-ws-requires-auth", "1");
    if (access.userId) wsHeaders.set("x-ws-actor-id", access.userId);
    if (access.sessionId) wsHeaders.set("x-ws-session-id", access.sessionId);
    if (access.passcodeHash) wsHeaders.set("x-ws-passcode-hash", access.passcodeHash);
    return stub.fetch(
      new Request(taggedUrl.toString(), { method: request.method, headers: wsHeaders }),
    );
  }

  // 3. Permission- and origin-gated attendance overview WebSocket routed to Durable Object.
  const attendanceWsMatch = LIVE_ATTENDANCE_WS_PATTERN.exec(url.pathname);
  if (attendanceWsMatch?.[1]) {
    if (!isAllowedWsOrigin(request)) {
      return new Response("Forbidden origin", { status: 403 });
    }
    const assoc = resolveRequestAssociation(request, url, env);
    if (!assoc.features.attendance) {
      return new Response("Not Found", { status: 404 });
    }
    const current = await getCurrentActor(env, request.headers).catch(() => null);
    if (
      !current?.actor ||
      !canAccessAdmin(current.actor) ||
      !hasPermission(current.actor, "attendance.event.view")
    ) {
      return new Response("Forbidden", { status: 403 });
    }
    const slug = safeDecodeUriComponent(attendanceWsMatch[1]);
    if (!slug) {
      return new Response("Bad Request", { status: 400 });
    }
    const stub = env.EVENT_ROOM.getByName(`attendance:${slug}`);
    const wsHeaders = new Headers(request.headers);
    wsHeaders.set("x-ws-actor-id", current.actor.id);
    if (current.sessionId) {
      wsHeaders.set("x-ws-session-id", current.sessionId);
    }
    return stub.fetch(new Request(request.url, { method: request.method, headers: wsHeaders }));
  }

  // 4. Legacy Django paths that have a stable platform equivalent.
  const legacyTarget = getLegacyRedirect(url.pathname);
  if (legacyTarget && (request.method === "GET" || request.method === "HEAD")) {
    const target = new URL(legacyTarget, url.origin);
    for (const [key, value] of url.searchParams.entries()) {
      if (!target.searchParams.has(key)) {
        target.searchParams.append(key, value);
      }
    }
    return ensureNoStore(Response.redirect(target.toString(), 301));
  }

  // 5. Public pages, admin UI, and TanStack Start server functions wrapped with Paraglide i18n.
  // Respect the association's defaultLocale (e.g. Finnish for Pulterit) and clamp disallowed
  // locales when ENABLE_LANGUAGE_FEATURES is off or the association does not support them.
  const association = resolveRequestAssociation(request, url, env);
  if (!isPublicFeaturePathEnabled(association, url.pathname)) {
    return ensureNoStore(
      new Response(request.method === "HEAD" ? null : "Not Found", {
        status: 404,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      }),
    );
  }
  const isAdminRoute = isAdminPathname(url.pathname);
  const siteCookieLocale = readCookieValue(request.headers.get("cookie"), SITE_LOCALE_COOKIE);
  const adminCookieLocale = readCookieValue(request.headers.get("cookie"), ADMIN_LOCALE_COOKIE);
  const resolvedLocale = isAdminRoute
    ? resolveAdminLocale(
        association,
        isLanguageFeaturesEnabled(env),
        adminCookieLocale,
        siteCookieLocale,
      )
    : resolveAssociationLocale(association, isLanguageFeaturesEnabled(env), siteCookieLocale);
  const localizedRequest =
    siteCookieLocale === resolvedLocale
      ? request
      : withOverriddenCookie(request, SITE_LOCALE_COOKIE, resolvedLocale);

  const renderDocument = async () => {
    let response = await paraglideMiddleware(localizedRequest, () =>
      runWithRequestEnv(requestEnv, () => tanstackHandler.fetch(localizedRequest), ctx),
    );
    const isDocumentGet =
      (request.method === "GET" || request.method === "HEAD") &&
      (response.headers.get("content-type") ?? "").includes("text/html");
    if (
      !isAdminRoute &&
      isDocumentGet &&
      siteCookieLocale !== null &&
      siteCookieLocale !== resolvedLocale
    ) {
      const headers = new Headers(response.headers);
      const securePart = url.protocol === "https:" ? "; Secure" : "";
      headers.append(
        "Set-Cookie",
        `${SITE_LOCALE_COOKIE}=${resolvedLocale}; Path=/; SameSite=Lax${securePart}`,
      );
      response = new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    }
    return response;
  };

  const publicDocumentPolicy =
    request.method === "GET" && !isLocalRequest
      ? resolvePublicDocumentCachePolicy(url.pathname)
      : null;
  const response = await renderDocument();
  if (
    publicDocumentPolicy &&
    resolvedLocale === association.defaultLocale &&
    hasOnlyCacheSafeCookies(request.headers.get("cookie")) &&
    isCacheablePublicResponse(response, { requireHtml: true })
  ) {
    return withPublicCacheHeaders(
      response,
      publicDocumentPolicy,
      getPublicDocumentCacheTags(url.pathname),
    );
  }
  return ensureNoStore(response);
}

export default {
  async fetch(request: Request, env: PlatformEnv, ctx: ExecutionContext): Promise<Response> {
    try {
      const response = await handleRequest(request, env, ctx);
      return applySecurityHeaders(response, request, env);
    } catch (error) {
      const url = new URL(request.url);
      const safePath = normalizeRouteForTelemetry(url.pathname);
      const message = scrubPiiFromAlertText(error instanceof Error ? error.message : String(error));
      console.error(
        JSON.stringify({
          level: "error",
          event: "worker.unhandled_error",
          association: env.ASSOCIATION_ID,
          path: safePath,
          error: message,
        }),
      );
      notifyOperationalAlert(
        env,
        {
          event: "worker.unhandled_error",
          summary: message,
          route: safePath,
          fingerprint: `worker:${safePath}`,
        },
        ctx,
      );
      return applySecurityHeaders(
        new Response("Internal Server Error", {
          status: 500,
          headers: {
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "private, no-store",
          },
        }),
        request,
        env,
      );
    }
  },

  async queue(
    batch: MessageBatch<unknown>,
    env: PlatformEnv,
    ctx: ExecutionContext,
  ): Promise<void> {
    await handleQueueBatch(batch, env, ctx);
  },

  async scheduled(
    controller: ScheduledController,
    env: PlatformEnv,
    ctx: ExecutionContext,
  ): Promise<void> {
    await handleScheduledEvent(controller, env, ctx);
  },
};
