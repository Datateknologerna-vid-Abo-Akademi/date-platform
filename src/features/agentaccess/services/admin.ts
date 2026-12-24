import { and, asc, count, desc, eq, gt, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { user as authUsers, verification } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { randomHex } from "@/platform/security/encoding";
import { isSafeOauthRedirectUri, parseAgentScope } from "../policy";
import { agentAccessTokens, agentAuditLogs, agentOauthClients, agentSettings } from "../schema";
import { registerOauthClient } from "./oauth";
import {
  AGENT_SETTINGS_ROW_ID,
  generateOauthClientSecret,
  getOauthClientByClientId,
  hashOauthClientSecret,
  isDynamicClientRegistrationEnabled,
  oauthClientRefreshPrefixWhere,
  oauthDcrTokenIdentifier,
  parseJsonStringArray,
  revokeOauthRefreshTokensForUserClient,
} from "./shared";

export { getOauthClientByClientId, isDynamicClientRegistrationEnabled };

export async function setDynamicClientRegistrationEnabled(
  env: PlatformEnv,
  enabled: boolean,
): Promise<{ enabled: boolean }> {
  const db = createDb(env.DB);
  const updatedAt = new Date();
  await db
    .insert(agentSettings)
    .values({
      id: AGENT_SETTINGS_ROW_ID,
      dcrEnabled: enabled,
      updatedAt,
    })
    .onConflictDoUpdate({
      target: agentSettings.id,
      set: { dcrEnabled: enabled, updatedAt },
    });
  return { enabled };
}

export async function listOauthClientsAdmin(env: PlatformEnv) {
  const db = createDb(env.DB);
  const rows = await db
    .select({
      id: agentOauthClients.id,
      clientId: agentOauthClients.clientId,
      name: agentOauthClients.name,
      redirectUrisJson: agentOauthClients.redirectUrisJson,
      allowedScopesJson: agentOauthClients.allowedScopesJson,
      isPublic: agentOauthClients.isPublic,
      clientSecretHash: agentOauthClients.clientSecretHash,
      createdAt: agentOauthClients.createdAt,
    })
    .from(agentOauthClients)
    .orderBy(desc(agentOauthClients.createdAt))
    .limit(200);

  return rows.map((row) => ({
    id: row.id,
    clientId: row.clientId,
    name: row.name,
    redirectUris: parseJsonStringArray(row.redirectUrisJson),
    allowedScopes: parseJsonStringArray(row.allowedScopesJson),
    isPublic: row.isPublic,
    hasClientSecret: Boolean(row.clientSecretHash),
    createdAt: row.createdAt,
  }));
}

export type OauthClientAdminListParams = {
  query?: string;
  kind?: "all" | "public" | "confidential";
  page?: number;
  pageSize?: number;
};

export async function listOauthClientsAdminPage(
  env: PlatformEnv,
  params: OauthClientAdminListParams = {},
) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${agentOauthClients.name}) LIKE ${pattern} OR LOWER(${agentOauthClients.clientId}) LIKE ${pattern})`,
    );
  }
  if (params.kind === "public") {
    conditions.push(eq(agentOauthClients.isPublic, true));
  } else if (params.kind === "confidential") {
    conditions.push(eq(agentOauthClients.isPublic, false));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const [countRow] = await db.select({ total: count() }).from(agentOauthClients).where(whereClause);
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const rows = await db
    .select({
      id: agentOauthClients.id,
      clientId: agentOauthClients.clientId,
      name: agentOauthClients.name,
      redirectUrisJson: agentOauthClients.redirectUrisJson,
      allowedScopesJson: agentOauthClients.allowedScopesJson,
      isPublic: agentOauthClients.isPublic,
      clientSecretHash: agentOauthClients.clientSecretHash,
      createdAt: agentOauthClients.createdAt,
    })
    .from(agentOauthClients)
    .where(whereClause)
    .orderBy(desc(agentOauthClients.createdAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return {
    items: rows.map((row) => ({
      id: row.id,
      clientId: row.clientId,
      name: row.name,
      redirectUris: parseJsonStringArray(row.redirectUrisJson),
      allowedScopes: parseJsonStringArray(row.allowedScopesJson),
      isPublic: row.isPublic,
      hasClientSecret: Boolean(row.clientSecretHash),
      createdAt: row.createdAt,
    })),
    totalCount,
    page,
    pageSize,
    totalPages,
  };
}

export async function getOauthClientAdmin(env: PlatformEnv, id: string) {
  const db = createDb(env.DB);
  const rows = await db
    .select({
      id: agentOauthClients.id,
      clientId: agentOauthClients.clientId,
      name: agentOauthClients.name,
      redirectUrisJson: agentOauthClients.redirectUrisJson,
      allowedScopesJson: agentOauthClients.allowedScopesJson,
      isPublic: agentOauthClients.isPublic,
      clientSecretHash: agentOauthClients.clientSecretHash,
      createdAt: agentOauthClients.createdAt,
    })
    .from(agentOauthClients)
    .where(eq(agentOauthClients.id, id))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    clientId: row.clientId,
    name: row.name,
    redirectUris: parseJsonStringArray(row.redirectUrisJson),
    allowedScopes: parseJsonStringArray(row.allowedScopesJson),
    isPublic: row.isPublic,
    hasClientSecret: Boolean(row.clientSecretHash),
    createdAt: row.createdAt,
  };
}

export async function createOauthClientAdmin(
  env: PlatformEnv,
  input: {
    clientId?: string;
    name: string;
    redirectUris: string[];
    allowedScopes: string[];
    isPublic?: boolean;
    clientSecret?: string;
  },
): Promise<
  | { ok: true; id: string; clientId: string; clientSecret?: string }
  | { ok: false; code: "invalid_redirect_uri" | "no_valid_scopes" | "duplicate_client_id" }
> {
  const cleanedRedirects = Array.from(
    new Set(input.redirectUris.map((uri) => uri.trim()).filter(Boolean)),
  );
  if (cleanedRedirects.length === 0 || !cleanedRedirects.every(isSafeOauthRedirectUri)) {
    return { ok: false, code: "invalid_redirect_uri" };
  }

  const association = getAssociationConfig(env);
  const validScopes = Array.from(
    new Set(input.allowedScopes.filter((scope) => parseAgentScope(scope, association) !== null)),
  );
  if (validScopes.length === 0) {
    return { ok: false, code: "no_valid_scopes" };
  }

  const clientId = input.clientId?.trim() || `client_${randomHex(10)}`;

  const isPublic = input.isPublic ?? true;
  let clientSecretHash: string | null = null;
  let generatedSecret: string | undefined;
  if (!isPublic) {
    const providedSecret = input.clientSecret?.trim() ?? "";
    if (providedSecret) {
      clientSecretHash = await hashOauthClientSecret(providedSecret);
    } else {
      generatedSecret = generateOauthClientSecret();
      clientSecretHash = await hashOauthClientSecret(generatedSecret);
    }
  }

  let registered: { id: string; clientId: string };
  try {
    registered = await registerOauthClient(env, {
      clientId,
      name: input.name.trim(),
      redirectUris: cleanedRedirects,
      allowedScopes: validScopes,
      isPublic,
      clientSecretHash,
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "duplicate_client_id" };
    }
    throw error;
  }
  return generatedSecret
    ? { ok: true, id: registered.id, clientId: registered.clientId, clientSecret: generatedSecret }
    : { ok: true, id: registered.id, clientId: registered.clientId };
}

export async function updateOauthClientAdmin(
  env: PlatformEnv,
  id: string,
  input: {
    name: string;
    redirectUris: string[];
    allowedScopes: string[];
    isPublic: boolean;
    clientSecret?: string;
  },
): Promise<
  | { ok: true; clientSecret?: string }
  | { ok: false; code: "not_found" | "invalid_redirect_uri" | "no_valid_scopes" }
> {
  const cleanedRedirects = Array.from(
    new Set(input.redirectUris.map((uri) => uri.trim()).filter(Boolean)),
  );
  if (cleanedRedirects.length === 0 || !cleanedRedirects.every(isSafeOauthRedirectUri)) {
    return { ok: false, code: "invalid_redirect_uri" };
  }

  const association = getAssociationConfig(env);
  const validScopes = Array.from(
    new Set(input.allowedScopes.filter((scope) => parseAgentScope(scope, association) !== null)),
  );
  if (validScopes.length === 0) {
    return { ok: false, code: "no_valid_scopes" };
  }

  const db = createDb(env.DB);
  const existing = await db.query.agentOauthClients.findFirst({
    where: eq(agentOauthClients.id, id),
  });
  if (!existing) {
    return { ok: false, code: "not_found" };
  }

  const providedSecret = input.clientSecret?.trim() ?? "";
  let generatedSecret: string | undefined;
  let clientSecretHash: string | null;
  if (input.isPublic) {
    clientSecretHash = null;
  } else if (providedSecret) {
    clientSecretHash = await hashOauthClientSecret(providedSecret);
  } else if (existing.clientSecretHash) {
    clientSecretHash = existing.clientSecretHash;
  } else {
    generatedSecret = generateOauthClientSecret();
    clientSecretHash = await hashOauthClientSecret(generatedSecret);
  }

  const existingScopes = parseJsonStringArray(existing.allowedScopesJson);
  const validScopeSet = new Set(validScopes);
  const scopesShrank = existingScopes.some((scope) => !validScopeSet.has(scope));
  const shouldRevokeTokens =
    existing.isPublic !== input.isPublic ||
    existing.clientSecretHash !== clientSecretHash ||
    scopesShrank;

  const updateStatement = db
    .update(agentOauthClients)
    .set({
      name: input.name.trim(),
      redirectUrisJson: JSON.stringify(cleanedRedirects),
      allowedScopesJson: JSON.stringify(validScopes),
      isPublic: input.isPublic,
      clientSecretHash,
    })
    .where(eq(agentOauthClients.id, id))
    .returning({ id: agentOauthClients.id });

  const updated = shouldRevokeTokens
    ? (
        await db.batch([
          updateStatement,
          db
            .update(agentAccessTokens)
            .set({ revokedAt: new Date() })
            .where(
              and(
                eq(agentAccessTokens.clientId, existing.clientId),
                isNull(agentAccessTokens.revokedAt),
              ),
            ),
          db.delete(verification).where(oauthClientRefreshPrefixWhere(existing.clientId)),
        ])
      )[0]
    : await updateStatement;

  if (updated.length === 0) {
    return { ok: false, code: "not_found" };
  }
  return generatedSecret ? { ok: true, clientSecret: generatedSecret } : { ok: true };
}

export async function deleteOauthClientAdmin(
  env: PlatformEnv,
  id: string,
): Promise<{ ok: true; clientId: string } | { ok: false; code: "not_found" }> {
  const db = createDb(env.DB);
  const existing = await db.query.agentOauthClients.findFirst({
    where: eq(agentOauthClients.id, id),
  });
  if (!existing) return { ok: false, code: "not_found" };

  const now = new Date();
  await db.batch([
    db
      .update(agentAccessTokens)
      .set({ revokedAt: now })
      .where(
        and(eq(agentAccessTokens.clientId, existing.clientId), isNull(agentAccessTokens.revokedAt)),
      ),
    db
      .delete(verification)
      .where(
        or(
          oauthClientRefreshPrefixWhere(existing.clientId),
          eq(verification.identifier, oauthDcrTokenIdentifier(existing.clientId)),
        ),
      ),
    db.delete(agentOauthClients).where(eq(agentOauthClients.id, id)),
  ]);
  return { ok: true, clientId: existing.clientId };
}

export async function listAgentTokensAdmin(env: PlatformEnv) {
  const db = createDb(env.DB);
  const rows = await db
    .select({
      id: agentAccessTokens.id,
      userId: agentAccessTokens.userId,
      memberName: authUsers.name,
      memberUsername: authUsers.username,
      clientId: agentAccessTokens.clientId,
      name: agentAccessTokens.name,
      tokenPrefix: agentAccessTokens.tokenPrefix,
      scopesJson: agentAccessTokens.scopesJson,
      expiresAt: agentAccessTokens.expiresAt,
      revokedAt: agentAccessTokens.revokedAt,
      lastUsedAt: agentAccessTokens.lastUsedAt,
      createdAt: agentAccessTokens.createdAt,
    })
    .from(agentAccessTokens)
    .leftJoin(authUsers, eq(authUsers.id, agentAccessTokens.userId))
    .orderBy(desc(agentAccessTokens.createdAt))
    .limit(200);

  return rows.map((row) => ({
    ...row,
    scopes: parseJsonStringArray(row.scopesJson),
  }));
}

export type AgentTokenAdminListParams = {
  query?: string;
  status?: "all" | "active" | "revoked" | "expired";
  page?: number;
  pageSize?: number;
};

export async function listAgentTokensAdminPage(
  env: PlatformEnv,
  params: AgentTokenAdminListParams = {},
) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const nowDate = new Date();
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${agentAccessTokens.name}) LIKE ${pattern} OR LOWER(${agentAccessTokens.tokenPrefix}) LIKE ${pattern} OR LOWER(COALESCE(${agentAccessTokens.clientId}, '')) LIKE ${pattern} OR LOWER(COALESCE(${authUsers.name}, '')) LIKE ${pattern} OR LOWER(COALESCE(${authUsers.username}, '')) LIKE ${pattern})`,
    );
  }
  if (params.status === "active") {
    conditions.push(
      and(
        isNull(agentAccessTokens.revokedAt),
        or(isNull(agentAccessTokens.expiresAt), gt(agentAccessTokens.expiresAt, nowDate)),
      ),
    );
  } else if (params.status === "revoked") {
    conditions.push(isNotNull(agentAccessTokens.revokedAt));
  } else if (params.status === "expired") {
    conditions.push(
      and(
        isNull(agentAccessTokens.revokedAt),
        isNotNull(agentAccessTokens.expiresAt),
        lte(agentAccessTokens.expiresAt, nowDate),
      ),
    );
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const join = eq(authUsers.id, agentAccessTokens.userId);
  const countQuery = needle
    ? db
        .select({ total: count() })
        .from(agentAccessTokens)
        .leftJoin(authUsers, join)
        .where(whereClause)
    : db.select({ total: count() }).from(agentAccessTokens).where(whereClause);
  const buildRowsQuery = (offset: number) =>
    db
      .select({
        id: agentAccessTokens.id,
        userId: agentAccessTokens.userId,
        memberName: authUsers.name,
        memberUsername: authUsers.username,
        clientId: agentAccessTokens.clientId,
        name: agentAccessTokens.name,
        tokenPrefix: agentAccessTokens.tokenPrefix,
        scopesJson: agentAccessTokens.scopesJson,
        expiresAt: agentAccessTokens.expiresAt,
        revokedAt: agentAccessTokens.revokedAt,
        lastUsedAt: agentAccessTokens.lastUsedAt,
        createdAt: agentAccessTokens.createdAt,
      })
      .from(agentAccessTokens)
      .leftJoin(authUsers, join)
      .where(whereClause)
      .orderBy(desc(agentAccessTokens.createdAt), desc(agentAccessTokens.id))
      .limit(pageSize)
      .offset(offset);
  const [countRows, initialRows] = await Promise.all([
    countQuery,
    buildRowsQuery((requestedPage - 1) * pageSize),
  ]);
  const totalCount = Number(countRows[0]?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const rows = page === requestedPage ? initialRows : await buildRowsQuery((page - 1) * pageSize);
  const nowMs = Date.now();
  return {
    items: rows.map((row) => ({
      ...row,
      scopes: parseJsonStringArray(row.scopesJson),
      status: row.revokedAt
        ? ("revoked" as const)
        : row.expiresAt && row.expiresAt.getTime() <= nowMs
          ? ("expired" as const)
          : ("active" as const),
    })),
    totalCount,
    page,
    pageSize,
    totalPages,
  };
}

export async function revokeAgentTokenAdmin(
  env: PlatformEnv,
  tokenId: string,
  actorUserId: string,
): Promise<boolean> {
  const db = createDb(env.DB);
  const now = new Date();
  const updated = await db
    .update(agentAccessTokens)
    .set({ revokedAt: now })
    .where(and(eq(agentAccessTokens.id, tokenId), isNull(agentAccessTokens.revokedAt)))
    .returning({
      id: agentAccessTokens.id,
      tokenPrefix: agentAccessTokens.tokenPrefix,
      userId: agentAccessTokens.userId,
      clientId: agentAccessTokens.clientId,
    });
  const revoked = updated[0];
  if (!revoked) return false;

  if (revoked.clientId) {
    await revokeOauthRefreshTokensForUserClient(db, revoked.clientId, revoked.userId);
  }

  await db.insert(agentAuditLogs).values({
    id: crypto.randomUUID(),
    userId: actorUserId,
    tokenId: revoked.id,
    toolName: "token.revoke",
    action: "write",
    outcome: "ok",
    summary: JSON.stringify({ revokedPrefix: revoked.tokenPrefix }),
    createdAt: now,
  });
  return true;
}

export type AgentAuditLogAdminListParams = {
  query?: string;
  outcome?: string;
  toolName?: string;
  page?: number;
  pageSize?: number;
};

export async function listAgentAuditLogsAdminPage(
  env: PlatformEnv,
  params: AgentAuditLogAdminListParams = {},
) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${agentAuditLogs.toolName}) LIKE ${pattern} OR LOWER(${agentAuditLogs.action}) LIKE ${pattern} OR LOWER(${agentAuditLogs.outcome}) LIKE ${pattern} OR LOWER(${agentAuditLogs.summary}) LIKE ${pattern} OR LOWER(COALESCE(${authUsers.name}, '')) LIKE ${pattern} OR LOWER(COALESCE(${authUsers.username}, '')) LIKE ${pattern})`,
    );
  }
  if (params.outcome) conditions.push(eq(agentAuditLogs.outcome, params.outcome));
  if (params.toolName) conditions.push(eq(agentAuditLogs.toolName, params.toolName));
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const join = eq(authUsers.id, agentAuditLogs.userId);
  const countQuery = needle
    ? db
        .select({ total: count() })
        .from(agentAuditLogs)
        .leftJoin(authUsers, join)
        .where(whereClause)
    : db.select({ total: count() }).from(agentAuditLogs).where(whereClause);
  const buildRowsQuery = (offset: number) =>
    db
      .select({
        id: agentAuditLogs.id,
        userId: agentAuditLogs.userId,
        memberName: authUsers.name,
        memberUsername: authUsers.username,
        tokenId: agentAuditLogs.tokenId,
        toolName: agentAuditLogs.toolName,
        action: agentAuditLogs.action,
        outcome: agentAuditLogs.outcome,
        summary: agentAuditLogs.summary,
        createdAt: agentAuditLogs.createdAt,
      })
      .from(agentAuditLogs)
      .leftJoin(authUsers, join)
      .where(whereClause)
      .orderBy(desc(agentAuditLogs.createdAt), desc(agentAuditLogs.id))
      .limit(pageSize)
      .offset(offset);
  const [countRows, initialRows, outcomeRows, toolRows] = await Promise.all([
    countQuery,
    buildRowsQuery((requestedPage - 1) * pageSize),
    db
      .selectDistinct({ outcome: agentAuditLogs.outcome })
      .from(agentAuditLogs)
      .orderBy(asc(agentAuditLogs.outcome)),
    db
      .selectDistinct({ toolName: agentAuditLogs.toolName })
      .from(agentAuditLogs)
      .orderBy(asc(agentAuditLogs.toolName)),
  ]);
  const totalCount = Number(countRows[0]?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const rows = page === requestedPage ? initialRows : await buildRowsQuery((page - 1) * pageSize);
  return {
    items: rows,
    totalCount,
    page,
    pageSize,
    totalPages,
    outcomes: outcomeRows.map((row) => row.outcome),
    tools: toolRows.map((row) => row.toolName),
  };
}

export async function listAgentAuditLogsAdmin(env: PlatformEnv, limit = 100) {
  const db = createDb(env.DB);
  return db
    .select({
      id: agentAuditLogs.id,
      userId: agentAuditLogs.userId,
      memberName: authUsers.name,
      memberUsername: authUsers.username,
      tokenId: agentAuditLogs.tokenId,
      toolName: agentAuditLogs.toolName,
      action: agentAuditLogs.action,
      outcome: agentAuditLogs.outcome,
      summary: agentAuditLogs.summary,
      createdAt: agentAuditLogs.createdAt,
    })
    .from(agentAuditLogs)
    .leftJoin(authUsers, eq(authUsers.id, agentAuditLogs.userId))
    .orderBy(desc(agentAuditLogs.createdAt))
    .limit(Math.min(Math.max(limit, 1), 200));
}
