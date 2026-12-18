import { waitUntil } from "cloudflare:workers";
import { Hono } from "hono";
import {
  getAllScopeDescriptions,
  isValidMcpResourceIndicator,
  MCP_MAX_BODY_BYTES,
} from "@/features/agentaccess/policy";
import {
  deleteOauthClientAdmin,
  exchangeOauthAuthorizationCode,
  exchangeOauthRefreshToken,
  executeMcpJsonRpc,
  isDynamicClientRegistrationEnabled,
  registerDynamicOauthClient,
  revokeOauthToken,
  verifyAgentBearerToken,
  verifyDynamicRegistrationAccess,
} from "@/features/agentaccess/service";
import { consumeD1RateLimit } from "@/platform/auth/rate-limit";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
  Pragma: "no-cache",
} as const;

const INVALID_CLIENT_HEADERS = {
  ...NO_STORE_HEADERS,
  "WWW-Authenticate": 'Basic realm="oauth"',
} as const;

const DCR_MAX_BODY_BYTES = 16 * 1024;
const DCR_MAX_REDIRECT_URIS = 20;
const DCR_MAX_REDIRECT_URI_LENGTH = 500;
const DCR_RATE_LIMIT_MAX = 20;
const DCR_RATE_LIMIT_WINDOW_SECONDS = 60 * 60;
const OAUTH_TOKEN_RATE_LIMIT_MAX = 60;
const OAUTH_TOKEN_RATE_LIMIT_WINDOW_SECONDS = 60;
export const MCP_RATE_LIMIT_MAX = 60;
export const MCP_RATE_LIMIT_WINDOW_SECONDS = 60;

function isMcpDisabled(env: PlatformEnv): boolean {
  return env.MCP_ENABLED === "false";
}

function getClientIp(headers: Headers): string {
  const cfIp = headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || "unknown";
}

async function readBoundedBody(
  request: Request,
  maxBytes: number,
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false }> {
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredLength = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      return { ok: false };
    }
  }
  if (!request.body) {
    return { ok: true, bytes: new Uint8Array(0) };
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return { ok: false };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const rawBody = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    rawBody.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes: rawBody };
}

function parseBasicClientAuth(header: string): { clientId: string; clientSecret: string } | null {
  const match = /^Basic\s+(.+)$/i.exec(header.trim());
  if (!match?.[1]) return null;
  let decoded: string;
  try {
    decoded = atob(match[1].replace(/\s+/g, ""));
  } catch {
    return null;
  }
  const separator = decoded.indexOf(":");
  if (separator < 0) return null;
  const decodeComponent = (value: string): string => {
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  };
  return {
    clientId: decodeComponent(decoded.slice(0, separator)),
    clientSecret: decodeComponent(decoded.slice(separator + 1)),
  };
}

const OAUTH_FORM_MAX_BODY_BYTES = 64 * 1024;

async function parseOauthFormOrJson(request: Request): Promise<{
  params: Record<string, string>;
  resources: string[];
}> {
  const contentType = request.headers.get("Content-Type") ?? "";
  const params: Record<string, string> = {};
  const resources: string[] = [];

  const bodyRead = await readBoundedBody(request, OAUTH_FORM_MAX_BODY_BYTES);
  if (!bodyRead.ok) {
    return { params, resources };
  }
  const text = new TextDecoder().decode(bodyRead.bytes);

  if (contentType.includes("application/json")) {
    let body: unknown = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
    if (body && typeof body === "object" && !Array.isArray(body)) {
      for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
        if (k === "resource") {
          if (typeof v === "string") {
            resources.push(v);
            params[k] = v;
          } else if (Array.isArray(v)) {
            for (const item of v) {
              if (typeof item === "string") resources.push(item);
            }
          }
        } else if (typeof v === "string") {
          params[k] = v;
        }
      }
    }
  } else {
    const form = new URLSearchParams(text);
    for (const [k, v] of form.entries()) {
      if (k === "resource") {
        resources.push(v);
      }
      params[k] = v;
    }
  }

  return { params, resources };
}

