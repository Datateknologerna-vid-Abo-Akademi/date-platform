import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  like,
  lt,
  lte,
  or,
  sql,
} from "drizzle-orm";
import { archiveCollections, archiveDocuments } from "@/features/archive/schema";
import { attendanceEvents } from "@/features/attendance/schema";
import { eventBillingConfigurations, eventInvoices } from "@/features/billing/schema";
import { bookableRooms, roomBookings } from "@/features/booking/schema";
import { ctfEvents, ctfFlags } from "@/features/ctf/schema";
import { addCtfFlag, createCtfEvent, deleteCtfFlag, updateCtfEvent } from "@/features/ctf/service";
import { events } from "@/features/events/schema";
import { examArchives, examFiles } from "@/features/exambank/schema";
import { expenseClaims } from "@/features/expenses/schema";
import { functionaryAssignments, functionaryRoles } from "@/features/functionaries/schema";
import {
  addFunctionaryAssignmentAdmin,
  createFunctionaryRoleAdmin,
  updateFunctionaryRoleAdmin,
} from "@/features/functionaries/service";
import { galleryAlbums, galleryPhotos } from "@/features/gallery/schema";
import { luciaCandidates } from "@/features/lucia/schema";
import { saveLuciaCandidate } from "@/features/lucia/service";
import { memberProfiles, membershipTypes } from "@/features/members/schema";
import { setMemberActiveStatus } from "@/features/members/service";
import {
  adBanners,
  instagramEmbeds,
  navigationItems,
  newsPosts,
  staticPages,
} from "@/features/pages/schema";
import {
  createNewsPost,
  deleteAdBanner,
  deleteInstagramEmbed,
  deleteNewsPost,
  deleteStaticPage,
  saveAdBanner,
  saveInstagramEmbed,
  updateNewsPost,
  upsertStaticPage,
} from "@/features/pages/service";
import {
  isSafeOptionalHttpOrRelativeUrl,
  isValidInstagramImageUrl,
  normalizeInstagramEmbedUrl,
} from "@/features/pages/validation";
import { pollChoices, pollQuestions } from "@/features/polls/schema";
import { publicationCollections, publications } from "@/features/publications/schema";
import { user as authUsers, verification } from "@/platform/auth/schema";
import { loadActorByUserId } from "@/platform/auth/session";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import {
  type AuthActor,
  canActorAccessMemberByScope,
  hasPermission,
  isLifetimeScopedActor,
  LIFETIME_MEMBERSHIP_TYPE_NAME,
} from "@/platform/permissions";
import {
  assertActorDominatesTargetMember,
  PermissionGuardError,
} from "@/platform/permissions/service";
import { constantTimeEqualHashedStrings, randomHex, sha256Hex } from "@/platform/security/encoding";
import {
  canActorUseAgentAccess,
  decodeMcpCursor,
  deriveOpaqueHandle,
  encodeMcpCursor,
  filterGrantableScopesForActor,
  getAllScopeDescriptions,
  hasScopePermissionForActor,
  isSafeOauthRedirectUri,
  isValidMcpResourceIndicator,
  listAvailableMcpToolsForAssociation,
  MCP_SUPPORTED_VERSIONS,
  type McpToolDescriptor,
  parseAgentScope,
  sanitizeArgumentsForAudit,
  serializeAttendanceEventForAgent,
  serializeBillingInvoiceForAgent,
  serializeBookableRoomForAgent,
  serializeBookingForAgent,
  serializeCtfFlagForAgent,
  serializeEventForAgent,
  serializeExpenseClaimForAgent,
  serializeMemberForAgent,
  serializePublicationCollectionForAgent,
  verifyPkceS256,
} from "./policy";
import {
  agentAccessTokens,
  agentAuditLogs,
  agentHandleMappings,
  agentOauthClients,
} from "./schema";

function generateOauthClientSecret(): string {
  return `dtcs_${randomHex(32)}`;
}

async function hashOauthClientSecret(secret: string): Promise<string> {
  return sha256Hex(secret);
}

function parseJsonStringArray(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

export interface ResolvedAgentToken {
  tokenId: string;
  userId: string;
  scopes: ReadonlySet<string>;
  handleKey: string;
  clientName: string;
  actor: AuthActor;
}

export type WaitUntilScheduler = (promise: Promise<unknown>) => void;

export const AGENT_TOKEN_LAST_USED_THROTTLE_MS = 5 * 60_000;

export function shouldTouchAgentTokenLastUsed(
  lastUsedAt: Date | null | undefined,
  now: Date,
): boolean {
  return !lastUsedAt || now.getTime() - lastUsedAt.getTime() > AGENT_TOKEN_LAST_USED_THROTTLE_MS;
}

/**
 * Mints a scoped personal access token (`dtp_<48 hex>`), filtering out any
 * forbidden or disabled-capability scopes before persisting the SHA-256 hash.
 */
export async function mintPersonalAccessToken(
  env: PlatformEnv,
  input: {
    userId: string;
    name: string;
    scopes: string[];
    clientId?: string | null;
    expiresAt?: Date | null;
  },
): Promise<
  | { ok: true; tokenId: string; rawToken: string; grantedScopes: string[] }
  | { ok: false; code: "no_valid_scopes" }
> {
  const association = getAssociationConfig(env);
  const validScopes = Array.from(
    new Set(input.scopes.filter((s) => parseAgentScope(s, association) !== null)),
  );
  if (validScopes.length === 0) {
    return { ok: false, code: "no_valid_scopes" };
  }

  const rawToken = `dtp_${randomHex(24)}`;
  const tokenHash = await sha256Hex(rawToken);
  const tokenId = crypto.randomUUID();
  const db = createDb(env.DB);

  await db.insert(agentAccessTokens).values({
    id: tokenId,
    userId: input.userId,
    clientId: input.clientId ?? null,
    name: input.name.trim() || "API Token",
    tokenPrefix: rawToken.slice(0, 12),
    tokenHash,
    scopesJson: JSON.stringify(validScopes),
    expiresAt: input.expiresAt ?? null,
    revokedAt: null,
    lastUsedAt: null,
    createdAt: new Date(),
  });

  return { ok: true, tokenId, rawToken, grantedScopes: validScopes };
}

export async function revokePersonalAccessToken(
  env: PlatformEnv,
  tokenId: string,
  userId: string,
): Promise<boolean> {
  const db = createDb(env.DB);
  const updated = await db
    .update(agentAccessTokens)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(agentAccessTokens.id, tokenId),
        eq(agentAccessTokens.userId, userId),
        isNull(agentAccessTokens.revokedAt),
      ),
    )
    .returning({ id: agentAccessTokens.id, clientId: agentAccessTokens.clientId });
  const revoked = updated[0];
  if (!revoked) return false;
  if (revoked.clientId) {
    await revokeOauthRefreshTokensForUserClient(db, revoked.clientId, userId);
  }
  return true;
}

