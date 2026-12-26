import { and, count, eq, gt, like } from "drizzle-orm";
import { verification } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { constantTimeEqualHashedStrings, randomHex, sha256Hex } from "@/platform/security/encoding";
import {
  DYNAMIC_OAUTH_CLIENT_ID_PREFIX,
  getAllScopeDescriptions,
  isSafeOauthRedirectUri,
  parseAgentScope,
} from "../policy";
import { agentOauthClients } from "../schema";
import { registerOauthClient } from "./oauth";
import {
  DCR_MAX_ACTIVE_CLIENTS,
  DCR_MAX_REDIRECT_URI_LENGTH,
  DCR_MAX_REDIRECT_URIS,
  DCR_TOKEN_TTL_SECONDS,
  getOauthClientByClientId,
  isDynamicClientRegistrationEnabled,
  oauthDcrTokenIdentifier,
  parseJsonStringArray,
} from "./shared";

/**
 * RFC 7591 Dynamic Client Registration for public PKCE MCP clients.
 */
export async function registerDynamicOauthClient(
  env: PlatformEnv,
  input: {
    clientName: string;
    redirectUris: string[];
    scope?: string;
    tokenEndpointAuthMethod?: string;
  },
): Promise<
  | {
      ok: true;
      clientId: string;
      clientName: string;
      redirectUris: string[];
      allowedScopes: string[];
      registrationAccessToken: string;
      createdAtSeconds: number;
    }
  | {
      ok: false;
      error: "registration_not_supported" | "invalid_redirect_uri" | "invalid_client_metadata";
      description: string;
    }
> {
  if (!(await isDynamicClientRegistrationEnabled(env))) {
    return {
      ok: false,
      error: "registration_not_supported",
      description: "Dynamic client registration is disabled for this association.",
    };
  }

  if (input.tokenEndpointAuthMethod && input.tokenEndpointAuthMethod !== "none") {
    return {
      ok: false,
      error: "invalid_client_metadata",
      description: "Only public PKCE clients (token_endpoint_auth_method=none) are supported.",
    };
  }

  const clientName = input.clientName.trim();
  if (!clientName || clientName.length > 120) {
    return {
      ok: false,
      error: "invalid_client_metadata",
      description: "client_name must be between 1 and 120 characters.",
    };
  }

  if (input.redirectUris.length > DCR_MAX_REDIRECT_URIS) {
    return {
      ok: false,
      error: "invalid_redirect_uri",
      description: `At most ${DCR_MAX_REDIRECT_URIS} redirect_uris are allowed.`,
    };
  }
  const redirectUris = Array.from(
    new Set(input.redirectUris.map((uri) => uri.trim()).filter(Boolean)),
  );
  if (
    redirectUris.length === 0 ||
    redirectUris.some((uri) => uri.length > DCR_MAX_REDIRECT_URI_LENGTH) ||
    !redirectUris.every(isSafeOauthRedirectUri)
  ) {
    return {
      ok: false,
      error: "invalid_redirect_uri",
      description: "All redirect_uris must use https:// or http://localhost / 127.0.0.1.",
    };
  }

  const db = createDb(env.DB);
  const [dcrCountRow] = await db
    .select({ total: count() })
    .from(agentOauthClients)
    .where(like(agentOauthClients.clientId, `${DYNAMIC_OAUTH_CLIENT_ID_PREFIX}%`));
  if (Number(dcrCountRow?.total ?? 0) >= DCR_MAX_ACTIVE_CLIENTS) {
    return {
      ok: false,
      error: "invalid_client_metadata",
      description: "Dynamic client registration limit reached for this association.",
    };
  }

  const association = getAssociationConfig(env);
  const allScopes = Object.keys(getAllScopeDescriptions(association));
  const requested = input.scope
    ? input.scope
        .split(/\s+/)
        .map((s) => s.trim())
        .filter(Boolean)
    : allScopes.filter((s) => s.startsWith("read:"));
  const allowedScopes = Array.from(
    new Set(requested.filter((s) => parseAgentScope(s, association) !== null)),
  );
  if (allowedScopes.length === 0) {
    return {
      ok: false,
      error: "invalid_client_metadata",
      description: "No valid scopes were requested for this association.",
    };
  }

  const clientId = `${DYNAMIC_OAUTH_CLIENT_ID_PREFIX}${randomHex(12)}`;
  const registrationAccessToken = `rat_${randomHex(24)}`;
  const tokenHash = await sha256Hex(registrationAccessToken);
  const now = new Date();

  await registerOauthClient(env, {
    clientId,
    name: clientName,
    redirectUris,
    allowedScopes,
    isPublic: true,
  });

  const dcrTokenIdentifier = oauthDcrTokenIdentifier(clientId);
  const expiresAt = new Date(now.getTime() + DCR_TOKEN_TTL_SECONDS * 1000);
  await db
    .insert(verification)
    .values({
      id: dcrTokenIdentifier,
      identifier: dcrTokenIdentifier,
      value: tokenHash,
      expiresAt,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: verification.id,
      set: {
        identifier: dcrTokenIdentifier,
        value: tokenHash,
        expiresAt,
        updatedAt: now,
      },
    });

  return {
    ok: true,
    clientId,
    clientName,
    redirectUris,
    allowedScopes,
    registrationAccessToken,
    createdAtSeconds: Math.floor(now.getTime() / 1000),
  };
}

export async function verifyDynamicRegistrationAccess(
  env: PlatformEnv,
  clientId: string,
  rawToken: string,
) {
  const trimmedToken = rawToken.trim();
  if (!trimmedToken) return null;
  const db = createDb(env.DB);
  const now = new Date();
  const rows = await db
    .select({
      value: verification.value,
      expiresAt: verification.expiresAt,
    })
    .from(verification)
    .where(
      and(
        eq(verification.identifier, oauthDcrTokenIdentifier(clientId)),
        gt(verification.expiresAt, now),
      ),
    )
    .limit(1);
  const stored = rows[0];
  if (!stored || stored.expiresAt.getTime() <= now.getTime()) return null;
  const candidateHash = await sha256Hex(trimmedToken);
  if (!(await constantTimeEqualHashedStrings(stored.value, candidateHash))) return null;
  const client = await getOauthClientByClientId(env, clientId);
  if (!client) return null;
  return {
    id: client.id,
    clientId: client.clientId,
    clientName: client.name,
    redirectUris: parseJsonStringArray(client.redirectUrisJson),
    allowedScopes: parseJsonStringArray(client.allowedScopesJson),
    createdAtSeconds: Math.floor(client.createdAt.getTime() / 1000),
  };
}
