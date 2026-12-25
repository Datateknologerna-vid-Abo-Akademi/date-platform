import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import type { AuthActor } from "@/platform/permissions";
import { hostnameFromHostHeader, isLocalHostname } from "@/platform/routing/local-host";
import {
  canActorUseAgentAccess,
  describeOauthRedirectUri,
  getCanonicalMcpResourceUrl,
  getGrantableScopeDescriptionsForActor,
  isDynamicOauthClientId,
  isLookalikeClientName,
  isValidMcpResourceIndicator,
  parseAgentScope,
} from "../policy";
import { getOauthClientByClientId, parseJsonStringArray } from "./shared";

export interface OauthAuthorizeRequestInput {
  client_id: string;
  redirect_uri: string;
  response_type: string;
  scope: string;
  state?: string;
  code_challenge: string;
  code_challenge_method: string;
  resource?: string;
  prompt?: string;
}

export function resolveCanonicalMcpResource(headers: Headers, siteUrl: string): string {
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

export function buildOauthErrorRedirect(
  redirectUri: string,
  error: string,
  state?: string,
): string {
  const target = new URL(redirectUri);
  target.searchParams.set("error", error);
  if (state) target.searchParams.set("state", state);
  return target.toString();
}

export async function resolveOauthAuthorizeContext(
  env: PlatformEnv,
  input: OauthAuthorizeRequestInput,
  actor: AuthActor,
  headers: Headers,
) {
  if (env.MCP_ENABLED === "false") {
    return { status: "disabled" as const };
  }
  if (!canActorUseAgentAccess(actor)) {
    return { status: "forbidden" as const };
  }
  const association = getAssociationConfig(env);
  const client = await getOauthClientByClientId(env, input.client_id);
  if (!client) return { status: "invalid_client" as const };

  const redirectUris = parseJsonStringArray(client.redirectUrisJson);
  const redirectDetails = describeOauthRedirectUri(input.redirect_uri);
  if (!redirectDetails || !redirectUris.includes(input.redirect_uri)) {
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

  const allowedClientScopes = new Set(parseJsonStringArray(client.allowedScopesJson));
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

  const isDynamicClient = isDynamicOauthClientId(client.clientId);
  const clientNameLooksLikeAssociation =
    isDynamicClient && isLookalikeClientName(client.name, association);

  return {
    status: "ok" as const,
    clientId: client.clientId,
    clientName: client.name,
    redirectUri: input.redirect_uri,
    redirectOrigin: redirectDetails.origin,
    redirectHost: redirectDetails.host,
    isDynamicClient,
    clientNameLooksLikeAssociation,
    scopes,
    associationName: association.name,
    mcpResourceUrl,
  };
}