export async function verifyAgentBearerToken(
  env: PlatformEnv,
  rawToken: string,
  now = new Date(),
  waitUntil?: WaitUntilScheduler,
): Promise<ResolvedAgentToken | null> {
  const trimmed = rawToken.trim();
  if (!trimmed) return null;

  const tokenHash = await sha256Hex(trimmed);
  const db = createDb(env.DB);
  const tokenRow = await db.query.agentAccessTokens.findFirst({
    where: eq(agentAccessTokens.tokenHash, tokenHash),
  });
  if (!tokenRow) return null;
  if (tokenRow.revokedAt !== null) return null;
  if (tokenRow.expiresAt !== null && tokenRow.expiresAt.getTime() <= now.getTime()) return null;

  const owner = await loadActorByUserId(env, tokenRow.userId);
  if (!owner || !canActorUseAgentAccess(owner.actor)) return null;

  const association = getAssociationConfig(env);
  const rawScopes = parseJsonStringArray(tokenRow.scopesJson);
  const activeScopes = new Set(rawScopes.filter((s) => parseAgentScope(s, association) !== null));

  if (shouldTouchAgentTokenLastUsed(tokenRow.lastUsedAt, now)) {
    const touchPromise = (async () => {
      try {
        await db
          .update(agentAccessTokens)
          .set({ lastUsedAt: now })
          .where(eq(agentAccessTokens.id, tokenRow.id));
      } catch (error) {
        console.warn(
          "agentaccess.last_used_update_failed",
          error instanceof Error ? error.message : error,
        );
      }
    })();
    let scheduled = false;
    if (waitUntil) {
      try {
        waitUntil(touchPromise);
        scheduled = true;
      } catch {
        scheduled = false;
      }
    }
    if (!scheduled) {
      await touchPromise;
    }
  }

  const secret = env.SIGNING_SECRET ?? env.BETTER_AUTH_SECRET ?? "";
  if (!secret) {
    throw new Error("SIGNING_SECRET or BETTER_AUTH_SECRET must be configured for Agent Access.");
  }
  const handleKey = await sha256Hex(`${secret}:${tokenRow.id}:${tokenRow.tokenHash}`);

  return {
    tokenId: tokenRow.id,
    userId: owner.actor.id,
    scopes: activeScopes,
    handleKey,
    clientName: tokenRow.name,
    actor: owner.actor,
  };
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

interface StoredOauthRefreshToken {
  userId: string;
  clientId: string;
  scopes: string[];
  resource: string | null;
  createdAt: number;
}

function oauthRefreshIdentifier(clientId: string, userId: string): string {
  return `oauth_rt:${clientId}:${userId}`;
}

function oauthUsedRefreshIdentifier(clientId: string, userId: string): string {
  return `oauth_rt_used:${clientId}:${userId}`;
}

function oauthClientRefreshPrefixWhere(clientId: string) {
  return or(
    eq(verification.identifier, `oauth_rt:${clientId}`),
    and(
      gte(verification.identifier, `oauth_rt:${clientId}:`),
      lt(verification.identifier, `oauth_rt:${clientId};`),
    ),
    and(
      gte(verification.identifier, `oauth_rt_used:${clientId}:`),
      lt(verification.identifier, `oauth_rt_used:${clientId};`),
    ),
  );
}

async function revokeOauthRefreshTokensForUserClient(
  db: ReturnType<typeof createDb>,
  clientId: string,
  userId: string,
): Promise<void> {
  await db
    .delete(verification)
    .where(
      or(
        eq(verification.identifier, oauthRefreshIdentifier(clientId, userId)),
        eq(verification.identifier, oauthUsedRefreshIdentifier(clientId, userId)),
      ),
    );
  // Also purge any legacy rows stored with identifier `oauth_rt:<clientId>` for this user.
  const legacyRows = await db
    .select({ id: verification.id, value: verification.value })
    .from(verification)
    .where(eq(verification.identifier, `oauth_rt:${clientId}`));
  const matchingLegacyIds: string[] = [];
  for (const row of legacyRows) {
    try {
      const parsed = JSON.parse(row.value) as Partial<StoredOauthRefreshToken>;
      if (parsed.userId === userId) {
        matchingLegacyIds.push(row.id);
      }
    } catch {
      // Ignore malformed rows.
    }
  }
  for (let i = 0; i < matchingLegacyIds.length; i += 50) {
    const chunk = matchingLegacyIds.slice(i, i + 50);
    await db.delete(verification).where(inArray(verification.id, chunk));
  }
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

export type { McpToolDescriptor };

export function listAvailableMcpTools(
  env: PlatformEnv,
  grantedScopes: ReadonlySet<string>,
): McpToolDescriptor[] {
  return listAvailableMcpToolsForAssociation(getAssociationConfig(env), grantedScopes);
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

const AUDIT_TOOL_NAME_MAX_LENGTH = 120;

async function recordAgentAudit(
  env: PlatformEnv,
  entry: {
    userId: string;
    tokenId: string;
    toolName: string;
    action: string;
    outcome: "ok" | "denied" | "error";
    args: Record<string, unknown>;
  },
) {
  const db = createDb(env.DB);
  await db.insert(agentAuditLogs).values({
    id: crypto.randomUUID(),
    userId: entry.userId,
    tokenId: entry.tokenId,
    toolName: entry.toolName.slice(0, AUDIT_TOOL_NAME_MAX_LENGTH),
    action: entry.action,
    outcome: entry.outcome,
    summary: sanitizeArgumentsForAudit(entry.args),
    createdAt: new Date(),
  });
}

async function recordAgentHandleMappings(
  env: PlatformEnv,
  resolved: ResolvedAgentToken,
  entries: Array<{ handle: string; appLabel: string; modelName: string; targetId: string }>,
) {
  if (entries.length === 0) return;
  const db = createDb(env.DB);
  const now = new Date();
  const unique = new Map<string, (typeof entries)[number]>();
  for (const entry of entries) {
    if (!entry.handle) continue;
    if (!unique.has(entry.handle)) unique.set(entry.handle, entry);
  }
  const statements = Array.from(unique.values()).map((entry) =>
    db
      .insert(agentHandleMappings)
      .values({
        id: crypto.randomUUID(),
        userId: resolved.userId,
        tokenId: resolved.tokenId,
        handle: entry.handle,
        targetAppLabel: entry.appLabel,
        targetModelName: entry.modelName,
        targetId: entry.targetId,
        firstSeenAt: now,
        lastSeenAt: now,
      })
      .onConflictDoUpdate({
        target: [agentHandleMappings.tokenId, agentHandleMappings.handle],
        set: { lastSeenAt: now },
      }),
  );
  for (let i = 0; i < statements.length; i += 40) {
    const chunk = statements.slice(i, i + 40);
    if (chunk.length > 0) await db.batch(chunk as [(typeof chunk)[number], ...typeof chunk]);
  }
}

async function resolveAgentHandleForToken(
  db: ReturnType<typeof createDb>,
  tokenId: string,
  handle: string,
  appLabel: string,
  modelName: string,
): Promise<string | null> {
  const trimmed = handle.trim();
  if (!trimmed) return null;
  const rows = await db
    .select({ targetId: agentHandleMappings.targetId })
    .from(agentHandleMappings)
    .where(
      and(
        eq(agentHandleMappings.tokenId, tokenId),
        eq(agentHandleMappings.handle, trimmed),
        eq(agentHandleMappings.targetAppLabel, appLabel),
        eq(agentHandleMappings.targetModelName, modelName),
      ),
    )
    .limit(1);
  return rows[0]?.targetId ?? null;
}

function paginateRows<T>(
  rows: readonly T[],
  limit: number,
  offset: number,
): { pageRows: T[]; nextCursor: string | null } {
  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : [...rows];
  return {
    pageRows,
    nextCursor: hasMore ? encodeMcpCursor(offset + limit) : null,
  };
}

function isValidHttpUrl(candidate: string): boolean {
  if (!candidate || candidate.length > 500) return false;
  try {
    const parsed = new URL(candidate);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") && Boolean(parsed.hostname)
    );
  } catch {
    return false;
  }
}

export async function executeMcpJsonRpc(
  env: PlatformEnv,
  resolved: ResolvedAgentToken,
  rpc: {
    jsonrpc?: string;
    id?: string | number | null;
    method?: string;
    params?: Record<string, unknown>;
  },
): Promise<Record<string, unknown>> {
  const id = rpc.id ?? null;
  const method = rpc.method ?? "";

  if (method === "ping") {
    return {
      jsonrpc: "2.0",
      id,
      result: {},
    };
  }

  if (method === "notifications/initialized") {
    return {
      jsonrpc: "2.0",
      id,
      result: {},
    };
  }

  if (method === "initialize" || method === "server/discover") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: MCP_SUPPORTED_VERSIONS[1],
        supportedVersions: [...MCP_SUPPORTED_VERSIONS],
        capabilities: { tools: {} },
        serverInfo: {
          name: "date-platform-mcp",
          version: "3.0.0",
        },
      },
    };
  }

  if (method === "tools/list") {
    const tools = listAvailableMcpTools(env, resolved.scopes)
      .filter(
        (tool) =>
          hasScopePermissionForActor(resolved.actor, tool.requiredScope) &&
          hasPermission(resolved.actor, tool.requiredPermission),
      )
      .map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
        annotations: t.annotations,
      }));
    await recordAgentAudit(env, {
      userId: resolved.userId,
      tokenId: resolved.tokenId,
      toolName: "tools/list",
      action: "list_tools",
      outcome: "ok",
      args: {},
    });
    return {
      jsonrpc: "2.0",
      id,
      result: { tools },
    };
  }

  if (method === "tools/call") {
    const toolName = typeof rpc.params?.name === "string" ? rpc.params.name : "";
    const args =
      rpc.params?.arguments &&
      typeof rpc.params.arguments === "object" &&
      !Array.isArray(rpc.params.arguments)
        ? (rpc.params.arguments as Record<string, unknown>)
        : {};

    const allowedTools = listAvailableMcpTools(env, resolved.scopes).filter(
      (tool) =>
        hasScopePermissionForActor(resolved.actor, tool.requiredScope) &&
        hasPermission(resolved.actor, tool.requiredPermission),
    );
    const matched = allowedTools.find((t) => t.name === toolName);
    if (!matched) {
      await recordAgentAudit(env, {
        userId: resolved.userId,
        tokenId: resolved.tokenId,
        toolName: toolName || "unknown",
        action: "call",
        outcome: "denied",
        args,
      });
      const reason = `Tool not permitted or unknown: ${toolName}`;
      return {
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: reason }],
          structuredContent: { error: { code: "denied", message: reason } },
        },
      };
    }

    const db = createDb(env.DB);
    const limit =
      typeof args.limit === "number" && Number.isFinite(args.limit)
        ? Math.min(Math.max(1, Math.floor(args.limit)), 100)
        : 25;
    const search = typeof args.search === "string" ? args.search.trim().slice(0, 100) : "";
    const searchPattern = search ? `%${search}%` : null;
    const actionLabel = matched.requiredScope.split(":")[0] ?? "read";

    const denyToolCall = async (reason: string) => {
      await recordAgentAudit(env, {
        userId: resolved.userId,
        tokenId: resolved.tokenId,
        toolName,
        action: actionLabel,
        outcome: "denied",
        args,
      });
      return {
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: reason }],
          structuredContent: { error: { code: "denied", message: reason } },
        },
      };
    };

    const failToolCall = async (reason: string) => {
      await recordAgentAudit(env, {
        userId: resolved.userId,
        tokenId: resolved.tokenId,
        toolName,
        action: actionLabel,
        outcome: "error",
        args,
      });
      return {
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: reason }],
          structuredContent: { error: { code: "error", message: reason } },
        },
      };
    };

    const parsedOffset = decodeMcpCursor(args.cursor);
    if (toolName.endsWith("_list") && parsedOffset === null) {
      return failToolCall("Invalid pagination cursor");
    }
    const offset = parsedOffset ?? 0;

    let payload: unknown;
    try {
      switch (toolName) {
        case "events_event_list": {
          const whereClause = searchPattern
            ? or(
                like(events.titleSv, searchPattern),
                like(events.slug, searchPattern),
                like(events.titleEn, searchPattern),
              )
            : undefined;
          const rows = await db
            .select({
              id: events.id,
              slug: events.slug,
              titleSv: events.titleSv,
              eventDateStart: events.eventDateStart,
              eventDateEnd: events.eventDateEnd,
              signUpEnabled: events.signUpEnabled,
              signUpMaxParticipants: events.signUpMaxParticipants,
            })
            .from(events)
            .where(whereClause)
            .orderBy(desc(events.eventDateStart), asc(events.id))
            .limit(limit + 1)
            .offset(offset);
          const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
          payload = {
            count: pageRows.length,
            items: pageRows.map(serializeEventForAgent),
            nextCursor,
          };
          break;
        }
        case "events_event_get": {
          const idArg = typeof args.id === "string" ? args.id.trim() : "";
          const slugArg = typeof args.slug === "string" ? args.slug.trim() : "";
          if (!idArg && !slugArg) return failToolCall("Missing event id or slug");
          const rows = await db
            .select({
              id: events.id,
              slug: events.slug,
              titleSv: events.titleSv,
              titleEn: events.titleEn,
              titleFi: events.titleFi,
              contentSv: events.contentSv,
              contentEn: events.contentEn,
              contentFi: events.contentFi,
              eventDateStart: events.eventDateStart,
              eventDateEnd: events.eventDateEnd,
              signUpEnabled: events.signUpEnabled,
              signUpMembersOnly: events.signUpMembersOnly,
              signUpDeadline: events.signUpDeadline,
              signUpMaxParticipants: events.signUpMaxParticipants,
              avecAllowed: events.avecAllowed,
              publishedAt: events.publishedAt,
            })
            .from(events)
            .where(idArg ? eq(events.id, idArg) : eq(events.slug, slugArg))
            .limit(1);
          const row = rows[0];
          if (!row) return failToolCall("Event not found");
          payload = {
            ...serializeEventForAgent(row),
            title_en: row.titleEn,
            title_fi: row.titleFi,
            content_sv: row.contentSv,
            content_en: row.contentEn,
            content_fi: row.contentFi,
            sign_up_members_only: row.signUpMembersOnly,
            sign_up_deadline: row.signUpDeadline ? row.signUpDeadline.toISOString() : null,
            avec_allowed: row.avecAllowed,
            published_at: row.publishedAt ? row.publishedAt.toISOString() : null,
          };
          break;
        }
        case "news_post_list": {
          const whereClause = searchPattern
            ? or(
                like(newsPosts.titleSv, searchPattern),
                like(newsPosts.slug, searchPattern),
                like(newsPosts.titleEn, searchPattern),
              )
            : undefined;
          const rows = await db
            .select({
              id: newsPosts.id,
              slug: newsPosts.slug,
              titleSv: newsPosts.titleSv,
              publishedAt: newsPosts.publishedAt,
            })
            .from(newsPosts)
            .where(whereClause)
            .orderBy(desc(newsPosts.publishedAt), asc(newsPosts.id))
            .limit(limit + 1)
            .offset(offset);
          const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
          payload = {
            count: pageRows.length,
            items: pageRows.map((r) => ({
              id: r.id,
              slug: r.slug,
              title: r.titleSv,
              published_at: r.publishedAt ? r.publishedAt.toISOString() : null,
            })),
            nextCursor,
          };
          break;
        }
        case "news_post_get": {
          const idArg = typeof args.id === "string" ? args.id.trim() : "";
          const slugArg = typeof args.slug === "string" ? args.slug.trim() : "";
          if (!idArg && !slugArg) return failToolCall("Missing news post id or slug");
          const rows = await db
            .select({
              id: newsPosts.id,
              slug: newsPosts.slug,
              titleSv: newsPosts.titleSv,
              titleEn: newsPosts.titleEn,
              titleFi: newsPosts.titleFi,
              bodySv: newsPosts.bodySv,
              bodyEn: newsPosts.bodyEn,
              bodyFi: newsPosts.bodyFi,
              publishedAt: newsPosts.publishedAt,
              createdAt: newsPosts.createdAt,
              updatedAt: newsPosts.updatedAt,
            })
            .from(newsPosts)
            .where(idArg ? eq(newsPosts.id, idArg) : eq(newsPosts.slug, slugArg))
            .limit(1);
          const row = rows[0];
          if (!row) return failToolCall("News post not found");
          payload = {
            id: row.id,
            slug: row.slug,
            title_sv: row.titleSv,
            title_en: row.titleEn,
            title_fi: row.titleFi,
            body_sv: row.bodySv,
            body_en: row.bodyEn,
            body_fi: row.bodyFi,
            published_at: row.publishedAt ? row.publishedAt.toISOString() : null,
            created_at: row.createdAt.toISOString(),
            updated_at: row.updatedAt.toISOString(),
          };
          break;
        }
        case "news_post_create": {
          const publish = args.publish === true;
          if (publish && !hasPermission(resolved.actor, "news.post.publish")) {
            return denyToolCall("Missing news.post.publish permission");
          }
          const created = await createNewsPost(
            env,
            {
              slug: typeof args.slug === "string" ? args.slug : "",
              titleSv: typeof args.title_sv === "string" ? args.title_sv : "",
              titleEn: typeof args.title_en === "string" ? args.title_en : "",
              titleFi: typeof args.title_fi === "string" ? args.title_fi : "",
              bodySv: typeof args.body_sv === "string" ? args.body_sv : "",
              bodyEn: typeof args.body_en === "string" ? args.body_en : "",
              bodyFi: typeof args.body_fi === "string" ? args.body_fi : "",
              publishImmediately: publish,
            },
            resolved.userId,
          );
          if (!created.ok) {
            return failToolCall("Duplicate news slug");
          }
          payload = { created: true, id: created.id, slug: created.slug };
          break;
        }
        case "news_post_update": {
          const postId = typeof args.id === "string" ? args.id.trim() : "";
          if (!postId) return failToolCall("Missing news post id");
          const existingRows = await db
            .select({ id: newsPosts.id, publishedAt: newsPosts.publishedAt })
            .from(newsPosts)
            .where(eq(newsPosts.id, postId))
            .limit(1);
          const existing = existingRows[0];
          if (!existing) return failToolCall("News post not found");
          const wasPublished = existing.publishedAt !== null;
          const nextPublished = typeof args.publish === "boolean" ? args.publish : wasPublished;
          if (
            nextPublished !== wasPublished &&
            !hasPermission(resolved.actor, "news.post.publish")
          ) {
            return denyToolCall("Missing news.post.publish permission");
          }
          const updated = await updateNewsPost(env, postId, {
            slug: typeof args.slug === "string" ? args.slug : "",
            titleSv: typeof args.title_sv === "string" ? args.title_sv : "",
            titleEn: typeof args.title_en === "string" ? args.title_en : "",
            titleFi: typeof args.title_fi === "string" ? args.title_fi : "",
            bodySv: typeof args.body_sv === "string" ? args.body_sv : "",
            bodyEn: typeof args.body_en === "string" ? args.body_en : "",
            bodyFi: typeof args.body_fi === "string" ? args.body_fi : "",
            publishImmediately: nextPublished,
          });
          if (!updated.ok) {
            return failToolCall(
              updated.code === "not_found" ? "News post not found" : "Duplicate news slug",
            );
          }
          payload = { updated: true, id: updated.id, slug: updated.slug };
          break;
        }
        case "news_post_delete": {
          const postId = typeof args.id === "string" ? args.id.trim() : "";
          if (!postId) return failToolCall("Missing news post id");
          const deleted = await deleteNewsPost(env, postId);
          if (!deleted) return failToolCall("News post not found");
          payload = { deleted: true, id: postId };
          break;
        }
        case "staticpages_staticpage_list": {
          const whereClause = searchPattern
            ? or(
                like(staticPages.titleSv, searchPattern),
                like(staticPages.slug, searchPattern),
                like(staticPages.titleEn, searchPattern),
              )
            : undefined;
          const rows = await db
            .select({
              id: staticPages.id,
              slug: staticPages.slug,
              titleSv: staticPages.titleSv,
              published: staticPages.published,
              membersOnly: staticPages.membersOnly,
            })
            .from(staticPages)
            .where(whereClause)
            .orderBy(asc(staticPages.slug), asc(staticPages.id))
            .limit(limit + 1)
            .offset(offset);
          const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
          payload = {
            count: pageRows.length,
            items: pageRows.map((r) => ({
              id: r.id,
              slug: r.slug,
              title: r.titleSv,
              published: r.published,
              members_only: r.membersOnly,
            })),
            nextCursor,
          };
          break;
        }
        case "staticpages_page_get": {
          const idArg = typeof args.id === "string" ? args.id.trim() : "";
          const slugArg = typeof args.slug === "string" ? args.slug.trim() : "";
          if (!idArg && !slugArg) return failToolCall("Missing static page id or slug");
          const rows = await db
            .select({
              id: staticPages.id,
              slug: staticPages.slug,
              titleSv: staticPages.titleSv,
              titleEn: staticPages.titleEn,
              titleFi: staticPages.titleFi,
              bodySv: staticPages.bodySv,
              bodyEn: staticPages.bodyEn,
              bodyFi: staticPages.bodyFi,
              published: staticPages.published,
              membersOnly: staticPages.membersOnly,
              updatedAt: staticPages.updatedAt,
            })
            .from(staticPages)
            .where(idArg ? eq(staticPages.id, idArg) : eq(staticPages.slug, slugArg))
            .limit(1);
          const row = rows[0];
          if (!row) return failToolCall("Static page not found");
          payload = {
            id: row.id,
            slug: row.slug,
            title_sv: row.titleSv,
            title_en: row.titleEn,
            title_fi: row.titleFi,
            body_sv: row.bodySv,
            body_en: row.bodyEn,
            body_fi: row.bodyFi,
            published: row.published,
            members_only: row.membersOnly,
            updated_at: row.updatedAt.toISOString(),
          };
          break;
        }
        case "staticpages_navigation_list": {
          const whereClause = searchPattern
            ? or(
                like(navigationItems.labelSv, searchPattern),
                like(navigationItems.labelEn, searchPattern),
                like(navigationItems.href, searchPattern),
              )
            : undefined;
          const rows = await db
            .select({
              id: navigationItems.id,
              parentKey: navigationItems.parentKey,
              labelSv: navigationItems.labelSv,
              labelEn: navigationItems.labelEn,
              href: navigationItems.href,
              sortOrder: navigationItems.sortOrder,
              membersOnly: navigationItems.membersOnly,
            })
            .from(navigationItems)
            .where(whereClause)
            .orderBy(asc(navigationItems.sortOrder), asc(navigationItems.id))
            .limit(limit + 1)
            .offset(offset);
          const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
          payload = {
            count: pageRows.length,
            items: pageRows.map((r) => ({
              id: r.id,
              parent_key: r.parentKey,
              label_sv: r.labelSv,
              label_en: r.labelEn,
              href: r.href,
              sort_order: r.sortOrder,
              members_only: r.membersOnly,
            })),
            nextCursor,
          };
          break;
        }
        case "staticpages_staticpage_create": {
          const created = await upsertStaticPage(
            env,
            {
              slug: typeof args.slug === "string" ? args.slug : "",
              titleSv: typeof args.title_sv === "string" ? args.title_sv : "",
              titleEn: typeof args.title_en === "string" ? args.title_en : "",
              titleFi: typeof args.title_fi === "string" ? args.title_fi : "",
              bodySv: typeof args.body_sv === "string" ? args.body_sv : "",
              bodyEn: typeof args.body_en === "string" ? args.body_en : "",
              bodyFi: typeof args.body_fi === "string" ? args.body_fi : "",
              membersOnly: args.members_only === true,
              published: args.published !== false,
            },
            { allowOverwriteBySlug: false },
          );
          if (!created.ok) {
            return failToolCall("Duplicate static page slug");
          }
          payload = { created: true, id: created.id, slug: created.slug };
          break;
        }
        case "staticpages_staticpage_update": {
          const pageId = typeof args.id === "string" ? args.id.trim() : "";
          if (!pageId) return failToolCall("Missing static page id");
          const updated = await upsertStaticPage(env, {
            id: pageId,
            slug: typeof args.slug === "string" ? args.slug : "",
            titleSv: typeof args.title_sv === "string" ? args.title_sv : "",
            titleEn: typeof args.title_en === "string" ? args.title_en : "",
            titleFi: typeof args.title_fi === "string" ? args.title_fi : "",
            bodySv: typeof args.body_sv === "string" ? args.body_sv : "",
            bodyEn: typeof args.body_en === "string" ? args.body_en : "",
            bodyFi: typeof args.body_fi === "string" ? args.body_fi : "",
            membersOnly: args.members_only === true,
            published: args.published !== false,
          });
          if (!updated.ok) {
            return failToolCall(
              updated.code === "not_found" ? "Static page not found" : "Duplicate static page slug",
            );
          }
          payload = { updated: true, id: updated.id, slug: updated.slug };
          break;
        }
        case "staticpages_staticpage_delete": {
          const pageId = typeof args.id === "string" ? args.id.trim() : "";
          if (!pageId) return failToolCall("Missing static page id");
          const deleted = await deleteStaticPage(env, pageId);
          if (!deleted) return failToolCall("Static page not found");
          payload = { deleted: true, id: pageId };
          break;
        }
        case "polls_question_list": {
          const whereClause = searchPattern
            ? or(
                like(pollQuestions.questionSv, searchPattern),
                like(pollQuestions.questionEn, searchPattern),
              )
            : undefined;
          const rows = await db
            .select({
              id: pollQuestions.id,
              questionSv: pollQuestions.questionSv,
              restriction: pollQuestions.restriction,
              ended: pollQuestions.ended,
            })
            .from(pollQuestions)
            .where(whereClause)
            .orderBy(desc(pollQuestions.createdAt), asc(pollQuestions.id))
            .limit(limit + 1)
            .offset(offset);
          const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
          payload = {
            count: pageRows.length,
            items: pageRows.map((q) => ({
              id: q.id,
              question: q.questionSv,
              restriction: q.restriction,
              ended: q.ended,
            })),
            nextCursor,
          };
          break;
        }
        case "polls_poll_get": {
          const pollId = typeof args.id === "string" ? args.id.trim() : "";
          if (!pollId) return failToolCall("Missing poll id");
          const rows = await db
            .select({
              id: pollQuestions.id,
              questionSv: pollQuestions.questionSv,
              questionEn: pollQuestions.questionEn,
              questionFi: pollQuestions.questionFi,
              restriction: pollQuestions.restriction,
              allowMultiple: pollQuestions.allowMultiple,
              showResults: pollQuestions.showResults,
              ended: pollQuestions.ended,
              publishedAt: pollQuestions.publishedAt,
              closesAt: pollQuestions.closesAt,
            })
            .from(pollQuestions)
            .where(eq(pollQuestions.id, pollId))
            .limit(1);
          const row = rows[0];
          if (!row) return failToolCall("Poll not found");
          const choices = await db
            .select({
              id: pollChoices.id,
              labelSv: pollChoices.labelSv,
              labelEn: pollChoices.labelEn,
              labelFi: pollChoices.labelFi,
              votes: pollChoices.votes,
              sortOrder: pollChoices.sortOrder,
            })
            .from(pollChoices)
            .where(eq(pollChoices.questionId, row.id))
            .orderBy(asc(pollChoices.sortOrder), asc(pollChoices.id));
          payload = {
            id: row.id,
            question_sv: row.questionSv,
            question_en: row.questionEn,
            question_fi: row.questionFi,
            restriction: row.restriction,
            allow_multiple: row.allowMultiple,
            show_results: row.showResults,
            ended: row.ended,
            published_at: row.publishedAt ? row.publishedAt.toISOString() : null,
            closes_at: row.closesAt ? row.closesAt.toISOString() : null,
            choices: choices.map((c) => ({
              id: c.id,
              label_sv: c.labelSv,
              label_en: c.labelEn,
              label_fi: c.labelFi,
              votes: c.votes,
              sort_order: c.sortOrder,
            })),
          };
          break;
        }
        case "booking_booking_list": {
          const whereClause = searchPattern
            ? or(like(roomBookings.status, searchPattern), like(roomBookings.roomId, searchPattern))
            : undefined;
          const rows = await db
            .select({
              id: roomBookings.id,
              roomId: roomBookings.roomId,
              authorId: roomBookings.authorId,
              startsAt: roomBookings.startsAt,
              endsAt: roomBookings.endsAt,
              status: roomBookings.status,
            })
            .from(roomBookings)
            .where(whereClause)
            .orderBy(desc(roomBookings.startsAt), asc(roomBookings.id))
            .limit(limit + 1)
            .offset(offset);
          const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
          const items = await Promise.all(
            pageRows.map((b) => serializeBookingForAgent(b, resolved.handleKey)),
          );
          await recordAgentHandleMappings(
            env,
            resolved,
            pageRows.flatMap((row, index) => {
              const item = items[index];
              const entries: Array<{
                handle: string;
                appLabel: string;
                modelName: string;
                targetId: string;
              }> = [];
              if (item?.handle) {
                entries.push({
                  handle: item.handle,
                  appLabel: "booking",
                  modelName: "booking",
                  targetId: row.id,
                });
              }
              if (item?.author_handle && row.authorId) {
                entries.push({
                  handle: item.author_handle,
                  appLabel: "members",
                  modelName: "member",
                  targetId: row.authorId,
                });
              }
              return entries;
            }),
          );
          payload = { count: items.length, items, nextCursor };
          break;
        }
        case "booking_booking_get": {
          const handle = typeof args.handle === "string" ? args.handle.trim() : "";
          if (!handle) return failToolCall("Missing booking handle");
          const targetId = await resolveAgentHandleForToken(
            db,
            resolved.tokenId,
            handle,
            "booking",
            "booking",
          );
          if (!targetId) return failToolCall("Booking not found");
          const rows = await db
            .select({
              id: roomBookings.id,
              roomId: roomBookings.roomId,
              authorId: roomBookings.authorId,
              startsAt: roomBookings.startsAt,
              endsAt: roomBookings.endsAt,
              status: roomBookings.status,
            })
            .from(roomBookings)
            .where(eq(roomBookings.id, targetId))
            .limit(1);
          const row = rows[0];
          if (!row) return failToolCall("Booking not found");
          const serialized = await serializeBookingForAgent(row, resolved.handleKey);
          if (serialized.author_handle && row.authorId) {
            await recordAgentHandleMappings(env, resolved, [
              {
                handle: serialized.author_handle,
                appLabel: "members",
                modelName: "member",
                targetId: row.authorId,
              },
            ]);
          }
          payload = serialized;
          break;
        }
        case "booking_room_list": {
          const whereClause = searchPattern
            ? or(
                like(bookableRooms.nameSv, searchPattern),
                like(bookableRooms.nameEn, searchPattern),
                like(bookableRooms.slug, searchPattern),
              )
            : undefined;
          const rows = await db
            .select({
              id: bookableRooms.id,
              slug: bookableRooms.slug,
              nameSv: bookableRooms.nameSv,
              nameEn: bookableRooms.nameEn,
              bookableFromMinutes: bookableRooms.bookableFromMinutes,
              bookableUntilMinutes: bookableRooms.bookableUntilMinutes,
              isActive: bookableRooms.isActive,
            })
            .from(bookableRooms)
            .where(whereClause)
            .orderBy(asc(bookableRooms.slug), asc(bookableRooms.id))
            .limit(limit + 1)
            .offset(offset);
          const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
          payload = {
            count: pageRows.length,
            items: pageRows.map(serializeBookableRoomForAgent),
            nextCursor,
          };
          break;
        }
        case "booking_room_get": {
          const idArg = typeof args.id === "string" ? args.id.trim() : "";
          const slugArg = typeof args.slug === "string" ? args.slug.trim() : "";
          if (!idArg && !slugArg) return failToolCall("Missing room id or slug");
          const rows = await db
            .select({
              id: bookableRooms.id,
              slug: bookableRooms.slug,
              nameSv: bookableRooms.nameSv,
              nameEn: bookableRooms.nameEn,
              descriptionSv: bookableRooms.descriptionSv,
              descriptionEn: bookableRooms.descriptionEn,
              descriptionFi: bookableRooms.descriptionFi,
              bookableFromMinutes: bookableRooms.bookableFromMinutes,
              bookableUntilMinutes: bookableRooms.bookableUntilMinutes,
              isActive: bookableRooms.isActive,
            })
            .from(bookableRooms)
            .where(idArg ? eq(bookableRooms.id, idArg) : eq(bookableRooms.slug, slugArg))
            .limit(1);
          const row = rows[0];
          if (!row) return failToolCall("Bookable room not found");
          payload = {
            ...serializeBookableRoomForAgent(row),
            description_sv: row.descriptionSv,
            description_en: row.descriptionEn,
            description_fi: row.descriptionFi,
          };
          break;
        }
        case "expenses_claim_list": {
          const whereClause = searchPattern
            ? or(
                like(expenseClaims.status, searchPattern),
                like(expenseClaims.paymentMethod, searchPattern),
              )
            : undefined;
          const rows = await db
            .select({
              id: expenseClaims.id,
              submittedById: expenseClaims.submittedById,
              amountCents: expenseClaims.amountCents,
              paymentMethod: expenseClaims.paymentMethod,
              status: expenseClaims.status,
              signedAt: expenseClaims.treasurerSignatureDate,
              paidAt: expenseClaims.paidAt,
              createdAt: expenseClaims.createdAt,
            })
            .from(expenseClaims)
            .where(whereClause)
            .orderBy(desc(expenseClaims.createdAt), asc(expenseClaims.id))
            .limit(limit + 1)
            .offset(offset);
          const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
          const items = await Promise.all(
            pageRows.map((claim) => serializeExpenseClaimForAgent(claim, resolved.handleKey)),
          );
          await recordAgentHandleMappings(
            env,
            resolved,
            pageRows.flatMap((row, index) => {
              const item = items[index];
              const entries: Array<{
                handle: string;
                appLabel: string;
                modelName: string;
                targetId: string;
              }> = [];
              if (item?.handle) {
                entries.push({
                  handle: item.handle,
                  appLabel: "expenses",
                  modelName: "claim",
                  targetId: row.id,
                });
              }
              if (item?.submitter_handle && row.submittedById) {
                entries.push({
                  handle: item.submitter_handle,
                  appLabel: "members",
                  modelName: "member",
                  targetId: row.submittedById,
                });
              }
              return entries;
            }),
          );
          payload = { count: items.length, items, nextCursor };
          break;
        }
        case "expenses_claim_get": {
          const handle = typeof args.handle === "string" ? args.handle.trim() : "";
          if (!handle) return failToolCall("Missing expense claim handle");
          const targetId = await resolveAgentHandleForToken(
            db,
            resolved.tokenId,
            handle,
            "expenses",
            "claim",
          );
          if (!targetId) return failToolCall("Expense claim not found");
          const rows = await db
            .select({
              id: expenseClaims.id,
              submittedById: expenseClaims.submittedById,
              amountCents: expenseClaims.amountCents,
              paymentMethod: expenseClaims.paymentMethod,
              status: expenseClaims.status,
              signedAt: expenseClaims.treasurerSignatureDate,
              paidAt: expenseClaims.paidAt,
              createdAt: expenseClaims.createdAt,
            })
            .from(expenseClaims)
            .where(eq(expenseClaims.id, targetId))
            .limit(1);
          const row = rows[0];
          if (!row) return failToolCall("Expense claim not found");
          const serialized = await serializeExpenseClaimForAgent(row, resolved.handleKey);
          if (serialized.submitter_handle && row.submittedById) {
            await recordAgentHandleMappings(env, resolved, [
              {
                handle: serialized.submitter_handle,
                appLabel: "members",
                modelName: "member",
                targetId: row.submittedById,
              },
            ]);
          }
          payload = serialized;
          break;
        }
        case "attendance_event_list": {
          const whereClause = searchPattern
            ? or(
                like(attendanceEvents.title, searchPattern),
                like(attendanceEvents.slug, searchPattern),
              )
            : undefined;
          const rows = await db
            .select({
              id: attendanceEvents.id,
              slug: attendanceEvents.slug,
              title: attendanceEvents.title,
              startAt: attendanceEvents.startAt,
              endAt: attendanceEvents.endAt,
              allowNonMembers: attendanceEvents.allowNonMembers,
            })
            .from(attendanceEvents)
            .where(whereClause)
            .orderBy(desc(attendanceEvents.startAt), asc(attendanceEvents.id))
            .limit(limit + 1)
            .offset(offset);
          const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
          payload = {
            count: pageRows.length,
            items: pageRows.map(serializeAttendanceEventForAgent),
            nextCursor,
          };
          break;
        }
        case "attendance_event_get": {
          const idArg = typeof args.id === "string" ? args.id.trim() : "";
          const slugArg = typeof args.slug === "string" ? args.slug.trim() : "";
          if (!idArg && !slugArg) return failToolCall("Missing attendance event id or slug");
          const rows = await db
            .select({
              id: attendanceEvents.id,
              slug: attendanceEvents.slug,
              title: attendanceEvents.title,
              description: attendanceEvents.description,
              startAt: attendanceEvents.startAt,
              endAt: attendanceEvents.endAt,
              allowNonMembers: attendanceEvents.allowNonMembers,
            })
            .from(attendanceEvents)
            .where(idArg ? eq(attendanceEvents.id, idArg) : eq(attendanceEvents.slug, slugArg))
            .limit(1);
          const row = rows[0];
          if (!row) return failToolCall("Attendance event not found");
          payload = {
            ...serializeAttendanceEventForAgent(row),
            description: row.description,
          };
          break;
        }
        case "ctf_event_list": {
          const whereClause = searchPattern
            ? or(like(ctfEvents.titleSv, searchPattern), like(ctfEvents.slug, searchPattern))
            : undefined;
          const rows = await db
            .select({
              id: ctfEvents.id,
              slug: ctfEvents.slug,
              titleSv: ctfEvents.titleSv,
              startDate: ctfEvents.startDate,
              endDate: ctfEvents.endDate,
              publishedAt: ctfEvents.publishedAt,
            })
            .from(ctfEvents)
            .where(whereClause)
            .orderBy(desc(ctfEvents.startDate), asc(ctfEvents.id))
            .limit(limit + 1)
            .offset(offset);
          const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
          payload = {
            count: pageRows.length,
            items: pageRows.map((row) => ({
              id: row.id,
              slug: row.slug,
              title: row.titleSv,
              start_date: row.startDate.toISOString(),
              end_date: row.endDate.toISOString(),
              published: row.publishedAt !== null,
            })),
            nextCursor,
          };
          break;
        }
        case "ctf_event_get": {
          const idArg = typeof args.id === "string" ? args.id.trim() : "";
          const slugArg = typeof args.slug === "string" ? args.slug.trim() : "";
          if (!idArg && !slugArg) return failToolCall("Missing CTF event id or slug");
          const rows = await db
            .select({
              id: ctfEvents.id,
              slug: ctfEvents.slug,
              titleSv: ctfEvents.titleSv,
              titleEn: ctfEvents.titleEn,
              titleFi: ctfEvents.titleFi,
              contentSv: ctfEvents.contentSv,
              contentEn: ctfEvents.contentEn,
              contentFi: ctfEvents.contentFi,
              startDate: ctfEvents.startDate,
              endDate: ctfEvents.endDate,
              publishedAt: ctfEvents.publishedAt,
            })
            .from(ctfEvents)
            .where(idArg ? eq(ctfEvents.id, idArg) : eq(ctfEvents.slug, slugArg))
            .limit(1);
          const row = rows[0];
          if (!row) return failToolCall("CTF event not found");
          const flags = await db
            .select({
              id: ctfFlags.id,
              ctfId: ctfFlags.ctfId,
              slug: ctfFlags.slug,
              title: ctfFlags.title,
              solvedAt: ctfFlags.solvedAt,
            })
            .from(ctfFlags)
            .where(eq(ctfFlags.ctfId, row.id))
            .orderBy(asc(ctfFlags.slug), asc(ctfFlags.id));
          payload = {
            id: row.id,
            slug: row.slug,
            title_sv: row.titleSv,
            title_en: row.titleEn,
            title_fi: row.titleFi,
            content_sv: row.contentSv,
            content_en: row.contentEn,
            content_fi: row.contentFi,
            start_date: row.startDate.toISOString(),
            end_date: row.endDate.toISOString(),
            published: row.publishedAt !== null,
            published_at: row.publishedAt ? row.publishedAt.toISOString() : null,
            flags: flags.map(serializeCtfFlagForAgent),
          };
          break;
        }
        case "ctf_flag_list": {
          const ctfIdFilter = typeof args.ctf_id === "string" ? args.ctf_id.trim() : "";
          const conditions = [];
          if (ctfIdFilter) conditions.push(eq(ctfFlags.ctfId, ctfIdFilter));
          if (searchPattern) {
            conditions.push(
              or(like(ctfFlags.title, searchPattern), like(ctfFlags.slug, searchPattern)),
            );
          }
          const rows = await db
            .select({
              id: ctfFlags.id,
              ctfId: ctfFlags.ctfId,
              slug: ctfFlags.slug,
              title: ctfFlags.title,
              solvedAt: ctfFlags.solvedAt,
            })
            .from(ctfFlags)
            .where(conditions.length > 0 ? and(...conditions) : undefined)
            .orderBy(asc(ctfFlags.slug), asc(ctfFlags.id))
            .limit(limit + 1)
            .offset(offset);
          const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
          payload = {
            count: pageRows.length,
            items: pageRows.map(serializeCtfFlagForAgent),
            nextCursor,
          };
          break;
        }
        case "ctf_event_create": {
          const slug = typeof args.slug === "string" ? args.slug.trim() : "";
          const titleSv = typeof args.title_sv === "string" ? args.title_sv.trim() : "";
          const contentSv = typeof args.content_sv === "string" ? args.content_sv : "";
          const startDate =
            typeof args.start_date === "string" ? new Date(args.start_date) : new Date(Number.NaN);
          const endDate =
            typeof args.end_date === "string" ? new Date(args.end_date) : new Date(Number.NaN);
          if (
            !slug ||
            !titleSv ||
            Number.isNaN(startDate.getTime()) ||
            Number.isNaN(endDate.getTime()) ||
            endDate.getTime() <= startDate.getTime()
          ) {
            return failToolCall("Invalid CTF event arguments");
          }
          const created = await createCtfEvent(env, {
            slug,
            titleSv,
            contentSv,
            startDate,
            endDate,
            publishImmediately: args.publish === true,
          });
          payload = { created: true, id: created.id, slug: created.slug };
          break;
        }
        case "ctf_event_update": {
          const eventId = typeof args.id === "string" ? args.id.trim() : "";
          if (!eventId) return failToolCall("Missing CTF event id");
          const patch: Parameters<typeof updateCtfEvent>[2] = {};
          if (typeof args.title_sv === "string" && args.title_sv.trim()) {
            patch.titleSv = args.title_sv.trim();
          }
          if (typeof args.content_sv === "string") {
            patch.contentSv = args.content_sv;
          }
          if (typeof args.start_date === "string") {
            const d = new Date(args.start_date);
            if (Number.isNaN(d.getTime())) return failToolCall("Invalid start_date");
            patch.startDate = d;
          }
          if (typeof args.end_date === "string") {
            const d = new Date(args.end_date);
            if (Number.isNaN(d.getTime())) return failToolCall("Invalid end_date");
            patch.endDate = d;
          }
          if (typeof args.published === "boolean") {
            patch.published = args.published;
          }
          const ok = await updateCtfEvent(env, eventId, patch);
          if (!ok) return failToolCall("CTF event not found or invalid date range");
          payload = { updated: true, id: eventId };
          break;
        }
        case "ctf_flag_create": {
          const ctfId = typeof args.ctf_id === "string" ? args.ctf_id.trim() : "";
          const slug = typeof args.slug === "string" ? args.slug.trim() : "";
          const title = typeof args.title === "string" ? args.title.trim() : "";
          const flagValue = typeof args.flag_value === "string" ? args.flag_value.trim() : "";
          const clues = typeof args.clues === "string" ? args.clues : "";
          const solution = typeof args.solution === "string" ? args.solution : "";
          if (!ctfId || !slug || !title || !flagValue) {
            return failToolCall("Missing required CTF flag arguments");
          }
          const created = await addCtfFlag(env, {
            ctfId,
            slug,
            title,
            flagValue,
            clues,
            solution,
          });
          if (!created.ok) {
            const msg =
              created.code === "duplicate_flag_slug"
                ? "Duplicate CTF flag slug"
                : created.code === "ctf_not_found"
                  ? "CTF event not found"
                  : "Could not create CTF flag";
            return failToolCall(msg);
          }
          payload = { created: true, ctf_id: ctfId, slug };
          break;
        }
        case "ctf_flag_delete": {
          const flagId = typeof args.id === "string" ? args.id.trim() : "";
          if (!flagId) return failToolCall("Missing CTF flag id");
          const deleted = await deleteCtfFlag(env, flagId);
          if (!deleted) return failToolCall("CTF flag not found");
          payload = { deleted: true, id: flagId };
          break;
        }
        case "gallery_album_list": {
          const whereClause = searchPattern
            ? or(
                like(galleryAlbums.titleSv, searchPattern),
                like(galleryAlbums.titleEn, searchPattern),
                like(galleryAlbums.slug, searchPattern),
              )
            : undefined;
          const rows = await db
            .select({
              id: galleryAlbums.id,
              slug: galleryAlbums.slug,
              titleSv: galleryAlbums.titleSv,
              titleEn: galleryAlbums.titleEn,
              year: galleryAlbums.year,
              membersOnly: galleryAlbums.membersOnly,
              hideForGulis: galleryAlbums.hideForGulis,
              publishedAt: galleryAlbums.publishedAt,
            })
            .from(galleryAlbums)
            .where(whereClause)
            .orderBy(desc(galleryAlbums.year), desc(galleryAlbums.createdAt), asc(galleryAlbums.id))
            .limit(limit + 1)
            .offset(offset);
          const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
          payload = {
            count: pageRows.length,
            items: pageRows.map((row) => ({
              id: row.id,
              slug: row.slug,
              title_sv: row.titleSv,
              title_en: row.titleEn,
              year: row.year,
              members_only: row.membersOnly,
              hide_for_gulis: row.hideForGulis,
              published: row.publishedAt !== null,
            })),
            nextCursor,
          };
          break;
        }
        case "gallery_album_get": {
          const idArg = typeof args.id === "string" ? args.id.trim() : "";
          const slugArg = typeof args.slug === "string" ? args.slug.trim() : "";
          if (!idArg && !slugArg) return failToolCall("Missing gallery album id or slug");
          const rows = await db
            .select({
              id: galleryAlbums.id,
              slug: galleryAlbums.slug,
              titleSv: galleryAlbums.titleSv,
              titleEn: galleryAlbums.titleEn,
              titleFi: galleryAlbums.titleFi,
              year: galleryAlbums.year,
              membersOnly: galleryAlbums.membersOnly,
              hideForGulis: galleryAlbums.hideForGulis,
              publishedAt: galleryAlbums.publishedAt,
            })
            .from(galleryAlbums)
            .where(idArg ? eq(galleryAlbums.id, idArg) : eq(galleryAlbums.slug, slugArg))
            .limit(1);
          const row = rows[0];
          if (!row) return failToolCall("Gallery album not found");
          const [photoCountRow] = await db
            .select({ total: count() })
            .from(galleryPhotos)
            .where(eq(galleryPhotos.albumId, row.id));
          payload = {
            id: row.id,
            slug: row.slug,
            title_sv: row.titleSv,
            title_en: row.titleEn,
            title_fi: row.titleFi,
            year: row.year,
            members_only: row.membersOnly,
            hide_for_gulis: row.hideForGulis,
            published: row.publishedAt !== null,
            published_at: row.publishedAt ? row.publishedAt.toISOString() : null,
            photo_count: Number(photoCountRow?.total ?? 0),
          };
          break;
        }
        case "publications_collection_list": {
          const whereClause = searchPattern
            ? or(
                like(publicationCollections.titleSv, searchPattern),
                like(publicationCollections.titleEn, searchPattern),
                like(publicationCollections.slug, searchPattern),
              )
            : undefined;
          const rows = await db
            .select({
              id: publicationCollections.id,
              slug: publicationCollections.slug,
              titleSv: publicationCollections.titleSv,
              titleEn: publicationCollections.titleEn,
              accessMode: publicationCollections.accessMode,
              isActive: publicationCollections.isActive,
            })
            .from(publicationCollections)
            .where(whereClause)
            .orderBy(asc(publicationCollections.sortOrder), asc(publicationCollections.id))
            .limit(limit + 1)
            .offset(offset);
          const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
          payload = {
            count: pageRows.length,
            items: pageRows.map(serializePublicationCollectionForAgent),
            nextCursor,
          };
          break;
        }
        case "publications_collection_get": {
          const idArg = typeof args.id === "string" ? args.id.trim() : "";
          const slugArg = typeof args.slug === "string" ? args.slug.trim() : "";
          if (!idArg && !slugArg) return failToolCall("Missing publication collection id or slug");
          const rows = await db
            .select({
              id: publicationCollections.id,
              slug: publicationCollections.slug,
              titleSv: publicationCollections.titleSv,
              titleEn: publicationCollections.titleEn,
              accessMode: publicationCollections.accessMode,
              isActive: publicationCollections.isActive,
            })
            .from(publicationCollections)
            .where(
              idArg
                ? eq(publicationCollections.id, idArg)
                : eq(publicationCollections.slug, slugArg),
            )
            .limit(1);
          const row = rows[0];
          if (!row) return failToolCall("Publication collection not found");
          const [issueCountRow] = await db
            .select({ total: count() })
            .from(publications)
            .where(eq(publications.collectionId, row.id));
          payload = {
            ...serializePublicationCollectionForAgent(row),
            issue_count: Number(issueCountRow?.total ?? 0),
          };
          break;
        }
        case "publications_issue_list": {
          const collectionIdFilter =
            typeof args.collection_id === "string" ? args.collection_id.trim() : "";
          const conditions = [];
          if (collectionIdFilter) {
            conditions.push(eq(publications.collectionId, collectionIdFilter));
          }
          if (searchPattern) {
            conditions.push(
              or(
                like(publications.titleSv, searchPattern),
                like(publications.titleEn, searchPattern),
                like(publications.slug, searchPattern),
              ),
            );
          }
          const rows = await db
            .select({
              id: publications.id,
              collectionId: publications.collectionId,
              slug: publications.slug,
              titleSv: publications.titleSv,
              titleEn: publications.titleEn,
              isPublic: publications.isPublic,
              requiresLogin: publications.requiresLogin,
              publishedAt: publications.publishedAt,
            })
            .from(publications)
            .where(conditions.length > 0 ? and(...conditions) : undefined)
            .orderBy(desc(publications.publishedAt), asc(publications.id))
            .limit(limit + 1)
            .offset(offset);
          const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
          payload = {
            count: pageRows.length,
            items: pageRows.map((row) => ({
              id: row.id,
              collection_id: row.collectionId,
              slug: row.slug,
              title_sv: row.titleSv,
              title_en: row.titleEn,
              is_public: row.isPublic,
              requires_login: row.requiresLogin,
              published_at: row.publishedAt.toISOString(),
            })),
            nextCursor,
          };
          break;
        }
        case "members_member_list": {
          const lifetimeOnly = isLifetimeScopedActor(resolved.actor);
          const conditions = [];
          if (lifetimeOnly) {
            conditions.push(eq(membershipTypes.name, LIFETIME_MEMBERSHIP_TYPE_NAME));
          }
          if (searchPattern) {
            const numericYear = /^\d{4}$/.test(search) ? Number.parseInt(search, 10) : null;
            conditions.push(
              numericYear !== null
                ? or(
                    like(membershipTypes.name, searchPattern),
                    eq(memberProfiles.yearOfAdmission, numericYear),
                  )
                : like(membershipTypes.name, searchPattern),
            );
          }
          const rows = await db
            .select({
              id: authUsers.id,
              isActive: authUsers.isActive,
              membershipTypeName: membershipTypes.name,
              yearOfAdmission: memberProfiles.yearOfAdmission,
              archiveAccessEligible: memberProfiles.archiveAccessEligible,
            })
            .from(authUsers)
            .leftJoin(memberProfiles, eq(memberProfiles.userId, authUsers.id))
            .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
            .where(conditions.length > 0 ? and(...conditions) : undefined)
            .orderBy(desc(authUsers.createdAt), asc(authUsers.id))
            .limit(limit + 1)
            .offset(offset);
          const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
          const scopedRows = pageRows.filter((row) =>
            canActorAccessMemberByScope(resolved.actor, row.membershipTypeName),
          );
          const items = await Promise.all(
            scopedRows.map((row) =>
              serializeMemberForAgent(
                {
                  id: row.id,
                  isActive: row.isActive,
                  membershipTypeName: row.membershipTypeName ?? null,
                  yearOfAdmission: row.yearOfAdmission ?? null,
                  archiveAccessEligible: Boolean(row.archiveAccessEligible),
                },
                resolved.handleKey,
              ),
            ),
          );
          await recordAgentHandleMappings(
            env,
            resolved,
            scopedRows.flatMap((row, index) => {
              const handle = items[index]?.handle;
              return handle
                ? [
                    {
                      handle,
                      appLabel: "members",
                      modelName: "member",
                      targetId: row.id,
                    },
                  ]
                : [];
            }),
          );
          payload = { count: items.length, items, nextCursor };
          break;
        }
        case "members_member_get": {
          const handle = typeof args.handle === "string" ? args.handle.trim() : "";
          if (!handle.startsWith("m_")) {
            return failToolCall("Missing or invalid member handle");
          }
          const targetId = await resolveAgentHandleForToken(
            db,
            resolved.tokenId,
            handle,
            "members",
            "member",
          );
          if (!targetId) return failToolCall("Member not found");
          const rows = await db
            .select({
              id: authUsers.id,
              isActive: authUsers.isActive,
              membershipTypeName: membershipTypes.name,
              yearOfAdmission: memberProfiles.yearOfAdmission,
              archiveAccessEligible: memberProfiles.archiveAccessEligible,
            })
            .from(authUsers)
            .leftJoin(memberProfiles, eq(memberProfiles.userId, authUsers.id))
            .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
            .where(eq(authUsers.id, targetId))
            .limit(1);
          const row = rows[0];
          if (!row) return failToolCall("Member not found");
          if (!canActorAccessMemberByScope(resolved.actor, row.membershipTypeName)) {
            return denyToolCall("Member is outside your permission scope");
          }
          payload = await serializeMemberForAgent(
            {
              id: row.id,
              isActive: row.isActive,
              membershipTypeName: row.membershipTypeName ?? null,
              yearOfAdmission: row.yearOfAdmission ?? null,
              archiveAccessEligible: Boolean(row.archiveAccessEligible),
            },
            resolved.handleKey,
          );
          break;
        }
        case "members_member_activate": {
          const handle = typeof args.handle === "string" ? args.handle.trim() : "";
          if (!handle.startsWith("m_")) {
            return failToolCall("Missing or invalid member handle");
          }
          const targetId = await resolveAgentHandleForToken(
            db,
            resolved.tokenId,
            handle,
            "members",
            "member",
          );
          if (!targetId) return failToolCall("Member not found");
          const rows = await db
            .select({
              id: authUsers.id,
              isSuperuser: authUsers.isSuperuser,
              membershipTypeName: membershipTypes.name,
            })
            .from(authUsers)
            .leftJoin(memberProfiles, eq(memberProfiles.userId, authUsers.id))
            .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
            .where(eq(authUsers.id, targetId))
            .limit(1);
          const target = rows[0];
          if (!target) return failToolCall("Member not found");
          if (!canActorAccessMemberByScope(resolved.actor, target.membershipTypeName)) {
            return denyToolCall("Member is outside your permission scope");
          }
          if (target.isSuperuser && !resolved.actor.isSuperuser) {
            return denyToolCall("Only superusers may modify superuser accounts");
          }
          try {
            await assertActorDominatesTargetMember(env, resolved.actor, target.id);
          } catch (err) {
            if (err instanceof PermissionGuardError) {
              return denyToolCall(err.message);
            }
            throw err;
          }
          await setMemberActiveStatus(env, target.id, true);
          payload = { activated: true, handle, is_active: true };
          break;
        }
        case "members_member_deactivate": {
          const handle = typeof args.handle === "string" ? args.handle.trim() : "";
          if (!handle.startsWith("m_")) {
            return failToolCall("Missing or invalid member handle");
          }
          const targetId = await resolveAgentHandleForToken(
            db,
            resolved.tokenId,
            handle,
            "members",
            "member",
          );
          if (!targetId) return failToolCall("Member not found");
          if (targetId === resolved.userId) {
            return denyToolCall("Cannot deactivate your own account");
          }
          const rows = await db
            .select({
              id: authUsers.id,
              isSuperuser: authUsers.isSuperuser,
              membershipTypeName: membershipTypes.name,
            })
            .from(authUsers)
            .leftJoin(memberProfiles, eq(memberProfiles.userId, authUsers.id))
            .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
            .where(eq(authUsers.id, targetId))
            .limit(1);
          const target = rows[0];
          if (!target) return failToolCall("Member not found");
          if (!canActorAccessMemberByScope(resolved.actor, target.membershipTypeName)) {
            return denyToolCall("Member is outside your permission scope");
          }
          if (target.isSuperuser && !resolved.actor.isSuperuser) {
            return denyToolCall("Only superusers may modify superuser accounts");
          }
          try {
            await assertActorDominatesTargetMember(env, resolved.actor, target.id);
            await setMemberActiveStatus(env, target.id, false);
          } catch (err) {
            if (err instanceof PermissionGuardError) {
              return denyToolCall(err.message);
            }
            throw err;
          }
          payload = { deactivated: true, handle, is_active: false };
          break;
        }
        case "ads_banner_list": {
          const whereClause = searchPattern
            ? or(like(adBanners.name, searchPattern), like(adBanners.targetUrl, searchPattern))
            : undefined;
          const rows = await db
            .select({
              id: adBanners.id,
              name: adBanners.name,
              targetUrl: adBanners.targetUrl,
              imageUrl: adBanners.imageUrl,
              isActive: adBanners.isActive,
              sortOrder: adBanners.sortOrder,
            })
            .from(adBanners)
            .where(whereClause)
            .orderBy(asc(adBanners.sortOrder), desc(adBanners.createdAt), asc(adBanners.id))
            .limit(limit + 1)
            .offset(offset);
          const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
          payload = {
            count: pageRows.length,
            items: pageRows.map((row) => ({
              id: row.id,
              name: row.name,
              target_url: row.targetUrl,
              image_url: row.imageUrl,
              is_active: row.isActive,
              sort_order: row.sortOrder,
            })),
            nextCursor,
          };
          break;
        }
        case "ads_banner_get": {
          const bannerId = typeof args.id === "string" ? args.id.trim() : "";
          if (!bannerId) return failToolCall("Missing banner id");
          const rows = await db
            .select({
              id: adBanners.id,
              name: adBanners.name,
              targetUrl: adBanners.targetUrl,
              imageUrl: adBanners.imageUrl,
              isActive: adBanners.isActive,
              sortOrder: adBanners.sortOrder,
              createdAt: adBanners.createdAt,
            })
            .from(adBanners)
            .where(eq(adBanners.id, bannerId))
            .limit(1);
          const row = rows[0];
          if (!row) return failToolCall("Sponsor banner not found");
          payload = {
            id: row.id,
            name: row.name,
            target_url: row.targetUrl,
            image_url: row.imageUrl,
            is_active: row.isActive,
            sort_order: row.sortOrder,
            created_at: row.createdAt.toISOString(),
          };
          break;
        }
        case "ads_adurl_create": {
          const adUrl = typeof args.ad_url === "string" ? args.ad_url.trim() : "";
          const rawTargetUrl =
            typeof args.target_url === "string" && args.target_url.trim()
              ? args.target_url.trim()
              : adUrl;
          if (!isValidHttpUrl(adUrl) || !isValidHttpUrl(rawTargetUrl)) {
            return failToolCall("Invalid ad_url");
          }
          const rawTitle = typeof args.title === "string" ? args.title.trim() : "";
          const name = (rawTitle || adUrl).slice(0, 160);
          const saved = await saveAdBanner(env, {
            name,
            targetUrl: rawTargetUrl,
            imageUrl: adUrl,
            isActive: true,
            sortOrder: 0,
          });
          if (!saved.ok) {
            return failToolCall("Could not create sponsor banner");
          }
          payload = { created: true, id: saved.id };
          break;
        }
        case "ads_banner_update": {
          const bannerId = typeof args.id === "string" ? args.id.trim() : "";
          if (!bannerId) return failToolCall("Missing banner id");
          const existingRows = await db
            .select({
              id: adBanners.id,
              name: adBanners.name,
              targetUrl: adBanners.targetUrl,
              imageUrl: adBanners.imageUrl,
              isActive: adBanners.isActive,
              sortOrder: adBanners.sortOrder,
            })
            .from(adBanners)
            .where(eq(adBanners.id, bannerId))
            .limit(1);
          const existing = existingRows[0];
          if (!existing) return failToolCall("Sponsor banner not found");
          const nextName =
            typeof args.name === "string" && args.name.trim()
              ? args.name.trim().slice(0, 160)
              : existing.name;
          const nextTargetUrl =
            typeof args.target_url === "string" && args.target_url.trim()
              ? args.target_url.trim()
              : existing.targetUrl;
          const nextImageUrl =
            typeof args.image_url === "string" && args.image_url.trim()
              ? args.image_url.trim()
              : existing.imageUrl;
          if (!isValidHttpUrl(nextTargetUrl) || !isValidHttpUrl(nextImageUrl)) {
            return failToolCall("Invalid banner URL");
          }
          const nextActive =
            typeof args.is_active === "boolean" ? args.is_active : existing.isActive;
          const nextSortOrder =
            typeof args.sort_order === "number" && Number.isInteger(args.sort_order)
              ? args.sort_order
              : existing.sortOrder;
          const saved = await saveAdBanner(env, {
            id: existing.id,
            name: nextName,
            targetUrl: nextTargetUrl,
            imageUrl: nextImageUrl,
            isActive: nextActive,
            sortOrder: nextSortOrder,
          });
          if (!saved.ok) return failToolCall("Sponsor banner not found");
          payload = { updated: true, id: saved.id };
          break;
        }
        case "ads_banner_delete": {
          const bannerId = typeof args.id === "string" ? args.id.trim() : "";
          if (!bannerId) return failToolCall("Missing banner id");
          const deleted = await deleteAdBanner(env, bannerId);
          if (!deleted) return failToolCall("Sponsor banner not found");
          payload = { deleted: true, id: bannerId };
          break;
        }
        case "archive_collection_list": {
          const whereClause = searchPattern
            ? or(
                like(archiveCollections.titleSv, searchPattern),
                like(archiveCollections.titleEn, searchPattern),
                like(archiveCollections.slug, searchPattern),
              )
            : undefined;
          const rows = await db
            .select({
              id: archiveCollections.id,
              slug: archiveCollections.slug,
              titleSv: archiveCollections.titleSv,
              titleEn: archiveCollections.titleEn,
              titleFi: archiveCollections.titleFi,
              collectionType: archiveCollections.collectionType,
              hideForGulis: archiveCollections.hideForGulis,
              publishedAt: archiveCollections.publishedAt,
            })
            .from(archiveCollections)
            .where(whereClause)
            .orderBy(desc(archiveCollections.publishedAt), asc(archiveCollections.id))
            .limit(limit + 1)
            .offset(offset);
          const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
          payload = {
            count: pageRows.length,
            items: pageRows.map((row) => ({
              id: row.id,
              slug: row.slug,
              title_sv: row.titleSv,
              title_en: row.titleEn,
              title_fi: row.titleFi,
              collection_type: row.collectionType,
              hide_for_gulis: row.hideForGulis,
              published_at: row.publishedAt.toISOString(),
            })),
            nextCursor,
          };
          break;
        }
        case "archive_collection_get": {
          const idArg = typeof args.id === "string" ? args.id.trim() : "";
          const slugArg = typeof args.slug === "string" ? args.slug.trim() : "";
          if (!idArg && !slugArg) return failToolCall("Missing archive collection id or slug");
          const rows = await db
            .select({
              id: archiveCollections.id,
              slug: archiveCollections.slug,
              titleSv: archiveCollections.titleSv,
              titleEn: archiveCollections.titleEn,
              titleFi: archiveCollections.titleFi,
              collectionType: archiveCollections.collectionType,
              hideForGulis: archiveCollections.hideForGulis,
              publishedAt: archiveCollections.publishedAt,
              createdAt: archiveCollections.createdAt,
            })
            .from(archiveCollections)
            .where(idArg ? eq(archiveCollections.id, idArg) : eq(archiveCollections.slug, slugArg))
            .limit(1);
          const row = rows[0];
          if (!row) return failToolCall("Archive collection not found");
          const [docCountRow] = await db
            .select({ total: count() })
            .from(archiveDocuments)
            .where(eq(archiveDocuments.collectionId, row.id));
          payload = {
            id: row.id,
            slug: row.slug,
            title_sv: row.titleSv,
            title_en: row.titleEn,
            title_fi: row.titleFi,
            collection_type: row.collectionType,
            hide_for_gulis: row.hideForGulis,
            published_at: row.publishedAt.toISOString(),
            created_at: row.createdAt.toISOString(),
            document_count: Number(docCountRow?.total ?? 0),
          };
          break;
        }
        case "archive_document_list": {
          const collectionIdFilter =
            typeof args.collection_id === "string" ? args.collection_id.trim() : "";
          const conditions = [];
          if (collectionIdFilter) {
            conditions.push(eq(archiveDocuments.collectionId, collectionIdFilter));
          }
          if (searchPattern) {
            conditions.push(like(archiveDocuments.title, searchPattern));
          }
          const rows = await db
            .select({
              id: archiveDocuments.id,
              collectionId: archiveDocuments.collectionId,
              title: archiveDocuments.title,
              isPublicFile: archiveDocuments.isPublicFile,
              createdAt: archiveDocuments.createdAt,
            })
            .from(archiveDocuments)
            .where(conditions.length > 0 ? and(...conditions) : undefined)
            .orderBy(desc(archiveDocuments.createdAt), asc(archiveDocuments.id))
            .limit(limit + 1)
            .offset(offset);
          const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
          payload = {
            count: pageRows.length,
            items: pageRows.map((row) => ({
              id: row.id,
              collection_id: row.collectionId,
              title: row.title,
              is_public_file: row.isPublicFile,
              created_at: row.createdAt.toISOString(),
            })),
            nextCursor,
          };
          break;
        }
        case "billing_config_list": {
          const whereClause = searchPattern
            ? or(
                like(eventBillingConfigurations.integrationType, searchPattern),
                like(eventBillingConfigurations.currency, searchPattern),
                like(eventBillingConfigurations.eventId, searchPattern),
              )
            : undefined;
          const rows = await db
            .select({
              id: eventBillingConfigurations.id,
              eventId: eventBillingConfigurations.eventId,
              integrationType: eventBillingConfigurations.integrationType,
              dueDate: eventBillingConfigurations.dueDate,
              basePriceCents: eventBillingConfigurations.basePriceCents,
              priceSelector: eventBillingConfigurations.priceSelector,
              currency: eventBillingConfigurations.currency,
              createdAt: eventBillingConfigurations.createdAt,
            })
            .from(eventBillingConfigurations)
            .where(whereClause)
            .orderBy(desc(eventBillingConfigurations.createdAt), asc(eventBillingConfigurations.id))
            .limit(limit + 1)
            .offset(offset);
          const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
          payload = {
            count: pageRows.length,
            items: pageRows.map((row) => ({
              id: row.id,
              event_id: row.eventId,
              integration_type: row.integrationType,
              due_date: row.dueDate.toISOString(),
              base_price_cents: row.basePriceCents,
              price_selector: row.priceSelector,
              currency: row.currency,
              created_at: row.createdAt.toISOString(),
            })),
            nextCursor,
          };
          break;
        }
        case "billing_config_get": {
          const idArg = typeof args.id === "string" ? args.id.trim() : "";
          const eventIdArg = typeof args.event_id === "string" ? args.event_id.trim() : "";
          if (!idArg && !eventIdArg) return failToolCall("Missing billing config id or event_id");
          const rows = await db
            .select({
              id: eventBillingConfigurations.id,
              eventId: eventBillingConfigurations.eventId,
              integrationType: eventBillingConfigurations.integrationType,
              dueDate: eventBillingConfigurations.dueDate,
              basePriceCents: eventBillingConfigurations.basePriceCents,
              priceSelector: eventBillingConfigurations.priceSelector,
              selectionPricesJson: eventBillingConfigurations.selectionPricesJson,
              currency: eventBillingConfigurations.currency,
              createdAt: eventBillingConfigurations.createdAt,
            })
            .from(eventBillingConfigurations)
            .where(
              idArg
                ? eq(eventBillingConfigurations.id, idArg)
                : eq(eventBillingConfigurations.eventId, eventIdArg),
            )
            .limit(1);
          const row = rows[0];
          if (!row) return failToolCall("Billing configuration not found");
          let selectionPrices: Record<string, unknown> = {};
          try {
            const parsed: unknown = JSON.parse(row.selectionPricesJson);
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              selectionPrices = parsed as Record<string, unknown>;
            }
          } catch {
            selectionPrices = {};
          }
          payload = {
            id: row.id,
            event_id: row.eventId,
            integration_type: row.integrationType,
            due_date: row.dueDate.toISOString(),
            base_price_cents: row.basePriceCents,
            price_selector: row.priceSelector,
            selection_prices: selectionPrices,
            currency: row.currency,
            created_at: row.createdAt.toISOString(),
          };
          break;
        }
        case "billing_invoice_list": {
          const eventIdFilter = typeof args.event_id === "string" ? args.event_id.trim() : "";
          const conditions = [];
          if (eventIdFilter) conditions.push(eq(eventInvoices.eventId, eventIdFilter));
          if (searchPattern) {
            conditions.push(
              or(
                like(eventInvoices.invoiceNumber, searchPattern),
                like(eventInvoices.referenceNumber, searchPattern),
              ),
            );
          }
          const rows = await db
            .select({
              id: eventInvoices.id,
              eventId: eventInvoices.eventId,
              attendeeId: eventInvoices.attendeeId,
              invoiceNumber: eventInvoices.invoiceNumber,
              referenceNumber: eventInvoices.referenceNumber,
              amountCents: eventInvoices.amountCents,
              currency: eventInvoices.currency,
              invoiceDate: eventInvoices.invoiceDate,
              dueDate: eventInvoices.dueDate,
              createdAt: eventInvoices.createdAt,
            })
            .from(eventInvoices)
            .where(conditions.length > 0 ? and(...conditions) : undefined)
            .orderBy(desc(eventInvoices.createdAt), asc(eventInvoices.id))
            .limit(limit + 1)
            .offset(offset);
          const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
          const items = await Promise.all(
            pageRows.map((inv) => serializeBillingInvoiceForAgent(inv, resolved.handleKey)),
          );
          await recordAgentHandleMappings(
            env,
            resolved,
            pageRows.flatMap((row, index) => {
              const handle = items[index]?.attendee_handle;
              return handle
                ? [
                    {
                      handle,
                      appLabel: "events",
                      modelName: "attendee",
                      targetId: row.attendeeId,
                    },
                  ]
                : [];
            }),
          );
          payload = { count: items.length, items, nextCursor };
          break;
        }
        case "exambank_archive_list": {
          const whereClause = searchPattern
            ? or(
                like(examArchives.title, searchPattern),
                like(examArchives.slug, searchPattern),
                like(examArchives.courseCode, searchPattern),
              )
            : undefined;
          const rows = await db
            .select({
              id: examArchives.id,
              slug: examArchives.slug,
              title: examArchives.title,
              courseCode: examArchives.courseCode,
              hideForGulis: examArchives.hideForGulis,
              publishedAt: examArchives.publishedAt,
            })
            .from(examArchives)
            .where(whereClause)
            .orderBy(asc(examArchives.title), asc(examArchives.id))
            .limit(limit + 1)
            .offset(offset);
          const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
          payload = {
            count: pageRows.length,
            items: pageRows.map((row) => ({
              id: row.id,
              slug: row.slug,
              title: row.title,
              course_code: row.courseCode,
              hide_for_gulis: row.hideForGulis,
              published_at: row.publishedAt.toISOString(),
            })),
            nextCursor,
          };
          break;
        }
        case "exambank_archive_get": {
          const idArg = typeof args.id === "string" ? args.id.trim() : "";
          const slugArg = typeof args.slug === "string" ? args.slug.trim() : "";
          if (!idArg && !slugArg) return failToolCall("Missing exam archive id or slug");
          const rows = await db
            .select({
              id: examArchives.id,
              slug: examArchives.slug,
              title: examArchives.title,
              courseCode: examArchives.courseCode,
              hideForGulis: examArchives.hideForGulis,
              publishedAt: examArchives.publishedAt,
              createdAt: examArchives.createdAt,
            })
            .from(examArchives)
            .where(idArg ? eq(examArchives.id, idArg) : eq(examArchives.slug, slugArg))
            .limit(1);
          const row = rows[0];
          if (!row) return failToolCall("Exam archive not found");
          const [fileCountRow] = await db
            .select({ total: count() })
            .from(examFiles)
            .where(eq(examFiles.archiveId, row.id));
          payload = {
            id: row.id,
            slug: row.slug,
            title: row.title,
            course_code: row.courseCode,
            hide_for_gulis: row.hideForGulis,
            published_at: row.publishedAt.toISOString(),
            created_at: row.createdAt.toISOString(),
            file_count: Number(fileCountRow?.total ?? 0),
          };
          break;
        }
        case "exambank_file_list": {
          const archiveIdFilter = typeof args.archive_id === "string" ? args.archive_id.trim() : "";
          const conditions = [];
          if (archiveIdFilter) conditions.push(eq(examFiles.archiveId, archiveIdFilter));
          if (searchPattern) conditions.push(like(examFiles.title, searchPattern));
          const rows = await db
            .select({
              id: examFiles.id,
              archiveId: examFiles.archiveId,
              title: examFiles.title,
              createdAt: examFiles.createdAt,
            })
            .from(examFiles)
            .where(conditions.length > 0 ? and(...conditions) : undefined)
            .orderBy(desc(examFiles.createdAt), asc(examFiles.id))
            .limit(limit + 1)
            .offset(offset);
          const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
          payload = {
            count: pageRows.length,
            items: pageRows.map((row) => ({
              id: row.id,
              archive_id: row.archiveId,
              title: row.title,
              created_at: row.createdAt.toISOString(),
            })),
            nextCursor,
          };
          break;
        }
        case "functionaries_role_list": {
          const whereClause = searchPattern
            ? or(
                like(functionaryRoles.titleSv, searchPattern),
                like(functionaryRoles.titleEn, searchPattern),
                like(functionaryRoles.titleFi, searchPattern),
              )
            : undefined;
          const rows = await db
            .select({
              id: functionaryRoles.id,
              titleSv: functionaryRoles.titleSv,
              titleEn: functionaryRoles.titleEn,
              titleFi: functionaryRoles.titleFi,
              isBoard: functionaryRoles.isBoard,
              isTutor: functionaryRoles.isTutor,
              sortOrder: functionaryRoles.sortOrder,
            })
            .from(functionaryRoles)
            .where(whereClause)
            .orderBy(
              asc(functionaryRoles.sortOrder),
              asc(functionaryRoles.titleSv),
              asc(functionaryRoles.id),
            )
            .limit(limit + 1)
            .offset(offset);
          const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
          payload = {
            count: pageRows.length,
            items: pageRows.map((row) => ({
              id: row.id,
              title_sv: row.titleSv,
              title_en: row.titleEn,
              title_fi: row.titleFi,
              is_board: row.isBoard,
              is_tutor: row.isTutor,
              sort_order: row.sortOrder,
            })),
            nextCursor,
          };
          break;
        }
        case "functionaries_role_get": {
          const roleId = typeof args.id === "string" ? args.id.trim() : "";
          if (!roleId) return failToolCall("Missing functionary role id");
          const rows = await db
            .select({
              id: functionaryRoles.id,
              titleSv: functionaryRoles.titleSv,
              titleEn: functionaryRoles.titleEn,
              titleFi: functionaryRoles.titleFi,
              isBoard: functionaryRoles.isBoard,
              isTutor: functionaryRoles.isTutor,
              sortOrder: functionaryRoles.sortOrder,
            })
            .from(functionaryRoles)
            .where(eq(functionaryRoles.id, roleId))
            .limit(1);
          const row = rows[0];
          if (!row) return failToolCall("Functionary role not found");
          const [assignCountRow] = await db
            .select({ total: count() })
            .from(functionaryAssignments)
            .where(eq(functionaryAssignments.roleId, row.id));
          payload = {
            id: row.id,
            title_sv: row.titleSv,
            title_en: row.titleEn,
            title_fi: row.titleFi,
            is_board: row.isBoard,
            is_tutor: row.isTutor,
            sort_order: row.sortOrder,
            assignment_count: Number(assignCountRow?.total ?? 0),
          };
          break;
        }
        case "functionaries_assignment_list": {
          const yearFilter =
            typeof args.year === "number" && Number.isInteger(args.year) ? args.year : null;
          const roleIdFilter = typeof args.role_id === "string" ? args.role_id.trim() : "";
          const conditions = [];
          if (yearFilter !== null) conditions.push(eq(functionaryAssignments.year, yearFilter));
          if (roleIdFilter) conditions.push(eq(functionaryAssignments.roleId, roleIdFilter));
          if (searchPattern) {
            conditions.push(like(functionaryAssignments.displayName, searchPattern));
          }
          const rows = await db
            .select({
              id: functionaryAssignments.id,
              roleId: functionaryAssignments.roleId,
              userId: functionaryAssignments.userId,
              displayName: functionaryAssignments.displayName,
              year: functionaryAssignments.year,
              createdAt: functionaryAssignments.createdAt,
            })
            .from(functionaryAssignments)
            .where(conditions.length > 0 ? and(...conditions) : undefined)
            .orderBy(
              desc(functionaryAssignments.year),
              asc(functionaryAssignments.displayName),
              asc(functionaryAssignments.id),
            )
            .limit(limit + 1)
            .offset(offset);
          const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
          const items = await Promise.all(
            pageRows.map(async (row) => ({
              id: row.id,
              role_id: row.roleId,
              // Use a functionaries-scoped namespace so plaintext display_name cannot be joined
              // against pseudonymous `members.member` handles in expenses, booking, or members tools.
              member_handle: row.userId
                ? await deriveOpaqueHandle(resolved.handleKey, "functionaries.member", row.userId)
                : null,
              display_name: row.displayName,
              year: row.year,
              created_at: row.createdAt.toISOString(),
            })),
          );
          await recordAgentHandleMappings(
            env,
            resolved,
            pageRows.flatMap((row, index) => {
              const handle = items[index]?.member_handle;
              return handle && row.userId
                ? [
                    {
                      handle,
                      appLabel: "functionaries",
                      modelName: "member",
                      targetId: row.userId,
                    },
                  ]
                : [];
            }),
          );
          payload = { count: items.length, items, nextCursor };
          break;
        }
        case "functionaries_role_create": {
          const titleSv = typeof args.title_sv === "string" ? args.title_sv.trim() : "";
          if (!titleSv) return failToolCall("Missing functionary role title_sv");
          const created = await createFunctionaryRoleAdmin(env, {
            titleSv,
            titleEn: typeof args.title_en === "string" ? args.title_en : undefined,
            titleFi: typeof args.title_fi === "string" ? args.title_fi : undefined,
            isBoard: args.is_board === true,
            isTutor: args.is_tutor === true,
            sortOrder:
              typeof args.sort_order === "number" && Number.isInteger(args.sort_order)
                ? args.sort_order
                : 0,
          });
          payload = { created: true, id: created.id };
          break;
        }
        case "functionaries_role_update": {
          const roleId = typeof args.id === "string" ? args.id.trim() : "";
          if (!roleId) return failToolCall("Missing functionary role id");
          const updated = await updateFunctionaryRoleAdmin(env, roleId, {
            ...(typeof args.title_sv === "string" ? { titleSv: args.title_sv } : {}),
            ...(typeof args.title_en === "string" ? { titleEn: args.title_en } : {}),
            ...(typeof args.title_fi === "string" ? { titleFi: args.title_fi } : {}),
            ...(typeof args.is_board === "boolean" ? { isBoard: args.is_board } : {}),
            ...(typeof args.is_tutor === "boolean" ? { isTutor: args.is_tutor } : {}),
            ...(typeof args.sort_order === "number" && Number.isInteger(args.sort_order)
              ? { sortOrder: args.sort_order }
              : {}),
          });
          if (!updated.ok) return failToolCall("Functionary role not found");
          payload = { updated: true, id: roleId };
          break;
        }
        case "functionaries_assignment_create": {
          const roleId = typeof args.role_id === "string" ? args.role_id.trim() : "";
          const displayName = typeof args.display_name === "string" ? args.display_name.trim() : "";
          const year =
            typeof args.year === "number" && Number.isInteger(args.year) ? args.year : null;
          if (!roleId || !displayName || year === null || year < 1900 || year > 2200) {
            return failToolCall("Invalid functionary assignment arguments");
          }
          let userId: string | null = null;
          if (typeof args.member_handle === "string" && args.member_handle.trim()) {
            const resolvedMember = await resolveAgentHandleForToken(
              db,
              resolved.tokenId,
              args.member_handle.trim(),
              "members",
              "member",
            );
            if (!resolvedMember) return failToolCall("Member handle not found");
            userId = resolvedMember;
          }
          const created = await addFunctionaryAssignmentAdmin(env, {
            roleId,
            userId,
            displayName,
            year,
          });
          if (!created.ok) {
            return failToolCall(
              created.code === "duplicate_assignment"
                ? "Duplicate functionary assignment"
                : "Invalid role reference",
            );
          }
          payload = { created: true, id: created.id };
          break;
        }
        case "instagram_embed_list": {
          const whereClause = searchPattern
            ? or(
                like(instagramEmbeds.embedUrl, searchPattern),
                like(instagramEmbeds.caption, searchPattern),
              )
            : undefined;
          const rows = await db
            .select({
              id: instagramEmbeds.id,
              embedUrl: instagramEmbeds.embedUrl,
              imageUrl: instagramEmbeds.imageUrl,
              caption: instagramEmbeds.caption,
              publishedAt: instagramEmbeds.publishedAt,
            })
            .from(instagramEmbeds)
            .where(whereClause)
            .orderBy(desc(instagramEmbeds.publishedAt), asc(instagramEmbeds.id))
            .limit(limit + 1)
            .offset(offset);
          const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
          payload = {
            count: pageRows.length,
            items: pageRows.map((row) => ({
              id: row.id,
              embed_url: row.embedUrl,
              image_url: row.imageUrl,
              caption: row.caption,
              published_at: row.publishedAt.toISOString(),
            })),
            nextCursor,
          };
          break;
        }
        case "instagram_embed_get": {
          const embedId = typeof args.id === "string" ? args.id.trim() : "";
          if (!embedId) return failToolCall("Missing Instagram embed id");
          const rows = await db
            .select({
              id: instagramEmbeds.id,
              embedUrl: instagramEmbeds.embedUrl,
              imageUrl: instagramEmbeds.imageUrl,
              caption: instagramEmbeds.caption,
              publishedAt: instagramEmbeds.publishedAt,
            })
            .from(instagramEmbeds)
            .where(eq(instagramEmbeds.id, embedId))
            .limit(1);
          const row = rows[0];
          if (!row) return failToolCall("Instagram embed not found");
          payload = {
            id: row.id,
            embed_url: row.embedUrl,
            image_url: row.imageUrl,
            caption: row.caption,
            published_at: row.publishedAt.toISOString(),
          };
          break;
        }
        case "instagram_embed_create": {
          const rawEmbedUrl = typeof args.embed_url === "string" ? args.embed_url : "";
          const normalizedEmbedUrl = normalizeInstagramEmbedUrl(rawEmbedUrl);
          if (!normalizedEmbedUrl) return failToolCall("Invalid Instagram embed_url");
          const imageUrl = typeof args.image_url === "string" ? args.image_url.trim() : "";
          if (!isValidInstagramImageUrl(imageUrl)) {
            return failToolCall("Invalid Instagram image_url");
          }
          const caption = typeof args.caption === "string" ? args.caption : "";
          const saved = await saveInstagramEmbed(env, {
            embedUrl: normalizedEmbedUrl,
            imageUrl,
            caption,
          });
          if (!saved.ok) {
            return failToolCall(
              saved.code === "duplicate_url"
                ? "Duplicate Instagram embed URL"
                : "Could not create Instagram embed",
            );
          }
          payload = { created: true, id: saved.id, embed_url: normalizedEmbedUrl };
          break;
        }
        case "instagram_embed_delete": {
          const embedId = typeof args.id === "string" ? args.id.trim() : "";
          if (!embedId) return failToolCall("Missing Instagram embed id");
          const deleted = await deleteInstagramEmbed(env, embedId);
          if (!deleted) return failToolCall("Instagram embed not found");
          payload = { deleted: true, id: embedId };
          break;
        }
        case "lucia_candidate_list": {
          const whereClause = searchPattern
            ? or(
                like(luciaCandidates.title, searchPattern),
                like(luciaCandidates.slug, searchPattern),
              )
            : undefined;
          const rows = await db
            .select({
              id: luciaCandidates.id,
              slug: luciaCandidates.slug,
              title: luciaCandidates.title,
              imgUrl: luciaCandidates.imgUrl,
              pollUrl: luciaCandidates.pollUrl,
              publishedAt: luciaCandidates.publishedAt,
              createdAt: luciaCandidates.createdAt,
            })
            .from(luciaCandidates)
            .where(whereClause)
            .orderBy(desc(luciaCandidates.createdAt), asc(luciaCandidates.id))
            .limit(limit + 1)
            .offset(offset);
          const { pageRows, nextCursor } = paginateRows(rows, limit, offset);
          payload = {
            count: pageRows.length,
            items: pageRows.map((row) => ({
              id: row.id,
              slug: row.slug,
              title: row.title,
              img_url: row.imgUrl,
              poll_url: row.pollUrl,
              published: row.publishedAt !== null,
              published_at: row.publishedAt ? row.publishedAt.toISOString() : null,
              created_at: row.createdAt.toISOString(),
            })),
            nextCursor,
          };
          break;
        }
        case "lucia_candidate_get": {
          const idArg = typeof args.id === "string" ? args.id.trim() : "";
          const slugArg = typeof args.slug === "string" ? args.slug.trim() : "";
          if (!idArg && !slugArg) return failToolCall("Missing Lucia candidate id or slug");
          const rows = await db
            .select({
              id: luciaCandidates.id,
              slug: luciaCandidates.slug,
              title: luciaCandidates.title,
              content: luciaCandidates.content,
              imgUrl: luciaCandidates.imgUrl,
              pollUrl: luciaCandidates.pollUrl,
              publishedAt: luciaCandidates.publishedAt,
              createdAt: luciaCandidates.createdAt,
            })
            .from(luciaCandidates)
            .where(idArg ? eq(luciaCandidates.id, idArg) : eq(luciaCandidates.slug, slugArg))
            .limit(1);
          const row = rows[0];
          if (!row) return failToolCall("Lucia candidate not found");
          payload = {
            id: row.id,
            slug: row.slug,
            title: row.title,
            content: row.content,
            img_url: row.imgUrl,
            poll_url: row.pollUrl,
            published: row.publishedAt !== null,
            published_at: row.publishedAt ? row.publishedAt.toISOString() : null,
            created_at: row.createdAt.toISOString(),
          };
          break;
        }
        case "lucia_candidate_create": {
          const slug = typeof args.slug === "string" ? args.slug.trim() : "";
          const title = typeof args.title === "string" ? args.title.trim() : "";
          const content = typeof args.content === "string" ? args.content : "";
          const imgUrl = typeof args.img_url === "string" ? args.img_url.trim() : "";
          const pollUrl = typeof args.poll_url === "string" ? args.poll_url.trim() : "";
          if (
            !slug ||
            !title ||
            !isSafeOptionalHttpOrRelativeUrl(imgUrl) ||
            !isSafeOptionalHttpOrRelativeUrl(pollUrl)
          ) {
            return failToolCall("Invalid Lucia candidate arguments");
          }
          const saved = await saveLuciaCandidate(env, {
            slug,
            title,
            content,
            imgUrl,
            pollUrl,
            published: args.published === true,
          });
          if (!saved.ok) {
            return failToolCall(
              saved.code === "reserved_slug"
                ? "Reserved Lucia slug"
                : saved.code === "duplicate_slug"
                  ? "Duplicate Lucia candidate slug"
                  : "Could not create Lucia candidate",
            );
          }
          payload = { created: true, id: saved.id, slug };
          break;
        }
        case "lucia_candidate_update": {
          const candidateId = typeof args.id === "string" ? args.id.trim() : "";
          const slug = typeof args.slug === "string" ? args.slug.trim() : "";
          const title = typeof args.title === "string" ? args.title.trim() : "";
          const content = typeof args.content === "string" ? args.content : "";
          const imgUrl = typeof args.img_url === "string" ? args.img_url.trim() : "";
          const pollUrl = typeof args.poll_url === "string" ? args.poll_url.trim() : "";
          if (
            !candidateId ||
            !slug ||
            !title ||
            !isSafeOptionalHttpOrRelativeUrl(imgUrl) ||
            !isSafeOptionalHttpOrRelativeUrl(pollUrl)
          ) {
            return failToolCall("Invalid Lucia candidate arguments");
          }
          const saved = await saveLuciaCandidate(env, {
            id: candidateId,
            slug,
            title,
            content,
            imgUrl,
            pollUrl,
            published: args.published === true,
          });
          if (!saved.ok) {
            return failToolCall(
              saved.code === "not_found"
                ? "Lucia candidate not found"
                : saved.code === "reserved_slug"
                  ? "Reserved Lucia slug"
                  : "Duplicate Lucia candidate slug",
            );
          }
          payload = { updated: true, id: saved.id, slug };
          break;
        }
        default:
          payload = {};
      }
    } catch (error) {
      console.error("agentaccess.mcp_tool_error", {
        toolName,
        message: error instanceof Error ? error.message : String(error),
      });
      await recordAgentAudit(env, {
        userId: resolved.userId,
        tokenId: resolved.tokenId,
        toolName,
        action: actionLabel,
        outcome: "error",
        args,
      }).catch(() => undefined);
      return {
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: "Tool execution failed" }],
          structuredContent: { error: { code: "error", message: "Tool execution failed" } },
        },
      };
    }

    await recordAgentAudit(env, {
      userId: resolved.userId,
      tokenId: resolved.tokenId,
      toolName,
      action: actionLabel,
      outcome: "ok",
      args,
    });

    return {
      jsonrpc: "2.0",
      id,
      result: {
        isError: false,
        content: [{ type: "text", text: JSON.stringify(payload) }],
        structuredContent: payload,
      },
    };
  }

  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}

