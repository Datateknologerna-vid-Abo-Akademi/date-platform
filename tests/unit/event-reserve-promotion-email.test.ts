import { defaultAssociationConfig } from "@associations/default";
import { describe, expect, it } from "vitest";
import { buildEventReservePromotedEmail } from "@/features/events/services/reserve-promotion-email";

describe("buildEventReservePromotedEmail", () => {
  const eventDate = new Date("2027-02-15T18:00:00.000Z");
  const cancellingDeadline = new Date("2027-02-10T18:00:00.000Z");

  it("renders localized sv, en, and fi copy with organizer contact and event URL", () => {
    const sv = buildEventReservePromotedEmail({
      association: defaultAssociationConfig,
      locale: "sv",
      eventTitle: "Vårsitz",
      eventDate,
      eventUrl: "https://example.org/events/varsitz",
      attendeeName: "Ada Lovelace",
      cancellingDeadline,
    });
    expect(sv.subject).toBe("Vårsitz - Du har fått en plats!");
    expect(sv.textBody).toContain("Hej Ada Lovelace,");
    expect(sv.textBody).toContain("reservlistan");
    expect(sv.textBody).toContain("https://example.org/events/varsitz");
    expect(sv.textBody).toContain("Sista avanmälningstid:");
    expect(sv.htmlBody).toContain("Öppna evenemanget");

    const en = buildEventReservePromotedEmail({
      association: defaultAssociationConfig,
      locale: "en",
      eventTitle: "Spring Sitz",
      eventDate,
      eventUrl: "https://example.org/events/spring-sitz",
      attendeeName: "Ada Lovelace",
    });
    expect(en.subject).toBe("Spring Sitz - You have received a spot!");
    expect(en.textBody).toContain("moved off the reserve list");
    expect(en.textBody).not.toContain("Cancellation deadline:");

    const fi = buildEventReservePromotedEmail({
      association: defaultAssociationConfig,
      locale: "fi",
      eventTitle: "Kevätsitsit",
      eventDate,
      eventUrl: "https://example.org/events/kevatsitsit",
      attendeeName: "Ada Lovelace",
      cancellingDeadline,
    });
    expect(fi.subject).toBe("Kevätsitsit - Olet saanut paikan!");
    expect(fi.textBody).toContain("varasijalta vahvistetulle paikalle");
    expect(fi.textBody).toContain("Viimeinen peruutusaika:");
  });

  it("HTML-escapes attendee name and event title", () => {
    const email = buildEventReservePromotedEmail({
      association: defaultAssociationConfig,
      locale: "en",
      eventTitle: `<script>alert("x")</script> Sitz`,
      eventDate,
      eventUrl: "https://example.org/events/sitz",
      attendeeName: `<b>Ada</b> & "Co"`,
    });
    expect(email.htmlBody).not.toContain("<script>");
    expect(email.htmlBody).not.toContain("<b>Ada</b>");
    expect(email.htmlBody).toContain("&lt;script&gt;");
    expect(email.htmlBody).toContain("&lt;b&gt;Ada&lt;/b&gt; &amp; &quot;Co&quot;");
  });
});
