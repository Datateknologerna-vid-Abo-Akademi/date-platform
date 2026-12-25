import { Hono } from "hono";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import {
  normalizeRouteForTelemetry,
  notifyOperationalAlert,
  scrubPiiFromAlertText,
} from "@/platform/observability/alerts";
import { oauthApiRoutes } from "./routes/agentaccess";
import { eventsApiRoutes } from "./routes/events";
import { newsApiRoutes } from "./routes/news";
import { publicationsApiRoutes } from "./routes/publications";
import { uploadsApiRoutes } from "./routes/uploads";

/**
 * External HTTP API powered by Hono.
 * Mounted under `/api/*` by `src/server.ts` so public feeds, Better Auth endpoints,
 * webhooks, and third-party integrations have explicit, versioned HTTP boundaries.
 */
export const apiApp = new Hono<{ Bindings: PlatformEnv }>()
  .basePath("/api")
  .get("/v1/health", (c) => {
    const association = getAssociationConfig(c.env);
    return c.json({
      status: "ok",
      association: association.id,
      name: association.shortName,
      timestamp: new Date().toISOString(),
    });
  })
  .all("/auth/*", async (c) => {
    const { createAuth } = await import("@/platform/auth");
    const auth = createAuth(c.env);
    return auth.handler(c.req.raw);
  })
  .route("/v1/events", eventsApiRoutes)
  .route("/v1/news", newsApiRoutes)
  .route("/v1/publications", publicationsApiRoutes)
  .route("/v1/uploads", uploadsApiRoutes)
  .route("/v1/oauth", oauthApiRoutes);

apiApp.onError((err, c) => {
  const safePath = normalizeRouteForTelemetry(c.req.path);
  const message = scrubPiiFromAlertText(err instanceof Error ? err.message : String(err));
  console.error("api.unhandled_error", {
    path: safePath,
    message,
  });
  let executionCtx: Pick<ExecutionContext, "waitUntil"> | undefined;
  try {
    executionCtx = c.executionCtx;
  } catch {
    executionCtx = undefined;
  }
  notifyOperationalAlert(
    c.env,
    {
      event: "api.unhandled_error",
      summary: message,
      route: safePath,
      fingerprint: `api:${safePath}`,
    },
    executionCtx,
  );
  return c.json({ error: "Internal server error" }, 500);
});

export type ApiAppType = typeof apiApp;
