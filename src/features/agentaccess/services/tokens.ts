import { and, desc, eq, inArray, isNull, like } from "drizzle-orm";
import { memberProfiles, membershipTypes } from "@/features/members/schema";
import { user as authUsers } from "@/platform/auth/schema";
import { loadActorByUserId } from "@/platform/auth/session";
import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import {
  type AuthActor,
  canActorAccessMemberByScope,
  getRestrictedMembershipTypeName,
} from "@/platform/permissions";
import { randomHex, sha256Hex } from "@/platform/security/encoding";
import { canActorUseAgentAccess, parseAgentScope } from "../policy";
import { agentAccessTokens, agentHandleMappings } from "../schema";
import {
  parseJsonStringArray,
  type ResolvedAgentToken,
  revokeOauthRefreshTokensForUserClient,
  shouldTouchAgentTokenLastUsed,
  type WaitUntilScheduler,
} from "./shared";

export type { ResolvedAgentToken, WaitUntilScheduler };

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
    const restrictedType = getRestrictedMembershipTypeName(getAssociationConfig(env));
    const chunkResults = await Promise.all(memberQueries);
    for (const members of chunkResults) {
      for (const member of members) {
        if (
          !input.isSuperuser &&
          !canActorAccessMemberByScope(effectiveActor, member.membershipTypeName, restrictedType)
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
