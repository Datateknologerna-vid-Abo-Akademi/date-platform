import { applyD1Migrations, env } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { getEqualityPlanDocument } from "@/features/pages/service";
import {
  claimD1DedupKey,
  getD1CacheJson,
  getD1CacheText,
  setD1CacheJson,
  setD1CacheText,
} from "@/platform/cache/d1-cache";
import type { PlatformEnv } from "@/platform/env";
import { handleScheduledEvent } from "@/platform/jobs/consumer";
import { notifyOperationalAlert } from "@/platform/observability/alerts";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

describe("D1 app_cache TTL cache Workers runtime", () => {
  const originalFetch = globalThis.fetch;

  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("supports text and JSON roundtrips, expiry boundaries, upsert overwrites, and table isolation", async () => {
    const t0 = 1_750_000_000_000;

    // Seed an unrelated verification row (e.g. Better Auth / upload_pending_key) to prove isolation.
    await testEnv.DB.prepare(
      "INSERT INTO verification (id, identifier, value, expires_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
      .bind("plain:key", "upload_pending_key", "other", t0 + 600_000, t0, t0)
      .run();

    await setD1CacheText(testEnv, "plain:key", "cached-text", 60, t0);
    expect(await getD1CacheText(testEnv, "plain:key", t0 + 59_999)).toBe("cached-text");
    expect(await getD1CacheText(testEnv, "plain:key", t0 + 60_000)).toBeNull();

    // Unrelated verification row with the same key remains untouched.
    const unrelated = await testEnv.DB.prepare(
      "SELECT identifier, value FROM verification WHERE id = ?",
    )
      .bind("plain:key")
      .first<{ identifier: string; value: string }>();
    expect(unrelated).toEqual({ identifier: "upload_pending_key", value: "other" });

    // Upsert overwrites value and extends TTL.
    await setD1CacheText(testEnv, "plain:key", "updated-text", 120, t0 + 60_000);
    expect(await getD1CacheText(testEnv, "plain:key", t0 + 179_999)).toBe("updated-text");
    expect(await getD1CacheText(testEnv, "plain:key", t0 + 180_000)).toBeNull();

    // JSON helper roundtrips and stores directly in app_cache.
    await setD1CacheJson(testEnv, "json:sample", { items: ["a", "b"], version: 2 }, 300, t0);
    expect(
      await getD1CacheJson<{ items: string[]; version: number }>(testEnv, "json:sample", t0 + 1000),
    ).toEqual({ items: ["a", "b"], version: 2 });

    const storedMeta = await testEnv.DB.prepare(
      "SELECT key, expires_at, updated_at FROM app_cache WHERE key = ?",
    )
      .bind("json:sample")
      .first<{ key: string; expires_at: number; updated_at: number }>();
    expect(storedMeta).toEqual({
      key: "json:sample",
      expires_at: t0 + 300_000,
      updated_at: t0,
    });
  });

  it("atomically grants exactly one winner for concurrent claimD1DedupKey calls and reclaims after expiry", async () => {
    const t0 = 1_750_100_000_000;
    const key = "dedup:concurrent:burst";

    const firstWave = await Promise.all(
      Array.from({ length: 10 }, () => claimD1DedupKey(testEnv, key, 60, t0)),
    );
    expect(firstWave.filter(Boolean)).toHaveLength(1);
    expect(firstWave.filter((claimed) => !claimed)).toHaveLength(9);

    // Still active 30s later -> 0 winners.
    const midWindow = await Promise.all(
      Array.from({ length: 5 }, () => claimD1DedupKey(testEnv, key, 60, t0 + 30_000)),
    );
    expect(midWindow.filter(Boolean)).toHaveLength(0);

    // At expiry -> exactly 1 winner again.
    const secondWave = await Promise.all(
      Array.from({ length: 10 }, () => claimD1DedupKey(testEnv, key, 60, t0 + 60_000)),
    );
    expect(secondWave.filter(Boolean)).toHaveLength(1);
    expect(secondWave.filter((claimed) => !claimed)).toHaveLength(9);
  });

  it("prunes expired app_cache rows during daily scheduled cleanup while preserving live entries", async () => {
    const nowMs = Date.now();
    await setD1CacheText(testEnv, "cron:expired", "stale", 1, nowMs - 10_000);
    await setD1CacheText(testEnv, "cron:live", "fresh", 300, nowMs);

    await handleScheduledEvent(
      {
        cron: "0 3 * * *",
        scheduledTime: nowMs,
        noRetry: () => {},
      } as unknown as ScheduledController,
      testEnv,
      {} as ExecutionContext,
    );

    const expiredRow = await testEnv.DB.prepare("SELECT key FROM app_cache WHERE key = ?")
      .bind("cron:expired")
      .first();
    expect(expiredRow).toBeNull();

    const liveRow = await testEnv.DB.prepare("SELECT key, value FROM app_cache WHERE key = ?")
      .bind("cron:live")
      .first<{ key: string; value: string }>();
    expect(liveRow).toEqual({ key: "cron:live", value: "fresh" });
  });

  it("deduplicates concurrent operational alerts and caches equality plan markdown in real D1", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("hooks.example.org")) {
        return new Response("ok", { status: 200 });
      }
      return new Response("# Jämlikhetsplan\n\nFrån GitHub.", { status: 200 });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const pending: Promise<unknown>[] = [];
    const ctx = {
      waitUntil(promise: Promise<unknown>) {
        pending.push(promise);
      },
    };
    const alertEnv: PlatformEnv = {
      ...testEnv,
      ALERT_WEBHOOK_URL: "https://hooks.example.org/d1-alerts",
    };

    for (let i = 0; i < 5; i++) {
      notifyOperationalAlert(
        alertEnv,
        { event: "worker.error", summary: "burst", fingerprint: "d1-runtime-burst" },
        ctx,
      );
    }
    await Promise.all(pending.splice(0));
    expect(
      fetchMock.mock.calls.filter(([u]) => String(u).includes("hooks.example.org")),
    ).toHaveLength(1);

    // Equality plan fetches once, then serves from D1 cache on the second call.
    const firstPlan = await getEqualityPlanDocument(testEnv);
    expect(firstPlan.enabled).toBe(true);
    expect(firstPlan.html).toContain("Från GitHub.");
    const secondPlan = await getEqualityPlanDocument(testEnv);
    expect(secondPlan.html).toContain("Från GitHub.");
    expect(
      fetchMock.mock.calls.filter(([u]) => !String(u).includes("hooks.example.org")),
    ).toHaveLength(1);
  });
});
