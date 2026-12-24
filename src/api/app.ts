import { type AnyRoute, createRootRoute, createRouter } from "@tanstack/react-router";
import { getEnv, type PlatformEnv, runWithRequestEnv } from "@/platform/env";
import { Route as ApiSplatRoute } from "@/routes/api/$";
import { Route as ApiAuthSplatRoute } from "@/routes/api/auth/$";
import { Route as ApiIndexRoute } from "@/routes/api/index";
import { Route as ApiV1EventsSlugRoute } from "@/routes/api/v1/events/$slug";
import { Route as ApiV1EventsFeedIcsRoute } from "@/routes/api/v1/events/feed[.]ics";
import { Route as ApiV1EventsIndexRoute } from "@/routes/api/v1/events/index";
import { Route as ApiV1HealthRoute } from "@/routes/api/v1/health";
import { Route as ApiV1NewsFeedXmlRoute } from "@/routes/api/v1/news/feed[.]xml";
import { Route as ApiV1NewsIndexRoute } from "@/routes/api/v1/news/index";
import { Route as ApiV1OauthRegisterClientIdRoute } from "@/routes/api/v1/oauth/register/$clientId";
import { Route as ApiV1OauthRegisterIndexRoute } from "@/routes/api/v1/oauth/register/index";
import { Route as ApiV1OauthRevokeRoute } from "@/routes/api/v1/oauth/revoke";
import { Route as ApiV1OauthTokenRoute } from "@/routes/api/v1/oauth/token";
import { Route as ApiV1PublicationFileRoute } from "@/routes/api/v1/publications/$collectionSlug/$issueSlug/file";
import { Route as ApiV1UploadsFinalizeRoute } from "@/routes/api/v1/uploads/finalize";
import { Route as ApiV1UploadsPresignRoute } from "@/routes/api/v1/uploads/presign";
import { apiNotFoundResponse, runApiHandler, stripBodyForHead } from "./runtime";

type ServerRouteHandlerFn = (ctx: {
  request: Request;
  params: Record<string, string>;
  pathname: string;
}) => Promise<Response> | Response;

function mountApiRoute(
  route: { update: (options: never) => unknown },
  path: string,
  rootRoute: AnyRoute,
): AnyRoute {
  return route.update({
    id: path,
    path,
    getParentRoute: () => rootRoute,
  } as never) as AnyRoute;
}

function buildApiServerRouter() {
  const rootRoute = createRootRoute() as unknown as AnyRoute;
  const children: AnyRoute[] = [
    mountApiRoute(ApiIndexRoute, "/api/", rootRoute),
    mountApiRoute(ApiSplatRoute, "/api/$", rootRoute),
    mountApiRoute(ApiAuthSplatRoute, "/api/auth/$", rootRoute),
    mountApiRoute(ApiV1HealthRoute, "/api/v1/health", rootRoute),
    mountApiRoute(ApiV1EventsIndexRoute, "/api/v1/events/", rootRoute),
    mountApiRoute(ApiV1EventsFeedIcsRoute, "/api/v1/events/feed.ics", rootRoute),
    mountApiRoute(ApiV1EventsSlugRoute, "/api/v1/events/$slug", rootRoute),
    mountApiRoute(ApiV1NewsIndexRoute, "/api/v1/news/", rootRoute),
    mountApiRoute(ApiV1NewsFeedXmlRoute, "/api/v1/news/feed.xml", rootRoute),
    mountApiRoute(
      ApiV1PublicationFileRoute,
      "/api/v1/publications/$collectionSlug/$issueSlug/file",
      rootRoute,
    ),
    mountApiRoute(ApiV1UploadsPresignRoute, "/api/v1/uploads/presign", rootRoute),
    mountApiRoute(ApiV1UploadsFinalizeRoute, "/api/v1/uploads/finalize", rootRoute),
    mountApiRoute(ApiV1OauthTokenRoute, "/api/v1/oauth/token", rootRoute),
    mountApiRoute(ApiV1OauthRevokeRoute, "/api/v1/oauth/revoke", rootRoute),
    mountApiRoute(ApiV1OauthRegisterIndexRoute, "/api/v1/oauth/register/", rootRoute),
    mountApiRoute(ApiV1OauthRegisterClientIdRoute, "/api/v1/oauth/register/$clientId", rootRoute),
  ];
  return createRouter({ routeTree: rootRoute.addChildren(children) });
}

const apiServerRouter = buildApiServerRouter();

/**
 * Matches a pathname against the real TanStack Start Server Routes mounted under
 * `src/routes/api/*`. Read-only lookup against the static route tree.
 */
export function matchApiServerRoute(pathname: string): {
  routeId: string;
  params: Record<string, string>;
  handlers: Record<string, ServerRouteHandlerFn>;
} | null {
  const [, rawParams, foundRoute] = apiServerRouter.getMatchedRoutes(pathname);
  if (!foundRoute || rawParams["**"] !== undefined) {
    return null;
  }
  const server = (
    foundRoute.options as { server?: { handlers?: Record<string, ServerRouteHandlerFn> } }
  )?.server;
  if (!server?.handlers) {
    return null;
  }
  return {
    routeId: foundRoute.id,
    params: rawParams as Record<string, string>,
    handlers: server.handlers,
  };
}

/**
 * Dispatches an `/api/*` request directly through the real TanStack Start Server
 * Routes under `src/routes/api/*` inside `runWithRequestEnv`. Used by Workers
 * runtime tests and `tests/workers/test-worker.ts` without booting Vite SSR.
 */
export async function handleApiRequest(
  request: Request,
  env: PlatformEnv,
  ctx?: Pick<ExecutionContext, "waitUntil">,
): Promise<Response> {
  return runWithRequestEnv(
    env,
    async () => {
      const url = new URL(request.url);
      let matched: ReturnType<typeof matchApiServerRoute>;
      try {
        matched = matchApiServerRoute(url.pathname);
      } catch {
        return Response.json({ error: "Bad request" }, { status: 400 });
      }
      if (!matched) {
        return apiNotFoundResponse();
      }
      const method = request.method.toUpperCase();
      const handler =
        method === "HEAD"
          ? (matched.handlers.HEAD ?? matched.handlers.GET ?? matched.handlers.ANY)
          : (matched.handlers[method] ?? matched.handlers.ANY);
      if (!handler) {
        return apiNotFoundResponse();
      }
      const response = await runApiHandler(
        request,
        () =>
          handler({
            request,
            params: matched.params,
            pathname: url.pathname,
          }),
        env,
        ctx,
      );
      return stripBodyForHead(request, response);
    },
    ctx,
  );
}

/**
 * Lightweight zero-Hono `{ fetch, request }` facade over `handleApiRequest`
 * backed by the single-source-of-truth TanStack Start Server Routes in `src/routes/api/*`.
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
