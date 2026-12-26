import { afterEach, describe, expect, it, vi } from "vitest";
import {
  notificationRecipientsLoaderDeps,
  validateNotificationRecipientsSearch,
} from "@/components/admin/notification-recipients-panel";
import { uploadScopedAsset } from "@/lib/uploads";
import {
  AdminIdSchema,
  AdminListPageSchema,
  normalizePagination,
  resolvePaginationBounds,
  runBatchedDbPage,
  runBatchedPaginatedQuery,
} from "@/platform/database/pagination";
import {
  formatHelsinkiDateDot,
  formatHelsinkiDateTimeDot,
  formatHelsinkiIsoDateTime,
  formatHelsinkiLocaleDate,
  formatHelsinkiTime,
} from "@/platform/i18n/helsinki-time";

describe("database pagination helpers", () => {
  it("normalizes page and pageSize within safe bounds", () => {
    expect(normalizePagination()).toEqual({ requestedPage: 1, pageSize: 25 });
    expect(normalizePagination({ page: 0, pageSize: 0 })).toEqual({
      requestedPage: 1,
      pageSize: 1,
    });
    expect(normalizePagination({ page: 3.9, pageSize: 500 })).toEqual({
      requestedPage: 3,
      pageSize: 100,
    });
    expect(
      normalizePagination({ page: 2, pageSize: 80 }, { defaultPageSize: 12, maxPageSize: 60 }),
    ).toEqual({ requestedPage: 2, pageSize: 60 });
  });

  it("clamps page to totalPages and computes offset", () => {
    expect(resolvePaginationBounds(0, { page: 5, pageSize: 25 })).toEqual({
      totalCount: 0,
      page: 1,
      pageSize: 25,
      totalPages: 1,
      offset: 0,
    });
    expect(resolvePaginationBounds(51, { page: 9, pageSize: 25 })).toEqual({
      totalCount: 51,
      page: 3,
      pageSize: 25,
      totalPages: 3,
      offset: 50,
    });
  });

  it("batches count and rows queries via runBatchedDbPage and clamps out-of-range pages", async () => {
    const countQuery = { _: { result: [{ total: 25 }], dialect: "sqlite" as const } } as never;
    const makeRowsQuery = (label: string) =>
      Object.assign(Promise.resolve([label]), {
        _: { result: [label], dialect: "sqlite" as const },
      }) as never;

    const batch = vi.fn(async () => [[{ total: 25 }], ["initial:10:10"]]);
    const inRange = await runBatchedDbPage({ batch } as never, {
      page: 2,
      pageSize: 10,
      countQuery,
      buildRowsQuery: ({ limit, offset }) => makeRowsQuery(`rows:${limit}:${offset}`),
    });
    expect(inRange).toEqual({
      items: ["initial:10:10"],
      totalCount: 25,
      page: 2,
      pageSize: 10,
      totalPages: 3,
    });
    expect(batch).toHaveBeenCalledTimes(1);

    const outOfRangeBatch = vi.fn(async () => [[{ total: 25 }], []]);
    const outOfRange = await runBatchedDbPage({ batch: outOfRangeBatch } as never, {
      page: 7,
      pageSize: 10,
      countQuery,
      buildRowsQuery: ({ limit, offset }) => makeRowsQuery(`clamped:${limit}:${offset}`),
    });
    expect(outOfRange).toEqual({
      items: ["clamped:10:20"],
      totalCount: 25,
      page: 3,
      pageSize: 10,
      totalPages: 3,
    });
    expect(outOfRangeBatch).toHaveBeenCalledTimes(1);
  });

  it("avoids second read in runBatchedPaginatedQuery when page is within bounds", async () => {
    const fetchPage = vi.fn(async () => ["fallback"]);
    const result = await runBatchedPaginatedQuery({
      page: 2,
      pageSize: 10,
      fetchInitial: async ({ limit, offset }) => ({
        totalCount: 25,
        items: [`initial:${limit}:${offset}`],
      }),
      fetchPage,
    });
    expect(result).toEqual({
      items: ["initial:10:10"],
      totalCount: 25,
      page: 2,
      pageSize: 10,
      totalPages: 3,
    });
    expect(fetchPage).not.toHaveBeenCalled();
  });

  it("falls back to fetchPage in runBatchedPaginatedQuery when requested page exceeds totalPages", async () => {
    const fetchPage = vi.fn(async ({ limit, offset }) => [`clamped:${limit}:${offset}`]);
    const result = await runBatchedPaginatedQuery({
      page: 7,
      pageSize: 10,
      fetchInitial: async () => ({ totalCount: 25, items: [] }),
      fetchPage,
    });
    expect(result).toEqual({
      items: ["clamped:10:20"],
      totalCount: 25,
      page: 3,
      pageSize: 10,
      totalPages: 3,
    });
    expect(fetchPage).toHaveBeenCalledWith({ limit: 10, offset: 20 });
  });

  it("validates shared AdminIdSchema and AdminListPageSchema", () => {
    expect(AdminIdSchema.parse({ id: "rec_1" })).toEqual({ id: "rec_1" });
    expect(() => AdminIdSchema.parse({ id: "" })).toThrow();
    expect(AdminListPageSchema.parse({ query: "  hello  ", page: 2, pageSize: 50 })).toEqual({
      query: "hello",
      page: 2,
      pageSize: 50,
    });
  });
});

