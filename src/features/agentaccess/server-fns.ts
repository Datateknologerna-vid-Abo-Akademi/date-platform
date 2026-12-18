import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import {
  ForbiddenError,
  getCurrentActor,
  requireAnyPermission,
  requirePermission,
  UnauthorizedError,
} from "@/platform/auth/session";
import { getAssociationConfig, getEnv } from "@/platform/env";
import { hasPermission } from "@/platform/permissions";
import { hostnameFromHostHeader, isLocalHostname } from "@/platform/routing/local-host";
import {
  canActorUseAgentAccess,
  filterGrantableScopesForActor,
  getAllScopeDescriptions,
  getCanonicalMcpResourceUrl,
  getGrantableScopeDescriptionsForActor,
  isSafeOauthRedirectUri,
  isValidMcpResourceIndicator,
  parseAgentScope,
} from "./policy";
import {
  createOauthClientAdmin,
  deleteOauthClientAdmin,
  getOauthClientAdmin,
  getOauthClientByClientId,
  isDynamicClientRegistrationEnabled,
  issueOauthAuthorizationCode,
  listAgentAuditLogsAdminPage,
  listAgentHandleMappingsForActor,
  listAgentTokensAdminPage,
  listAgentTokensForUser,
  listOauthClientsAdminPage,
  mintPersonalAccessToken,
  revokeAgentTokenAdmin,
  revokePersonalAccessToken,
  setDynamicClientRegistrationEnabled,
  updateOauthClientAdmin,
} from "./service";

export const getAgentAccessOverviewFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  const current = await getCurrentActor(env, getRequestHeaders());
  if (!current) throw new UnauthorizedError();
  if (!canActorUseAgentAccess(current.actor)) {
    throw new ForbiddenError("Staff access is required for Agent Access.");
  }
  const association = getAssociationConfig(env);
  return {
    tokens: await listAgentTokensForUser(env, current.actor.id),
    scopes: getGrantableScopeDescriptionsForActor(current.actor, association),
    associationName: association.name,
    mcpEndpoint: `${association.siteUrl.replace(/\/+$/, "")}/mcp`,
  };
});

export const listAgentHandleMappingsFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) =>
    z
      .object({
        q: z.string().trim().max(100).optional(),
        tokenId: z.string().trim().max(100).optional(),
      })
      .parse(input ?? {}),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const current = await getCurrentActor(env, getRequestHeaders());
    if (!current) throw new UnauthorizedError();
    if (!canActorUseAgentAccess(current.actor)) {
      throw new ForbiddenError("Staff access is required for Agent Access.");
    }
    return listAgentHandleMappingsForActor(env, {
      actor: current.actor,
      actorId: current.actor.id,
      isSuperuser: current.actor.isSuperuser,
      canViewMembers: hasPermission(current.actor, "members.member.view"),
      q: data.q || undefined,
      tokenId: data.tokenId || undefined,
    });
  });

export const mintAgentTokenFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        name: z.string().trim().min(1).max(100),
        scopes: z.array(z.string().min(1)).min(1),
        ttlDays: z.number().int().min(1).max(90).default(30),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const current = await getCurrentActor(env, getRequestHeaders());
    if (!current) throw new UnauthorizedError();
    if (!canActorUseAgentAccess(current.actor)) {
      throw new ForbiddenError("Staff access is required for Agent Access.");
    }
    const association = getAssociationConfig(env);
    const allowedScopes = filterGrantableScopesForActor(data.scopes, current.actor, association);
    if (allowedScopes.length === 0) {
      return { ok: false as const, code: "no_valid_scopes" as const };
    }
    const expiresAt = new Date(Date.now() + data.ttlDays * 24 * 60 * 60 * 1000);
    return mintPersonalAccessToken(env, {
      userId: current.actor.id,
      name: data.name,
      scopes: allowedScopes,
      expiresAt,
    });
  });

export const revokeAgentTokenFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ tokenId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const current = await getCurrentActor(env, getRequestHeaders());
    if (!current) throw new UnauthorizedError();
    if (!canActorUseAgentAccess(current.actor)) {
      throw new ForbiddenError("Staff access is required for Agent Access.");
    }
    return { ok: await revokePersonalAccessToken(env, data.tokenId, current.actor.id) };
  });

