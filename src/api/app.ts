import { createAuth } from "@/platform/auth";
import {
  getAssociationConfig,
  getEnv,
  getRequestWaitUntil,
  type PlatformEnv,
} from "@/platform/env";
import {
  normalizeRouteForTelemetry,
  notifyOperationalAlert,
  scrubPiiFromAlertText,
} from "@/platform/observability/alerts";
import {
  handleOauthRegisterClientDeleteRequest,
  handleOauthRegisterClientGetRequest,
  handleOauthRegisterRequest,
  handleOauthRevokeRequest,
  handleOauthTokenRequest,
} from "./routes/agentaccess";
import {
  handleEventDetailRequest,
  handleEventsIcsFeedRequest,
  handleEventsListRequest,
} from "./routes/events";
import { handleNewsAtomFeedRequest, handleNewsListRequest } from "./routes/news";
import { handlePublicationFileRequest } from "./routes/publications";
import { handleUploadFinalizeRequest, handleUploadPresignRequest } from "./routes/uploads";

const EVENT_DETAIL_PATTERN = /^\/api\/v1\/events\/([^/]+)$/;
const PUBLICATION_FILE_PATTERN = /^\/api\/v1\/publications\/([^/]+)\/([^/]+)\/file$/;
const OAUTH_REGISTER_CLIENT_PATTERN = /^\/api\/v1\/oauth\/register\/([^/]+)$/;

