import type { PlatformEnv } from "@/platform/env";

export interface BetterAuthRateLimitRule {
  window: number;
  max: number;
}

export interface BetterAuthRateLimitStorage {
  consume: (
    key: string,
    rule: BetterAuthRateLimitRule,
  ) => Promise<{ allowed: boolean; retryAfter: number | null }>;
}

export interface D1RateLimitConsumeOptions {
  key: string;
  /** Maximum number of attempts allowed inside the window. */
  limit: number;
  windowSeconds: number;
  /** Current time in milliseconds. Defaults to `Date.now()`. */
  now?: number;
}

export interface D1RateLimitConsumeResult {
  allowed: boolean;
  count: number;
  retryAfterSeconds: number;
  resetAtMs: number;
}

const RATE_LIMIT_UPSERT_SQL = `INSERT INTO auth_rate_limits (key, count, reset_at)
     VALUES (?, 1, ?)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN auth_rate_limits.reset_at <= ? THEN 1 ELSE auth_rate_limits.count + 1 END,
       reset_at = CASE WHEN auth_rate_limits.reset_at <= ? THEN ? ELSE auth_rate_limits.reset_at END
     RETURNING count, reset_at`;

export interface PreparedD1RateLimitUpsert {
  rule: D1RateLimitConsumeOptions;
  currentMs: number;
  resetAt: number;
  stmt: D1PreparedStatement;
}

export function buildD1RateLimitUpsertStatement(
  env: Pick<PlatformEnv, "DB">,
  rule: D1RateLimitConsumeOptions,
  defaultNow = Date.now(),
): PreparedD1RateLimitUpsert {
  const currentMs = rule.now ?? defaultNow;
  const resetAt = currentMs + rule.windowSeconds * 1000;
  const stmt = env.DB.prepare(RATE_LIMIT_UPSERT_SQL).bind(
    rule.key,
    resetAt,
    currentMs,
    currentMs,
    resetAt,
  );
  return { rule, currentMs, resetAt, stmt };
}

export function parseD1RateLimitRow(
  row: { count: number; reset_at: number } | null | undefined,
  options: D1RateLimitConsumeOptions,
  currentMs: number,
  fallbackResetAtMs: number,
): D1RateLimitConsumeResult {
  if (!row) {
    return {
      allowed: false,
      count: options.limit + 1,
      retryAfterSeconds: Math.max(1, options.windowSeconds),
      resetAtMs: fallbackResetAtMs,
    };
  }
  const count = Number(row.count);
  const resetAtMs = Number(row.reset_at);
  const retryAfterSeconds = Math.max(0, Math.ceil((resetAtMs - currentMs) / 1000));
  return {
    allowed: count <= options.limit,
    count,
    retryAfterSeconds,
    resetAtMs,
  };
}

/**
 * Atomically increments a shared D1 rate-limit bucket keyed by `key`, resetting the
 * window when the stored reset timestamp has elapsed. All Workers isolates share the
 * same counter, so concurrent attempts cannot bypass the limit.
 */
export async function consumeD1RateLimit(
  env: Pick<PlatformEnv, "DB">,
  options: D1RateLimitConsumeOptions,
): Promise<D1RateLimitConsumeResult> {
  const prepared = buildD1RateLimitUpsertStatement(env, options);
  const row = await prepared.stmt.first<{ count: number; reset_at: number }>();
  return parseD1RateLimitRow(row, prepared.rule, prepared.currentMs, prepared.resetAt);
}

/**
 * Atomically increments multiple shared D1 rate-limit buckets in a single
 * `env.DB.batch([...])` round trip. Returns one result per rule in input order.
 */
export async function consumeD1RateLimitsBatch(
  env: Pick<PlatformEnv, "DB">,
  rules: readonly D1RateLimitConsumeOptions[],
): Promise<D1RateLimitConsumeResult[]> {
  if (rules.length === 0) return [];
  const defaultNow = Date.now();
  const prepared = rules.map((rule) => buildD1RateLimitUpsertStatement(env, rule, defaultNow));

  const batchResults = await env.DB.batch<{ count: number; reset_at: number }>(
    prepared.map((item) => item.stmt),
  );

  return prepared.map((item, idx) =>
    parseD1RateLimitRow(batchResults[idx]?.results?.[0], item.rule, item.currentMs, item.resetAt),
  );
}

/** Clears a shared D1 rate-limit bucket, for example after a successful passcode entry. */
export async function clearD1RateLimit(env: Pick<PlatformEnv, "DB">, key: string): Promise<void> {
  await env.DB.prepare("DELETE FROM auth_rate_limits WHERE key = ?").bind(key).run();
}

/** Reads a shared D1 rate-limit bucket without incrementing it. */
export async function readD1RateLimit(
  env: Pick<PlatformEnv, "DB">,
  key: string,
): Promise<{ count: number; resetAtMs: number } | null> {
  const row = await env.DB.prepare("SELECT count, reset_at FROM auth_rate_limits WHERE key = ?")
    .bind(key)
    .first<{ count: number; reset_at: number }>();
  if (!row) return null;
  return { count: Number(row.count), resetAtMs: Number(row.reset_at) };
}

/**
 * Extends the reset timestamp of an existing bucket when a lockout should run
 * from the moment the limit was hit rather than from the first failed attempt.
 */
export async function extendD1RateLimitWindow(
  env: Pick<PlatformEnv, "DB">,
  key: string,
  resetAtMs: number,
): Promise<void> {
  await env.DB.prepare("UPDATE auth_rate_limits SET reset_at = ? WHERE key = ? AND reset_at < ?")
    .bind(resetAtMs, key, resetAtMs)
    .run();
}

/**
 * D1-backed Better Auth rate limiting. The upsert and window reset run in one
 * SQL statement so concurrent Workers isolates share one atomic counter.
 */
export function createD1RateLimitStorage(
  env: Pick<PlatformEnv, "DB">,
  now: () => number = () => Date.now(),
): BetterAuthRateLimitStorage {
  return {
    async consume(key, rule) {
      const result = await consumeD1RateLimit(env, {
        key,
        limit: rule.max,
        windowSeconds: rule.window,
        now: now(),
      });
      if (result.allowed) {
        return { allowed: true, retryAfter: null };
      }
      return {
        allowed: false,
        retryAfter: Math.max(1, result.retryAfterSeconds),
      };
    },
  };
}
