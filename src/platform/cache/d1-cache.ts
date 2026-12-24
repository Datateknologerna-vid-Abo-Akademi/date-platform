import type { PlatformEnv } from "@/platform/env";

export const APP_CACHE_KEY_PREFIX = "app_cache:";
export const APP_CACHE_IDENTIFIER = "app_cache";

export function toD1CacheRowId(key: string): string {
  return `${APP_CACHE_KEY_PREFIX}${key}`;
}

function toExpiresAtMs(nowMs: number, ttlSeconds: number): number {
  return nowMs + Math.max(1, Math.ceil(ttlSeconds)) * 1000;
}

const GET_CACHE_SQL = `SELECT value FROM verification
WHERE id = ? AND identifier = ? AND expires_at > ?
LIMIT 1`;

const SET_CACHE_SQL = `INSERT INTO verification (id, identifier, value, expires_at, created_at, updated_at)
VALUES (?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  identifier = excluded.identifier,
  value = excluded.value,
  expires_at = excluded.expires_at,
  updated_at = excluded.updated_at`;

const CLAIM_DEDUP_SQL = `INSERT INTO verification (id, identifier, value, expires_at, created_at, updated_at)
VALUES (?, ?, '1', ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  identifier = excluded.identifier,
  value = excluded.value,
  expires_at = excluded.expires_at,
  updated_at = excluded.updated_at
WHERE verification.expires_at <= ?
RETURNING id`;

/**
 * Reads an unexpired text entry from the D1 `verification`-backed app cache.
 * Expired entries are pruned by the daily scheduled cleanup job.
 */
export async function getD1CacheText(
  env: Pick<PlatformEnv, "DB">,
  key: string,
  now?: number,
): Promise<string | null> {
  const nowMs = now ?? Date.now();
  const row = await env.DB.prepare(GET_CACHE_SQL)
    .bind(toD1CacheRowId(key), APP_CACHE_IDENTIFIER, nowMs)
    .first<{ value: string }>();
  return typeof row?.value === "string" ? row.value : null;
}

/**
 * Writes or overwrites a text entry in the D1 `verification`-backed app cache
 * with a TTL in seconds.
 */
export async function setD1CacheText(
  env: Pick<PlatformEnv, "DB">,
  key: string,
  value: string,
  ttlSeconds: number,
  now?: number,
): Promise<void> {
  const nowMs = now ?? Date.now();
  const expiresAtMs = toExpiresAtMs(nowMs, ttlSeconds);
  await env.DB.prepare(SET_CACHE_SQL)
    .bind(toD1CacheRowId(key), APP_CACHE_IDENTIFIER, value, expiresAtMs, nowMs, nowMs)
    .run();
}

/**
 * Reads and JSON-parses an unexpired entry from the D1 app cache.
 * Returns null on cache miss or malformed JSON.
 */
export async function getD1CacheJson<T>(
  env: Pick<PlatformEnv, "DB">,
  key: string,
  now?: number,
): Promise<T | null> {
  const raw = await getD1CacheText(env, key, now);
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/**
 * Serializes and writes a JSON value to the D1 app cache with a TTL in seconds.
 */
export async function setD1CacheJson(
  env: Pick<PlatformEnv, "DB">,
  key: string,
  value: unknown,
  ttlSeconds: number,
  now?: number,
): Promise<void> {
  await setD1CacheText(env, key, JSON.stringify(value), ttlSeconds, now);
}

/**
 * Atomically claims a deduplication key for `ttlSeconds` in a single SQLite
 * statement. Returns true when this caller newly claimed (or reclaimed after
 * expiry) the key, and false when another caller already holds an active claim.
 */
export async function claimD1DedupKey(
  env: Pick<PlatformEnv, "DB">,
  key: string,
  ttlSeconds: number,
  now?: number,
): Promise<boolean> {
  const nowMs = now ?? Date.now();
  const expiresAtMs = toExpiresAtMs(nowMs, ttlSeconds);
  const row = await env.DB.prepare(CLAIM_DEDUP_SQL)
    .bind(toD1CacheRowId(key), APP_CACHE_IDENTIFIER, expiresAtMs, nowMs, nowMs, nowMs)
    .first<{ id: string }>();
  return Boolean(row?.id);
}