function safeDecodePathParam(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

export function apiNotFoundResponse(): Response {
  return Response.json(
    { error: "Not found" },
    { status: 404, headers: { "Cache-Control": "private, no-store" } },
  );
}

export function apiMethodNotAllowedResponse(allowedMethods: readonly string[]): Response {
  return Response.json(
    { error: "Method not allowed" },
    {
      status: 405,
      headers: {
        Allow: allowedMethods.join(", "),
        "Cache-Control": "private, no-store",
      },
    },
  );
}

export function handleHealthRequest(_request: Request, env: PlatformEnv): Response {
  const association = getAssociationConfig(env);
  return Response.json({
    status: "ok",
    association: association.id,
    name: association.shortName,
    timestamp: new Date().toISOString(),
  });
}

export async function handleAuthRequest(request: Request, env: PlatformEnv): Promise<Response> {
  const auth = createAuth(env);
  return auth.handler(request);
}

/**
 * Executes an external API handler with consistent PII-scrubbed error telemetry
 * and JSON 500 responses across both TanStack Start server routes and direct
 * `handleApiRequest` callers.
 */
export async function runApiHandler(
  request: Request,
  handler: (env: PlatformEnv) => Promise<Response> | Response,
  envOverride?: PlatformEnv,
  ctxOverride?: Pick<ExecutionContext, "waitUntil">,
): Promise<Response> {
  const env = envOverride ?? getEnv();
  try {
    return await handler(env);
  } catch (err) {
    const url = new URL(request.url);
    const safePath = normalizeRouteForTelemetry(url.pathname);
    const message = scrubPiiFromAlertText(err instanceof Error ? err.message : String(err));
    console.error("api.unhandled_error", {
      path: safePath,
      message,
    });
    const waitUntilFn = ctxOverride
      ? (promise: Promise<unknown>) => ctxOverride.waitUntil(promise)
      : getRequestWaitUntil();
    notifyOperationalAlert(
      env,
      {
        event: "api.unhandled_error",
        summary: message,
        route: safePath,
        fingerprint: `api:${safePath}`,
      },
      waitUntilFn ? { waitUntil: waitUntilFn } : undefined,
    );
    return Response.json(
      { error: "Internal server error" },
      { status: 500, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}

function stripBodyForHead(request: Request, response: Response): Response {
  if (request.method.toUpperCase() !== "HEAD" || response.body === null) {
    return response;
  }
  return new Response(null, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

async function dispatchApiRequest(request: Request, env: PlatformEnv): Promise<Response> {
  const url = new URL(request.url);
  const rawPath = url.pathname;
  const pathname = rawPath.length > 1 && rawPath.endsWith("/") ? rawPath.slice(0, -1) : rawPath;
  const method = request.method.toUpperCase();

  if (pathname === "/api/v1/health") {
    if (method === "GET" || method === "HEAD") {
      return stripBodyForHead(request, handleHealthRequest(request, env));
    }
    return apiMethodNotAllowedResponse(["GET", "HEAD"]);
  }

  if (pathname === "/api/auth" || pathname.startsWith("/api/auth/")) {
    return handleAuthRequest(request, env);
  }

  if (pathname === "/api/v1/events") {
    if (method === "GET" || method === "HEAD") {
      return stripBodyForHead(request, await handleEventsListRequest(request, env));
    }
    return apiMethodNotAllowedResponse(["GET", "HEAD"]);
  }

  if (pathname === "/api/v1/events/feed.ics") {
    if (method === "GET" || method === "HEAD") {
      return stripBodyForHead(request, await handleEventsIcsFeedRequest(request, env));
    }
    return apiMethodNotAllowedResponse(["GET", "HEAD"]);
  }

  const eventMatch = EVENT_DETAIL_PATTERN.exec(pathname);
  if (eventMatch?.[1]) {
    if (method !== "GET" && method !== "HEAD") {
      return apiMethodNotAllowedResponse(["GET", "HEAD"]);
    }
    const slug = safeDecodePathParam(eventMatch[1]);
    if (!slug) {
      return Response.json({ error: "Bad request" }, { status: 400 });
    }
    return stripBodyForHead(request, await handleEventDetailRequest(request, env, slug));
  }

  if (pathname === "/api/v1/news") {
    if (method === "GET" || method === "HEAD") {
      return stripBodyForHead(request, await handleNewsListRequest(request, env));
    }
    return apiMethodNotAllowedResponse(["GET", "HEAD"]);
  }

  if (pathname === "/api/v1/news/feed.xml") {
    if (method === "GET" || method === "HEAD") {
      return stripBodyForHead(request, await handleNewsAtomFeedRequest(request, env));
    }
    return apiMethodNotAllowedResponse(["GET", "HEAD"]);
  }

  const publicationMatch = PUBLICATION_FILE_PATTERN.exec(pathname);
  if (publicationMatch?.[1] && publicationMatch[2]) {
    if (method !== "GET" && method !== "HEAD") {
      return apiMethodNotAllowedResponse(["GET", "HEAD"]);
    }
    const collectionSlug = safeDecodePathParam(publicationMatch[1]);
    const issueSlug = safeDecodePathParam(publicationMatch[2]);
    if (!collectionSlug || !issueSlug) {
      return Response.json({ error: "Bad request" }, { status: 400 });
    }
    return handlePublicationFileRequest(request, env, collectionSlug, issueSlug);
  }

  if (pathname === "/api/v1/uploads/presign") {
    if (method === "POST") {
      return handleUploadPresignRequest(request, env);
    }
    return apiMethodNotAllowedResponse(["POST"]);
  }

  if (pathname === "/api/v1/uploads/finalize") {
    if (method === "POST") {
      return handleUploadFinalizeRequest(request, env);
    }
    return apiMethodNotAllowedResponse(["POST"]);
  }

  if (pathname === "/api/v1/oauth/token") {
    if (method === "POST") {
      return handleOauthTokenRequest(request, env);
    }
    return apiMethodNotAllowedResponse(["POST"]);
  }

  if (pathname === "/api/v1/oauth/revoke") {
    if (method === "POST") {
      return handleOauthRevokeRequest(request, env);
    }
    return apiMethodNotAllowedResponse(["POST"]);
  }

  if (pathname === "/api/v1/oauth/register") {
    if (method === "POST") {
      return handleOauthRegisterRequest(request, env);
    }
    return apiMethodNotAllowedResponse(["POST"]);
  }

  const oauthClientMatch = OAUTH_REGISTER_CLIENT_PATTERN.exec(pathname);
  if (oauthClientMatch?.[1]) {
    const clientId = safeDecodePathParam(oauthClientMatch[1]);
    if (!clientId) {
      return Response.json({ error: "Bad request" }, { status: 400 });
    }
    if (method === "GET" || method === "HEAD") {
      return stripBodyForHead(
        request,
        await handleOauthRegisterClientGetRequest(request, env, clientId),
      );
    }
    if (method === "DELETE") {
      return handleOauthRegisterClientDeleteRequest(request, env, clientId);
    }
    return apiMethodNotAllowedResponse(["GET", "HEAD", "DELETE"]);
  }

  return apiNotFoundResponse();
}

/**
 * Web-standard HTTP dispatcher for `/api/*` endpoints, sharing the exact same
 * route handlers wired into TanStack Start Server Routes under `src/routes/api/`.
 */
export function handleApiRequest(
  request: Request,
  env: PlatformEnv,
  ctx?: Pick<ExecutionContext, "waitUntil">,
): Promise<Response> {
  return runApiHandler(request, (activeEnv) => dispatchApiRequest(request, activeEnv), env, ctx);
}

/**
 * Lightweight zero-dependency `{ fetch, request }` facade over `handleApiRequest`
 * so Workers runtime tests exercise the exact same Web-standard handlers without
 * booting the Vite SSR entry.
 */
export const apiApp = {
  fetch(
    request: Request,
    env: PlatformEnv,
    ctx?: Pick<ExecutionContext, "waitUntil">,
  ): Promise<Response> {
    return handleApiRequest(request, env, ctx);
  },
  request(
    input: string | URL | Request,
    init?: RequestInit,
    env?: PlatformEnv,
    ctx?: Pick<ExecutionContext, "waitUntil">,
  ): Promise<Response> {
    const req =
      input instanceof Request
        ? init
          ? new Request(input, init)
          : input
        : new Request(
            typeof input === "string" && input.startsWith("/")
              ? new URL(input, "http://localhost")
              : input,
            init,
          );
    return handleApiRequest(req, env ?? getEnv(), ctx);
  },
};

export type ApiAppType = typeof apiApp;