const AuthorizeQuerySchema = z.object({
  client_id: z.string().min(1),
  redirect_uri: z.string().url(),
  response_type: z.string().default("code"),
  scope: z.string().default(""),
  state: z.string().optional(),
  code_challenge: z.string().min(1),
  code_challenge_method: z.string().default("S256"),
  resource: z.string().optional(),
  prompt: z.string().optional(),
});

function resolveCanonicalMcpResource(headers: Headers, siteUrl: string): string {
  const rawHost = headers.get("host")?.trim();
  if (rawHost && !/[\s/\\]/.test(rawHost)) {
    const forwardedProto = headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
    const hostname = hostnameFromHostHeader(rawHost);
    const proto =
      forwardedProto === "http" || forwardedProto === "https"
        ? forwardedProto
        : isLocalHostname(hostname)
          ? "http"
          : "https";
    try {
      return getCanonicalMcpResourceUrl(`${proto}://${rawHost}`);
    } catch {
      // Fallback to association siteUrl below.
    }
  }
  return getCanonicalMcpResourceUrl(siteUrl);
}

function buildOauthErrorRedirect(redirectUri: string, error: string, state?: string): string {
  const target = new URL(redirectUri);
  target.searchParams.set("error", error);
  if (state) target.searchParams.set("state", state);
  return target.toString();
}

async function authorizeContext(
  input: z.infer<typeof AuthorizeQuerySchema>,
  actor: NonNullable<Awaited<ReturnType<typeof getCurrentActor>>>["actor"],
  headers: Headers,
) {
  const env = getEnv();
  if (env.MCP_ENABLED === "false") {
    return { status: "disabled" as const };
  }
  if (!canActorUseAgentAccess(actor)) {
    return { status: "forbidden" as const };
  }
  const association = getAssociationConfig(env);
  const client = await getOauthClientByClientId(env, input.client_id);
  if (!client) return { status: "invalid_client" as const };

  const redirectUris = JSON.parse(client.redirectUrisJson) as string[];
  if (!isSafeOauthRedirectUri(input.redirect_uri) || !redirectUris.includes(input.redirect_uri)) {
    return { status: "invalid_redirect" as const };
  }

  const mcpResourceUrl = resolveCanonicalMcpResource(headers, association.siteUrl);
  if (
    input.resource !== undefined &&
    !isValidMcpResourceIndicator(input.resource, mcpResourceUrl)
  ) {
    return {
      status: "invalid_target" as const,
      redirectUrl: buildOauthErrorRedirect(input.redirect_uri, "invalid_target", input.state),
      mcpResourceUrl,
    };
  }

  if (input.response_type !== "code" || input.code_challenge_method !== "S256") {
    return { status: "invalid_request" as const };
  }

  const promptTokens = (input.prompt ?? "").trim().split(/\s+/).filter(Boolean);
  if (promptTokens.includes("none")) {
    return {
      status: "consent_required" as const,
      redirectUrl: buildOauthErrorRedirect(input.redirect_uri, "consent_required", input.state),
    };
  }

  const allowedClientScopes = new Set(JSON.parse(client.allowedScopesJson) as string[]);
  const grantableForActor = new Set(
    Object.keys(getGrantableScopeDescriptionsForActor(actor, association)),
  );
  const requested = input.scope.split(/\s+/).filter(Boolean);
  const scopes = Array.from(
    new Set(
      requested.filter(
        (scope) =>
          allowedClientScopes.has(scope) &&
          grantableForActor.has(scope) &&
          parseAgentScope(scope, association) !== null,
      ),
    ),
  );
  if (scopes.length === 0) return { status: "invalid_scope" as const };

  return {
    status: "ok" as const,
    clientName: client.name,
    scopes,
    associationName: association.name,
    mcpResourceUrl,
  };
}

export const getOauthAuthorizeContextFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => AuthorizeQuerySchema.parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    if (env.MCP_ENABLED === "false") {
      return { status: "disabled" as const };
    }
    const headers = getRequestHeaders();
    const promptTokens = (data.prompt ?? "").trim().split(/\s+/).filter(Boolean);
    if (promptTokens.includes("login")) {
      return { status: "login_required" as const, promptLogin: true };
    }
    const current = await getCurrentActor(env, headers).catch(() => null);
    if (!current) {
      if (promptTokens.includes("none")) {
        const client = await getOauthClientByClientId(env, data.client_id);
        if (client) {
          const redirectUris = JSON.parse(client.redirectUrisJson) as string[];
          if (
            isSafeOauthRedirectUri(data.redirect_uri) &&
            redirectUris.includes(data.redirect_uri)
          ) {
            return {
              status: "consent_required" as const,
              redirectUrl: buildOauthErrorRedirect(
                data.redirect_uri,
                "consent_required",
                data.state,
              ),
            };
          }
        }
      }
      return { status: "login_required" as const, promptLogin: false };
    }
    return authorizeContext(data, current.actor, headers);
  });

