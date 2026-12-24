import { applyD1Migrations, env } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { APP_CACHE_IDENTIFIER, toD1CacheRowId } from "@/platform/cache/d1-cache";
import type { PlatformEnv } from "@/platform/env";
import {
  LUNCH_COLD_MISS_TIMEOUT_MS,
  LUNCH_ERROR_CACHE_TTL_SECONDS,
  LUNCH_RETENTION_TTL_SECONDS,
  loadAssociationLunchMenu,
} from "@/platform/lunch";
import { TEST_ASSOCIATIONS as ASSOCIATIONS } from "../fixtures/associations";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

async function readStoredLunchRow(cacheKey: string) {
  const row = await testEnv.DB.prepare(
    "SELECT value, expires_at FROM verification WHERE id = ? AND identifier = ?",
  )
    .bind(toD1CacheRowId(cacheKey), APP_CACHE_IDENTIFIER)
    .first<{ value: string; expires_at: number }>();
  if (!row) return null;
  return {
    expiresAt: row.expires_at,
    envelope: JSON.parse(row.value) as {
      data: unknown;
      dataFetchedAt: number | null;
      failedAt: number | null;
    },
  };
}

describe("Lunch widget Workers runtime", () => {
  const originalFetch = globalThis.fetch;

  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("uses Workers-compatible redirect: manual, parses real offer/meal/sides rows, and caches in D1", async () => {
    const seenRequests: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      // Validate RequestInit directly against the real workerd Request constructor so
      // incompatible options like `redirect: "error"` fail this test loudly.
      const constructed = new Request(url, init);
      expect(constructed.redirect).toBe("manual");
      seenRequests.push({ url, init });
      return new Response(
        JSON.stringify({
          day_label: "Nästa lunch:",
          date: "Måndag 21.12.",
          restaurants: [
            {
              id: 2900,
              name: "Aurum",
              url: "https://lunchmenu.fi/sv/lunchlistor/abo/aurum",
              distance: "310 m",
              hours: "10:30-14:00",
              price: "3,10€",
              rows: [
                { type: "offer", name: "Normal lunch", price: null, details: "" },
                {
                  type: "meal",
                  food: "Kyckling massaman curry",
                  price: null,
                  in_offer: true,
                  late_lunch: false,
                  diets: [{ shorthand: "G", description: "Glutenfri" }],
                },
                { type: "sides", text: "Salladsbuffé" },
              ],
              more_rows: [],
              more_count: 0,
              more_text: null,
            },
          ],
          more: {
            link_url: "https://lunchmenu.fi/sv/lunchlistor/abo/studentlunch/",
            text: "All studentlunch i Åbo",
          },
          credit_url: "https://lunchmenu.fi/sv/lunchlistor/abo/idag",
          messages: { title: "Studentlunch", credit: "Lunch i Åbo: lunchmenu.fi" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const assoc = {
      ...ASSOCIATIONS.default,
      id: "lunchtest",
    };

    const first = await loadAssociationLunchMenu(testEnv, assoc, "sv");
    expect(first).not.toBeNull();
    expect(first?.restaurants).toHaveLength(1);
    expect(first?.restaurants[0]?.rows.map((r) => r.type)).toEqual(["offer", "meal", "sides"]);
    expect(seenRequests).toHaveLength(1);
    const firstRequest = seenRequests[0];
    expect(firstRequest).toBeDefined();
    const requestUrl = new URL(firstRequest?.url ?? "");
    expect(requestUrl.origin).toBe("https://lunchmenu.fi");
    expect(requestUrl.pathname).toBe("/api/v1/student-widget/");
    expect(requestUrl.searchParams.get("lang")).toBe("sv");
    expect(requestUrl.searchParams.get("source")).toBe("example.org/");

    // Second call should hit D1 cache rather than refetching upstream.
    const second = await loadAssociationLunchMenu(testEnv, assoc, "sv");
    expect(second).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects 3xx redirect responses without following them and negative-caches the failure for 60s", async () => {
    let nowMs = 1_700_000_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => nowMs);

    let shouldSucceed = false;
    const fetchMock = vi.fn(async () => {
      if (!shouldSucceed) {
        return new Response(null, {
          status: 302,
          headers: { location: "https://evil.example/redirect" },
        });
      }
      return new Response(
        JSON.stringify({
          day_label: "I dag",
          date: "Måndag 21.12.",
          restaurants: [
            { id: 2900, name: "Aurum", url: "https://lunchmenu.fi/sv/lunchlistor/abo/aurum" },
          ],
          messages: { title: "Student lunch" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const assoc = {
      ...ASSOCIATIONS.default,
      id: "lunchredir",
    };

    const first = await loadAssociationLunchMenu(testEnv, assoc, "en");
    expect(first).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Within the 60-second negative-cache window, do not re-hit the failing upstream.
    nowMs += 30_000;
    const second = await loadAssociationLunchMenu(testEnv, assoc, "en");
    expect(second).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // After the 60-second negative-cache window expires, retry and recover.
    shouldSucceed = true;
    nowMs += 35_000;
    const recovered = await loadAssociationLunchMenu(testEnv, assoc, "en");
    expect(recovered?.restaurants.map((r) => r.name)).toEqual(["Aurum"]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("enforces the cold-miss timeout via AbortSignal.timeout and falls back cleanly to null", async () => {
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      throw new DOMException("The operation timed out.", "TimeoutError");
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const assoc = {
      ...ASSOCIATIONS.default,
      id: "lunchtimeout",
    };

    const result = await loadAssociationLunchMenu(testEnv, assoc, "sv");
    expect(result).toBeNull();
    expect(timeoutSpy).toHaveBeenCalledWith(LUNCH_COLD_MISS_TIMEOUT_MS);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Negative cache suppresses immediate retry after timeout.
    const retry = await loadAssociationLunchMenu(testEnv, assoc, "sv");
    expect(retry).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("serves stale D1 data immediately and refreshes asynchronously via waitUntil", async () => {
    let nowMs = 1_700_100_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => nowMs);

    let restaurantName = "Aurum Morning";
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          day_label: "I dag",
          date: "Tisdag 22.12.",
          restaurants: [
            {
              id: 2900,
              name: restaurantName,
              url: "https://lunchmenu.fi/sv/lunchlistor/abo/aurum",
            },
          ],
          messages: { title: "Studentlunch" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const assoc = {
      ...ASSOCIATIONS.default,
      id: "lunchswr",
    };

    const initial = await loadAssociationLunchMenu(testEnv, assoc, "sv");
    expect(initial?.restaurants[0]?.name).toBe("Aurum Morning");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Move past the 5-minute fresh TTL while staying within the 1-hour D1 retention window.
    nowMs += 6 * 60 * 1000;
    restaurantName = "Aurum Refreshed";

    const backgroundTasks: Promise<unknown>[] = [];
    const staleHit = await loadAssociationLunchMenu(testEnv, assoc, "sv", {
      waitUntil: (promise) => {
        backgroundTasks.push(promise);
      },
    });
    expect(staleHit?.restaurants[0]?.name).toBe("Aurum Morning");
    expect(backgroundTasks).toHaveLength(1);

    await Promise.all(backgroundTasks);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Subsequent call gets the refreshed D1 entry with zero upstream fetches.
    const afterRefresh = await loadAssociationLunchMenu(testEnv, assoc, "sv");
    expect(afterRefresh?.restaurants[0]?.name).toBe("Aurum Refreshed");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("fetches up to 10 upstream restaurants when per-association filters are configured and caches filtered results", async () => {
    const seenUrls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      seenUrls.push(url);
      return new Response(
        JSON.stringify({
          day_label: "I dag",
          date: "Måndag 21.12.",
          restaurants: [
            { id: 2900, name: "Aurum", url: "https://lunchmenu.fi/sv/lunchlistor/abo/aurum" },
            { id: 2901, name: "Kåren", url: "https://lunchmenu.fi/sv/lunchlistor/abo/karen" },
            {
              id: 2902,
              name: "Assarin Ullakko",
              url: "https://lunchmenu.fi/sv/lunchlistor/abo/assarin-ullakko",
            },
          ],
          messages: { title: "Studentlunch" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const assoc = {
      ...ASSOCIATIONS.default,
      id: "lunchfilter",
      lunch: {
        lat: 60.4565,
        lng: 22.2797,
        count: 2,
        includeRestaurants: ["karen", 2902],
      },
    };

    const filtered = await loadAssociationLunchMenu(testEnv, assoc, "sv");
    expect(filtered?.restaurants.map((r) => r.name)).toEqual(["Kåren", "Assarin Ullakko"]);
    expect(seenUrls).toHaveLength(1);
    expect(new URL(seenUrls[0] ?? "").searchParams.get("count")).toBe("10");

    // Changing the filter uses a distinct D1 cache key rather than returning stale results.
    const narrower = await loadAssociationLunchMenu(
      testEnv,
      {
        ...assoc,
        lunch: {
          lat: 60.4565,
          lng: 22.2797,
          count: 2,
          includeRestaurants: ["karen"],
        },
      },
      "sv",
    );
    expect(narrower?.restaurants.map((r) => r.name)).toEqual(["Kåren"]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("caps stale serving at 1 hour across a prolonged 13-hour outage in real D1 and recovers on 200", async () => {
    const t0 = 1_700_200_000_000;
    let nowMs = t0;
    vi.spyOn(Date, "now").mockImplementation(() => nowMs);

    let upstreamOnline = true;
    let restaurantName = "Aurum Runtime Initial";
    const fetchMock = vi.fn(async () => {
      if (!upstreamOnline) {
        return new Response("upstream outage", { status: 503 });
      }
      return new Response(
        JSON.stringify({
          day_label: "I dag",
          date: "Onsdag 23.12.",
          restaurants: [
            {
              id: 2900,
              name: restaurantName,
              url: "https://lunchmenu.fi/sv/lunchlistor/abo/aurum",
            },
          ],
          messages: { title: "Studentlunch" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const assoc = {
      ...ASSOCIATIONS.default,
      id: "lunchoutage13h",
    };
    const cacheKey = `lunch:student:v4:${assoc.id}:sv:${assoc.lunch?.lat}:${assoc.lunch?.lng}:${assoc.lunch?.count}`;

    const initial = await loadAssociationLunchMenu(testEnv, assoc, "sv");
    expect(initial?.restaurants[0]?.name).toBe("Aurum Runtime Initial");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const storedInitial = await readStoredLunchRow(cacheKey);
    expect(storedInitial?.expiresAt).toBe(t0 + LUNCH_RETENTION_TTL_SECONDS * 1000);
    expect(storedInitial?.envelope.dataFetchedAt).toBe(t0);
    expect(storedInitial?.envelope.failedAt).toBeNull();

    upstreamOnline = false;

    // 10 min: serves stale data, background refresh fails, dataFetchedAt unchanged, TTL shrinks to 3000s.
    nowMs = t0 + 10 * 60 * 1000;
    const bg10: Promise<unknown>[] = [];
    const at10m = await loadAssociationLunchMenu(testEnv, assoc, "sv", {
      waitUntil: (promise) => {
        bg10.push(promise);
      },
    });
    expect(at10m?.restaurants[0]?.name).toBe("Aurum Runtime Initial");
    await Promise.all(bg10);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const storedAt10m = await readStoredLunchRow(cacheKey);
    expect(storedAt10m?.expiresAt).toBe(nowMs + 50 * 60 * 1000);
    expect(storedAt10m?.envelope.dataFetchedAt).toBe(t0);
    expect(storedAt10m?.envelope.failedAt).toBe(nowMs);

    // 10m + 20s: error backoff prevents another upstream call while serving stale data.
    nowMs = t0 + 10 * 60 * 1000 + 20_000;
    const at10mBackoff = await loadAssociationLunchMenu(testEnv, assoc, "sv", {
      waitUntil: () => {
        throw new Error("should not refresh during 60s error backoff");
      },
    });
    expect(at10mBackoff?.restaurants[0]?.name).toBe("Aurum Runtime Initial");
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // 30 min: serves stale data, background refresh fails, dataFetchedAt still t0, TTL shrinks to 1800s.
    nowMs = t0 + 30 * 60 * 1000;
    const bg30: Promise<unknown>[] = [];
    const at30m = await loadAssociationLunchMenu(testEnv, assoc, "sv", {
      waitUntil: (promise) => {
        bg30.push(promise);
      },
    });
    expect(at30m?.restaurants[0]?.name).toBe("Aurum Runtime Initial");
    await Promise.all(bg30);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const storedAt30m = await readStoredLunchRow(cacheKey);
    expect(storedAt30m?.expiresAt).toBe(nowMs + 30 * 60 * 1000);
    expect(storedAt30m?.envelope.dataFetchedAt).toBe(t0);
    expect(storedAt30m?.envelope.failedAt).toBe(nowMs);

    // 61 min: past 1-hour hard stale limit -> must return null and scrub stale payload.
    nowMs = t0 + 61 * 60 * 1000;
    const at61m = await loadAssociationLunchMenu(testEnv, assoc, "sv", {
      waitUntil: () => {
        throw new Error("should not use waitUntil once stale data is expired");
      },
    });
    expect(at61m).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(4);
    const storedAt61m = await readStoredLunchRow(cacheKey);
    expect(storedAt61m?.expiresAt).toBe(nowMs + LUNCH_ERROR_CACHE_TTL_SECONDS * 1000);
    expect(storedAt61m?.envelope).toEqual({
      data: null,
      dataFetchedAt: null,
      failedAt: nowMs,
    });

    // 61m + 20s: 60s negative backoff suppresses upstream call.
    nowMs += 20_000;
    expect(await loadAssociationLunchMenu(testEnv, assoc, "sv")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(4);

    // Simulate repeated outage probes across 13 hours (every 60 minutes).
    let expectedFetches = 4;
    for (let hour = 2; hour <= 13; hour++) {
      nowMs = t0 + hour * 60 * 60 * 1000;
      const result = await loadAssociationLunchMenu(testEnv, assoc, "sv");
      expectedFetches += 1;
      expect(result).toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(expectedFetches);
      const storedAtHour = await readStoredLunchRow(cacheKey);
      expect(storedAtHour?.expiresAt).toBe(nowMs + LUNCH_ERROR_CACHE_TTL_SECONDS * 1000);

      // Confirm 60s backoff holds after each failed probe.
      nowMs += 30_000;
      expect(await loadAssociationLunchMenu(testEnv, assoc, "sv")).toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(expectedFetches);
    }

    // Recovery after 13 hours once upstream returns 200 again.
    upstreamOnline = true;
    restaurantName = "Aurum Runtime Recovered";
    nowMs = t0 + 13 * 60 * 60 * 1000 + 2 * 60 * 1000;
    const recovered = await loadAssociationLunchMenu(testEnv, assoc, "sv");
    expectedFetches += 1;
    expect(recovered?.restaurants[0]?.name).toBe("Aurum Runtime Recovered");
    expect(fetchMock).toHaveBeenCalledTimes(expectedFetches);
    const storedRecovered = await readStoredLunchRow(cacheKey);
    expect(storedRecovered?.expiresAt).toBe(nowMs + LUNCH_RETENTION_TTL_SECONDS * 1000);

    // Fresh cache hit after recovery skips upstream fetch.
    nowMs += 60_000;
    const cachedAfterRecovery = await loadAssociationLunchMenu(testEnv, assoc, "sv");
    expect(cachedAfterRecovery?.restaurants[0]?.name).toBe("Aurum Runtime Recovered");
    expect(fetchMock).toHaveBeenCalledTimes(expectedFetches);
  });
});
