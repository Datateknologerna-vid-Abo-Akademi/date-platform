import { describe, expect, it } from "vitest";
import { buildEventsIcs } from "@/features/events/feed";

describe("Event calendar feed", () => {
  it("emits an RFC 5545 calendar with escaped fields and UTC timestamps", () => {
    const ics = buildEventsIcs({
      siteUrl: "https://datateknologerna.org",
      associationName: "Datateknologerna",
      now: new Date("2026-12-11T12:00:00Z"),
      events: [
        {
          id: "evt_1",
          slug: "sitz-2026",
          title: "Sitz; with, punctuation",
          content: "<p>Sitz at Arken</p>",
          startsAt: new Date("2026-12-12T18:00:00Z"),
          endsAt: new Date("2026-12-12T22:00:00Z"),
          createdAt: new Date("2026-12-01T12:00:00Z"),
          updatedAt: new Date("2026-12-02T12:00:00Z"),
        },
      ],
    });

    expect(ics).toContain("BEGIN:VCALENDAR");
    expect(ics).toContain("BEGIN:VEVENT");
    expect(ics).toContain("UID:event-evt_1@datateknologerna.org");
    expect(ics).toContain("DTSTART:20261212T180000Z");
    expect(ics).toContain("DTEND:20261212T220000Z");
    expect(ics).toContain("SUMMARY:Sitz\\; with\\, punctuation");
    expect(ics).toContain("URL:https://datateknologerna.org/events/sitz-2026");
    expect(ics.endsWith("\r\n")).toBe(true);
  });
});
