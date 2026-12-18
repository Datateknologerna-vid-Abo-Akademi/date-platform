import { describe, expect, it } from "vitest";
import { generateBookingIcs } from "@/features/booking/validation";

describe("Booking ICS parity (STATUS:CONFIRMED and cancellation URL)", () => {
  it("always includes STATUS:CONFIRMED and omits URL when cancelUrl is not set", () => {
    const ics = generateBookingIcs({
      bookingId: "bk-1",
      roomName: "Kansliet",
      title: "Board meeting",
      description: "Weekly agenda",
      startsAt: new Date("2026-10-10T15:00:00Z"),
      endsAt: new Date("2026-10-10T17:00:00Z"),
      host: "datateknologerna.org",
      dtstamp: new Date("2026-10-10T10:00:00Z"),
    });

    expect(ics).toContain("STATUS:CONFIRMED\r\n");
    expect(ics).toContain("DESCRIPTION:Weekly agenda\r\n");
    expect(ics).not.toContain("URL:");
  });

  it("adds URL and appends cancellation note to DESCRIPTION when cancelUrl is provided", () => {
    const cancelUrl = "https://datateknologerna.org/booking/cancel?code=a1b2c3d4e5f6";
    const ics = generateBookingIcs({
      bookingId: "bk-2",
      roomName: "Kansliet",
      title: "Study group",
      description: "Bring notes",
      cancelUrl,
      startsAt: new Date("2026-10-10T15:00:00Z"),
      endsAt: new Date("2026-10-10T17:00:00Z"),
      host: "datateknologerna.org",
      dtstamp: new Date("2026-10-10T10:00:00Z"),
    });

    const unfolded = ics.replace(/\r\n /g, "");
    expect(unfolded).toContain("STATUS:CONFIRMED\r\n");
    expect(unfolded).toContain(`URL:${cancelUrl}\r\n`);
    expect(unfolded).toContain(
      `DESCRIPTION:Bring notes\\nBokningen kan avbokas på ${cancelUrl}.\r\n`,
    );

    const encoder = new TextEncoder();
    for (const line of ics.split("\r\n")) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    }
  });

  it("emits DESCRIPTION with only the cancellation note when description is empty", () => {
    const cancelUrl = "https://datateknologerna.org/booking/cancel?code=112233445566";
    const ics = generateBookingIcs({
      bookingId: "bk-3",
      roomName: "Kansliet",
      title: "Quick meeting",
      cancelUrl,
      startsAt: new Date("2026-10-10T15:00:00Z"),
      endsAt: new Date("2026-10-10T17:00:00Z"),
      host: "datateknologerna.org",
      dtstamp: new Date("2026-10-10T10:00:00Z"),
    });

    const unfolded = ics.replace(/\r\n /g, "");
    expect(unfolded).toContain(`DESCRIPTION:Bokningen kan avbokas på ${cancelUrl}.\r\n`);
    expect(unfolded).toContain(`URL:${cancelUrl}\r\n`);
  });

  it("strips CR/LF characters from cancelUrl to prevent ICS property injection", () => {
    const ics = generateBookingIcs({
      bookingId: "bk-4",
      roomName: "Kansliet",
      title: "Safe booking",
      cancelUrl: "https://example.org/cancel\r\nATTENDEE:mailto:evil@example.org",
      startsAt: new Date("2026-10-10T15:00:00Z"),
      endsAt: new Date("2026-10-10T17:00:00Z"),
      host: "example.org",
      dtstamp: new Date("2026-10-10T10:00:00Z"),
    });

    expect(ics).not.toContain("\r\nATTENDEE:");
  });
});
