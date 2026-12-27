import { describe, expect, it } from "vitest";
import { eventAttendees, events } from "@/features/events/schema";
import { getAdminEventAttendeeEmails } from "@/features/events/service";
import { createDb } from "@/platform/database";
import { testEnv } from "./setup";

describe("Event admin copy attendee emails (D1)", () => {
  it("splits confirmed and reserve emails, excludes placeholders, and deduplicates preserving order", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date("2026-12-01T12:00:00.000Z");
    const eventId = crypto.randomUUID();

    await db.insert(events).values({
      id: eventId,
      slug: `copy-emails-${crypto.randomUUID().slice(0, 8)}`,
      titleSv: "Sitz",
      contentSv: "",
      eventDateStart: new Date("2026-12-10T18:00:00.000Z"),
      eventDateEnd: new Date("2026-12-10T23:00:00.000Z"),
      signUpEnabled: true,
      signUpMaxParticipants: 2,
      createdAt: now,
      updatedAt: now,
    });

    await db.insert(eventAttendees).values([
      {
        id: crypto.randomUUID(),
        eventId,
        email: "Ada@Example.COM ",
        firstName: "Ada",
        lastName: "Lovelace",
        attendeeNr: 10,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: crypto.randomUUID(),
        eventId,
        email: "legacy-user@no-email.invalid",
        firstName: "Legacy",
        lastName: "NoMail",
        attendeeNr: 20,
        createdAt: new Date(now.getTime() + 1000),
        updatedAt: new Date(now.getTime() + 1000),
      },
      {
        id: crypto.randomUUID(),
        eventId,
        email: "grace@example.com",
        firstName: "Grace",
        lastName: "Hopper",
        attendeeNr: 30,
        createdAt: new Date(now.getTime() + 2000),
        updatedAt: new Date(now.getTime() + 2000),
      },
      {
        id: crypto.randomUUID(),
        eventId,
        email: "ada@example.com",
        firstName: "Ada",
        lastName: "DuplicateInReserve",
        attendeeNr: 35,
        createdAt: new Date(now.getTime() + 2500),
        updatedAt: new Date(now.getTime() + 2500),
      },
      {
        id: crypto.randomUUID(),
        eventId,
        email: "GRACE@EXAMPLE.COM",
        firstName: "Grace",
        lastName: "DuplicateCase",
        attendeeNr: 38,
        createdAt: new Date(now.getTime() + 2800),
        updatedAt: new Date(now.getTime() + 2800),
      },
      {
        id: crypto.randomUUID(),
        eventId,
        email: "reserve-legacy@legacy.invalid",
        firstName: "Reserve",
        lastName: "Placeholder",
        attendeeNr: 39,
        createdAt: new Date(now.getTime() + 2900),
        updatedAt: new Date(now.getTime() + 2900),
      },
      {
        id: crypto.randomUUID(),
        eventId,
        email: "alan@example.com",
        firstName: "Alan",
        lastName: "Turing",
        attendeeNr: 40,
        createdAt: new Date(now.getTime() + 3000),
        updatedAt: new Date(now.getTime() + 3000),
      },
    ]);

    const result = await getAdminEventAttendeeEmails(testEnv, eventId);
    expect(result).toEqual({
      confirmedEmails: ["ada@example.com"],
      reserveEmails: ["grace@example.com", "alan@example.com"],
      allEmails: ["ada@example.com", "grace@example.com", "alan@example.com"],
      totalAttendeeCount: 7,
      skippedPlaceholderCount: 2,
      skippedConfirmedPlaceholderCount: 1,
      skippedReservePlaceholderCount: 1,
    });
  });

  it("scopes child event emails without sibling bleed and returns null for missing events", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date("2026-12-01T12:00:00.000Z");
    const parentId = crypto.randomUUID();
    const childAId = crypto.randomUUID();
    const childBId = crypto.randomUUID();

    await db.insert(events).values([
      {
        id: parentId,
        slug: `copy-parent-${crypto.randomUUID().slice(0, 8)}`,
        titleSv: "Årsfest",
        contentSv: "",
        eventDateStart: new Date("2026-12-10T18:00:00.000Z"),
        eventDateEnd: new Date("2026-12-10T23:00:00.000Z"),
        signUpEnabled: true,
        signUpMaxParticipants: 0,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: childAId,
        slug: `copy-child-a-${crypto.randomUUID().slice(0, 8)}`,
        titleSv: "Årsfest A",
        contentSv: "",
        eventDateStart: new Date("2026-12-10T18:00:00.000Z"),
        eventDateEnd: new Date("2026-12-10T23:00:00.000Z"),
        parentEventId: parentId,
        signUpEnabled: true,
        signUpMaxParticipants: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: childBId,
        slug: `copy-child-b-${crypto.randomUUID().slice(0, 8)}`,
        titleSv: "Årsfest B",
        contentSv: "",
        eventDateStart: new Date("2026-12-10T18:00:00.000Z"),
        eventDateEnd: new Date("2026-12-10T23:00:00.000Z"),
        parentEventId: parentId,
        signUpEnabled: true,
        signUpMaxParticipants: 10,
        createdAt: now,
        updatedAt: now,
      },
    ]);

    await db.insert(eventAttendees).values([
      {
        id: crypto.randomUUID(),
        eventId: parentId,
        originalEventId: childAId,
        email: "child-a@example.com",
        firstName: "A",
        lastName: "One",
        attendeeNr: 10,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: crypto.randomUUID(),
        eventId: parentId,
        originalEventId: childAId,
        email: "child-a-second@example.com",
        firstName: "A",
        lastName: "Two",
        attendeeNr: 15,
        createdAt: new Date(now.getTime() + 500),
        updatedAt: new Date(now.getTime() + 500),
      },
      {
        id: crypto.randomUUID(),
        eventId: parentId,
        originalEventId: childBId,
        email: "child-b@example.com",
        firstName: "B",
        lastName: "Two",
        attendeeNr: 20,
        createdAt: new Date(now.getTime() + 1000),
        updatedAt: new Date(now.getTime() + 1000),
      },
    ]);

    // Child events do not produce a child-scoped reserve split even if over cap
    const childAResult = await getAdminEventAttendeeEmails(testEnv, childAId);
    expect(childAResult).toEqual({
      confirmedEmails: ["child-a@example.com", "child-a-second@example.com"],
      reserveEmails: [],
      allEmails: ["child-a@example.com", "child-a-second@example.com"],
      totalAttendeeCount: 2,
      skippedPlaceholderCount: 0,
      skippedConfirmedPlaceholderCount: 0,
      skippedReservePlaceholderCount: 0,
    });

    const parentResult = await getAdminEventAttendeeEmails(testEnv, parentId);
    expect(parentResult?.allEmails).toEqual([
      "child-a@example.com",
      "child-a-second@example.com",
      "child-b@example.com",
    ]);
    expect(parentResult?.reserveEmails).toEqual([]);

    expect(await getAdminEventAttendeeEmails(testEnv, "missing-event-id")).toBeNull();
  });
});
