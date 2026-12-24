import { describe, expect, it } from "vitest";
import {
  APP_CACHE_IDENTIFIER,
  APP_CACHE_KEY_PREFIX,
  claimD1DedupKey,
  getD1CacheJson,
  getD1CacheText,
  setD1CacheJson,
  setD1CacheText,
  toD1CacheRowId,
} from "@/platform/cache/d1-cache";
import type { PlatformEnv } from "@/platform/env";

interface MockVerificationRow {
  id: string;
  identifier: string;
  value: string;
  expiresAt: number;
  createdAt: number;
  updatedAt: number;
}

function createMockVerificationDb() {
  const rows = new Map<string, MockVerificationRow>();
  const db = {
    prepare(sql: string) {
      return {
        bind(...params: unknown[]) {
          return {
            async first<T>() {
              if (sql.includes("SELECT value FROM verification")) {
                const [id, identifier, nowMs] = params as [string, string, number];
                const row = rows.get(id);
                if (!row || row.identifier !== identifier || row.expiresAt <= nowMs) {
                  return null;
                }
                return { value: row.value } as T;
              }
              if (sql.includes("RETURNING id")) {
                const [id, identifier, expiresAt, createdAt, updatedAt, nowMs] = params as [
                  string,
                  string,
                  number,
                  number,
                  number,
                  number,
                ];
                const existing = rows.get(id);
                if (existing && existing.expiresAt > nowMs) {
                  return null;
                }
                rows.set(id, {
                  id,
                  identifier,
                  value: "1",
                  expiresAt,
                  createdAt: existing?.createdAt ?? createdAt,
                  updatedAt,
                });
                return { id } as T;
              }
              throw new Error(`Unexpected SQL first(): ${sql}`);
            },
            async run() {
              if (sql.includes("INSERT INTO verification")) {
                const [id, identifier, value, expiresAt, createdAt, updatedAt] = params as [
                  string,
                  string,
                  string,
                  number,
                  number,
                  number,
                ];
                const existing = rows.get(id);
                rows.set(id, {
                  id,
                  identifier,
                  value,
                  expiresAt,
                  createdAt: existing?.createdAt ?? createdAt,
                  updatedAt,
                });
                return { success: true };
              }
              throw new Error(`Unexpected SQL run(): ${sql}`);
            },
          };
        },
      };
    },
  } as unknown as D1Database;

  return { env: { DB: db } as Pick<PlatformEnv, "DB">, rows };
}

describe("D1 verification-backed TTL cache helpers", () => {
  it("prefixes keys with app_cache: and tags rows with identifier app_cache", async () => {
    const { env, rows } = createMockVerificationDb();
    const t0 = 1_700_000_000_000;

    await setD1CacheText(env, "policy:equality-plan:v1", "# Plan", 900, t0);

    const rowId = toD1CacheRowId("policy:equality-plan:v1");
    expect(rowId).toBe(`${APP_CACHE_KEY_PREFIX}policy:equality-plan:v1`);
    expect(rows.get(rowId)).toEqual({
      id: rowId,
      identifier: APP_CACHE_IDENTIFIER,
      value: "# Plan",
      expiresAt: t0 + 900_000,
      createdAt: t0,
      updatedAt: t0,
    });
  });

  it("enforces TTL expiry, clamps sub-second TTLs to 1s, and overwrites on upsert", async () => {
    const { env } = createMockVerificationDb();
    const t0 = 1_700_000_000_000;

    await setD1CacheText(env, "k1", "v1", 0.2, t0);
    expect(await getD1CacheText(env, "k1", t0 + 999)).toBe("v1");
    expect(await getD1CacheText(env, "k1", t0 + 1000)).toBeNull();

    await setD1CacheText(env, "k1", "v2", 60, t0 + 1000);
    expect(await getD1CacheText(env, "k1", t0 + 50_000)).toBe("v2");
    expect(await getD1CacheText(env, "k1", t0 + 61_000)).toBeNull();
  });

  it("serializes JSON values and returns null on corrupt stored JSON", async () => {
    const { env, rows } = createMockVerificationDb();
    const t0 = 1_700_000_000_000;

    await setD1CacheJson(env, "json:key", { ok: true, count: 3 }, 120, t0);
    expect(
      await getD1CacheJson<{ ok: boolean; count: number }>(env, "json:key", t0 + 1000),
    ).toEqual({ ok: true, count: 3 });

    const row = rows.get(toD1CacheRowId("json:key"));
    if (row) row.value = "{not valid json";
    expect(await getD1CacheJson(env, "json:key", t0 + 1000)).toBeNull();
  });

  it("claims deduplication keys once per TTL window and allows reclaim at expiry", async () => {
    const { env } = createMockVerificationDb();
    const t0 = 1_700_000_000_000;

    expect(await claimD1DedupKey(env, "alert:fp1", 300, t0)).toBe(true);
    expect(await claimD1DedupKey(env, "alert:fp1", 300, t0 + 10_000)).toBe(false);
    expect(await claimD1DedupKey(env, "alert:fp1", 300, t0 + 299_999)).toBe(false);
    expect(await claimD1DedupKey(env, "alert:fp1", 300, t0 + 300_000)).toBe(true);
    expect(await claimD1DedupKey(env, "alert:fp1", 300, t0 + 300_001)).toBe(false);
  });
});