export async function listAgentTokensForUser(env: PlatformEnv, userId: string) {
  const db = createDb(env.DB);
  return db
    .select({
      id: agentAccessTokens.id,
      name: agentAccessTokens.name,
      tokenPrefix: agentAccessTokens.tokenPrefix,
      scopesJson: agentAccessTokens.scopesJson,
      expiresAt: agentAccessTokens.expiresAt,
      revokedAt: agentAccessTokens.revokedAt,
      lastUsedAt: agentAccessTokens.lastUsedAt,
      createdAt: agentAccessTokens.createdAt,
      clientId: agentAccessTokens.clientId,
    })
    .from(agentAccessTokens)
    .where(eq(agentAccessTokens.userId, userId))
    .orderBy(desc(agentAccessTokens.createdAt))
    .limit(100);
}

export interface AgentHandleMappingRow {
  id: string;
  handle: string;
  targetAppLabel: string;
  targetModelName: string;
  targetId: string | null;
  tokenId: string;
  tokenName: string | null;
  tokenPrefix: string | null;
  memberLabel: string | null;
  lastSeenAt: Date;
}

export async function listAgentHandleMappingsForActor(
  env: PlatformEnv,
  input: {
    actor?: AuthActor | null;
    actorId: string;
    isSuperuser: boolean;
    canViewMembers: boolean;
    q?: string;
    tokenId?: string;
  },
): Promise<{
  mappings: AgentHandleMappingRow[];
  tokens: Array<{ id: string; name: string; prefix: string }>;
}> {
  const db = createDb(env.DB);
  const filters = [];
  if (!input.isSuperuser) {
    filters.push(eq(agentHandleMappings.userId, input.actorId));
  }
  if (input.tokenId) {
    filters.push(eq(agentHandleMappings.tokenId, input.tokenId));
  }
  const query = input.q?.trim();
  if (query) {
    filters.push(like(agentHandleMappings.handle, `%${query}%`));
  }

  const tokenFilter = input.isSuperuser ? undefined : eq(agentAccessTokens.userId, input.actorId);
  const [rows, tokens] = await Promise.all([
    db
      .select({
        id: agentHandleMappings.id,
        handle: agentHandleMappings.handle,
        targetAppLabel: agentHandleMappings.targetAppLabel,
        targetModelName: agentHandleMappings.targetModelName,
        targetId: agentHandleMappings.targetId,
        tokenId: agentHandleMappings.tokenId,
        tokenName: agentAccessTokens.name,
        tokenPrefix: agentAccessTokens.tokenPrefix,
        lastSeenAt: agentHandleMappings.lastSeenAt,
      })
      .from(agentHandleMappings)
      .leftJoin(agentAccessTokens, eq(agentAccessTokens.id, agentHandleMappings.tokenId))
      .where(filters.length > 0 ? and(...filters) : undefined)
      .orderBy(desc(agentHandleMappings.lastSeenAt))
      .limit(200),
    db
      .select({
        id: agentAccessTokens.id,
        name: agentAccessTokens.name,
        prefix: agentAccessTokens.tokenPrefix,
      })
      .from(agentAccessTokens)
      .where(tokenFilter)
      .orderBy(desc(agentAccessTokens.createdAt))
      .limit(100),
  ]);

  const memberIds = Array.from(
    new Set(
      rows
        .filter((row) => row.targetAppLabel === "members" && row.targetModelName === "member")
        .map((row) => row.targetId),
    ),
  );
  const memberLabels = new Map<string, string>();
  const allowedMemberIds = new Set<string>();
  if (input.canViewMembers && memberIds.length > 0) {
    const effectiveActor =
      input.actor !== undefined
        ? input.actor
        : input.isSuperuser
          ? null
          : ((await loadActorByUserId(env, input.actorId))?.actor ?? null);
    const memberQueries = [];
    for (let i = 0; i < memberIds.length; i += 50) {
      const chunk = memberIds.slice(i, i + 50);
      memberQueries.push(
        db
          .select({
            id: authUsers.id,
            name: authUsers.name,
            username: authUsers.username,
            membershipTypeName: membershipTypes.name,
          })
          .from(authUsers)
          .leftJoin(memberProfiles, eq(memberProfiles.userId, authUsers.id))
          .leftJoin(membershipTypes, eq(membershipTypes.id, memberProfiles.membershipTypeId))
          .where(inArray(authUsers.id, chunk)),
      );
    }
    const chunkResults = await Promise.all(memberQueries);
    for (const members of chunkResults) {
      for (const member of members) {
        if (
          !input.isSuperuser &&
          !canActorAccessMemberByScope(effectiveActor, member.membershipTypeName)
        ) {
          continue;
        }
        allowedMemberIds.add(member.id);
        const username = member.username ? ` (${member.username})` : "";
        memberLabels.set(member.id, `${member.name ?? member.username ?? member.id}${username}`);
      }
    }
  }

  return {
    tokens,
    mappings: rows.map((row) => {
      const isMemberTarget = row.targetAppLabel === "members" && row.targetModelName === "member";
      if (isMemberTarget) {
        const canSeeMember = input.canViewMembers && allowedMemberIds.has(row.targetId);
        return {
          ...row,
          targetId: canSeeMember ? row.targetId : null,
          memberLabel: canSeeMember ? (memberLabels.get(row.targetId) ?? null) : null,
        };
      }
      return {
        ...row,
        memberLabel: null,
      };
    }),
  };
}

