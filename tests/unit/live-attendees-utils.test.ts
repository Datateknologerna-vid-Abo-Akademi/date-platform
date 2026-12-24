import { describe, expect, it } from "vitest";
import {
  computeReconnectDelayMs,
  INITIAL_BACKOFF_MS,
  insertLiveAttendeeSorted,
  MAX_BACKOFF_MS,
  MIN_RECONNECT_DELAY_MS,
  type PublicAttendeeItem,
} from "@/features/events/use-live-attendees";

function makeAttendee(nr: number): PublicAttendeeItem {
  return {
    id: `att_${nr}`,
    attendeeNr: nr,
    displayName: `Attendee ${nr}`,
    anonymous: false,
    publicPreferences: {},
    createdAt: "2026-12-24T12:00:00.000Z",
  };
}

describe("useLiveAttendees pure helpers", () => {
  describe("computeReconnectDelayMs", () => {
    it("applies equal jitter in [0.5x, 1.0x] of backoffMs", () => {
      expect(computeReconnectDelayMs(1_000, 0)).toBe(500);
      expect(computeReconnectDelayMs(1_000, 0.5)).toBe(750);
      expect(computeReconnectDelayMs(1_000, 1)).toBe(1_000);

      expect(computeReconnectDelayMs(4_000, 0)).toBe(2_000);
      expect(computeReconnectDelayMs(4_000, 0.25)).toBe(2_500);
      expect(computeReconnectDelayMs(4_000, 1)).toBe(4_000);

      expect(computeReconnectDelayMs(MAX_BACKOFF_MS, 0)).toBe(15_000);
      expect(computeReconnectDelayMs(MAX_BACKOFF_MS, 1)).toBe(MAX_BACKOFF_MS);
    });

    it("clamps backoffMs and randomValue within safe bounds", () => {
      expect(computeReconnectDelayMs(100, 0)).toBe(MIN_RECONNECT_DELAY_MS);
      expect(computeReconnectDelayMs(0, 0.5)).toBe(MIN_RECONNECT_DELAY_MS);
      expect(computeReconnectDelayMs(120_000, 1)).toBe(MAX_BACKOFF_MS);
      expect(computeReconnectDelayMs(2_000, -5)).toBe(1_000);
      expect(computeReconnectDelayMs(2_000, 5)).toBe(2_000);
      expect(computeReconnectDelayMs(Number.NaN, Number.NaN)).toBe(
        Math.round(INITIAL_BACKOFF_MS * 0.75),
      );
    });

    it("spreads delays across the equal-jitter window for concurrent reconnectors", () => {
      const samples = [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1].map((r) =>
        computeReconnectDelayMs(2_000, r),
      );
      expect(new Set(samples).size).toBe(samples.length);
      for (const delay of samples) {
        expect(delay).toBeGreaterThanOrEqual(1_000);
        expect(delay).toBeLessThanOrEqual(2_000);
      }
    });
  });

  describe("insertLiveAttendeeSorted", () => {
    it("handles empty list and O(1) ordered append fast path", () => {
      const first = insertLiveAttendeeSorted([], makeAttendee(10));
      expect(first.map((a) => a.attendeeNr)).toEqual([10]);

      const second = insertLiveAttendeeSorted(first, makeAttendee(20));
      expect(second.map((a) => a.attendeeNr)).toEqual([10, 20]);

      const third = insertLiveAttendeeSorted(second, makeAttendee(30));
      expect(third.map((a) => a.attendeeNr)).toEqual([10, 20, 30]);
    });

    it("suppresses duplicates at head, middle, and tail without allocating a new array", () => {
      const initial = [makeAttendee(10), makeAttendee(20), makeAttendee(30)];

      expect(insertLiveAttendeeSorted(initial, makeAttendee(10))).toBe(initial);
      expect(insertLiveAttendeeSorted(initial, makeAttendee(20))).toBe(initial);
      expect(insertLiveAttendeeSorted(initial, makeAttendee(30))).toBe(initial);
    });

    it("inserts out-of-order arrivals at exact sorted positions via binary search", () => {
      const initial = [makeAttendee(20), makeAttendee(40), makeAttendee(60)];

      const withHead = insertLiveAttendeeSorted(initial, makeAttendee(10));
      expect(withHead.map((a) => a.attendeeNr)).toEqual([10, 20, 40, 60]);

      const withMiddle = insertLiveAttendeeSorted(withHead, makeAttendee(30));
      expect(withMiddle.map((a) => a.attendeeNr)).toEqual([10, 20, 30, 40, 60]);

      const withBeforeTail = insertLiveAttendeeSorted(withMiddle, makeAttendee(50));
      expect(withBeforeTail.map((a) => a.attendeeNr)).toEqual([10, 20, 30, 40, 50, 60]);
    });

    it("maintains strict ascending order and deduplication across 200 shuffled arrivals", () => {
      const expected = Array.from({ length: 200 }, (_, i) => (i + 1) * 10);
      // Deterministic permutation + duplicate injections.
      const incoming = [
        ...expected.filter((_, i) => i % 3 === 2),
        ...expected.filter((_, i) => i % 3 === 0),
        ...expected.filter((_, i) => i % 3 === 1),
        10,
        500,
        2000,
      ];

      let list: PublicAttendeeItem[] = [];
      for (const nr of incoming) {
        list = insertLiveAttendeeSorted(list, makeAttendee(nr));
      }
      expect(list.map((a) => a.attendeeNr)).toEqual(expected);
    });
  });
});
