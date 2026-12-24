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
  LUNCH_KV_RETENTION_TTL_SECONDS,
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

interface MockKvEntry {
  value: string;
  expirationTtl?: number;
}

function createMockKvEnv() {
  const store = new Map<string, MockKvEntry>();
  const env = {
    CACHE: {
      get: vi.fn(async (key: string, type?: string) => {
        const entry = store.get(key);
        if (!entry) return null;
        return type === "json" ? JSON.parse(entry.value) : entry.value;
      }),
      put: vi.fn(async (key: string, value: string, options?: { expirationTtl?: number }) => {
        store.set(key, { value, expirationTtl: options?.expirationTtl });
      }),
    },
  } as unknown as Pick<PlatformEnv, "CACHE">;
  return { env, store };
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

  it("returns fresh KV cache hits without invoking fetch", async () => {
    let nowMs = 1_700_000_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => nowMs);
    const { env, store } = createMockKvEnv();

    const fetchMock = vi.fn(async () => makeLunchResponse("Aurum"));
    globalThis.fetch = fetchMock as typeof fetch;

    const first = await loadAssociationLunchMenu(env, ASSOCIATIONS.default, "sv");
    expect(first?.restaurants[0]?.name).toBe("Aurum");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const saved = Array.from(store.values())[0];
    expect(saved?.expirationTtl).toBe(LUNCH_KV_RETENTION_TTL_SECONDS);

    nowMs += (LUNCH_CACHE_TTL_SECONDS - 10) * 1000;
    const second = await loadAssociationLunchMenu(env, ASSOCIATIONS.default, "sv");
    expect(second).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns stale KV data immediately and refreshes asynchronously via waitUntil", async () => {
    let nowMs = 1_700_000_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => nowMs);
    const { env } = createMockKvEnv();

    let currentMenu = "Aurum v1";
    const fetchMock = vi.fn(async () => makeLunchResponse(currentMenu));
    globalThis.fetch = fetchMock as typeof fetch;

    const initial = await loadAssociationLunchMenu(env, ASSOCIATIONS.default, "sv");
    expect(initial?.restaurants[0]?.name).toBe("Aurum v1");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Advance past fresh TTL while staying within 1-hour KV retention window.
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
    const { env, store } = createMockKvEnv();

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
    expect(saved?.expirationTtl).toBe(LUNCH_ERROR_CACHE_TTL_SECONDS);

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
    const { env } = createMockKvEnv();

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
});
