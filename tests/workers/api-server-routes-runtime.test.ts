import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { apiApp, matchApiServerRoute } from "@/api/app";
import { runApiHandler } from "@/api/runtime";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

async function dispatchAndInspect(
  request: Request,
  activeEnv: PlatformEnv = testEnv,
): Promise<{ routeId: string; params: Record<string, string>; response: Response }> {
  const url = new URL(request.url);
  const matched = matchApiServerRoute(url.pathname);
  expect(matched, `expected server route match for ${url.pathname}`).not.toBeNull();
  const response = await apiApp.fetch(request, activeEnv);
  return {
    routeId: matched?.routeId ?? "",
    params: matched?.params ?? {},
    response,
  };
}

describe("TanStack Start Server Routes /api/* dispatch", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  });

  it("dispatches all /api/* endpoints through their TanStack Start server routes with exact precedence", async () => {
    // 1. Health check
    const health = await dispatchAndInspect(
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
    const auth = await dispatchAndInspect(
      new Request("https://datateknologerna.org/api/auth/get-session"),
    );
    expect(auth.routeId).toBe("/api/auth/$");
    expect(auth.response.status).toBe(200);

    // 3. Events list, static feed.ics outranking $slug, and $slug detail
    const eventsList = await dispatchAndInspect(
      new Request("https://datateknologerna.org/api/v1/events"),
    );
    expect(eventsList.routeId).toBe("/api/v1/events/");
    expect(eventsList.response.status).toBe(200);
    expect((await eventsList.response.json()) as { events: unknown[] }).toEqual({ events: [] });

    const eventsIcs = await dispatchAndInspect(
      new Request("https://datateknologerna.org/api/v1/events/feed.ics"),
    );
    expect(eventsIcs.routeId).toBe("/api/v1/events/feed.ics");
    expect(eventsIcs.response.status).toBe(200);
    expect(eventsIcs.response.headers.get("content-type")).toBe("text/calendar; charset=utf-8");
    expect(await eventsIcs.response.text()).toContain("BEGIN:VCALENDAR");

    const eventDetail = await dispatchAndInspect(
      new Request("https://datateknologerna.org/api/v1/events/nonexistent-event"),
    );
    expect(eventDetail.routeId).toBe("/api/v1/events/$slug");
    expect(eventDetail.params.slug).toBe("nonexistent-event");
    expect(eventDetail.response.status).toBe(404);

    // 4. News list and Atom XML feed
    const newsList = await dispatchAndInspect(
      new Request("https://datateknologerna.org/api/v1/news"),
    );
    expect(newsList.routeId).toBe("/api/v1/news/");
    expect(newsList.response.status).toBe(200);
    expect((await newsList.response.json()) as { posts: unknown[] }).toEqual({ posts: [] });

    const newsFeed = await dispatchAndInspect(
      new Request("https://datateknologerna.org/api/v1/news/feed.xml"),
    );
    expect(newsFeed.routeId).toBe("/api/v1/news/feed.xml");
    expect(newsFeed.response.status).toBe(200);
    expect(newsFeed.response.headers.get("content-type")).toBe(
      "application/atom+xml; charset=utf-8",
    );
    expect(await newsFeed.response.text()).toContain("<feed");

    // 5. Publications file route (GET and HEAD)
    const pubGet = await dispatchAndInspect(
      new Request("https://datateknologerna.org/api/v1/publications/bladet/nr-1/file"),
    );
    expect(pubGet.routeId).toBe("/api/v1/publications/$collectionSlug/$issueSlug/file");
    expect(pubGet.params.collectionSlug).toBe("bladet");
    expect(pubGet.params.issueSlug).toBe("nr-1");
    expect(pubGet.response.status).toBe(404);

    const pubHead = await dispatchAndInspect(
      new Request("https://datateknologerna.org/api/v1/publications/bladet/nr-1/file", {
        method: "HEAD",
      }),
    );
    expect(pubHead.routeId).toBe("/api/v1/publications/$collectionSlug/$issueSlug/file");
    expect(pubHead.response.status).toBe(404);

    // 6. Uploads presign & finalize
    const presign = await dispatchAndInspect(
      new Request("https://datateknologerna.org/api/v1/uploads/presign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: "gallery" }),
      }),
    );
    expect(presign.routeId).toBe("/api/v1/uploads/presign");
    expect(presign.response.status).toBe(401);

    const finalize = await dispatchAndInspect(
      new Request("https://datateknologerna.org/api/v1/uploads/finalize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uploadToken: "not-a-uuid" }),
      }),
    );
    expect(finalize.routeId).toBe("/api/v1/uploads/finalize");
    expect(finalize.response.status).toBe(400);

    // 7. OAuth token, revoke, register, and register/$clientId (GET + DELETE)
    const oauthToken = await dispatchAndInspect(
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

    const oauthRevoke = await dispatchAndInspect(
      new Request("https://datateknologerna.org/api/v1/oauth/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: "",
      }),
    );
    expect(oauthRevoke.routeId).toBe("/api/v1/oauth/revoke");
    expect(oauthRevoke.response.status).toBe(400);

    const oauthRegister = await dispatchAndInspect(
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

    const oauthClientGet = await dispatchAndInspect(
      new Request("https://datateknologerna.org/api/v1/oauth/register/dcr_sample", {
        method: "GET",
      }),
    );
    expect(oauthClientGet.routeId).toBe("/api/v1/oauth/register/$clientId");
    expect(oauthClientGet.params.clientId).toBe("dcr_sample");
    expect(oauthClientGet.response.status).toBe(401);

    const oauthClientDelete = await dispatchAndInspect(
      new Request("https://datateknologerna.org/api/v1/oauth/register/dcr_sample", {
        method: "DELETE",
      }),
    );
    expect(oauthClientDelete.routeId).toBe("/api/v1/oauth/register/$clientId");
    expect(oauthClientDelete.response.status).toBe(401);
  });

  it("returns 404 JSON on unknown /api paths and 405 with Allow on disallowed HTTP methods", async () => {
    const unknown = await dispatchAndInspect(
      new Request("https://datateknologerna.org/api/v1/does-not-exist"),
    );
    expect(unknown.routeId).toBe("/api/$");
    expect(unknown.response.status).toBe(404);
    expect(await unknown.response.json()).toEqual({ error: "Not found" });

    const rootApi = await dispatchAndInspect(new Request("https://datateknologerna.org/api"));
    expect(rootApi.routeId).toBe("/api/");
    expect(rootApi.response.status).toBe(404);

    const badHealthMethod = await dispatchAndInspect(
      new Request("https://datateknologerna.org/api/v1/health", { method: "POST" }),
    );
    expect(badHealthMethod.response.status).toBe(405);
    expect(badHealthMethod.response.headers.get("allow")).toBe("GET, HEAD");

    const badPresignMethod = await dispatchAndInspect(
      new Request("https://datateknologerna.org/api/v1/uploads/presign", { method: "GET" }),
    );
    expect(badPresignMethod.response.status).toBe(405);
    expect(badPresignMethod.response.headers.get("allow")).toBe("POST");

    const badOauthClientMethod = await dispatchAndInspect(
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
