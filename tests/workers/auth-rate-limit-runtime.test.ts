import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { consumeD1RateLimitsBatch, createD1RateLimitStorage } from "@/platform/auth/rate-limit";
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

  it("consumes multiple buckets in a single D1 batch with independent limits and windows", async () => {
    const batchSpy = vi.spyOn(testEnv.DB, "batch");
    try {
      expect(await consumeD1RateLimitsBatch(testEnv, [])).toEqual([]);
      expect(batchSpy).not.toHaveBeenCalled();

      const t0 = 1_800_000_200_000;
      const rulesAt = (now: number) => [
        { key: "batch:test:event", limit: 2, windowSeconds: 60, now },
        { key: "batch:test:global", limit: 4, windowSeconds: 120, now },
      ];

      const r1 = await consumeD1RateLimitsBatch(testEnv, rulesAt(t0));
      expect(batchSpy).toHaveBeenCalledTimes(1);
      expect(r1).toEqual([
        { allowed: true, count: 1, retryAfterSeconds: 60, resetAtMs: t0 + 60_000 },
        { allowed: true, count: 1, retryAfterSeconds: 120, resetAtMs: t0 + 120_000 },
      ]);

      const r2 = await consumeD1RateLimitsBatch(testEnv, rulesAt(t0 + 1_000));
      expect(batchSpy).toHaveBeenCalledTimes(2);
      expect(r2[0]?.allowed).toBe(true);
      expect(r2[0]?.count).toBe(2);
      expect(r2[1]?.allowed).toBe(true);
      expect(r2[1]?.count).toBe(2);

      // Third attempt exceeds event bucket (limit 2) while global bucket (limit 4) still allows.
      const r3 = await consumeD1RateLimitsBatch(testEnv, rulesAt(t0 + 2_000));
      expect(batchSpy).toHaveBeenCalledTimes(3);
      expect(r3[0]?.allowed).toBe(false);
      expect(r3[0]?.count).toBe(3);
      expect(r3[1]?.allowed).toBe(true);
      expect(r3[1]?.count).toBe(3);

      // After 61s, the 60s event bucket resets to 1 while the 120s global bucket keeps counting (4 -> allowed, 5 -> denied).
      const tAfterEventReset = t0 + 61_000;
      const r4 = await consumeD1RateLimitsBatch(testEnv, rulesAt(tAfterEventReset));
      expect(r4[0]?.allowed).toBe(true);
      expect(r4[0]?.count).toBe(1);
      expect(r4[1]?.allowed).toBe(true);
      expect(r4[1]?.count).toBe(4);

      const r5 = await consumeD1RateLimitsBatch(testEnv, rulesAt(tAfterEventReset + 1_000));
      expect(r5[0]?.allowed).toBe(true);
      expect(r5[0]?.count).toBe(2);
      expect(r5[1]?.allowed).toBe(false);
      expect(r5[1]?.count).toBe(5);
    } finally {
      batchSpy.mockRestore();
    }
  });
});
