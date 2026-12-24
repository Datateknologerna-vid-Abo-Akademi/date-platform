import { AssociationConfigSchema } from "@associations/schema";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LunchWidget } from "@/components/home/LunchWidget";
import type { PlatformEnv } from "@/platform/env";
import {
  extractLunchRestaurantSlug,
  filterLunchWidgetData,
  LUNCH_CACHE_TTL_SECONDS,
  LUNCH_ERROR_CACHE_TTL_SECONDS,
  LUNCH_MAX_STALE_AGE_MS,
  LUNCH_RETENTION_TTL_SECONDS,
  loadAssociationLunchMenu,
  parseLunchWidgetPayload,
  toSafeLunchMenuUrl,
} from "@/platform/lunch";
import { TEST_ASSOCIATIONS as ASSOCIATIONS } from "../fixtures/associations";

const REALISTIC_TURKU_PAYLOAD = {
  screen: null,
  language: "sv",
  day: "2026-12-21",
  today: false,
  day_label: "Nästa lunch:",
  date: "Måndag 21.12.",
  restaurants: [
    {
      id: 2900,
      name: "Aurum",
      url: "https://lunchmenu.fi/sv/lunchlistor/abo/aurum",
      distance: "310 m",
      hours: "10:30–14:00",
      price: "3,10€",
      rows: [
        {
          type: "offer",
          name: "Normal lunch",
          price: null,
          details: "Lunchtider: 10:30–14:00",
        },
        {
          type: "meal",
          food: "Kyckling massaman curry, jasminris",
          price: null,
          in_offer: true,
          late_lunch: false,
          diets: [
            { shorthand: "G", description: "Glutenfri" },
            { shorthand: "M", description: "Mjölkfri" },
          ],
          diets_text: " (Glutenfri, Mjölkfri)",
        },
        {
          type: "sides",
          text: "Salladsbuffé och bröd ingår",
        },
        {
          type: "unknown_future_row_type",
          note: "should be ignored without breaking the widget",
        },
      ],
      more_rows: [
        {
          type: "offer",
          name: "Kvällslunch",
          price: "3,10€",
          details: "",
        },
        {
          type: "meal",
          food: "Krämig räksoppa med krutonger",
          price: "2,95€",
          in_offer: true,
          late_lunch: true,
          diets: [{ shorthand: "L", description: "Laktosfri" }],
        },
      ],
      more_count: 1,
      more_text: "1 rätt till",
    },
  ],
  more: {
    url: "https://lunchmenu.fi/sv/lunchlistor/abo/2026/12/21/?student=1#lat=60.45650&lng=22.27970",
    link_url: "https://lunchmenu.fi/sv/lunchlistor/abo/studentlunch/#lat=60.45650&lng=22.27970",
    text: "All studentlunch i Åbo",
    snippet_text: "Lunch i Åbo",
    snippet_url: "https://lunchmenu.fi/sv/lunchlistor/abo/idag",
  },
  credit_url: "https://lunchmenu.fi/sv/lunchlistor/abo/idag",
  messages: {
    title: "Studentlunch",
    late_lunch: "Sen lunch",
    none: "Ingen studentlunch i närheten idag eller de närmaste dagarna.",
    credit: "Lunch i Åbo: lunchmenu.fi",
  },
};

