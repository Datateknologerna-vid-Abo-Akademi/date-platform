import { env } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PlatformEnv } from "@/platform/env";
import { loadAssociationLunchMenu } from "@/platform/lunch";
import { TEST_ASSOCIATIONS as ASSOCIATIONS } from "../fixtures/associations";

const testEnv = env as unknown as PlatformEnv;

describe("Lunch widget Workers runtime", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("uses Workers-compatible redirect: manual, parses real offer/meal/sides rows, and caches in KV", async () => {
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
              hours: "10:30–14:00",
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

    // Second call should hit KV cache rather than refetching upstream.
    const second = await loadAssociationLunchMenu(testEnv, assoc, "sv");
    expect(second).toEqual(first);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects 3xx redirect responses without following them or caching failure", async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(null, {
        status: 302,
        headers: { location: "https://evil.example/redirect" },
      });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const assoc = {
      ...ASSOCIATIONS.default,
      id: "lunchredir",
    };

    const result = await loadAssociationLunchMenu(testEnv, assoc, "en");
    expect(result).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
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

    // Changing the filter uses a distinct KV cache key rather than returning stale results.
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
});
