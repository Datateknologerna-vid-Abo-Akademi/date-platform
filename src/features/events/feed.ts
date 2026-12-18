import { escapeIcsText, foldIcsLine, formatIcsUtc } from "@/platform/ics";

export interface EventFeedItem {
  id: string;
  slug: string;
  title: string;
  content: string;
  startsAt: Date;
  endsAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Builds the public event calendar feed corresponding to the legacy
 * `events/feed.py` iCalendar feed. Timestamps are UTC, text is escaped, and
 * long lines are folded at 75 octets.
 */
export function buildEventsIcs(params: {
  siteUrl: string;
  associationName: string;
  events: EventFeedItem[];
  now?: Date;
}): string {
  const base = params.siteUrl.replace(/\/+$/, "");
  const host = new URL(base).host;
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//DaTe Platform//Events//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsText(`${params.associationName} events`)}`,
  ];

  for (const event of params.events) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:event-${event.id}@${host}`,
      `DTSTAMP:${formatIcsUtc(params.now ?? new Date())}`,
      `DTSTART:${formatIcsUtc(event.startsAt)}`,
      `DTEND:${formatIcsUtc(event.endsAt)}`,
      `SUMMARY:${escapeIcsText(event.title)}`,
      `DESCRIPTION:${escapeIcsText(
        event.content
          .replace(/<[^>]+>/g, " ")
          .replace(/\s+/g, " ")
          .trim(),
      )}`,
      `URL:${base}/events/${encodeURIComponent(event.slug)}`,
      "END:VEVENT",
    );
  }

  lines.push("END:VCALENDAR");
  return `${lines.map(foldIcsLine).join("\r\n")}\r\n`;
}