function extractClientAuth(
  authHeader: string | undefined,
  params: Record<string, string>,
): { ok: true; clientId: string; clientSecret?: string } | { ok: false } {
  const isBasicHeader = authHeader ? /^Basic\s/i.test(authHeader.trim()) : false;
  const basicAuth = isBasicHeader && authHeader ? parseBasicClientAuth(authHeader) : null;
  if (isBasicHeader && !basicAuth) {
    return { ok: false };
  }

  let clientId = params.client_id ?? "";
  let clientSecret = params.client_secret;
  if (basicAuth) {
    if (clientId && clientId !== basicAuth.clientId) {
      return { ok: false };
    }
    if (params.client_secret !== undefined && params.client_secret.length > 0) {
      return { ok: false };
    }
    clientId = basicAuth.clientId;
    clientSecret = basicAuth.clientSecret;
  }

  return { ok: true, clientId, clientSecret };
}

function isAllowedMcpOrigin(request: Request, url: URL): boolean {
  const originHeader = request.headers.get("Origin");
  if (originHeader === null) return true;
  try {
    const parsedOrigin = new URL(originHeader);
    if (parsedOrigin.protocol !== "http:" && parsedOrigin.protocol !== "https:") {
      return false;
    }
    const expectedOrigin = `${url.protocol}//${(request.headers.get("Host") ?? url.host).trim().toLowerCase()}`;
    return parsedOrigin.origin.toLowerCase() === expectedOrigin;
  } catch {
    return false;
  }
}

/**
 * OAuth 2.1 Protected Resource + Authorization Server metadata & token exchange routes
 * (parity with `agentaccess/tests/test_oauth.py`).
 */