describe("lunch widget payload parsing and rendering", () => {
  it("parses real lunchmenu.fi payloads with offer, meal, sides, and more_rows", () => {
    const parsed = parseLunchWidgetPayload(REALISTIC_TURKU_PAYLOAD);
    expect(parsed).not.toBeNull();
    expect(parsed?.dayLabel).toBe("Nästa lunch:");
    expect(parsed?.date).toBe("Måndag 21.12.");
    expect(parsed?.title).toBe("Studentlunch");
    expect(parsed?.restaurants).toHaveLength(1);

    const aurum = parsed?.restaurants[0];
    expect(aurum?.name).toBe("Aurum");
    expect(aurum?.url).toBe("https://lunchmenu.fi/sv/lunchlistor/abo/aurum");
    expect(aurum?.rows).toHaveLength(3);
    expect(aurum?.rows[0]).toMatchObject({
      type: "offer",
      food: "Normal lunch",
      details: "Lunchtider: 10:30–14:00",
      price: null,
    });
    expect(aurum?.rows[1]).toMatchObject({
      type: "meal",
      food: "Kyckling massaman curry, jasminris",
      inOffer: true,
      diets: [
        { shorthand: "G", description: "Glutenfri" },
        { shorthand: "M", description: "Mjölkfri" },
      ],
    });
    expect(aurum?.rows[2]).toMatchObject({
      type: "sides",
      food: "Salladsbuffé och bröd ingår",
    });
    expect(aurum?.moreRows).toHaveLength(2);
    expect(aurum?.moreRows[0]).toMatchObject({
      type: "offer",
      food: "Kvällslunch",
      price: "3,10€",
    });
    expect(aurum?.moreRows[1]).toMatchObject({
      type: "meal",
      food: "Krämig räksoppa med krutonger",
      lateLunch: true,
      price: "2,95€",
    });
  });

  it("rejects unsafe URLs including credentials and control characters", () => {
    expect(toSafeLunchMenuUrl("https://lunchmenu.fi/sv/lunchlistor/abo/idag")).toBe(
      "https://lunchmenu.fi/sv/lunchlistor/abo/idag",
    );
    expect(toSafeLunchMenuUrl("https://user:pass@lunchmenu.fi/sv/lunchlistor/abo/idag")).toBeNull();
    expect(
      toSafeLunchMenuUrl("https://lunchmenu.fi/sv/lunchlistor/abo/idag\nX-Inject: 1"),
    ).toBeNull();
    expect(toSafeLunchMenuUrl("http://lunchmenu.fi/sv/lunchlistor/abo/idag")).toBeNull();
    expect(toSafeLunchMenuUrl("https://evil.example/lunch")).toBeNull();
    expect(toSafeLunchMenuUrl("javascript:alert(1)")).toBeNull();
  });

  it("caps oversized row lists and long strings instead of dropping the whole widget", () => {
    const manyRows = Array.from({ length: 60 }, (_, idx) => ({
      type: "meal",
      food: `Dish ${idx} ${"x".repeat(700)}`,
      diets: [],
    }));
    const parsed = parseLunchWidgetPayload({
      restaurants: [{ id: 1, name: "Big Buffet", rows: manyRows }],
      messages: { title: "Studentlunch" },
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.restaurants[0]?.rows).toHaveLength(40);
    expect(parsed?.restaurants[0]?.rows[0]?.food.length).toBe(600);
  });

  it("renders readable light-panel markup for dark-surface associations without scripts or iframes", () => {
    const parsed = parseLunchWidgetPayload(REALISTIC_TURKU_PAYLOAD);
    const html = renderToStaticMarkup(
      LunchWidget({
        association: ASSOCIATIONS.default,
        locale: "sv",
        lunchMenu: parsed,
      }),
    );

    expect(html).toContain("bg-white");
    expect(html).toContain("text-zinc-900");
    expect(html).not.toContain("bg-black/25");
    expect(html).not.toContain("text-zinc-100");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("<iframe");
    expect(html).toContain("Aurum");
    expect(html).toContain("Normal lunch");
    expect(html).toContain("Lunchtider: 10:30–14:00");
    expect(html).toContain("Kyckling massaman curry, jasminris");
    expect(html).toContain("Salladsbuffé och bröd ingår");
    expect(html).toContain("<details");
    expect(html).toContain("<summary");
    expect(html).toContain("1 rätt till");
    expect(html).toContain("Sen lunch");
    expect(html).toContain("All studentlunch i Åbo");
  });

  it("renders a clean fallback link when upstream data is unavailable", () => {
    const html = renderToStaticMarkup(
      LunchWidget({
        association: ASSOCIATIONS.default,
        locale: "sv",
        lunchMenu: null,
      }),
    );
    expect(html).toContain("Studentlunch");
    expect(html).toContain("Dagens studentlunch på lunchmenu.fi");
    expect(html).toContain("https://lunchmenu.fi/sv/lunchlistor/abo/idag");
  });

  it("extracts language-independent slugs and restricts restaurants by ID or slug per association", () => {
    expect(extractLunchRestaurantSlug("https://lunchmenu.fi/sv/lunchlistor/abo/aurum")).toBe(
      "aurum",
    );
    expect(extractLunchRestaurantSlug("https://lunchmenu.fi/en/lunch-lists/turku/aurum/")).toBe(
      "aurum",
    );
    expect(extractLunchRestaurantSlug("https://lunchmenu.fi/lounaslistat/turku/karen")).toBe(
      "karen",
    );

    const parsed = parseLunchWidgetPayload({
      restaurants: [
        { id: 2900, name: "Aurum", url: "https://lunchmenu.fi/sv/lunchlistor/abo/aurum" },
        { id: 2901, name: "Kåren", url: "https://lunchmenu.fi/sv/lunchlistor/abo/karen" },
        {
          id: 2902,
          name: "Assarin Ullakko",
          url: "https://lunchmenu.fi/sv/lunchlistor/abo/assarin-ullakko",
        },
        {
          id: 2903,
          name: "Deli Pharma",
          url: "https://lunchmenu.fi/sv/lunchlistor/abo/deli-pharma",
        },
      ],
      messages: { title: "Studentlunch" },
    });
    expect(parsed).not.toBeNull();
    if (!parsed) return;

    const included = filterLunchWidgetData(parsed, {
      includeRestaurants: ["AURUM", 2902],
      count: 5,
    });
    expect(included.restaurants.map((r) => r.name)).toEqual(["Aurum", "Assarin Ullakko"]);

    const excluded = filterLunchWidgetData(parsed, {
      excludeRestaurants: ["karen", 2903],
      count: 2,
    });
    expect(excluded.restaurants.map((r) => r.name)).toEqual(["Aurum", "Assarin Ullakko"]);

    const combined = filterLunchWidgetData(parsed, {
      includeRestaurants: ["aurum", "karen", "deli-pharma"],
      excludeRestaurants: ["karen"],
      count: 1,
    });
    expect(combined.restaurants.map((r) => r.name)).toEqual(["Aurum"]);

    const parsedAssoc = AssociationConfigSchema.parse({
      ...ASSOCIATIONS.default,
      lunch: {
        lat: 60.4565,
        lng: 22.2797,
        count: 3,
        includeRestaurants: ["aurum", 2901],
        excludeRestaurants: ["deli-pharma"],
      },
    });
    expect(parsedAssoc.lunch?.includeRestaurants).toEqual(["aurum", 2901]);
    expect(parsedAssoc.lunch?.excludeRestaurants).toEqual(["deli-pharma"]);
  });
});

interface MockD1CacheEntry {
  value: string;
  expiresAtMs: number;
  ttlSeconds: number;
}

function createMockD1CacheEnv() {
  const store = new Map<string, MockD1CacheEntry>();
  const db = {
    prepare(sql: string) {
      return {
        bind(...params: unknown[]) {
          return {
            async first<T>() {
              if (sql.includes("SELECT value FROM verification")) {
                const [id, _identifier, nowMs] = params as [string, string, number];
                const entry = store.get(id);
                if (!entry || entry.expiresAtMs <= nowMs) return null;
                return { value: entry.value } as T;
              }
              throw new Error(`Unexpected SQL first(): ${sql}`);
            },
            async run() {
              if (sql.includes("INSERT INTO verification")) {
                const [id, _identifier, value, expiresAtMs, createdAtMs] = params as [
                  string,
                  string,
                  string,
                  number,
                  number,
                ];
                store.set(id, {
                  value,
                  expiresAtMs,
                  ttlSeconds: Math.round((expiresAtMs - createdAtMs) / 1000),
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
  return { env: { DB: db } as Pick<PlatformEnv, "DB">, store };
}

function makeLunchResponse(restaurantName: string): Response {
  return new Response(
    JSON.stringify({
      day_label: "I dag",
      date: "Måndag 21.12.",
      restaurants: [
        {
          id: 2900,
          name: restaurantName,
          url: "https://lunchmenu.fi/sv/lunchlistor/abo/aurum",
        },
      ],
      messages: { title: "Studentlunch", credit: "Lunch i Åbo: lunchmenu.fi" },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

describe("loadAssociationLunchMenu SWR and negative caching", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("returns fresh D1 cache hits without invoking fetch", async () => {
    let nowMs = 1_700_000_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => nowMs);
    const { env, store } = createMockD1CacheEnv();

    const fetchMock = vi.fn(async () => makeLunchResponse("Aurum"));
    globalThis.fetch = fetchMock as typeof fetch;

    const first = await loadAssociationLunchMenu(env, ASSOCIATIONS.default, "sv");
    expect(first?.restaurants[0]?.name).toBe("Aurum");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const saved = Array.from(store.values())[0];
    expect(saved?.ttlSeconds).toBe(LUNCH_RETENTION_TTL_SECONDS);

    nowMs += (LUNCH_CACHE_TTL_SECONDS - 10) * 1000;
    const second = await loadAssociationLunchMenu(env, ASSOCIATIONS.default, "sv");
    expect(second).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns stale D1 data immediately and refreshes asynchronously via waitUntil", async () => {
    let nowMs = 1_700_000_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => nowMs);
    const { env } = createMockD1CacheEnv();

    let currentMenu = "Aurum v1";
    const fetchMock = vi.fn(async () => makeLunchResponse(currentMenu));
    globalThis.fetch = fetchMock as typeof fetch;

    const initial = await loadAssociationLunchMenu(env, ASSOCIATIONS.default, "sv");
    expect(initial?.restaurants[0]?.name).toBe("Aurum v1");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Advance past fresh TTL while staying within 1-hour D1 retention window.
    nowMs += (LUNCH_CACHE_TTL_SECONDS + 30) * 1000;
    currentMenu = "Aurum v2";

    const background: Promise<unknown>[] = [];
    const stale = await loadAssociationLunchMenu(env, ASSOCIATIONS.default, "sv", {
      waitUntil: (promise) => {
        background.push(promise);
      },
    });
    expect(stale?.restaurants[0]?.name).toBe("Aurum v1");
    expect(background).toHaveLength(1);

    await Promise.all(background);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const refreshed = await loadAssociationLunchMenu(env, ASSOCIATIONS.default, "sv");
    expect(refreshed?.restaurants[0]?.name).toBe("Aurum v2");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("writes a 60-second negative cache on upstream failure and recovers after expiry", async () => {
    let nowMs = 1_700_000_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => nowMs);
    const { env, store } = createMockD1CacheEnv();

    let shouldFail = true;
    const fetchMock = vi.fn(async () => {
      if (shouldFail) {
        return new Response("upstream error", { status: 503 });
      }
      return makeLunchResponse("Aurum Recovered");
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const first = await loadAssociationLunchMenu(env, ASSOCIATIONS.default, "sv");
    expect(first).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const saved = Array.from(store.values())[0];
    expect(saved?.ttlSeconds).toBe(LUNCH_ERROR_CACHE_TTL_SECONDS);

    // Second request inside the 60s negative-cache window must skip fetch.
    nowMs += (LUNCH_ERROR_CACHE_TTL_SECONDS - 15) * 1000;
    const second = await loadAssociationLunchMenu(env, ASSOCIATIONS.default, "sv");
    expect(second).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // After negative-cache expiry, fetch is retried and succeeds.
    shouldFail = false;
    nowMs += 20_000;
    const recovered = await loadAssociationLunchMenu(env, ASSOCIATIONS.default, "sv");
    expect(recovered?.restaurants[0]?.name).toBe("Aurum Recovered");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps serving stale data and suppresses retries for 60s when background refresh fails", async () => {
    let nowMs = 1_700_000_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => nowMs);
    const { env } = createMockD1CacheEnv();

    let shouldFail = false;
    const fetchMock = vi.fn(async () => {
      if (shouldFail) {
        throw new Error("timeout");
      }
      return makeLunchResponse("Aurum Cached");
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const initial = await loadAssociationLunchMenu(env, ASSOCIATIONS.default, "sv");
    expect(initial?.restaurants[0]?.name).toBe("Aurum Cached");

    // Stale hit triggers background refresh which fails.
    nowMs += (LUNCH_CACHE_TTL_SECONDS + 10) * 1000;
    shouldFail = true;
    const background: Promise<unknown>[] = [];
    const staleHit = await loadAssociationLunchMenu(env, ASSOCIATIONS.default, "sv", {
      waitUntil: (promise) => {
        background.push(promise);
      },
    });
    expect(staleHit?.restaurants[0]?.name).toBe("Aurum Cached");
    await Promise.all(background);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Within 60s backoff window, keep serving stale data with 0 new fetches.
    nowMs += 20_000;
    const backedOffBackground: Promise<unknown>[] = [];
    const duringBackoff = await loadAssociationLunchMenu(env, ASSOCIATIONS.default, "sv", {
      waitUntil: (promise) => {
        backedOffBackground.push(promise);
      },
    });
    expect(duringBackoff?.restaurants[0]?.name).toBe("Aurum Cached");
    expect(backedOffBackground).toHaveLength(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("enforces the 1-hour hard max stale ceiling across a 13-hour outage without renewing dataFetchedAt or TTL", async () => {
    const t0 = 1_700_000_000_000;
    let nowMs = t0;
    vi.spyOn(Date, "now").mockImplementation(() => nowMs);
    const { env, store } = createMockD1CacheEnv();

    let upstreamOnline = true;
    let restaurantName = "Aurum Original";
    const fetchMock = vi.fn(async () => {
      if (!upstreamOnline) {
        return new Response("service unavailable", { status: 503 });
      }
      return makeLunchResponse(restaurantName);
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const getStoredEnvelope = () => {
      const entry = Array.from(store.values())[0];
      expect(entry).toBeDefined();
      return {
        ttlSeconds: entry?.ttlSeconds,
        envelope: JSON.parse(entry?.value ?? "null") as {
          data: unknown;
          dataFetchedAt: number | null;
          failedAt: number | null;
        },
      };
    };

    // Initial successful fetch at t0.
    const initial = await loadAssociationLunchMenu(env, ASSOCIATIONS.default, "sv");
    expect(initial?.restaurants[0]?.name).toBe("Aurum Original");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getStoredEnvelope()).toMatchObject({
      ttlSeconds: LUNCH_RETENTION_TTL_SECONDS,
      envelope: { dataFetchedAt: t0, failedAt: null },
    });

    // Upstream goes down for 13 hours.
    upstreamOnline = false;

    // At 10 minutes: stale data is still served, background refresh fails,
    // dataFetchedAt stays pinned to t0, and cache TTL shrinks to 3000s (50 min left).
    nowMs = t0 + 10 * 60 * 1000;
    const bg10: Promise<unknown>[] = [];
    const at10m = await loadAssociationLunchMenu(env, ASSOCIATIONS.default, "sv", {
      waitUntil: (promise) => {
        bg10.push(promise);
      },
    });
    expect(at10m?.restaurants[0]?.name).toBe("Aurum Original");
    expect(bg10).toHaveLength(1);
    await Promise.all(bg10);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(getStoredEnvelope()).toMatchObject({
      ttlSeconds: 50 * 60,
      envelope: { dataFetchedAt: t0, failedAt: nowMs },
    });

    // Inside 60s error backoff after 10m failure: stale data served with 0 upstream calls.
    nowMs = t0 + 10 * 60 * 1000 + 25_000;
    const bg10Backoff: Promise<unknown>[] = [];
    const at10mBackoff = await loadAssociationLunchMenu(env, ASSOCIATIONS.default, "sv", {
      waitUntil: (promise) => {
        bg10Backoff.push(promise);
      },
    });
    expect(at10mBackoff?.restaurants[0]?.name).toBe("Aurum Original");
    expect(bg10Backoff).toHaveLength(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // At 30 minutes: stale data still served, background refresh fails,
    // dataFetchedAt still t0, cache TTL shrinks to 1800s (30 min left).
    nowMs = t0 + 30 * 60 * 1000;
    const bg30: Promise<unknown>[] = [];
    const at30m = await loadAssociationLunchMenu(env, ASSOCIATIONS.default, "sv", {
      waitUntil: (promise) => {
        bg30.push(promise);
      },
    });
    expect(at30m?.restaurants[0]?.name).toBe("Aurum Original");
    expect(bg30).toHaveLength(1);
    await Promise.all(bg30);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(getStoredEnvelope()).toMatchObject({
      ttlSeconds: 30 * 60,
      envelope: { dataFetchedAt: t0, failedAt: nowMs },
    });

    // At 59m 30s: still within 1h stale ceiling, remaining TTL floors at 60s backoff TTL.
    nowMs = t0 + 59 * 60 * 1000 + 30_000;
    const bg59: Promise<unknown>[] = [];
    const at59m30s = await loadAssociationLunchMenu(env, ASSOCIATIONS.default, "sv", {
      waitUntil: (promise) => {
        bg59.push(promise);
      },
    });
    expect(at59m30s?.restaurants[0]?.name).toBe("Aurum Original");
    expect(bg59).toHaveLength(1);
    await Promise.all(bg59);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(getStoredEnvelope()).toMatchObject({
      ttlSeconds: LUNCH_ERROR_CACHE_TTL_SECONDS,
      envelope: { dataFetchedAt: t0, failedAt: nowMs },
    });

    // At 60m 10s: past max stale age while still inside the 60s error backoff window
    // from 59m 30s. Must return null immediately without serving expired data or calling fetch.
    nowMs = t0 + LUNCH_MAX_STALE_AGE_MS + 10_000;
    const at60m10s = await loadAssociationLunchMenu(env, ASSOCIATIONS.default, "sv", {
      waitUntil: () => {
        throw new Error("should not schedule background refresh during backoff");
      },
    });
    expect(at60m10s).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(4);

    // At 61 minutes: past max stale age and backoff expired. Must attempt foreground refresh,
    // fail to null, scrub expired data from D1 cache, and write a 60s negative cache entry.
    nowMs = t0 + 61 * 60 * 1000;
    const bg61: Promise<unknown>[] = [];
    const at61m = await loadAssociationLunchMenu(env, ASSOCIATIONS.default, "sv", {
      waitUntil: (promise) => {
        bg61.push(promise);
      },
    });
    expect(at61m).toBeNull();
    expect(bg61).toHaveLength(0);
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(getStoredEnvelope()).toEqual({
      ttlSeconds: LUNCH_ERROR_CACHE_TTL_SECONDS,
      envelope: { data: null, dataFetchedAt: null, failedAt: nowMs },
    });

    // Repeated failures every 5 minutes all the way to 13 hours must never serve expired data
    // and must keep enforcing 60s negative backoff with 60s TTL.
    let expectedFetches = 5;
    for (let minutes = 65; minutes <= 13 * 60; minutes += 5) {
      nowMs = t0 + minutes * 60 * 1000;
      const result = await loadAssociationLunchMenu(env, ASSOCIATIONS.default, "sv", {
        waitUntil: () => {
          throw new Error("expired outage should not schedule stale waitUntil refresh");
        },
      });
      expectedFetches += 1;
      expect(result).toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(expectedFetches);
      expect(getStoredEnvelope()).toEqual({
        ttlSeconds: LUNCH_ERROR_CACHE_TTL_SECONDS,
        envelope: { data: null, dataFetchedAt: null, failedAt: nowMs },
      });

      // Verify 60s negative backoff suppresses retries 30s later.
      nowMs += 30_000;
      const duringOutageBackoff = await loadAssociationLunchMenu(env, ASSOCIATIONS.default, "sv");
      expect(duringOutageBackoff).toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(expectedFetches);
    }

    // Recovery after 13 hours once upstream returns 200 again.
    upstreamOnline = true;
    restaurantName = "Aurum Recovered After 13h";
    nowMs = t0 + 13 * 60 * 60 * 1000 + 2 * 60 * 1000;
    const recovered = await loadAssociationLunchMenu(env, ASSOCIATIONS.default, "sv");
    expectedFetches += 1;
    expect(recovered?.restaurants[0]?.name).toBe("Aurum Recovered After 13h");
    expect(fetchMock).toHaveBeenCalledTimes(expectedFetches);
    expect(getStoredEnvelope()).toMatchObject({
      ttlSeconds: LUNCH_RETENTION_TTL_SECONDS,
      envelope: { dataFetchedAt: nowMs, failedAt: null },
    });

    // Fresh cache hit after recovery performs 0 additional fetches.
    nowMs += 60_000;
    const freshAfterRecovery = await loadAssociationLunchMenu(env, ASSOCIATIONS.default, "sv");
    expect(freshAfterRecovery?.restaurants[0]?.name).toBe("Aurum Recovered After 13h");
    expect(fetchMock).toHaveBeenCalledTimes(expectedFetches);
  });

  it("drops stale fallback without waitUntil when a failing foreground refresh crosses max stale age", async () => {
    const t0 = 1_700_000_000_000;
    let nowMs = t0;
    vi.spyOn(Date, "now").mockImplementation(() => nowMs);
    const { env, store } = createMockD1CacheEnv();

    let shouldFail = false;
    const fetchMock = vi.fn(async () => {
      if (shouldFail) {
        // Simulate fetch taking 1s and crossing the 1-hour stale ceiling before failing.
        nowMs += 1_000;
        throw new Error("timeout");
      }
      return makeLunchResponse("Aurum Foreground");
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const initial = await loadAssociationLunchMenu(env, ASSOCIATIONS.default, "sv");
    expect(initial?.restaurants[0]?.name).toBe("Aurum Foreground");

    // 500ms before the 1-hour ceiling, without waitUntil, refresh fails 500ms past the ceiling.
    shouldFail = true;
    nowMs = t0 + LUNCH_MAX_STALE_AGE_MS - 500;
    const expiredResult = await loadAssociationLunchMenu(env, ASSOCIATIONS.default, "sv");
    expect(expiredResult).toBeNull();

    const saved = Array.from(store.values())[0];
    expect(saved?.ttlSeconds).toBe(LUNCH_ERROR_CACHE_TTL_SECONDS);
    expect(JSON.parse(saved?.value ?? "null")).toEqual({
      data: null,
      dataFetchedAt: null,
      failedAt: t0 + LUNCH_MAX_STALE_AGE_MS + 500,
    });
  });
});
