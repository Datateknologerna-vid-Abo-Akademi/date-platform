import { describe, expect, it } from "vitest";
import {
  AUTO_OPEN_MAX_DELAY_MS,
  AUTO_OPEN_SAFETY_BUFFER_MS,
  computeRegistrationAutoOpenDelayMs,
} from "@/features/events/display";
import {
  resolveEventPublicCachePolicy,
  validateEventRegistrationTiming,
} from "@/features/events/validation";
import { applyPublicCacheHeaders, PUBLIC_CACHE_TAGS } from "@/platform/cache";

const BASE_EVENT = {
  signUpEnabled: true,
  signUpOpenMembers: new Date("2026-05-01T12:00:00.000Z"),
  signUpOpenOthers: new Date("2026-05-02T12:00:00.000Z"),
  signUpDeadline: new Date("2026-05-10T12:00:00.000Z"),
  signUpCancelling: true,
  signUpCancellingDeadline: new Date("2026-05-09T12:00:00.000Z"),
  eventDateEnd: new Date("2026-05-15T20:00:00.000Z"),
};

describe("event registration timing helpers", () => {
  it("caps edge cache TTL before upcoming registration transitions and disables caching inside the final 5 seconds", () => {
    const openMs = BASE_EVENT.signUpOpenMembers.getTime();

    // Far from opening (> 150s): full default policy.
    expect(resolveEventPublicCachePolicy(BASE_EVENT, openMs - 300_000)).toEqual({
      ttlSeconds: 30,
      staleWhileRevalidateSeconds: 120,
    });

    // 60 seconds before opening: keep max-age=30 but disable stale-while-revalidate
    // so edge cache never serves stale pre-opening HTML past 12:00:00.
    expect(resolveEventPublicCachePolicy(BASE_EVENT, openMs - 60_000)).toEqual({
      ttlSeconds: 30,
      staleWhileRevalidateSeconds: 0,
    });

    // 12 seconds before opening: clamp max-age strictly below remaining time.
    expect(resolveEventPublicCachePolicy(BASE_EVENT, openMs - 12_000)).toEqual({
      ttlSeconds: 11,
      staleWhileRevalidateSeconds: 0,
    });

    // Inside final 5 seconds: return null so caller emits private, no-store.
    expect(resolveEventPublicCachePolicy(BASE_EVENT, openMs - 5_000)).toBeNull();
    expect(resolveEventPublicCachePolicy(BASE_EVENT, openMs - 500)).toBeNull();

    // Immediately after members open (others open in 24h): back to full policy.
    expect(resolveEventPublicCachePolicy(BASE_EVENT, openMs + 1_000)).toEqual({
      ttlSeconds: 30,
      staleWhileRevalidateSeconds: 120,
    });

    // 4 seconds before signUpDeadline and at the exact inclusive deadline millisecond: no-store.
    expect(
      resolveEventPublicCachePolicy(BASE_EVENT, BASE_EVENT.signUpDeadline.getTime() - 4_000),
    ).toBeNull();
    expect(
      resolveEventPublicCachePolicy(BASE_EVENT, BASE_EVENT.signUpDeadline.getTime()),
    ).toBeNull();
    expect(
      resolveEventPublicCachePolicy(BASE_EVENT, BASE_EVENT.signUpCancellingDeadline.getTime()),
    ).toBeNull();
    // 1 ms after deadline: already closed, safe to cache normally.
    expect(
      resolveEventPublicCachePolicy(BASE_EVENT, BASE_EVENT.signUpDeadline.getTime() + 1),
    ).toEqual({
      ttlSeconds: 30,
      staleWhileRevalidateSeconds: 120,
    });

    // When signup is disabled, ignore signup timestamps.
    expect(
      resolveEventPublicCachePolicy({ ...BASE_EVENT, signUpEnabled: false }, openMs - 2_000),
    ).toEqual({
      ttlSeconds: 30,
      staleWhileRevalidateSeconds: 120,
    });
  });

  it("preserves an already-set stricter Cloudflare-CDN-Cache-Control header in applyPublicCacheHeaders", () => {
    const headers = new Headers({
      "Cloudflare-CDN-Cache-Control": "public, max-age=8",
    });
    applyPublicCacheHeaders(headers, { ttlSeconds: 30, staleWhileRevalidateSeconds: 120 }, [
      PUBLIC_CACHE_TAGS.navigation,
      "event:annual-ball",
    ]);
    expect(headers.get("cloudflare-cdn-cache-control")).toBe("public, max-age=8");
    expect(headers.get("cache-control")).toBe("public, max-age=0");
    expect(headers.get("cache-tag")).toBe("navigation,event:annual-ball");
    expect(headers.get("vary")).toBe("Cookie");
  });

  it("computes auto-open delay accounting for edge cache age without letting skewed clocks loop", () => {
    const openAt = new Date("2026-05-01T12:00:00.000Z");
    const openMs = openAt.getTime();

    // Uncached page (cacheMaxAgeMs=0): uses exact server nowMs regardless of client clock skew.
    expect(
      computeRegistrationAutoOpenDelayMs(
        {
          canRegisterNow: false,
          nextSignupTime: openAt,
          nowMs: openMs - 15_000,
          cacheMaxAgeMs: 0,
        },
        openMs + 60_000,
      ),
    ).toBe(15_000 + AUTO_OPEN_SAFETY_BUFFER_MS);

    // 25-second-old cached response (rendered at -30s with 29s max-age, loaded at -5s):
    // must open right at +150ms (5_150ms delay), not 25.15 seconds late.
    expect(
      computeRegistrationAutoOpenDelayMs(
        {
          canRegisterNow: false,
          nextSignupTime: openAt,
          nowMs: openMs - 30_000,
          cacheMaxAgeMs: 29_000,
        },
        openMs - 5_000,
      ),
    ).toBe(5_000 + AUTO_OPEN_SAFETY_BUFFER_MS);

    // Skewed-fast client clock on a cached response clamps cache age to cacheMaxAgeMs.
    expect(
      computeRegistrationAutoOpenDelayMs(
        {
          canRegisterNow: false,
          nextSignupTime: openAt,
          nowMs: openMs - 30_000,
          cacheMaxAgeMs: 29_000,
        },
        openMs + 300_000,
      ),
    ).toBe(1_000 + AUTO_OPEN_SAFETY_BUFFER_MS);

    // Skewed-slow client clock never delays beyond server remaining time.
    expect(
      computeRegistrationAutoOpenDelayMs(
        {
          canRegisterNow: false,
          nextSignupTime: openAt,
          nowMs: openMs - 30_000,
          cacheMaxAgeMs: 29_000,
        },
        openMs - 120_000,
      ),
    ).toBe(30_000 + AUTO_OPEN_SAFETY_BUFFER_MS);

    expect(
      computeRegistrationAutoOpenDelayMs(
        {
          canRegisterNow: true,
          nextSignupTime: openAt,
          nowMs: openMs - 15_000,
        },
        openMs - 15_000,
      ),
    ).toBeNull();

    expect(
      computeRegistrationAutoOpenDelayMs(
        {
          canRegisterNow: false,
          nextSignupTime: openAt,
          nowMs: openMs - AUTO_OPEN_MAX_DELAY_MS - 1,
        },
        openMs - AUTO_OPEN_MAX_DELAY_MS - 1,
      ),
    ).toBeNull();

    expect(
      computeRegistrationAutoOpenDelayMs(
        {
          canRegisterNow: false,
          nextSignupTime: openAt,
          nowMs: openMs,
        },
        openMs,
      ),
    ).toBeNull();
  });

  it("validates event schedule and registration window ordering", () => {
    const start = new Date("2026-05-15T18:00:00.000Z");
    const end = new Date("2026-05-15T22:00:00.000Z");

    expect(
      validateEventRegistrationTiming({
        eventDateStart: start,
        eventDateEnd: end,
        signUpEnabled: true,
        signUpOpenMembers: new Date("2026-05-01T12:00:00.000Z"),
        signUpOpenOthers: new Date("2026-05-02T12:00:00.000Z"),
        signUpDeadline: new Date("2026-05-10T12:00:00.000Z"),
        signUpCancellingDeadline: new Date("2026-05-09T12:00:00.000Z"),
      }),
    ).toBe(true);

    // End before start is invalid.
    expect(
      validateEventRegistrationTiming({
        eventDateStart: end,
        eventDateEnd: start,
        signUpEnabled: false,
        signUpOpenMembers: null,
        signUpOpenOthers: null,
        signUpDeadline: null,
        signUpCancellingDeadline: null,
      }),
    ).toBe(false);

    // Members opening after deadline is invalid when signup is enabled.
    expect(
      validateEventRegistrationTiming({
        eventDateStart: start,
        eventDateEnd: end,
        signUpEnabled: true,
        signUpOpenMembers: new Date("2026-05-11T12:00:00.000Z"),
        signUpOpenOthers: null,
        signUpDeadline: new Date("2026-05-10T12:00:00.000Z"),
        signUpCancellingDeadline: null,
      }),
    ).toBe(false);

    // Opening after eventDateEnd (when signUpDeadline is unset) is invalid.
    expect(
      validateEventRegistrationTiming({
        eventDateStart: start,
        eventDateEnd: end,
        signUpEnabled: true,
        signUpOpenMembers: null,
        signUpOpenOthers: new Date("2026-05-16T00:00:00.000Z"),
        signUpDeadline: null,
        signUpCancellingDeadline: null,
      }),
    ).toBe(false);
  });
});
