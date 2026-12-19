import { and, eq, gt, isNull } from "drizzle-orm";
import { verification } from "@/platform/auth/schema";
import { loadActorByUserId } from "@/platform/auth/session";
import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { constantTimeEqualHashedStrings, randomHex, sha256Hex } from "@/platform/security/encoding";
import {
  canActorUseAgentAccess,
  filterGrantableScopesForActor,
  isSafeOauthRedirectUri,
  isValidMcpResourceIndicator,
  parseAgentScope,
  verifyPkceS256,
} from "../policy";
import { agentAccessTokens, agentOauthClients } from "../schema";
import {
  hashOauthClientSecret,
  oauthClientRefreshPrefixWhere,
  oauthRefreshIdentifier,
  oauthUsedRefreshIdentifier,
  parseJsonStringArray,
  revokeOauthRefreshTokensForUserClient,
  type StoredOauthRefreshToken,
} from "./shared";
import { mintPersonalAccessToken } from "./tokens";

export { isSafeOauthRedirectUri };

const OAUTH_ACCESS_TOKEN_TTL_SECONDS = 3600;
const OAUTH_REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

interface PendingOauthCode {
  userId: string;
  clientId: string;
  redirectUri: string;
  scopes: string[];
  codeChallenge: string;
  resource?: string | null;
  createdAt: number;
}

/**
 * Registers an OAuth2 client (public PKCE or confidential) in D1.
 */
export async function registerOauthClient(
  env: PlatformEnv,
  input: {
    clientId: string;
    name: string;
    redirectUris: string[];
    allowedScopes: string[];
    isPublic?: boolean;
    clientSecretHash?: string | null;
  },
) {
  const db = createDb(env.DB);
  const id = crypto.randomUUID();
  await db.insert(agentOauthClients).values({
    id,
    clientId: input.clientId,
    name: input.name,
    redirectUrisJson: JSON.stringify(input.redirectUris),
    allowedScopesJson: JSON.stringify(input.allowedScopes),
    isPublic: input.isPublic ?? true,
    clientSecretHash: input.clientSecretHash ?? null,
    createdAt: new Date(),
  });
  return { id, clientId: input.clientId };
}

async function issueOauthRefreshToken(
  db: ReturnType<typeof createDb>,
  input: {
    userId: string;
    clientId: string;
    scopes: string[];
    resource: string | null;
  },
): Promise<string> {
  const rawRefreshToken = `dtr_${randomHex(32)}`;
  const tokenHash = await sha256Hex(rawRefreshToken);
  const now = new Date();
  const payload: StoredOauthRefreshToken = {
    userId: input.userId,
    clientId: input.clientId,
    scopes: input.scopes,
    resource: input.resource,
    createdAt: now.getTime(),
  };
  await db.insert(verification).values({
    id: `oauth_rt:${tokenHash}`,
    identifier: oauthRefreshIdentifier(input.clientId, input.userId),
    value: JSON.stringify(payload),
    expiresAt: new Date(now.getTime() + OAUTH_REFRESH_TOKEN_TTL_MS),
    createdAt: now,
    updatedAt: now,
  });
  return rawRefreshToken;
}

/**
 * Issues a single-use OAuth 2.1 PKCE S256 authorization code stored in D1 `verification` (5m TTL).
 */
export async function issueOauthAuthorizationCode(
  env: PlatformEnv,
  input: {
    userId: string;
    clientId: string;
    redirectUri: string;
    scopes: string[];
    codeChallenge: string;
    resource?: string;
    canonicalResource?: string;
  },
): Promise<
  | { ok: true; code: string }
  | {
      ok: false;
      code: "unknown_client" | "invalid_redirect_uri" | "invalid_scope" | "invalid_target";
    }