export async function getOauthClientByClientId(env: PlatformEnv, clientId: string) {
  const db = createDb(env.DB);
  return (
    (await db.query.agentOauthClients.findFirst({
      where: eq(agentOauthClients.clientId, clientId),
    })) ?? null
  );
}

const DCR_ENABLED_KV_KEY = "agentaccess:dcr_enabled";
const DCR_TOKEN_KV_PREFIX = "oauth:dcr:token:";
const DCR_TOKEN_TTL_SECONDS = 90 * 24 * 60 * 60;
const DCR_MAX_ACTIVE_CLIENTS = 500;
const DCR_MAX_REDIRECT_URIS = 20;
const DCR_MAX_REDIRECT_URI_LENGTH = 500;

export { isSafeOauthRedirectUri };

export async function isDynamicClientRegistrationEnabled(env: PlatformEnv): Promise<boolean> {
  const value = await env.CACHE.get(DCR_ENABLED_KV_KEY);
  return value === "1";
}

export async function setDynamicClientRegistrationEnabled(
  env: PlatformEnv,
  enabled: boolean,
): Promise<{ enabled: boolean }> {
  await env.CACHE.put(DCR_ENABLED_KV_KEY, enabled ? "1" : "0");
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
    db.delete(verification).where(oauthClientRefreshPrefixWhere(existing.clientId)),
    db.delete(agentOauthClients).where(eq(agentOauthClients.id, id)),
  ]);
  await env.CACHE.delete(`${DCR_TOKEN_KV_PREFIX}${existing.clientId}`);
  return { ok: true, clientId: existing.clientId };
}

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
    .where(like(agentOauthClients.clientId, "dcr_%"));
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

  const clientId = `dcr_${randomHex(12)}`;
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

  await env.CACHE.put(`${DCR_TOKEN_KV_PREFIX}${clientId}`, tokenHash, {
    expirationTtl: DCR_TOKEN_TTL_SECONDS,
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
  const storedHash = await env.CACHE.get(`${DCR_TOKEN_KV_PREFIX}${clientId}`);
  if (!storedHash || !rawToken.trim()) return null;
  const candidateHash = await sha256Hex(rawToken.trim());
  if (!(await constantTimeEqualHashedStrings(storedHash, candidateHash))) return null;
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
