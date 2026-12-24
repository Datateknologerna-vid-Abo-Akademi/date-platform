import { applyD1Migrations, env } from "cloudflare:test";
import { type AnyRoute, createRootRoute, createRouter } from "@tanstack/react-router";
import { beforeAll, describe, expect, it } from "vitest";
import { runApiHandler } from "@/api/app";
import { type PlatformEnv, runWithRequestEnv } from "@/platform/env";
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

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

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

function createApiTestRouter() {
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

/**
 * Mirrors TanStack Start's `handleServerRoutes` dispatch logic against the real
 * `src/routes/api/*` Server Route definitions and `runWithRequestEnv`.
 */
async function dispatchViaTanStackServerRoutes(
  router: ReturnType<typeof createApiTestRouter>,
  request: Request,
  activeEnv: PlatformEnv = testEnv,
): Promise<{ routeId: string; params: Record<string, string>; response: Response }> {
  const url = new URL(request.url);
  const [, rawParams, foundRoute] = router.getMatchedRoutes(url.pathname);
  expect(foundRoute, `expected route match for ${url.pathname}`).toBeDefined();
  expect(rawParams["**"], `expected exact match for ${url.pathname}`).toBeUndefined();

  const server = (
    foundRoute?.options as { server?: { handlers?: Record<string, ServerRouteHandlerFn> } }
  )?.server;
  const handlers = server?.handlers;
  expect(handlers, `expected server.handlers on ${foundRoute?.id}`).toBeDefined();

  const method = request.method.toUpperCase();
  const handler =
    method === "HEAD"
      ? (handlers?.HEAD ?? handlers?.GET ?? handlers?.ANY)
      : (handlers?.[method] ?? handlers?.ANY);
  expect(handler, `expected handler for ${method} ${url.pathname}`).toBeTypeOf("function");

  let response = await runWithRequestEnv(activeEnv, () =>
    (handler as ServerRouteHandlerFn)({
      request,
      params: rawParams as Record<string, string>,
      pathname: url.pathname,
    }),
  );
  if (method === "HEAD" && response.body !== null) {
    response = new Response(null, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  }
  return {
    routeId: foundRoute?.id ?? "",
    params: rawParams as Record<string, string>,
    response,
  };
}

describe("TanStack Start Server Routes /api/* dispatch", () => {
  const router = createApiTestRouter();

  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  });

  it("dispatches all /api/* endpoints through their TanStack Start server routes with exact precedence", async () => {
    // 1. Health check
    const health = await dispatchViaTanStackServerRoutes(
      router,
      new Request("https://datateknologerna.org/api/v1/health"),
    );
    expect(health.routeId).toBe("/api/v1/health");
    expect(health.response.status).toBe(200);
    expect((await health.response.json()) as { status: string; association: string }).toMatchObject(
      {
        status: "ok",
        association: "date",
      },
    );

    // 2. Better Auth splat route
    const auth = await dispatchViaTanStackServerRoutes(
      router,
      new Request("https://datateknologerna.org/api/auth/get-session"),
    );
    expect(auth.routeId).toBe("/api/auth/$");
    expect(auth.response.status).toBe(200);

    // 3. Events list, static feed.ics outranking $slug, and $slug detail
    const eventsList = await dispatchViaTanStackServerRoutes(
      router,
      new Request("https://datateknologerna.org/api/v1/events"),
    );
    expect(eventsList.routeId).toBe("/api/v1/events/");
    expect(eventsList.response.status).toBe(200);
    expect((await eventsList.response.json()) as { events: unknown[] }).toEqual({ events: [] });

    const eventsIcs = await dispatchViaTanStackServerRoutes(
      router,
      new Request("https://datateknologerna.org/api/v1/events/feed.ics"),
    );
    expect(eventsIcs.routeId).toBe("/api/v1/events/feed.ics");
    expect(eventsIcs.response.status).toBe(200);
    expect(eventsIcs.response.headers.get("content-type")).toBe("text/calendar; charset=utf-8");
    expect(await eventsIcs.response.text()).toContain("BEGIN:VCALENDAR");

    const eventDetail = await dispatchViaTanStackServerRoutes(
      router,
      new Request("https://datateknologerna.org/api/v1/events/nonexistent-event"),
    );
    expect(eventDetail.routeId).toBe("/api/v1/events/$slug");
    expect(eventDetail.params.slug).toBe("nonexistent-event");
    expect(eventDetail.response.status).toBe(404);

    // 4. News list and Atom XML feed
    const newsList = await dispatchViaTanStackServerRoutes(
      router,
      new Request("https://datateknologerna.org/api/v1/news"),
    );
    expect(newsList.routeId).toBe("/api/v1/news/");
    expect(newsList.response.status).toBe(200);
    expect((await newsList.response.json()) as { posts: unknown[] }).toEqual({ posts: [] });

    const newsFeed = await dispatchViaTanStackServerRoutes(
      router,
      new Request("https://datateknologerna.org/api/v1/news/feed.xml"),
    );
    expect(newsFeed.routeId).toBe("/api/v1/news/feed.xml");
    expect(newsFeed.response.status).toBe(200);
    expect(newsFeed.response.headers.get("content-type")).toBe(
      "application/atom+xml; charset=utf-8",
    );
    expect(await newsFeed.response.text()).toContain("<feed");

    // 5. Publications file route (GET and HEAD)
    const pubGet = await dispatchViaTanStackServerRoutes(
      router,
      new Request("https://datateknologerna.org/api/v1/publications/bladet/nr-1/file"),
    );
    expect(pubGet.routeId).toBe("/api/v1/publications/$collectionSlug/$issueSlug/file");
    expect(pubGet.params.collectionSlug).toBe("bladet");
    expect(pubGet.params.issueSlug).toBe("nr-1");
    expect(pubGet.response.status).toBe(404);

    const pubHead = await dispatchViaTanStackServerRoutes(
      router,
      new Request("https://datateknologerna.org/api/v1/publications/bladet/nr-1/file", {
        method: "HEAD",
      }),
    );
    expect(pubHead.routeId).toBe("/api/v1/publications/$collectionSlug/$issueSlug/file");
    expect(pubHead.response.status).toBe(404);

    // 6. Uploads presign & finalize
    const presign = await dispatchViaTanStackServerRoutes(
      router,
      new Request("https://datateknologerna.org/api/v1/uploads/presign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: "gallery" }),
      }),
    );
    expect(presign.routeId).toBe("/api/v1/uploads/presign");
    expect(presign.response.status).toBe(401);

    const finalize = await dispatchViaTanStackServerRoutes(
      router,
      new Request("https://datateknologerna.org/api/v1/uploads/finalize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uploadToken: "not-a-uuid" }),
      }),
    );
    expect(finalize.routeId).toBe("/api/v1/uploads/finalize");
    expect(finalize.response.status).toBe(400);

    // 7. OAuth token, revoke, register, and register/$clientId (GET + DELETE)
    const oauthToken = await dispatchViaTanStackServerRoutes(
      router,
      new Request("https://datateknologerna.org/api/v1/oauth/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: "grant_type=client_credentials",
      }),
    );
    expect(oauthToken.routeId).toBe("/api/v1/oauth/token");
    expect(oauthToken.response.status).toBe(400);
    expect((await oauthToken.response.json()) as { error: string }).toEqual({
      error: "unsupported_grant_type",
    });

    const oauthRevoke = await dispatchViaTanStackServerRoutes(
      router,
      new Request("https://datateknologerna.org/api/v1/oauth/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: "",
      }),
    );
    expect(oauthRevoke.routeId).toBe("/api/v1/oauth/revoke");
    expect(oauthRevoke.response.status).toBe(400);

    const oauthRegister = await dispatchViaTanStackServerRoutes(
      router,
      new Request("https://datateknologerna.org/api/v1/oauth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: "Test Client",
          redirect_uris: ["http://127.0.0.1:4321/cb"],
        }),
      }),
    );
    expect(oauthRegister.routeId).toBe("/api/v1/oauth/register/");
    expect(oauthRegister.response.status).toBe(403);

    const oauthClientGet = await dispatchViaTanStackServerRoutes(
      router,
      new Request("https://datateknologerna.org/api/v1/oauth/register/dcr_sample", {
        method: "GET",
      }),
    );
    expect(oauthClientGet.routeId).toBe("/api/v1/oauth/register/$clientId");
    expect(oauthClientGet.params.clientId).toBe("dcr_sample");
    expect(oauthClientGet.response.status).toBe(401);

    const oauthClientDelete = await dispatchViaTanStackServerRoutes(
      router,
      new Request("https://datateknologerna.org/api/v1/oauth/register/dcr_sample", {
        method: "DELETE",
      }),
    );
    expect(oauthClientDelete.routeId).toBe("/api/v1/oauth/register/$clientId");
    expect(oauthClientDelete.response.status).toBe(401);
  });

  it("returns 404 JSON on unknown /api paths and 405 with Allow on disallowed HTTP methods", async () => {
    const unknown = await dispatchViaTanStackServerRoutes(
      router,
      new Request("https://datateknologerna.org/api/v1/does-not-exist"),
    );
    expect(unknown.routeId).toBe("/api/$");
    expect(unknown.response.status).toBe(404);
    expect(await unknown.response.json()).toEqual({ error: "Not found" });

    const rootApi = await dispatchViaTanStackServerRoutes(
      router,
      new Request("https://datateknologerna.org/api"),
    );
    expect(rootApi.routeId).toBe("/api/");
    expect(rootApi.response.status).toBe(404);

    const badHealthMethod = await dispatchViaTanStackServerRoutes(
      router,
      new Request("https://datateknologerna.org/api/v1/health", { method: "POST" }),
    );
    expect(badHealthMethod.response.status).toBe(405);
    expect(badHealthMethod.response.headers.get("allow")).toBe("GET, HEAD");

    const badPresignMethod = await dispatchViaTanStackServerRoutes(
      router,
      new Request("https://datateknologerna.org/api/v1/uploads/presign", { method: "GET" }),
    );
    expect(badPresignMethod.response.status).toBe(405);
    expect(badPresignMethod.response.headers.get("allow")).toBe("POST");

    const badOauthClientMethod = await dispatchViaTanStackServerRoutes(
      router,
      new Request("https://datateknologerna.org/api/v1/oauth/register/dcr_1", { method: "PUT" }),
    );
    expect(badOauthClientMethod.response.status).toBe(405);
    expect(badOauthClientMethod.response.headers.get("allow")).toBe("GET, HEAD, DELETE");
  });

  it("catches unhandled API errors and returns 500 JSON with private no-store", async () => {
    const res = await runApiHandler(
      new Request("https://datateknologerna.org/api/v1/events"),
      () => {
        throw new Error("boom for member@example.org");
      },
      testEnv,
    );
    expect(res.status).toBe(500);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await res.json()).toEqual({ error: "Internal server error" });
  });
});
