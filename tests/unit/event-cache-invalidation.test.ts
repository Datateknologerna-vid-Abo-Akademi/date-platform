import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { eventCacheTag, PUBLIC_CACHE_TAGS } from "@/platform/cache";
import type { PlatformEnv } from "@/platform/env";

const purgePublicCacheMock = vi.fn<(tags: readonly string[]) => Promise<void>>(async () => {});

vi.mock("@/platform/cache", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/platform/cache")>();
  return {
    ...actual,
    purgePublicCache: (tags: readonly string[]) => purgePublicCacheMock(tags),
  };
});

import { purgeEventPublicCache } from "@/features/events/services/shared";
import { resolveEventRegistrationRateLimits } from "@/features/events/validation";

const ROOT = path.resolve(import.meta.dirname, "../..");

function readSource(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

describe("event registration critical path cache invalidation and rate-limit invariants", () => {
  beforeEach(() => {
    purgePublicCacheMock.mockClear();
  });

  it("omits PUBLIC_CACHE_TAGS.events when purgeEventPublicCache is called with includeList = false", async () => {
    const fakeEnv = {} as PlatformEnv;

    await purgeEventPublicCache(fakeEnv, ["spring-sitz", "parent-sitz"], false);
    expect(purgePublicCacheMock).toHaveBeenCalledTimes(1);
    const purgedWithoutList = purgePublicCacheMock.mock.calls[0]?.[0] ?? [];
    expect(purgedWithoutList).toEqual([eventCacheTag("spring-sitz"), eventCacheTag("parent-sitz")]);
    expect(purgedWithoutList).not.toContain(PUBLIC_CACHE_TAGS.events);

    purgePublicCacheMock.mockClear();

    await purgeEventPublicCache(fakeEnv, ["spring-sitz"], true);
    expect(purgePublicCacheMock).toHaveBeenCalledTimes(1);
    const purgedWithList = purgePublicCacheMock.mock.calls[0]?.[0] ?? [];
    expect(purgedWithList).toEqual([PUBLIC_CACHE_TAGS.events, eventCacheTag("spring-sitz")]);
  });

  it("keeps attendee registration, cancellation, and add/delete cache purges scoped to event:<slug>", () => {
    const registrationSrc = readSource("src/features/events/services/registration.ts");
    const cancellationSrc = readSource("src/features/events/services/cancellation.ts");
    const attendeesSrc = readSource("src/features/events/services/attendees.ts");
    const administrationSrc = readSource("src/features/events/services/administration.ts");

    expect(registrationSrc).toContain(
      "purgeEventPublicCache(env, [event.slug, storageEvent.slug], false)",
    );
    expect(cancellationSrc).toContain("purgeEventPublicCache(env, [slug, parentSlug], false)");

    const attendeePurgeCalls = [...attendeesSrc.matchAll(/purgeEventPublicCache\([^)]*\)/g)].map(
      (match) => match[0],
    );
    expect(attendeePurgeCalls.length).toBeGreaterThanOrEqual(4);
    for (const call of attendeePurgeCalls) {
      expect(call).toContain(", false)");
    }

    // Event create, edit, bulk publish, and delete still purge the broad events list tag.
    expect(administrationSrc).toContain("purgeEventPublicCache(env, [slug])");
    expect(administrationSrc).toContain(
      "purgeEventPublicCache(env, [existing[0].slug, updated[0].slug])",
    );
    expect(administrationSrc).toContain("purgeEventPublicCache(env, slugs)");
    expect(administrationSrc).toContain(
      "purgeEventPublicCache(env, [existing[0].slug, parentSlug])",
    );
  });

  it("folds event registration rate limits via the shared helper with campus NAT anonymous headroom", () => {
    const serverFnsSrc = readSource("src/features/events/server-fns.ts");
    const preloadSrc = readSource("src/features/events/services/registration-preload.ts");
    const registrationSrc = readSource("src/features/events/services/registration.ts");
    expect(serverFnsSrc).toContain("preloadEventRegistrationContext(");
    expect(serverFnsSrc).toContain("resolvePreloadedRegistrationRateLimits(");
    expect(serverFnsSrc).toContain("atomicRateLimitRules: rules");
    expect(preloadSrc).toContain("resolveEventRegistrationRateLimits({");
    expect(registrationSrc).toContain("buildD1RateLimitUpsertStatement(");
    expect(registrationSrc).toContain("consumeD1RateLimitsBatch(env, atomicRateLimitRules)");

    expect(
      resolveEventRegistrationRateLimits({
        isAuthenticated: true,
        isPublished: true,
        captchaRequired: false,
      }),
    ).toEqual({ eventLimit: 30, globalLimit: 60, windowSeconds: 600 });
    expect(
      resolveEventRegistrationRateLimits({
        isAuthenticated: false,
        isPublished: true,
        captchaRequired: false,
      }),
    ).toEqual({ eventLimit: 60, globalLimit: 120, windowSeconds: 600 });
    expect(
      resolveEventRegistrationRateLimits({
        isAuthenticated: false,
        isPublished: true,
        captchaRequired: true,
      }),
    ).toEqual({ eventLimit: 120, globalLimit: 240, windowSeconds: 600 });
  });
});
