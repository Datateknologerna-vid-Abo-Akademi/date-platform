import { describe, expect, it } from "vitest";
import { APP_FI, APP_SV } from "@/features/admin/lexicon";

function placeholders(value: string): string[] {
  return Array.from(value.matchAll(/\{[a-zA-Z]+\}/g), (match) => match[0]).sort();
}

describe("admin app lexicon parity", () => {
  it("has the same keys in Swedish and Finnish", () => {
    expect(Object.keys(APP_SV).sort()).toEqual(Object.keys(APP_FI).sort());
  });

  it("preserves template placeholders across translations", () => {
    for (const [key, sv] of Object.entries(APP_SV)) {
      expect(placeholders(APP_FI[key] ?? ""), key).toEqual(placeholders(sv));
    }
  });

  it("contains no em or en dashes", () => {
    for (const [key, value] of Object.entries({ ...APP_SV, ...APP_FI })) {
      expect(value.includes("\u2014") || value.includes("\u2013"), key).toBe(false);
    }
  });
});