export const oauthApiRoutes = new Hono<{ Bindings: PlatformEnv }>()
  .use("*", async (c, next) => {
    if (isMcpDisabled(c.env)) {
      return c.json({ error: "not_found" }, 404, NO_STORE_HEADERS);
    }
    await next();
  })
  .post("/token", async (c) => {
    const tokenRate = await consumeD1RateLimit(c.env, {
      key: `oauth:token:${getClientIp(c.req.raw.headers)}`,
      limit: OAUTH_TOKEN_RATE_LIMIT_MAX,
      windowSeconds: OAUTH_TOKEN_RATE_LIMIT_WINDOW_SECONDS,
    });
    if (!tokenRate.allowed) {
      return c.json(
        {
          error: "temporarily_unavailable",
          error_description: "Too many token requests.",
        },
        429,
        {
          ...NO_STORE_HEADERS,
          "Retry-After": String(Math.max(1, tokenRate.retryAfterSeconds)),
        },
      );
    }

    const { params, resources } = await parseOauthFormOrJson(c.req.raw);
    const url = new URL(c.req.url);
    const canonicalResource = `${url.protocol}//${url.host}/mcp`;
    if (resources.length > 0 && !isValidMcpResourceIndicator(resources, canonicalResource)) {
      return c.json(
        {
          error: "invalid_target",
          error_description: "The resource indicator does not match the canonical MCP resource.",
        },
        400,
        NO_STORE_HEADERS,
      );
    }
    const resource = resources.length > 0 ? resources[0] : undefined;

    const grantType = params.grant_type ?? "";
    if (grantType !== "authorization_code" && grantType !== "refresh_token") {
      return c.json({ error: "unsupported_grant_type" }, 400, NO_STORE_HEADERS);
    }

    const clientAuth = extractClientAuth(c.req.header("Authorization"), params);
    if (!clientAuth.ok) {
      return c.json({ error: "invalid_client" }, 401, INVALID_CLIENT_HEADERS);
    }

    const result =
      grantType === "authorization_code"
        ? await exchangeOauthAuthorizationCode(c.env, {
            code: params.code ?? "",
            clientId: clientAuth.clientId,
            redirectUri: params.redirect_uri ?? "",
            codeVerifier: params.code_verifier ?? "",
            clientSecret: clientAuth.clientSecret,
            resource,
            canonicalResource,
          })
        : await exchangeOauthRefreshToken(c.env, {
            refreshToken: params.refresh_token ?? "",
            clientId: clientAuth.clientId,
            clientSecret: clientAuth.clientSecret,
            scope: params.scope,
            resource,
            canonicalResource,
          });

    if (!result.ok) {
      if (result.error === "invalid_client") {
        return c.json({ error: "invalid_client" }, 401, INVALID_CLIENT_HEADERS);
      }
      return c.json({ error: result.error }, 400, NO_STORE_HEADERS);
    }

    return c.json(
      {
        access_token: result.accessToken,
        refresh_token: result.refreshToken,
        token_type: result.tokenType,
        scope: result.scope,
        expires_in: result.expiresIn,
      },
      200,
      NO_STORE_HEADERS,
    );
  })
  .post("/revoke", async (c) => {
    const revokeRate = await consumeD1RateLimit(c.env, {
      key: `oauth:revoke:${getClientIp(c.req.raw.headers)}`,
      limit: OAUTH_TOKEN_RATE_LIMIT_MAX,
      windowSeconds: OAUTH_TOKEN_RATE_LIMIT_WINDOW_SECONDS,
    });
    if (!revokeRate.allowed) {
      return c.json(
        {
          error: "temporarily_unavailable",
          error_description: "Too many revocation requests.",
        },
        429,
        {
          ...NO_STORE_HEADERS,
          "Retry-After": String(Math.max(1, revokeRate.retryAfterSeconds)),
        },
      );
    }

    const { params } = await parseOauthFormOrJson(c.req.raw);
    const token = params.token ?? "";
    if (!token.trim()) {
      return c.json({ error: "invalid_request" }, 400, NO_STORE_HEADERS);
    }

    const clientAuth = extractClientAuth(c.req.header("Authorization"), params);
    if (!clientAuth.ok) {
      return c.json({ error: "invalid_client" }, 401, INVALID_CLIENT_HEADERS);
    }

    const revoked = await revokeOauthToken(c.env, {
      token,
      tokenTypeHint: params.token_type_hint,
      clientId: clientAuth.clientId || undefined,
      clientSecret: clientAuth.clientSecret,
    });
    if (!revoked.ok) {
      return c.json({ error: revoked.error }, 401, INVALID_CLIENT_HEADERS);
    }

    return c.json({}, 200, NO_STORE_HEADERS);
  })
  .post("/register", async (c) => {
    const dcrRate = await consumeD1RateLimit(c.env, {
      key: `oauth:dcr:${getClientIp(c.req.raw.headers)}`,
      limit: DCR_RATE_LIMIT_MAX,
      windowSeconds: DCR_RATE_LIMIT_WINDOW_SECONDS,
    });
    if (!dcrRate.allowed) {
      return c.json(
        {
          error: "too_many_requests",
          error_description: "Too many dynamic client registration requests.",
        },
        429,
        {
          ...NO_STORE_HEADERS,
          "Retry-After": String(Math.max(1, dcrRate.retryAfterSeconds)),
        },
      );
    }

    const bodyResult = await readBoundedBody(c.req.raw, DCR_MAX_BODY_BYTES);
    if (!bodyResult.ok) {
      return c.json(
        {
          error: "invalid_client_metadata",
          error_description: "Registration request body is too large.",
        },
        413,
        NO_STORE_HEADERS,
      );
    }

    let parsedBody: unknown;
    try {
      parsedBody = JSON.parse(new TextDecoder().decode(bodyResult.bytes));
    } catch {
      parsedBody = null;
    }
    if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
      return c.json(
        { error: "invalid_client_metadata", error_description: "JSON body required." },
        400,
        NO_STORE_HEADERS,
      );
    }
    const body = parsedBody as Record<string, unknown>;
    const clientName = typeof body.client_name === "string" ? body.client_name : "";
    if (!Array.isArray(body.redirect_uris) || body.redirect_uris.length > DCR_MAX_REDIRECT_URIS) {
      return c.json(
        {
          error: "invalid_redirect_uri",
          error_description: `redirect_uris must be an array of 1 to ${DCR_MAX_REDIRECT_URIS} URIs.`,
        },
        400,
        NO_STORE_HEADERS,
      );
    }
    const redirectUris: string[] = [];
    for (const item of body.redirect_uris) {
      if (typeof item !== "string" || item.trim().length > DCR_MAX_REDIRECT_URI_LENGTH) {
        return c.json(
          {
            error: "invalid_redirect_uri",
            error_description: `Each redirect URI must be a string up to ${DCR_MAX_REDIRECT_URI_LENGTH} characters.`,
          },
          400,
          NO_STORE_HEADERS,
        );
      }
      redirectUris.push(item);
    }
    const scope = typeof body.scope === "string" ? body.scope : undefined;
    const tokenEndpointAuthMethod =
      typeof body.token_endpoint_auth_method === "string"
        ? body.token_endpoint_auth_method
        : undefined;

    const registered = await registerDynamicOauthClient(c.env, {
      clientName,
      redirectUris,
      scope,
      tokenEndpointAuthMethod,
    });
    if (!registered.ok) {
      const status = registered.error === "registration_not_supported" ? 403 : 400;
      return c.json(
        { error: registered.error, error_description: registered.description },
        status,
        NO_STORE_HEADERS,
      );
    }

    const url = new URL(c.req.url);
    const origin = `${url.protocol}//${url.host}`;
    return c.json(
      {
        client_id: registered.clientId,
        client_id_issued_at: registered.createdAtSeconds,
        client_name: registered.clientName,
        redirect_uris: registered.redirectUris,
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        scope: registered.allowedScopes.join(" "),
        registration_access_token: registered.registrationAccessToken,
        registration_client_uri: `${origin}/api/v1/oauth/register/${registered.clientId}`,
      },
      201,
      NO_STORE_HEADERS,
    );
  })
  .get("/register/:clientId", async (c) => {
    const rate = await consumeD1RateLimit(c.env, {
      key: `oauth:dcr-manage:${getClientIp(c.req.raw.headers)}`,
      limit: OAUTH_TOKEN_RATE_LIMIT_MAX,
      windowSeconds: OAUTH_TOKEN_RATE_LIMIT_WINDOW_SECONDS,
    });
    if (!rate.allowed) {
      return c.json({ error: "too_many_requests" }, 429, {
        ...NO_STORE_HEADERS,
        "Retry-After": String(Math.max(1, rate.retryAfterSeconds)),
      });
    }
    const authHeader = c.req.header("Authorization") ?? "";
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (!match?.[1]) return c.json({ error: "invalid_token" }, 401, NO_STORE_HEADERS);
    const client = await verifyDynamicRegistrationAccess(c.env, c.req.param("clientId"), match[1]);
    if (!client) return c.json({ error: "invalid_token" }, 401, NO_STORE_HEADERS);
    const url = new URL(c.req.url);
    const origin = `${url.protocol}//${url.host}`;
    return c.json(
      {
        client_id: client.clientId,
        client_id_issued_at: client.createdAtSeconds,
        client_name: client.clientName,
        redirect_uris: client.redirectUris,
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        scope: client.allowedScopes.join(" "),
        registration_client_uri: `${origin}/api/v1/oauth/register/${client.clientId}`,
      },
      200,
      NO_STORE_HEADERS,
    );
  })
  .delete("/register/:clientId", async (c) => {
    const rate = await consumeD1RateLimit(c.env, {
      key: `oauth:dcr-manage:${getClientIp(c.req.raw.headers)}`,
      limit: OAUTH_TOKEN_RATE_LIMIT_MAX,
      windowSeconds: OAUTH_TOKEN_RATE_LIMIT_WINDOW_SECONDS,
    });
    if (!rate.allowed) {
      return c.json({ error: "too_many_requests" }, 429, {
        ...NO_STORE_HEADERS,
        "Retry-After": String(Math.max(1, rate.retryAfterSeconds)),
      });
    }
    const authHeader = c.req.header("Authorization") ?? "";
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (!match?.[1]) return c.json({ error: "invalid_token" }, 401, NO_STORE_HEADERS);
    const client = await verifyDynamicRegistrationAccess(c.env, c.req.param("clientId"), match[1]);
    if (!client) return c.json({ error: "invalid_token" }, 401, NO_STORE_HEADERS);
    await deleteOauthClientAdmin(c.env, client.id);
    return c.body(null, 204, NO_STORE_HEADERS);
  });

