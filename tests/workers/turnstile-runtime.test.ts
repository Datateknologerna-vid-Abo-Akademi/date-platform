import { env } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PlatformEnv } from "@/platform/env";
import { verifyTurnstile } from "@/platform/security/turnstile";

const baseEnv = env as unknown as PlatformEnv;
const guardedEnv = {
  ...baseEnv,
  TURNSTILE_SECRET_KEY: "turnstile-test-secret",
} as PlatformEnv;

let restoreFetch: (() => void) | undefined;

function stubFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const original = globalThis.fetch;
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    return handler(String(input), init);
  });
  globalThis.fetch = mock as unknown as typeof fetch;
  restoreFetch = () => {
    globalThis.fetch = original;
  };
  return mock;
}

afterEach(() => {
  restoreFetch?.();
  restoreFetch = undefined;
  vi.restoreAllMocks();
});

describe("Turnstile verification", () => {
  it("skips verification when no secret is configured", async () => {
    const mock = stubFetch(() => Response.json({ success: true }));
    expect(await verifyTurnstile({ ...baseEnv, TURNSTILE_SECRET_KEY: undefined }, "token")).toEqual(
      { ok: true, skipped: true },
    );
    expect(mock).not.toHaveBeenCalled();
  });

  it("rejects a missing token without calling siteverify", async () => {
    const mock = stubFetch(() => Response.json({ success: true }));
    expect(await verifyTurnstile(guardedEnv, "   ")).toEqual({
      ok: false,
      reason: "missing_token",
    });
    expect(mock).not.toHaveBeenCalled();
  });

  it("posts the token, secret, and client IP and accepts a successful check", async () => {
    const mock = stubFetch(() => Response.json({ success: true }));

    expect(await verifyTurnstile(guardedEnv, "response-token", "203.0.113.9")).toEqual({
      ok: true,
      skipped: false,
    });

    expect(mock).toHaveBeenCalledTimes(1);
    const [url, init] = mock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
    expect(init.method).toBe("POST");
    const body = new URLSearchParams(String(init.body));
    expect(body.get("secret")).toBe("turnstile-test-secret");
    expect(body.get("response")).toBe("response-token");
    expect(body.get("remoteip")).toBe("203.0.113.9");
  });

  it("rejects a check that siteverify does not mark successful", async () => {
    stubFetch(() => Response.json({ success: false, "error-codes": ["invalid-input-response"] }));
    expect(await verifyTurnstile(guardedEnv, "bad-token")).toEqual({
      ok: false,
      reason: "rejected",
    });
  });

  it("fails closed when siteverify is unavailable", async () => {
    stubFetch(() => new Response("unavailable", { status: 503 }));
    await expect(verifyTurnstile(guardedEnv, "response-token")).rejects.toThrow(
      "Turnstile verification failed with status 503",
    );
  });
});
