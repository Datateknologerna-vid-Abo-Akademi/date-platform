import { describe, expect, it } from "vitest";
import {
  formatFinnishReferenceNumber,
  generateFinnishReferenceNumber,
  isValidFinnishReferenceNumber,
  resolveSelectionPriceCents,
} from "@/features/billing/reference";

describe("Finnish 7-3-1 bank reference numbers (Django billing parity)", () => {
  it("generates valid checksummed reference numbers", () => {
    // Well-known Finnish 7-3-1 reference test vector: base 123456 -> check digit 1 -> 1234561
    expect(generateFinnishReferenceNumber("123456")).toBe("1234561");
    expect(isValidFinnishReferenceNumber("1234561")).toBe(true);
    expect(isValidFinnishReferenceNumber("1234562")).toBe(false);

    // Strips leading zeros before checksum calculation
    expect(generateFinnishReferenceNumber("00123456")).toBe("1234561");
  });

  it("formats reference numbers in right-aligned groups of 5 digits", () => {
    expect(formatFinnishReferenceNumber("1234561")).toBe("12 34561");
    expect(formatFinnishReferenceNumber("1234567890")).toBe("12345 67890");
  });

  it("resolves fixed and selection-based event prices in euro cents", () => {
    expect(
      resolveSelectionPriceCents({
        basePriceCents: 1500,
        priceSelector: null,
        selectionPrices: {},
        attendeePreferences: {},
      }),
    ).toBe(1500);

    expect(
      resolveSelectionPriceCents({
        basePriceCents: 1500,
        priceSelector: "ticket_tier",
        selectionPrices: { Alkohol: 2200, Alkoholfritt: 1800 },
        attendeePreferences: { ticket_tier: "Alkoholfritt" },
      }),
    ).toBe(1800);

    expect(() =>
      resolveSelectionPriceCents({
        basePriceCents: 1500,
        priceSelector: "ticket_tier",
        selectionPrices: { Alkohol: 2200 },
        attendeePreferences: { ticket_tier: "Unknown" },
      }),
    ).toThrow(/No configured price/);
  });
});
