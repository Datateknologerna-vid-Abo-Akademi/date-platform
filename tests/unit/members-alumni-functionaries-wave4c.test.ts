import { describe, expect, it } from "vitest";
import { computeSubscriptionExpiryFromPlan } from "@/features/members/subscription-payment-draft";
import { buildPhoneSearchVariants } from "@/features/members/validation";

describe("Wave 4C unit helpers: subscription expiry and phone search variants", () => {
  describe("computeSubscriptionExpiryFromPlan", () => {
    it("returns lifetime when the plan does not expire", () => {
      expect(
        computeSubscriptionExpiryFromPlan("2026-09-01", {
          doesExpire: false,
          renewalScale: null,
          renewalPeriod: null,
        }),
      ).toEqual({ lifetime: true, dateExpires: "" });
    });

    it("adds days, months, and years with calendar clamping", () => {
      expect(
        computeSubscriptionExpiryFromPlan("2026-09-01", {
          doesExpire: true,
          renewalScale: "day",
          renewalPeriod: 30,
        }),
      ).toEqual({ lifetime: false, dateExpires: "2026-10-01" });

      expect(
        computeSubscriptionExpiryFromPlan("2026-01-31", {
          doesExpire: true,
          renewalScale: "month",
          renewalPeriod: 1,
        }),
      ).toEqual({ lifetime: false, dateExpires: "2026-02-28" });

      expect(
        computeSubscriptionExpiryFromPlan("2024-01-31", {
          doesExpire: true,
          renewalScale: "month",
          renewalPeriod: 1,
        }),
      ).toEqual({ lifetime: false, dateExpires: "2024-02-29" });

      expect(
        computeSubscriptionExpiryFromPlan("2024-02-29", {
          doesExpire: true,
          renewalScale: "year",
          renewalPeriod: 1,
        }),
      ).toEqual({ lifetime: false, dateExpires: "2025-02-28" });

      expect(
        computeSubscriptionExpiryFromPlan("2026-09-15T12:00:00.000Z", {
          doesExpire: true,
          renewalScale: "year",
          renewalPeriod: 2,
        }),
      ).toEqual({ lifetime: false, dateExpires: "2028-09-15" });
    });

    it("handles missing or invalid dates and periods gracefully", () => {
      expect(
        computeSubscriptionExpiryFromPlan("invalid-date", {
          doesExpire: true,
          renewalScale: "year",
          renewalPeriod: 1,
        }),
      ).toEqual({ lifetime: false, dateExpires: "" });

      expect(
        computeSubscriptionExpiryFromPlan("2026-09-01", {
          doesExpire: true,
          renewalScale: "year",
          renewalPeriod: null,
        }),
      ).toEqual({ lifetime: false, dateExpires: "" });
    });
  });

  describe("buildPhoneSearchVariants", () => {
    it("normalizes Finnish 0 and +358 phone numbers with punctuation", () => {
      expect(buildPhoneSearchVariants("040-123 4567")).toEqual(
        expect.arrayContaining(["0401234567", "401234567", "358401234567"]),
      );
      expect(buildPhoneSearchVariants("+358 40 123 4567")).toEqual(
        expect.arrayContaining(["358401234567", "0401234567", "401234567"]),
      );
    });

    it("ignores non-phone text and very short digit strings", () => {
      expect(buildPhoneSearchVariants("ada@abo.fi")).toEqual([]);
      expect(buildPhoneSearchVariants("123")).toEqual([]);
      expect(buildPhoneSearchVariants("Ada 0401234567")).toEqual([]);
    });
  });
});
