import { describe, expect, it } from "vitest";
import { bookableRooms, roomBookings } from "@/features/booking/schema";
import { listHomepageUpcomingBookings } from "@/features/booking/service";
import { eventAttendees, events } from "@/features/events/schema";
import { getManagedRegistration, signSignupManagementToken } from "@/features/events/service";
import { createDb } from "@/platform/database";
import { testEnv } from "./setup";

describe("Public parity Workers runtime checks (D1)", () => {
  it("lists up to 5 non-cancelled active-room bookings in the next 7 days without booker PII", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date("2026-11-01T10:00:00.000Z");
    const hour = 60 * 60 * 1000;
    const day = 24 * hour;

    const activeRoomId = crypto.randomUUID();
    const inactiveRoomId = crypto.randomUUID();
    await db.insert(bookableRooms).values([
      {
        id: activeRoomId,
        slug: "kk-hallen",
        nameSv: "Kåren",
        nameEn: "Student Hall",
        nameFi: "Sali",
        isActive: true,
        createdAt: now,
      },
      {
        id: inactiveRoomId,
        slug: "closed-room",
        nameSv: "Stängt rum",
        isActive: false,
        createdAt: now,
      },
    ]);

    const seedBooking = (
      title: string,
      roomId: string,
      offsetMs: number,
      status = "confirmed",
    ) => ({
      id: crypto.randomUUID(),
      roomId,
      title,
      bookerName: "Private Booker",
      bookerEmail: "private.booker@example.com",
      purpose: "Confidential meeting notes",
      startsAt: new Date(now.getTime() + offsetMs),
      endsAt: new Date(now.getTime() + offsetMs + 2 * hour),
      status,
      cancelCodeHash: `hash-${crypto.randomUUID()}`,
      createdAt: now,
    });

    const seedRows = [
      seedBooking("Past booking", activeRoomId, -3 * hour),
      seedBooking("Already started", activeRoomId, -30 * 60 * 1000),
      seedBooking("Cancelled booking", activeRoomId, 2 * hour, "cancelled"),
      seedBooking("Inactive room booking", inactiveRoomId, 3 * hour),
      seedBooking("Outside 7d window", activeRoomId, 7 * day + 60_000),
      seedBooking("Booking 6", activeRoomId, 6 * day),
      seedBooking("Booking 2", activeRoomId, 2 * day),
      seedBooking("Booking 1", activeRoomId, 1 * hour),
      seedBooking("Booking 4", activeRoomId, 4 * day),
      seedBooking("Booking 3", activeRoomId, 3 * day),
      seedBooking("Booking 5", activeRoomId, 5 * day),
    ];
    for (const row of seedRows) {
      await db.insert(roomBookings).values(row);
    }

    const result = await listHomepageUpcomingBookings(testEnv, { now });

    expect(result).toHaveLength(5);
    expect(result.map((row) => row.title)).toEqual([
      "Booking 1",
      "Booking 2",
      "Booking 3",
      "Booking 4",
      "Booking 5",
    ]);
    for (const row of result) {
      expect(row.roomId).toBe(activeRoomId);
      expect(row.roomSlug).toBe("kk-hallen");
      expect(row.roomNameSv).toBe("Kåren");
      expect("bookerName" in row).toBe(false);
      expect("bookerEmail" in row).toBe(false);
      expect("purpose" in row).toBe(false);
      expect("cancelCodeHash" in row).toBe(false);
    }
  });

  it("includes eventDateStart and avecForName on getManagedRegistration without leaking inviter email", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date("2026-11-01T10:00:00.000Z");
    const eventStart = new Date("2026-11-20T16:00:00.000Z");
    const eventEnd = new Date("2026-11-20T21:00:00.000Z");
    const eventId = crypto.randomUUID();
    const slug = `avec-manage-${crypto.randomUUID().slice(0, 8)}`;

    await db.insert(events).values({
      id: eventId,
      slug,
      titleSv: "Årsfest",
      titleEn: "Annual Ball",
      contentSv: "",
      eventDateStart: eventStart,
      eventDateEnd: eventEnd,
      signUpEnabled: true,
      signUpMembersOnly: false,
      signUpDeadline: new Date("2026-11-18T16:00:00.000Z"),
      signUpCancelling: true,
      signUpCancellingDeadline: new Date("2026-11-19T16:00:00.000Z"),
      signUpMaxParticipants: 100,
      avecAllowed: true,
      publishedAt: new Date("2026-10-01T10:00:00.000Z"),
      createdAt: now,
      updatedAt: now,
    } as typeof events.$inferInsert);

    const primaryId = crypto.randomUUID();
    const avecId = crypto.randomUUID();

    await db.insert(eventAttendees).values([
      {
        id: primaryId,
        eventId,
        firstName: "Ada",
        lastName: "Lovelace",
        email: "ada@example.com",
        anonymous: false,
        attendeeNr: 1,
        preferencesJson: "{}",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: avecId,
        eventId,
        firstName: "Charles",
        lastName: "Babbage",
        email: "charles@example.com",
        anonymous: false,
        attendeeNr: 2,
        avecForId: primaryId,
        preferencesJson: "{}",
        createdAt: now,
        updatedAt: now,
      },
    ]);

    const expiresAtMs = new Date("2026-11-19T16:00:00.000Z").getTime();
    const signingSecret = testEnv.SIGNING_SECRET ?? "";
    expect(signingSecret.length).toBeGreaterThan(0);

    const avecToken = await signSignupManagementToken(
      { eventId, attendeeId: avecId, email: "charles@example.com", expiresAtMs },
      signingSecret,
    );
    const avecState = await getManagedRegistration(testEnv, slug, avecToken, now);
    expect(avecState).not.toBeNull();
    expect(avecState?.event.eventDateStart.toISOString()).toBe(eventStart.toISOString());
    expect(avecState?.isAvec).toBe(true);
    expect(avecState?.avecForName).toBe("Ada Lovelace");
    expect(JSON.stringify(avecState)).not.toContain("ada@example.com");

    const primaryToken = await signSignupManagementToken(
      { eventId, attendeeId: primaryId, email: "ada@example.com", expiresAtMs },
      signingSecret,
    );
    const primaryState = await getManagedRegistration(testEnv, slug, primaryToken, now);
    expect(primaryState).not.toBeNull();
    expect(primaryState?.event.eventDateStart.toISOString()).toBe(eventStart.toISOString());
    expect(primaryState?.isAvec).toBe(false);
    expect(primaryState?.avecForName).toBeNull();
    expect(primaryState?.avec?.firstName).toBe("Charles");
  });
});
