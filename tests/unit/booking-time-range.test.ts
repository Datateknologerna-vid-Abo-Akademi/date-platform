import { describe, expect, it } from "vitest";
import {
  addDays,
  bookingRangeFromIso,
  bookingRangeLocals,
  EMPTY_BOOKING_RANGE,
  formatBookingRange,
} from "@/features/booking/time-range-helpers";
import { helsinkiLocalToIso } from "@/platform/i18n/helsinki-time";

describe("booking time range", () => {
  it("shows the end date only when the range crosses Helsinki midnight", () => {
    const start = new Date("2027-01-01T21:00:00Z");
    expect(formatBookingRange(start, new Date("2027-01-01T21:30:00Z"), "en-GB")).toMatch(
      /23:00 - 23:30$/,
    );
    expect(formatBookingRange(start, new Date("2027-01-01T22:30:00Z"), "en-GB")).toMatch(
      /23:00 - Sat.*2027 00:30$/,
    );
  });
  it("adds days across month and year boundaries", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("converts Helsinki wall-clock values to UTC in summer and winter", () => {
    expect(helsinkiLocalToIso("2026-07-01T12:00")).toBe("2026-07-01T09:00:00.000Z");
    expect(helsinkiLocalToIso("2026-01-15T12:00")).toBe("2026-01-15T10:00:00.000Z");
  });

  it("handles the spring DST boundary", () => {
    expect(helsinkiLocalToIso("2026-03-29T04:00")).toBe("2026-03-29T01:00:00.000Z");
  });

  it("composes same-day, overnight, and multi-day ranges", () => {
    expect(
      bookingRangeLocals({
        ...EMPTY_BOOKING_RANGE,
        date: "2026-07-01",
        startTime: "10:00",
        endTime: "12:00",
      }),
    ).toEqual({ startsAtLocal: "2026-07-01T10:00", endsAtLocal: "2026-07-01T12:00" });

    expect(
      bookingRangeLocals({
        ...EMPTY_BOOKING_RANGE,
        date: "2026-07-01",
        startTime: "22:00",
        endTime: "02:00",
        overnight: true,
      }),
    ).toEqual({ startsAtLocal: "2026-07-01T22:00", endsAtLocal: "2026-07-02T02:00" });

    expect(
      bookingRangeLocals({
        ...EMPTY_BOOKING_RANGE,
        date: "2026-07-01",
        startTime: "10:00",
        endTime: "12:00",
        multiDay: true,
        endDate: "2026-07-03",
      }),
    ).toEqual({ startsAtLocal: "2026-07-01T10:00", endsAtLocal: "2026-07-03T12:00" });
  });

  it("rebuilds the form state from stored timestamps", () => {
    expect(bookingRangeFromIso("2026-07-01T09:00:00Z", "2026-07-01T11:00:00Z")).toMatchObject({
      date: "2026-07-01",
      startTime: "12:00",
      endTime: "14:00",
      overnight: false,
      multiDay: false,
    });
    expect(bookingRangeFromIso("2026-07-01T19:00:00Z", "2026-07-02T01:00:00Z")).toMatchObject({
      overnight: true,
      multiDay: false,
    });
    expect(bookingRangeFromIso("2026-07-01T07:00:00Z", "2026-07-03T09:00:00Z")).toMatchObject({
      overnight: false,
      multiDay: true,
      endDate: "2026-07-03",
    });
  });
});