> {
  const db = createDb(env.DB);
  const client = await db.query.agentOauthClients.findFirst({
    where: eq(agentOauthClients.clientId, input.clientId),
  });
  if (!client) return { ok: false, code: "unknown_client" };

  const redirectUris = parseJsonStringArray(client.redirectUrisJson);
  if (!redirectUris.includes(input.redirectUri)) {
    return { ok: false, code: "invalid_redirect_uri" };
  }

  if (
    input.resource !== undefined &&
    input.canonicalResource &&
    !isValidMcpResourceIndicator(input.resource, input.canonicalResource)
  ) {
    return { ok: false, code: "invalid_target" };
  }

  const association = getAssociationConfig(env);
  const allowedClientScopes = new Set(parseJsonStringArray(client.allowedScopesJson));
  const grantedScopes = input.scopes.filter(
    (s) => allowedClientScopes.has(s) && parseAgentScope(s, association) !== null,
  );
  if (grantedScopes.length === 0) {
    return { ok: false, code: "invalid_scope" };
  }

  const code = randomHex(20);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 300_000);
  const boundResource = input.resource ?? input.canonicalResource ?? null;
  const payload: PendingOauthCode = {
    userId: input.userId,
    clientId: input.clientId,
    redirectUri: input.redirectUri,
    scopes: grantedScopes,
    codeChallenge: input.codeChallenge,
    resource: boundResource,
    createdAt: now.getTime(),
  };
  const codeHash = await sha256Hex(code);
  await db.insert(verification).values({
    id: `oauth_code:${codeHash}`,
    identifier: "oauth_code",
    value: JSON.stringify(payload),
    expiresAt,
    createdAt: now,
    updatedAt: now,
  });
  return { ok: true, code };
}

/**
 * Exchanges a single-use PKCE S256 authorization code for a scoped Bearer access token
 * and a rotatable refresh token. Confidential clients must present their client secret,
 * which is verified against the stored hash in constant time. The code is atomically
 * consumed in D1 via `DELETE ... RETURNING` so concurrent replays fail.
 */
export async function exchangeOauthAuthorizationCode(
  env: PlatformEnv,
  input: {
    code: string;
    clientId: string;
    redirectUri: string;
    codeVerifier: string;
    clientSecret?: string;
    resource?: string;
    canonicalResource?: string;
  },
): Promise<
  | {
      ok: true;
      accessToken: string;
      refreshToken: string;
      tokenType: "Bearer";
      scope: string;
      expiresIn: number;
    }
  | { ok: false; error: "invalid_grant" | "invalid_client" | "invalid_target" }
> {
  const trimmedCode = input.code.trim();
  if (!trimmedCode) return { ok: false, error: "invalid_grant" };

  const db = createDb(env.DB);
  const client = await db.query.agentOauthClients.findFirst({
    where: eq(agentOauthClients.clientId, input.clientId),
  });
  if (!client) return { ok: false, error: "invalid_client" };

  if (!client.isPublic) {
    const providedSecret = input.clientSecret ?? "";
    if (!providedSecret || !client.clientSecretHash) {
      return { ok: false, error: "invalid_client" };
    }
    const candidateHash = await hashOauthClientSecret(providedSecret);
    if (!(await constantTimeEqualHashedStrings(client.clientSecretHash, candidateHash))) {
      return { ok: false, error: "invalid_client" };
    }
  }

  if (
    input.resource !== undefined &&
    input.canonicalResource &&
    !isValidMcpResourceIndicator(input.resource, input.canonicalResource)
  ) {
    return { ok: false, error: "invalid_target" };
  }

  const now = new Date();
  const codeHash = await sha256Hex(trimmedCode);
  const consumed = await db
    .delete(verification)
    .where(
      and(
        eq(verification.id, `oauth_code:${codeHash}`),
        eq(verification.identifier, "oauth_code"),
        gt(verification.expiresAt, now),
      ),
    )
    .returning({ value: verification.value });

  const raw = consumed[0]?.value;
  if (!raw) return { ok: false, error: "invalid_grant" };

  let pending: PendingOauthCode;
  try {
    pending = JSON.parse(raw) as PendingOauthCode;
  } catch {
    return { ok: false, error: "invalid_grant" };
  }

  if (pending.clientId !== input.clientId || pending.redirectUri !== input.redirectUri) {
    return { ok: false, error: "invalid_grant" };
  }

  if (pending.resource) {
    if (
      input.canonicalResource &&
      !isValidMcpResourceIndicator(pending.resource, input.canonicalResource)
    ) {
      return { ok: false, error: "invalid_target" };
    }
    if (
      input.resource !== undefined &&
      !isValidMcpResourceIndicator(input.resource, pending.resource)
    ) {
      return { ok: false, error: "invalid_target" };
    }
  }

  const currentRedirectUris = parseJsonStringArray(client.redirectUrisJson);
  if (!currentRedirectUris.includes(pending.redirectUri)) {
    return { ok: false, error: "invalid_grant" };
  }

  const owner = await loadActorByUserId(env, pending.userId);
  if (!owner || !canActorUseAgentAccess(owner.actor)) {
    return { ok: false, error: "invalid_grant" };
  }

  const currentAllowedScopes = new Set(parseJsonStringArray(client.allowedScopesJson));
  const association = getAssociationConfig(env);
  const validForActor = new Set(
    filterGrantableScopesForActor(pending.scopes, owner.actor, association),
  );
  if (
    pending.scopes.length === 0 ||
    !pending.scopes.every((scope) => currentAllowedScopes.has(scope) && validForActor.has(scope))
  ) {
    return { ok: false, error: "invalid_grant" };
  }

  const pkceOk = await verifyPkceS256(input.codeVerifier, pending.codeChallenge);
  if (!pkceOk) return { ok: false, error: "invalid_grant" };

  const expiresIn = OAUTH_ACCESS_TOKEN_TTL_SECONDS;
  const minted = await mintPersonalAccessToken(env, {
    userId: pending.userId,
    clientId: pending.clientId,
    name: `OAuth:${pending.clientId}`,
    scopes: pending.scopes,
    expiresAt: new Date(Date.now() + expiresIn * 1000),
  });
  if (!minted.ok) return { ok: false, error: "invalid_grant" };

  const refreshToken = await issueOauthRefreshToken(db, {
    userId: pending.userId,
    clientId: pending.clientId,
    scopes: minted.grantedScopes,
    resource: pending.resource ?? input.canonicalResource ?? null,
  });

  return {
    ok: true,
    accessToken: minted.rawToken,
    refreshToken,
    tokenType: "Bearer",
    scope: minted.grantedScopes.join(" "),
    expiresIn,
  };
}

