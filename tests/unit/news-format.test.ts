import { describe, expect, it } from "vitest";
import { formatNewsPublishedAt } from "@/components/news/news-format";

describe("formatNewsPublishedAt", () => {
  const date = new Date("2026-12-14T21:50:00Z");

  it("matches Django's Swedish, Finnish, and English publication formats", () => {
    expect(formatNewsPublishedAt(date, "sv")).toBe("14 december 2026 23:50");
    expect(formatNewsPublishedAt(date, "fi")).toBe("14. joulukuuta 2026 kello 23.50");
    expect(formatNewsPublishedAt(date, "en")).toBe("Dec. 14, 2026, 11:50 p.m.");
  });
});
