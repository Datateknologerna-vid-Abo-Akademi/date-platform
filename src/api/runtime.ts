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

export function stripBodyForHead(request: Request, response: Response): Response {
  if (request.method.toUpperCase() !== "HEAD" || response.body === null) {
    return response;
  }
  return new Response(null, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

/**
 * Executes an external API handler with consistent PII-scrubbed error telemetry
 * and JSON 500 responses across TanStack Start server routes.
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