/**
 * Rotates a single-use OAuth 2.1 refresh token stored hashed in D1 `verification`,
 * enforcing client auth, scope narrowing, active staff permissions, and RFC 8707 resource binding.
 */
export async function exchangeOauthRefreshToken(
  env: PlatformEnv,
  input: {
    refreshToken: string;
    clientId: string;
    clientSecret?: string;
    scope?: string;
    resource?: string;
    canonicalResource?: string;
  },
): Promise<
  | {
      ok: true;
      accessToken: string;
      refreshToken: string;
      tokenType: "Bearer";
      scope: string;
      expiresIn: number;
    }
  | { ok: false; error: "invalid_grant" | "invalid_client" | "invalid_scope" | "invalid_target" }
> {
  const trimmedRefresh = input.refreshToken.trim();
  if (!trimmedRefresh) return { ok: false, error: "invalid_grant" };

  const db = createDb(env.DB);
  const client = await db.query.agentOauthClients.findFirst({
    where: eq(agentOauthClients.clientId, input.clientId),
  });
  if (!client) return { ok: false, error: "invalid_client" };

  if (!client.isPublic) {
    const providedSecret = input.clientSecret ?? "";
    if (!providedSecret || !client.clientSecretHash) {
      return { ok: false, error: "invalid_client" };
    }
    const candidateHash = await hashOauthClientSecret(providedSecret);
    if (!(await constantTimeEqualHashedStrings(client.clientSecretHash, candidateHash))) {
      return { ok: false, error: "invalid_client" };
    }
  }

  if (
    input.resource !== undefined &&
    input.canonicalResource &&
    !isValidMcpResourceIndicator(input.resource, input.canonicalResource)
  ) {
    return { ok: false, error: "invalid_target" };
  }

  const tokenHash = await sha256Hex(trimmedRefresh);
  const now = new Date();
  const consumed = await db
    .delete(verification)
    .where(
      and(
        eq(verification.id, `oauth_rt:${tokenHash}`),
        oauthClientRefreshPrefixWhere(client.clientId),
        gt(verification.expiresAt, now),
      ),
    )
    .returning({ value: verification.value, expiresAt: verification.expiresAt });

  const raw = consumed[0]?.value;
  if (!raw) {
    // OAuth 2.1 replay detection: if a previously rotated refresh token is replayed,
    // revoke all active access and refresh tokens for this client + user grant.
    const replayed = await db
      .select({ value: verification.value })
      .from(verification)
      .where(
        and(eq(verification.id, `oauth_rt_used:${tokenHash}`), gt(verification.expiresAt, now)),
      )
      .limit(1);
    const replayedRaw = replayed[0]?.value;
    if (replayedRaw) {
      try {
        const used = JSON.parse(replayedRaw) as { userId?: string; clientId?: string };
        if (used.userId && used.clientId === client.clientId) {
          await db
            .update(agentAccessTokens)
            .set({ revokedAt: now })
            .where(
              and(
                eq(agentAccessTokens.clientId, client.clientId),
                eq(agentAccessTokens.userId, used.userId),
                isNull(agentAccessTokens.revokedAt),
              ),
            );
          await revokeOauthRefreshTokensForUserClient(db, client.clientId, used.userId);
        }
      } catch {
        // Ignore malformed replay metadata.
      }
    }
    return { ok: false, error: "invalid_grant" };
  }

  let stored: StoredOauthRefreshToken;
  try {
    stored = JSON.parse(raw) as StoredOauthRefreshToken;
  } catch {
    return { ok: false, error: "invalid_grant" };
  }

  if (stored.clientId !== client.clientId) {
    return { ok: false, error: "invalid_grant" };
  }

  // Record a replay-detection tombstone for the consumed refresh token.
  await db
    .insert(verification)
    .values({
      id: `oauth_rt_used:${tokenHash}`,
      identifier: oauthUsedRefreshIdentifier(client.clientId, stored.userId),
      value: JSON.stringify({ userId: stored.userId, clientId: client.clientId }),
      expiresAt: consumed[0]?.expiresAt ?? new Date(now.getTime() + OAUTH_REFRESH_TOKEN_TTL_MS),
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing();

  if (stored.resource) {
    if (
      input.canonicalResource &&
      !isValidMcpResourceIndicator(stored.resource, input.canonicalResource)
    ) {
      return { ok: false, error: "invalid_target" };
    }
    if (
      input.resource !== undefined &&
      !isValidMcpResourceIndicator(input.resource, stored.resource)
    ) {
      return { ok: false, error: "invalid_target" };
    }
  }

  const owner = await loadActorByUserId(env, stored.userId);
  if (!owner || !canActorUseAgentAccess(owner.actor)) {
    return { ok: false, error: "invalid_grant" };
  }

  const storedScopeSet = new Set(stored.scopes);
  let requestedScopes: string[];
  if (input.scope !== undefined && input.scope.trim().length > 0) {
    const parsed = Array.from(new Set(input.scope.trim().split(/\s+/).filter(Boolean)));
    if (parsed.length === 0 || !parsed.every((scope) => storedScopeSet.has(scope))) {
      return { ok: false, error: "invalid_scope" };
    }
    requestedScopes = parsed;
  } else {
    requestedScopes = stored.scopes;
  }

  const currentAllowedScopes = new Set(parseJsonStringArray(client.allowedScopesJson));
  const association = getAssociationConfig(env);
  const validForActor = new Set(
    filterGrantableScopesForActor(requestedScopes, owner.actor, association),
  );
  if (
    requestedScopes.length === 0 ||
    !requestedScopes.every((scope) => currentAllowedScopes.has(scope) && validForActor.has(scope))
  ) {
    return { ok: false, error: "invalid_grant" };
  }

  const expiresIn = OAUTH_ACCESS_TOKEN_TTL_SECONDS;
  const minted = await mintPersonalAccessToken(env, {
    userId: stored.userId,
    clientId: stored.clientId,
    name: `OAuth:${stored.clientId}`,
    scopes: requestedScopes,
    expiresAt: new Date(Date.now() + expiresIn * 1000),
  });
  if (!minted.ok) return { ok: false, error: "invalid_grant" };

  const rotatedRefreshToken = await issueOauthRefreshToken(db, {
    userId: stored.userId,
    clientId: stored.clientId,
    scopes: minted.grantedScopes,
    resource: stored.resource ?? input.canonicalResource ?? null,
  });

  return {
    ok: true,
    accessToken: minted.rawToken,
    refreshToken: rotatedRefreshToken,
    tokenType: "Bearer",
    scope: minted.grantedScopes.join(" "),
    expiresIn,
  };
}

/**
 * RFC 7009 token revocation: revokes either an access token in `agent_access_tokens`
 * or a refresh token in `verification`, returning ok idempotently.
 */
export async function revokeOauthToken(
  env: PlatformEnv,
  input: {
    token: string;
    tokenTypeHint?: string;
    clientId?: string;
    clientSecret?: string;
  },
): Promise<{ ok: true } | { ok: false; error: "invalid_client" }> {
  const db = createDb(env.DB);
  let authenticatedClientId: string | null = null;
  const trimmedClientId = input.clientId?.trim();
  if (trimmedClientId) {
    const client = await db.query.agentOauthClients.findFirst({
      where: eq(agentOauthClients.clientId, trimmedClientId),
    });
    if (!client) return { ok: false, error: "invalid_client" };
    if (!client.isPublic) {
      const providedSecret = input.clientSecret ?? "";
      if (!providedSecret || !client.clientSecretHash) {
        return { ok: false, error: "invalid_client" };
      }
      const candidateHash = await hashOauthClientSecret(providedSecret);
      if (!(await constantTimeEqualHashedStrings(client.clientSecretHash, candidateHash))) {
        return { ok: false, error: "invalid_client" };
      }
    }
    authenticatedClientId = client.clientId;
  }

  const trimmed = input.token.trim();
  if (!trimmed) {
    return { ok: true };
  }

  const tokenHash = await sha256Hex(trimmed);
  const now = new Date();

  const ensureClientMayRevoke = async (tokenClientId: string | null): Promise<boolean> => {
    if (!tokenClientId) {
      // Personal access tokens are not bound to an OAuth client.
      return authenticatedClientId === null;
    }
    if (authenticatedClientId) {
      return authenticatedClientId === tokenClientId;
    }
    const owningClient = await db.query.agentOauthClients.findFirst({
      where: eq(agentOauthClients.clientId, tokenClientId),
      columns: { isPublic: true },
    });
    // RFC 7009 Section 2.1: confidential clients must authenticate to revoke their tokens.
    return Boolean(owningClient?.isPublic);
  };

  const revokeAccess = async (): Promise<"revoked" | "not_found" | "invalid_client"> => {
    const existing = await db.query.agentAccessTokens.findFirst({
      where: eq(agentAccessTokens.tokenHash, tokenHash),
      columns: { id: true, userId: true, clientId: true, revokedAt: true },
    });
    if (!existing) return "not_found";
    if (!(await ensureClientMayRevoke(existing.clientId))) {
      return "invalid_client";
    }
    if (!existing.revokedAt) {
      await db
        .update(agentAccessTokens)
        .set({ revokedAt: now })
        .where(and(eq(agentAccessTokens.id, existing.id), isNull(agentAccessTokens.revokedAt)));
    }
    if (existing.clientId) {
      await revokeOauthRefreshTokensForUserClient(db, existing.clientId, existing.userId);
    }
    return "revoked";
  };

  const revokeRefresh = async (): Promise<"revoked" | "not_found" | "invalid_client"> => {
    const existing = await db
      .select({ id: verification.id, value: verification.value })
      .from(verification)
      .where(eq(verification.id, `oauth_rt:${tokenHash}`))
      .limit(1);
    const row = existing[0];
    if (!row) return "not_found";
    let stored: Partial<StoredOauthRefreshToken> = {};
    try {
      stored = JSON.parse(row.value) as Partial<StoredOauthRefreshToken>;
    } catch {
      stored = {};
    }
    const tokenClientId = typeof stored.clientId === "string" ? stored.clientId : null;
    if (!(await ensureClientMayRevoke(tokenClientId))) {
      return "invalid_client";
    }
    await db.delete(verification).where(eq(verification.id, row.id));
    if (tokenClientId && typeof stored.userId === "string") {
      await revokeOauthRefreshTokensForUserClient(db, tokenClientId, stored.userId);
    }
    return "revoked";
  };

  if (input.tokenTypeHint === "refresh_token") {
    const refreshResult = await revokeRefresh();
    if (refreshResult === "invalid_client") return { ok: false, error: "invalid_client" };
    if (refreshResult === "not_found") {
      const accessResult = await revokeAccess();
      if (accessResult === "invalid_client") return { ok: false, error: "invalid_client" };
    }
  } else {
    const accessResult = await revokeAccess();
    if (accessResult === "invalid_client") return { ok: false, error: "invalid_client" };
    if (accessResult === "not_found") {
      const refreshResult = await revokeRefresh();
      if (refreshResult === "invalid_client") return { ok: false, error: "invalid_client" };
    }
  }

  return { ok: true };
}
