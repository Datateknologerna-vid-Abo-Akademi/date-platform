import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { getEnv, type PlatformEnv, runWithRequestEnv } from "@/platform/env";

describe("request-scoped env override", () => {
  it("routes reads through a D1 session when one is available", async () => {
    const baseEnv = env as unknown as PlatformEnv;
    const session = baseEnv.DB.withSession("first-primary");
    const row = await session.prepare("SELECT 1 AS ok").first<{ ok: number }>();
    expect(row?.ok).toBe(1);

    const overrideEnv = { ...baseEnv, DB: session } as unknown as PlatformEnv;
    const seen = runWithRequestEnv(overrideEnv, () => getEnv());
    expect(seen.DB).toBe(session);
  });
});
