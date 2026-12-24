import { and, eq, gte, inArray, lt, or } from "drizzle-orm";
import { verification } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import type { AuthActor } from "@/platform/permissions";
import { randomHex, sha256Hex } from "@/platform/security/encoding";
import { encodeMcpCursor, sanitizeArgumentsForAudit } from "../policy";
import { agentAuditLogs, agentHandleMappings, agentOauthClients, agentSettings } from "../schema";

export const AGENT_TOKEN_LAST_USED_THROTTLE_MS = 5 * 60_000;
export const AUDIT_TOOL_NAME_MAX_LENGTH = 120;

export const AGENT_SETTINGS_ROW_ID = "default";
export const DCR_TOKEN_TTL_SECONDS = 90 * 24 * 60 * 60;
export const DCR_MAX_ACTIVE_CLIENTS = 500;
export const DCR_MAX_REDIRECT_URIS = 20;
export const DCR_MAX_REDIRECT_URI_LENGTH = 500;

export interface ResolvedAgentToken {
  tokenId: string;
  userId: string;
  scopes: ReadonlySet<string>;
  handleKey: string;
  clientName: string;
  actor: AuthActor;
}

export type WaitUntilScheduler = (promise: Promise<unknown>) => void;

export interface StoredOauthRefreshToken {
  userId: string;
  clientId: string;
  scopes: string[];
  resource: string | null;
  createdAt: number;
}

export interface AgentHandleMappingEntry {
  handle: string;
  appLabel: string;
  modelName: string;
  targetId: string;
}

export function generateOauthClientSecret(): string {
  return `dtcs_${randomHex(32)}`;
}

export async function hashOauthClientSecret(secret: string): Promise<string> {
  return sha256Hex(secret);
}

export function parseJsonStringArray(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

export function shouldTouchAgentTokenLastUsed(
  lastUsedAt: Date | null | undefined,
  now: Date,
): boolean {
  return !lastUsedAt || now.getTime() - lastUsedAt.getTime() > AGENT_TOKEN_LAST_USED_THROTTLE_MS;
}

export function oauthDcrTokenIdentifier(clientId: string): string {
  return `oauth_dcr_token:${clientId}`;
}

export function oauthRefreshIdentifier(clientId: string, userId: string): string {
  return `oauth_rt:${clientId}:${userId}`;
}

export function oauthUsedRefreshIdentifier(clientId: string, userId: string): string {
  return `oauth_rt_used:${clientId}:${userId}`;
}

export function oauthClientRefreshPrefixWhere(clientId: string) {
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

export async function revokeOauthRefreshTokensForUserClient(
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

export async function getOauthClientByClientId(env: PlatformEnv, clientId: string) {
  const db = createDb(env.DB);
  return (
    (await db.query.agentOauthClients.findFirst({
      where: eq(agentOauthClients.clientId, clientId),
    })) ?? null
  );
}

export async function isDynamicClientRegistrationEnabled(env: PlatformEnv): Promise<boolean> {
  const db = createDb(env.DB);
  const rows = await db
    .select({ dcrEnabled: agentSettings.dcrEnabled })
    .from(agentSettings)
    .where(eq(agentSettings.id, AGENT_SETTINGS_ROW_ID))
    .limit(1);
  return rows[0]?.dcrEnabled ?? false;
}

export async function recordAgentAudit(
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

export async function recordAgentHandleMappings(
  env: PlatformEnv,
  resolved: ResolvedAgentToken,
  entries: AgentHandleMappingEntry[],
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

export async function resolveAgentHandleForToken(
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

export function paginateRows<T>(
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

export function isValidHttpUrl(candidate: string): boolean {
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
