import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createD1RateLimitStorage } from "@/platform/auth/rate-limit";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

describe("Worker-safe auth rate limiting", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  });

  it("counts, blocks, and resets windows atomically in D1", async () => {
    let currentMs = 1_800_000_000_000;
    const storage = createD1RateLimitStorage(testEnv, () => currentMs);
    const rule = { window: 60, max: 2 };

    expect(await storage.consume("auth:test:window", rule)).toEqual({
      allowed: true,
      retryAfter: null,
    });
    expect(await storage.consume("auth:test:window", rule)).toEqual({
      allowed: true,
      retryAfter: null,
    });
    expect(await storage.consume("auth:test:window", rule)).toEqual({
      allowed: false,
      retryAfter: 60,
    });

    currentMs += 60_001;
    expect(await storage.consume("auth:test:window", rule)).toEqual({
      allowed: true,
      retryAfter: null,
    });
    expect(await storage.consume("auth:test:window", rule)).toEqual({
      allowed: true,
      retryAfter: null,
    });
    expect(await storage.consume("auth:test:window", rule)).toEqual({
      allowed: false,
      retryAfter: 60,
    });

    const row = await testEnv.DB.prepare(
      "SELECT count, reset_at FROM auth_rate_limits WHERE key = ?",
    )
      .bind("auth:test:window")
      .first<{ count: number; reset_at: number }>();
    expect(row?.count).toBe(3);
    expect(row?.reset_at).toBe(currentMs + 60_000);
  });

  it("serializes concurrent consumes for the same key", async () => {
    const storage = createD1RateLimitStorage(testEnv, () => 1_800_000_100_000);
    const rule = { window: 60, max: 3 };
    const results = await Promise.all(
      Array.from({ length: 5 }, () => storage.consume("auth:test:concurrent", rule)),
    );
    expect(results.filter((result) => result.allowed)).toHaveLength(3);
    expect(results.filter((result) => !result.allowed)).toHaveLength(2);
  });
});