/**
 * Handles `/.well-known/oauth-protected-resource`, `/.well-known/oauth-protected-resource/mcp`,
 * `/.well-known/oauth-authorization-server`, and `/mcp` directly on the Worker root
 * (exact parity with `agentaccess/tests/test_mcp_protocol.py`).
 */
export async function handleAgentAccessRootRequest(
  request: Request,
  env: PlatformEnv,
): Promise<Response | null> {
  const url = new URL(request.url);
  const origin = `${url.protocol}//${url.host}`;

  const isProtectedResourcePath =
    url.pathname === "/.well-known/oauth-protected-resource" ||
    url.pathname === "/.well-known/oauth-protected-resource/mcp";
  const isAuthServerPath = url.pathname === "/.well-known/oauth-authorization-server";
  const isMcpPath = url.pathname === "/mcp";

  if (!isProtectedResourcePath && !isAuthServerPath && !isMcpPath) {
    return null;
  }

  if (isMcpDisabled(env)) {
    return Response.json(
      { error: { code: "not_found", message: "Not found" } },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }

  if (isProtectedResourcePath) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method Not Allowed", {
        status: 405,
        headers: { Allow: "GET, HEAD" },
      });
    }
    const association = getAssociationConfig(env);
    return Response.json(
      {
        resource: `${origin}/mcp`,
        authorization_servers: [origin],
        scopes_supported: Object.keys(getAllScopeDescriptions(association)),
        bearer_methods_supported: ["header"],
      },
      { headers: NO_STORE_HEADERS },
    );
  }

  if (isAuthServerPath) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method Not Allowed", {
        status: 405,
        headers: { Allow: "GET, HEAD" },
      });
    }
    const association = getAssociationConfig(env);
    const dcrEnabled = await isDynamicClientRegistrationEnabled(env);
    return Response.json(
      {
        issuer: origin,
        authorization_endpoint: `${origin}/oauth/authorize`,
        token_endpoint: `${origin}/api/v1/oauth/token`,
        revocation_endpoint: `${origin}/api/v1/oauth/revoke`,
        revocation_endpoint_auth_methods_supported: [
          "none",
          "client_secret_basic",
          "client_secret_post",
        ],
        ...(dcrEnabled ? { registration_endpoint: `${origin}/api/v1/oauth/register` } : {}),
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        token_endpoint_auth_methods_supported: [
          "none",
          "client_secret_basic",
          "client_secret_post",
        ],
        code_challenge_methods_supported: ["S256"],
        scopes_supported: Object.keys(getAllScopeDescriptions(association)),
      },
      { headers: NO_STORE_HEADERS },
    );
  }

  if (request.method !== "POST") {
    return new Response("Method Not Allowed", {
      status: 405,
      headers: { Allow: "POST" },
    });
  }

  if (!isAllowedMcpOrigin(request, url)) {
    return Response.json(
      {
        error: { code: "forbidden_origin", message: "Cross-origin MCP requests are not allowed." },
      },
      { status: 403, headers: NO_STORE_HEADERS },
    );
  }

  const authHeader = request.headers.get("Authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  const wwwAuthenticate = `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`;

  if (!match?.[1]) {
    return Response.json(
      { error: "Bearer token required" },
      { status: 401, headers: { ...NO_STORE_HEADERS, "WWW-Authenticate": wwwAuthenticate } },
    );
  }

  const resolved = await verifyAgentBearerToken(env, match[1], new Date(), waitUntil);
  if (!resolved) {
    return Response.json(
      { error: "Invalid or revoked bearer token" },
      { status: 401, headers: { ...NO_STORE_HEADERS, "WWW-Authenticate": wwwAuthenticate } },
    );
  }

  const mcpRate = await consumeD1RateLimit(env, {
    key: `mcp:token:${resolved.tokenId}`,
    limit: MCP_RATE_LIMIT_MAX,
    windowSeconds: MCP_RATE_LIMIT_WINDOW_SECONDS,
  });
  if (!mcpRate.allowed) {
    return Response.json(
      { error: { code: "rate_limited", message: "Rate limit exceeded." } },
      {
        status: 429,
        headers: {
          ...NO_STORE_HEADERS,
          "Retry-After": String(Math.max(1, mcpRate.retryAfterSeconds)),
        },
      },
    );
  }

  const bodyResult = await readBoundedBody(request, MCP_MAX_BODY_BYTES);
  if (!bodyResult.ok) {
    return Response.json(
      { error: "Payload Too Large" },
      { status: 413, headers: NO_STORE_HEADERS },
    );
  }

  let parsedRpc: unknown;
  try {
    parsedRpc = JSON.parse(new TextDecoder().decode(bodyResult.bytes));
  } catch {
    return Response.json(
      { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  if (!parsedRpc || typeof parsedRpc !== "object" || Array.isArray(parsedRpc)) {
    return Response.json(
      { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const rpc = parsedRpc as {
    jsonrpc?: string;
    id?: string | number | null;
    method?: string;
    params?: Record<string, unknown>;
  };

  if (rpc.method === "notifications/initialized") {
    return new Response(null, { status: 202, headers: NO_STORE_HEADERS });
  }

  const responsePayload = await executeMcpJsonRpc(env, resolved, rpc);
  return Response.json(responsePayload, { status: 200, headers: NO_STORE_HEADERS });
}
