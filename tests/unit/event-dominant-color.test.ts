import { describe, expect, it } from "vitest";
import {
  computeDominantHexColorFromRgba,
  normalizeHexColor,
} from "@/features/events/dominant-color";

describe("Event dominant background color", () => {
  it("normalizes valid 6-digit hex colors and rejects malformed values", () => {
    expect(normalizeHexColor("#4A6B8C")).toBe("#4a6b8c");
    expect(normalizeHexColor("  #ff00aa  ")).toBe("#ff00aa");
    expect(normalizeHexColor("#fff")).toBeNull();
    expect(normalizeHexColor("red")).toBeNull();
    expect(normalizeHexColor("")).toBeNull();
    expect(normalizeHexColor(null)).toBeNull();
  });

  it("picks the dominant cluster without muddying contrasting regions and skips transparent pixels", () => {
    // 10 deep-blue pixels, 3 bright-red pixels, and 20 fully transparent white pixels.
    const bytes: number[] = [];
    for (let i = 0; i < 10; i++) bytes.push(20, 40, 180, 255);
    for (let i = 0; i < 3; i++) bytes.push(220, 30, 30, 255);
    for (let i = 0; i < 20; i++) bytes.push(255, 255, 255, 0);

    expect(computeDominantHexColorFromRgba(new Uint8ClampedArray(bytes))).toBe("#1428b4");
  });

  it("returns null when all pixels are transparent", () => {
    const bytes = new Uint8ClampedArray([255, 0, 0, 0, 0, 255, 0, 64]);
    expect(computeDominantHexColorFromRgba(bytes)).toBeNull();
  });
});
