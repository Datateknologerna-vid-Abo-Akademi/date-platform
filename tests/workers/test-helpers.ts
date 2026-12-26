import { makeSignature } from "better-auth/crypto";
import { resolveBetterAuthSessionCookieName } from "@/platform/auth/cookies";
import type { PlatformEnv } from "@/platform/env";
import { testEnv } from "./setup";

export const DEFAULT_TEST_BETTER_AUTH_SECRET = "workers-test-better-auth-secret-32-bytes";
export const DEFAULT_TEST_SIGNING_SECRET = "workers-test-signing-secret";

/**
 * Builds a `PlatformEnv` backed by the workerd test bindings with deterministic
 * auth and signing secrets.
 */
export function makeTestPlatformEnv(overrides: Partial<PlatformEnv> = {}): PlatformEnv {
  return {
    ...(testEnv as unknown as PlatformEnv),
    BETTER_AUTH_SECRET: DEFAULT_TEST_BETTER_AUTH_SECRET,
    BETTER_AUTH_URL: "https://date.example.org",
    PUBLIC_SITE_URL: "https://date.example.org",
    SIGNING_SECRET: DEFAULT_TEST_SIGNING_SECRET,
    ...overrides,
  };
}

/**
 * Builds `Headers` containing a signed Better Auth session cookie matching
 * `env`'s protocol and secret, with optional extra cookies or overrides for
 * negative security tests.
 */
export async function createSignedSessionHeaders(
  env: PlatformEnv,
  token: string,
  options?: { cookieName?: string; secret?: string; extraCookies?: readonly string[] },
): Promise<Headers> {
  const cookieName = options?.cookieName ?? resolveBetterAuthSessionCookieName(env);
  const secret = options?.secret ?? env.BETTER_AUTH_SECRET ?? DEFAULT_TEST_BETTER_AUTH_SECRET;
  const sig = await makeSignature(token, secret);
  const parts = [
    `${cookieName}=${encodeURIComponent(`${token}.${sig}`)}`,
    ...(options?.extraCookies ?? []),
  ];
  return new Headers({ cookie: parts.join("; ") });
}

export interface D1CallMetrics {
  batchCalls: number;
  batchSizes: number[];
  standaloneCalls: number;
}

/**
 * Wraps a native `workerd` D1Database in a transparent Proxy that counts both
 * `batch()` and standalone statement executions (`all`, `first`, `run`, `raw`)
 * while unwrapping proxied statements before passing them to native `batch()`.
 */
export function wrapCountingDb(baseDb: D1Database): {
  db: D1Database;
  metrics: D1CallMetrics;
  getCalls: () => number;
  reset: () => void;
} {
  const rawStatements = new WeakMap<object, D1PreparedStatement>();
  const metrics: D1CallMetrics = {
    batchCalls: 0,
    batchSizes: [],
    standaloneCalls: 0,
  };

  const wrapStatement = (raw: D1PreparedStatement): D1PreparedStatement => {
    const proxy = new Proxy(raw, {
      get(target, prop, receiver) {
        if (prop === "bind") {
          return (...values: unknown[]) => wrapStatement(target.bind(...values));
        }
        if (prop === "all" || prop === "first" || prop === "run" || prop === "raw") {
          return (...args: unknown[]) => {
            metrics.standaloneCalls += 1;
            const fn = Reflect.get(target, prop, target) as (...fnArgs: unknown[]) => unknown;
            return fn.apply(target, args);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    rawStatements.set(proxy, raw);
    return proxy;
  };

  const wrappedDb = new Proxy(baseDb, {
    get(target, prop, receiver) {
      if (prop === "prepare") {
        return (query: string) => wrapStatement(target.prepare(query));
      }
      if (prop === "batch") {
        return <T = unknown>(statements: D1PreparedStatement[]) => {
          metrics.batchCalls += 1;
          metrics.batchSizes.push(statements.length);
          const unwrapped = statements.map((stmt) => rawStatements.get(stmt) ?? stmt);
          return target.batch<T>(unwrapped);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  return {
    db: wrappedDb,
    metrics,
    getCalls: () => metrics.batchCalls + metrics.standaloneCalls,
    reset() {
      metrics.batchCalls = 0;
      metrics.batchSizes.length = 0;
      metrics.standaloneCalls = 0;
    },
  };
}

export function createCountingD1Env(baseEnv: PlatformEnv): {
  env: PlatformEnv;
  metrics: D1CallMetrics;
  getCalls: () => number;
  reset: () => void;
} {
  const counter = wrapCountingDb(baseEnv.DB);
  return {
    env: { ...baseEnv, DB: counter.db },
    metrics: counter.metrics,
    getCalls: counter.getCalls,
    reset: counter.reset,
  };
}
