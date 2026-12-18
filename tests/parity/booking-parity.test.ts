import { describe, expect, it } from "vitest";
import {
  acceptedRoomBookingCodes,
  BOOKING_CODE_GRACE_MS,
  BOOKING_MAX_DURATION_MS,
  BOOKING_PAST_GRACE_MS,
  checkRoomBookingCode,
  deriveBookingCancelCode,
  deriveBookingSessionToken,
  deriveRoomBookingCode,
  generateBookingIcs,
  validateBookingWindow,
  validateRoomBookableHours,
} from "@/features/booking/validation";

describe("Booking parity (codes, grace windows, availability, ICS)", () => {
  const secret = "booking-test-secret";

  it("derives independent 6-digit codes per room and generation, preserving leading zeros", async () => {
    const codeA1 = await deriveRoomBookingCode(secret, "room-1", 1);
    const codeA2 = await deriveRoomBookingCode(secret, "room-1", 2);
    const codeB1 = await deriveRoomBookingCode(secret, "room-2", 1);

    expect(codeA1).toMatch(/^\d{6}$/);
    expect(codeA2).toMatch(/^\d{6}$/);
    expect(codeB1).toMatch(/^\d{6}$/);
    expect(codeA1).not.toBe(codeA2);
    expect(codeA1).not.toBe(codeB1);
    // Deterministic for same inputs
    expect(await deriveRoomBookingCode(secret, "room-1", 1)).toBe(codeA1);
  });

  it("accepts previous generation code only within the 15-minute grace window and rejects clock skew", async () => {
    const rotatedAt = new Date("2026-10-10T12:00:00Z");
    const room = { id: "sauna", codeGeneration: 2, rotatedAt };
    const gen1 = await deriveRoomBookingCode(secret, "sauna", 1);
    const gen2 = await deriveRoomBookingCode(secret, "sauna", 2);

    // At 0s and 14m59s: both gen2 and gen1 are accepted
    expect(await acceptedRoomBookingCodes(secret, room, rotatedAt)).toEqual([gen2, gen1]);
    expect(
      await checkRoomBookingCode(
        secret,
        room,
        `  ${gen1}  `,
        new Date(rotatedAt.getTime() + BOOKING_CODE_GRACE_MS - 1_000),
      ),
    ).toBe(true);

    // At exact 15m boundary: grace window closed
    expect(
      await acceptedRoomBookingCodes(
        secret,
        room,
        new Date(rotatedAt.getTime() + BOOKING_CODE_GRACE_MS),
      ),
    ).toEqual([gen2]);
    expect(
      await checkRoomBookingCode(
        secret,
        room,
        gen1,
        new Date(rotatedAt.getTime() + BOOKING_CODE_GRACE_MS),
      ),
    ).toBe(false);

    // Clock skew (rotatedAt in the future): negative elapsed must NOT revive old code
    expect(
      await checkRoomBookingCode(secret, room, gen1, new Date(rotatedAt.getTime() - 1_000)),
    ).toBe(false);

    // Generation 1 never has a predecessor
    expect(
      await acceptedRoomBookingCodes(
        secret,
        { id: "sauna", codeGeneration: 1, rotatedAt },
        rotatedAt,
      ),
    ).toHaveLength(1);
  });

  it("derives distinct session tokens per generation and 12-hex-char cancel codes", async () => {
    const tok1 = await deriveBookingSessionToken(secret, "sauna", 1);
    const tok2 = await deriveBookingSessionToken(secret, "sauna", 2);
    expect(tok1).toMatch(/^[0-9a-f]{64}$/);
    expect(tok1).not.toBe(tok2);

    const cancel1 = await deriveBookingCancelCode(secret, "bk-1");
    const cancel2 = await deriveBookingCancelCode(secret, "bk-2");
    expect(cancel1).toMatch(/^[0-9a-f]{12}$/);
    expect(cancel1).not.toBe(cancel2);
  });

  it("validates room bookable hours, past grace, max duration, closures before overlaps, and touching intervals", () => {
    expect(validateRoomBookableHours(null, null)).toEqual({ ok: true });
    expect(validateRoomBookableHours(480, null)).toEqual({
      ok: false,
      code: "incomplete_bookable_hours",
    });
    expect(validateRoomBookableHours(1080, 480)).toEqual({
      ok: false,
      code: "invalid_bookable_hours",
    });

    const now = new Date("2026-10-10T09:00:00Z"); // 12:00 Europe/Helsinki (UTC+3)

    // 9 minutes in the past is allowed (within 10-minute grace)
    expect(
      validateBookingWindow({
        isNew: true,
        title: "Board sync",
        bookerName: "Ada",
        hasAuthor: true,
        startsAt: new Date(now.getTime() - (BOOKING_PAST_GRACE_MS - 60_000)),
        endsAt: new Date(now.getTime() + 60 * 60_000),
        closures: [],
        existingBookings: [],
        now,
      }),
    ).toEqual({ ok: true });

    // 11 minutes in the past is refused for new bookings, allowed for existing edits
    expect(
      validateBookingWindow({
        isNew: true,
        title: "Late entry",
        bookerName: "Ada",
        hasAuthor: true,
        startsAt: new Date(now.getTime() - (BOOKING_PAST_GRACE_MS + 60_000)),
        endsAt: new Date(now.getTime() + 60 * 60_000),
        closures: [],
        existingBookings: [],
        now,
      }),
    ).toEqual({ ok: false, code: "start_in_past" });

    // Bookable hours: 08:00 (480) - 20:00 (1200) Helsinki time
    // 18:00Z = 21:00 Helsinki -> rejected
    expect(
      validateBookingWindow({
        isNew: true,
        title: "Late evening",
        bookerName: "Ada",
        hasAuthor: true,
        startsAt: new Date("2026-10-10T16:00:00Z"),
        endsAt: new Date("2026-10-10T18:00:00Z"),
        bookableFromMinutes: 8 * 60,
        bookableUntilMinutes: 20 * 60,
        closures: [],
        existingBookings: [],
        now,
      }),
    ).toEqual({ ok: false, code: "outside_bookable_hours" });

    // Exceeding 7-day max duration is refused
    expect(
      validateBookingWindow({
        isNew: true,
        title: "Too long",
        bookerName: "Ada",
        hasAuthor: true,
        startsAt: new Date(now.getTime() + 60_000),
        endsAt: new Date(now.getTime() + BOOKING_MAX_DURATION_MS + 120_000),
        closures: [],
        existingBookings: [],
        now,
      }),
    ).toEqual({ ok: false, code: "exceeds_max_duration" });

    // Closure wins over overlapping booking when both conflict
    const slot = {
      startsAt: new Date("2026-10-10T11:00:00Z"),
      endsAt: new Date("2026-10-10T13:00:00Z"),
    };
    expect(
      validateBookingWindow({
        isNew: true,
        title: "Conflict",
        bookerName: "Ada",
        hasAuthor: true,
        ...slot,
        closures: [slot],
        existingBookings: [slot],
        now,
      }),
    ).toEqual({ ok: false, code: "room_closed" });

    // Touching intervals (end === newStart) do not overlap
    expect(
      validateBookingWindow({
        isNew: true,
        title: "Back-to-back",
        bookerName: "Ada",
        hasAuthor: true,
        startsAt: new Date("2026-10-10T13:00:00Z"),
        endsAt: new Date("2026-10-10T15:00:00Z"),
        closures: [],
        existingBookings: [slot],
        now,
      }),
    ).toEqual({ ok: true });
  });

  it("generates RFC 5545 METHOD:PUBLISH ICS invites with folding and no ATTENDEE/ORGANIZER/VALARM", () => {
    const ics = generateBookingIcs({
      bookingId: "bk-42",
      roomName: "Kansliet, Arken; B313",
      title: "Very long meeting title ".repeat(6).trim(),
      description: "Line 1\nLine 2; with, commas",
      startsAt: new Date("2026-10-10T15:00:00Z"),
      endsAt: new Date("2026-10-10T17:00:00Z"),
      host: "datateknologerna.org",
      dtstamp: new Date("2026-10-10T10:00:00Z"),
    });

    expect(ics).toContain("METHOD:PUBLISH\r\n");
    expect(ics).toContain("UID:booking-bk-42@datateknologerna.org\r\n");
    expect(ics).toContain("DTSTART:20261010T150000Z\r\n");
    expect(ics).toContain("DTEND:20261010T170000Z\r\n");
    expect(ics).toContain("LOCATION:Kansliet\\, Arken\\; B313\r\n");
    expect(ics).toContain("DESCRIPTION:Line 1\\nLine 2\\; with\\, commas\r\n");
    expect(ics).not.toContain("ATTENDEE");
    expect(ics).not.toContain("ORGANIZER");
    expect(ics).not.toContain("VALARM");

    // Every line <= 75 UTF-8 octets
    const encoder = new TextEncoder();
    for (const line of ics.split("\r\n")) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    }
  });
});
