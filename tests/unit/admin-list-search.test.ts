import { describe, expect, it } from "vitest";
import { parseAdminPageParam, patchAdminListSearch } from "@/components/admin/list-search";

type SampleSearch = {
  q?: string;
  status?: "all" | "active" | "pending";
  joined?: "any" | "30d" | "year";
  year?: number;
  page?: number;
};

const DEFAULTS = {
  status: "all",
  joined: "any",
} as const;

describe("admin list search helpers", () => {
  it("parses positive page parameters above 1 and drops page 1 or invalid input", () => {
    expect(parseAdminPageParam(undefined)).toBeUndefined();
    expect(parseAdminPageParam("")).toBeUndefined();
    expect(parseAdminPageParam("abc")).toBeUndefined();
    expect(parseAdminPageParam(0)).toBeUndefined();
    expect(parseAdminPageParam(1)).toBeUndefined();
    expect(parseAdminPageParam("1")).toBeUndefined();
    expect(parseAdminPageParam(-3)).toBeUndefined();
    expect(parseAdminPageParam(Number.NaN)).toBeUndefined();
    expect(parseAdminPageParam(2)).toBe(2);
    expect(parseAdminPageParam("4")).toBe(4);
    expect(parseAdminPageParam(3.9)).toBe(3);
  });

  it("merges patches, resets page by default, and strips empty or default values", () => {
    const prev: SampleSearch = {
      q: "alice",
      status: "active",
      joined: "30d",
      year: 2024,
      page: 3,
    };

    expect(
      patchAdminListSearch(
        prev,
        { status: "all", q: "", year: undefined },
        { defaultValues: DEFAULTS },
      ),
    ).toEqual({
      joined: "30d",
    });
  });

  it("preserves page when resetPage is false and strips page <= 1", () => {
    const prev: SampleSearch = { q: "bob", page: 2 };

    expect(
      patchAdminListSearch(prev, { page: 3 }, { resetPage: false, defaultValues: DEFAULTS }),
    ).toEqual({
      q: "bob",
      page: 3,
    });

    expect(
      patchAdminListSearch(prev, { page: 1 }, { resetPage: false, defaultValues: DEFAULTS }),
    ).toEqual({
      q: "bob",
    });

    expect(
      patchAdminListSearch(prev, { page: 0 }, { resetPage: false, defaultValues: DEFAULTS }),
    ).toEqual({
      q: "bob",
    });
  });

  it("resets page even if the patch did not mention page when resetPage is true", () => {
    const prev: SampleSearch = { q: "carol", page: 5 };
    expect(patchAdminListSearch(prev, { status: "pending" }, { defaultValues: DEFAULTS })).toEqual({
      q: "carol",
      status: "pending",
    });
  });

  it("does not mutate the previous search object", () => {
    const prev: SampleSearch = { q: "dave", status: "active", page: 2 };
    const next = patchAdminListSearch(prev, { status: "all" }, { defaultValues: DEFAULTS });

    expect(next).toEqual({ q: "dave" });
    expect(prev).toEqual({ q: "dave", status: "active", page: 2 });
  });
});