describe("centralized Helsinki date formatters", () => {
  it("formats UTC instants consistently in Europe/Helsinki (DST and winter)", () => {
    const winter = new Date("2026-01-05T08:04:09.000Z"); // UTC+2 -> 10:04:09
    const summer = new Date("2026-07-15T12:30:05.000Z"); // UTC+3 -> 15:30:05

    expect(formatHelsinkiDateDot(winter)).toBe("05.01.2026");
    expect(formatHelsinkiDateDot(winter, { pad: false })).toBe("5.1.2026");
    expect(formatHelsinkiDateTimeDot(winter)).toBe("05.01.2026 10:04");
    expect(formatHelsinkiDateTimeDot(summer, { pad: false, includeYear: false })).toBe(
      "15.7 15:30",
    );
    expect(formatHelsinkiDateTimeDot(winter, { pad: false, includeSeconds: true })).toBe(
      "5.1.2026 10:04:09",
    );
    expect(formatHelsinkiIsoDateTime(winter)).toBe("2026-01-05 10:04");
    expect(formatHelsinkiIsoDateTime(summer)).toBe("2026-07-15 15:30");
    expect(formatHelsinkiTime(summer, "en-GB")).toBe("15:30");
    expect(formatHelsinkiTime(summer, "fi-FI")).toBe("15.30");
    expect(formatHelsinkiLocaleDate(winter, "sv")).toContain("2026");
  });
});

describe("uploadScopedAsset", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sanitizes unsafe filename extensions before presigning and finalizes cleanly", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({ url, init });
        if (url === "/api/v1/uploads/presign") {
          return new Response(
            JSON.stringify({
              url: "https://storage.example/upload",
              uploadToken: "tok_1",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (url === "https://storage.example/upload") {
          return new Response(null, { status: 200 });
        }
        return new Response(
          JSON.stringify({
            storageKey: "editor/test.jpg",
            url: "/media/editor/test.jpg",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    const file = new File(["bytes"], "photo.../../evil!$.png?x=1", { type: "image/png" });
    const finalized = await uploadScopedAsset({
      scope: "editor",
      keyPrefix: "editor/test-",
      file,
      fallbackExtension: "jpg",
      fallbackContentType: "image/jpeg",
      errors: {
        presign: "presign error",
        put: "put error",
        finalize: "finalize error",
      },
    });

    expect(finalized.storageKey).toBe("editor/test.jpg");
    const presignBody = JSON.parse(String(calls[0]?.init?.body ?? "{}")) as {
      relativeKey: string;
    };
    expect(presignBody.relativeKey).toMatch(/^editor\/test-[a-f0-9-]+\.jpg$/);
  });
});

describe("notification recipients search helpers", () => {
  it("normalizes recipient search params and loader deps", () => {
    const parsed = validateNotificationRecipientsSearch({
      recipientQ: "  board@example.org ",
      recipientActive: "paused",
      recipientPage: "3",
    });
    expect(parsed).toEqual({
      recipientQ: "board@example.org",
      recipientActive: "paused",
      recipientPage: 3,
    });
    expect(notificationRecipientsLoaderDeps(parsed)).toEqual({
      query: "board@example.org",
      active: "paused",
      page: 3,
    });
    expect(
      validateNotificationRecipientsSearch({
        recipientQ: "   ",
        recipientActive: "invalid",
        recipientPage: "1",
      }),
    ).toEqual({});
  });
});