export const approveOauthAuthorizationFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    AuthorizeQuerySchema.extend({
      approvedScopes: z.array(z.string().min(1)).optional(),
    }).parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const current = await getCurrentActor(env, headers);
    if (!current) throw new UnauthorizedError();
    const context = await authorizeContext(data, current.actor, headers);
    if (context.status !== "ok") return context;

    const grantedScopes =
      data.approvedScopes !== undefined
        ? context.scopes.filter((scope) => data.approvedScopes?.includes(scope))
        : context.scopes;
    if (grantedScopes.length === 0) {
      return { status: "invalid_scope" as const };
    }

    const issued = await issueOauthAuthorizationCode(env, {
      userId: current.actor.id,
      clientId: data.client_id,
      redirectUri: data.redirect_uri,
      scopes: grantedScopes,
      codeChallenge: data.code_challenge,
      resource: context.mcpResourceUrl,
      canonicalResource: context.mcpResourceUrl,
    });
    if (!issued.ok) return { status: issued.code } as const;

    const target = new URL(data.redirect_uri);
    target.searchParams.set("code", issued.code);
    if (data.state) target.searchParams.set("state", data.state);
    return { status: "ok" as const, redirectUrl: target.toString() };
  });

const OauthClientAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  kind: z.enum(["all", "public", "confidential"]).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listOauthClientsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => OauthClientAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "agentaccess.client.view");
    return listOauthClientsAdminPage(env, data);
  });

export const getOauthClientAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "agentaccess.client.view");
    return getOauthClientAdmin(env, data.id);
  });

export const listOauthClientScopeOptionsAdminFn = createServerFn({ method: "GET" }).handler(
  async () => {
    const env = getEnv();
    await requireAnyPermission(env, getRequestHeaders(), [
      "agentaccess.client.view",
      "agentaccess.client.add",
    ]);
    return getAllScopeDescriptions(getAssociationConfig(env));
  },
);

export const getDynamicClientRegistrationAdminFn = createServerFn({ method: "GET" }).handler(
  async () => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "agentaccess.client.view");
    return { enabled: await isDynamicClientRegistrationEnabled(env) };
  },
);

const AgentTokenAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  status: z.enum(["all", "active", "revoked", "expired"]).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listAgentTokensAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => AgentTokenAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "agentaccess.token.view");
    return listAgentTokensAdminPage(env, data);
  });

const AgentAuditLogAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  outcome: z.string().trim().max(120).optional(),
  toolName: z.string().trim().max(200).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listAgentAuditLogsAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => AgentAuditLogAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "agentaccess.audit.view");
    return listAgentAuditLogsAdminPage(env, data);
  });

const AdminOauthClientSchema = z.object({
  clientId: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9._-]+$/)
    .min(3)
    .max(100)
    .optional(),
  name: z.string().trim().min(1).max(120),
  redirectUris: z.array(z.string().trim().min(1)).min(1).max(20),
  allowedScopes: z.array(z.string().trim().min(1)).min(1).max(50),
  isPublic: z.boolean().default(true),
  clientSecret: z.string().trim().max(200).optional(),
});

export const createOauthClientAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => AdminOauthClientSchema.parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "agentaccess.client.add");
    return createOauthClientAdmin(env, data);
  });

export const updateOauthClientAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    AdminOauthClientSchema.omit({ clientId: true })
      .extend({ id: z.string().min(1) })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "agentaccess.client.change");
    const { id, ...patch } = data;
    return updateOauthClientAdmin(env, id, patch);
  });

export const deleteOauthClientAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ id: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "agentaccess.client.delete");
    return deleteOauthClientAdmin(env, data.id);
  });

export const setDynamicClientRegistrationAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ enabled: z.boolean() }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "agentaccess.client.change");
    return setDynamicClientRegistrationEnabled(env, data.enabled);
  });

export const revokeAgentTokenAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ tokenId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "agentaccess.token.revoke");
    return { ok: await revokeAgentTokenAdmin(env, data.tokenId, actor.id) };
  });
