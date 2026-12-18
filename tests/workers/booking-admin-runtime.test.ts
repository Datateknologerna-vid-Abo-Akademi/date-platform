import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { bookableRooms, roomBookings, roomClosures } from "@/features/booking/schema";
import {
  createBookableRoom,
  getBookableRoomAdmin,
  getRoomBookingAdmin,
  listBookableRoomsAdminPage,
  listBookingRoomOptionsAdmin,
  listRoomBookingsAdminPage,
  rotateRoomBookingCodeAdmin,
} from "@/features/booking/service";
import { deriveRoomBookingCode } from "@/features/booking/validation";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;
const now = Date.now();
const day = 86_400_000;

describe("Booking admin list and change data", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    await db.insert(bookableRooms).values([
      {
        id: "room_grand",
        slug: "grand-hall",
        nameSv: "Grand Hall",
        nameEn: "Grand Hall EN",
        descriptionSv: "Large room",
        descriptionEn: "Large room EN",
        bookableFromMinutes: 480,
        bookableUntilMinutes: 1320,
        isActive: true,
        createdAt: new Date(now - 4 * day),
      },
      {
        id: "room_small",
        slug: "small-room",
        nameSv: "Small Room",
        descriptionSv: "",
        isActive: false,
        createdAt: new Date(now - 3 * day),
      },
      {
        id: "room_attic",
        slug: "attic",
        nameSv: "Attic",
        descriptionSv: "",
        isActive: true,
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "room_studio",
        slug: "studio",
        nameSv: "Studio",
        descriptionSv: "",
        isActive: true,
        createdAt: new Date(now - day),
      },
    ]);
    await db.insert(roomClosures).values([
      {
        id: "closure_grand_1",
        roomId: "room_grand",
        startsAt: new Date(now + day),
        endsAt: new Date(now + 2 * day),
        description: "Holiday",
      },
      {
        id: "closure_grand_2",
        roomId: "room_grand",
        startsAt: new Date(now + 3 * day),
        endsAt: new Date(now + 4 * day),
        description: "Renovation",
      },
      {
        id: "closure_small_1",
        roomId: "room_small",
        startsAt: new Date(now + day),
        endsAt: new Date(now + 2 * day),
        description: "Cleaning",
      },
    ]);
    await db.insert(roomBookings).values([
      {
        id: "booking_board",
        roomId: "room_grand",
        title: "Board meeting",
        bookerName: "Alice",
        bookerEmail: "alice@example.invalid",
        purpose: "Board work",
        startsAt: new Date(now + day),
        endsAt: new Date(now + day + 2 * 3_600_000),
        status: "confirmed",
        createdAt: new Date(now - day),
      },
      {
        id: "booking_study",
        roomId: "room_small",
        title: "Study session",
        bookerName: "Bob",
        bookerEmail: "bob@example.invalid",
        purpose: "",
        startsAt: new Date(now - day),
        endsAt: new Date(now - day + 2 * 3_600_000),
        status: "cancelled",
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "booking_late",
        roomId: "room_grand",
        title: "",
        bookerName: "Carol",
        bookerEmail: "carol@example.invalid",
        purpose: "",
        startsAt: new Date(now + 2 * day),
        endsAt: new Date(now + 2 * day + 2 * 3_600_000),
        status: "confirmed",
        createdAt: new Date(now),
      },
    ]);
  });

  it("pages, searches, and filters bookable rooms with closure counts", async () => {
    const page = await listBookableRoomsAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["room_attic", "room_grand"]);
    expect(page.items[1]?.closureCount).toBe(2);

    const secondPage = await listBookableRoomsAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["room_small", "room_studio"]);

    const byName = await listBookableRoomsAdminPage(testEnv, { query: "GRAND" });
    expect(byName.items.map((item) => item.id)).toEqual(["room_grand"]);

    const byEnglish = await listBookableRoomsAdminPage(testEnv, { query: "grand hall en" });
    expect(byEnglish.items.map((item) => item.id)).toEqual(["room_grand"]);

    const bySlug = await listBookableRoomsAdminPage(testEnv, { query: "studio" });
    expect(bySlug.items.map((item) => item.id)).toEqual(["room_studio"]);

    const active = await listBookableRoomsAdminPage(testEnv, { active: "active" });
    expect(active.items.map((item) => item.id)).toEqual([
      "room_attic",
      "room_grand",
      "room_studio",
    ]);

    const inactive = await listBookableRoomsAdminPage(testEnv, { active: "inactive" });
    expect(inactive.items.map((item) => item.id)).toEqual(["room_small"]);

    const clamped = await listBookableRoomsAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);
  });

  it("loads a room with closures, room options, and creates multilingual rooms", async () => {
    const detail = await getBookableRoomAdmin(testEnv, "room_grand");
    expect(detail?.room.nameSv).toBe("Grand Hall");
    expect(detail?.room.nameEn).toBe("Grand Hall EN");
    expect(detail?.closures.map((item) => item.id)).toEqual(["closure_grand_1", "closure_grand_2"]);
    expect(
      (await getBookableRoomAdmin(testEnv, "room_grand", { includeClosures: false }))?.closures,
    ).toEqual([]);
    expect(await getBookableRoomAdmin(testEnv, "missing-room")).toBeNull();

    const options = await listBookingRoomOptionsAdmin(testEnv);
    expect(options.map((item) => item.nameSv)).toEqual([
      "Attic",
      "Grand Hall",
      "Small Room",
      "Studio",
    ]);

    const created = await createBookableRoom(testEnv, {
      slug: "new-room",
      nameSv: "New Room",
      nameEn: "New Room EN",
      nameFi: "Uusi huone",
      descriptionSv: "Ruotsi",
      descriptionEn: "English description",
      descriptionFi: "Suomalainen kuvaus",
      bookableFromMinutes: 600,
      bookableUntilMinutes: 1200,
    });
    const newRoom = await getBookableRoomAdmin(testEnv, created.id);
    expect(newRoom?.room.nameEn).toBe("New Room EN");
    expect(newRoom?.room.nameFi).toBe("Uusi huone");
    expect(newRoom?.room.descriptionEn).toBe("English description");
    expect(newRoom?.room.bookableFromMinutes).toBe(600);
  });

  it("pages, searches, and filters bookings and loads one booking", async () => {
    const page = await listRoomBookingsAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(3);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["booking_late", "booking_board"]);

    const secondPage = await listRoomBookingsAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["booking_study"]);

    const byBooker = await listRoomBookingsAdminPage(testEnv, { query: "alice" });
    expect(byBooker.items.map((item) => item.id)).toEqual(["booking_board"]);

    const byRoom = await listRoomBookingsAdminPage(testEnv, { query: "grand hall" });
    expect(byRoom.items.map((item) => item.id)).toEqual(["booking_late", "booking_board"]);

    const confirmed = await listRoomBookingsAdminPage(testEnv, { status: "confirmed" });
    expect(confirmed.items.map((item) => item.id)).toEqual(["booking_late", "booking_board"]);

    const cancelled = await listRoomBookingsAdminPage(testEnv, { status: "cancelled" });
    expect(cancelled.items.map((item) => item.id)).toEqual(["booking_study"]);

    const roomFilter = await listRoomBookingsAdminPage(testEnv, { roomId: "room_small" });
    expect(roomFilter.items.map((item) => item.id)).toEqual(["booking_study"]);

    const detail = await getRoomBookingAdmin(testEnv, "booking_board");
    expect(detail?.booking.roomName).toBe("Grand Hall");
    expect(detail?.booking.bookerName).toBe("Alice");
    expect(detail?.rooms.length).toBeGreaterThanOrEqual(4);
    expect(await getRoomBookingAdmin(testEnv, "missing-booking")).toBeNull();
  });

  it("derives current 6-digit booking codes in admin queries and rotates them", async () => {
    const secret = testEnv.SIGNING_SECRET ?? testEnv.BETTER_AUTH_SECRET ?? "";
    const expectedGen1 = await deriveRoomBookingCode(secret, "room_studio", 1);

    const listPage = await listBookableRoomsAdminPage(testEnv, { query: "studio" });
    expect(listPage.items).toHaveLength(1);
    expect(listPage.items[0]?.currentCode).toBe(expectedGen1);
    expect(listPage.items[0]?.lastRotatedAt).toBeNull();

    const beforeDetail = await getBookableRoomAdmin(testEnv, "room_studio");
    expect(beforeDetail?.room.currentCode).toBe(expectedGen1);
    expect(beforeDetail?.room.lastRotatedAt).toBeNull();

    const rotated = await rotateRoomBookingCodeAdmin(testEnv, "room_studio");
    const expectedGen2 = await deriveRoomBookingCode(secret, "room_studio", 2);
    expect(rotated).toEqual({
      ok: true,
      codeGeneration: 2,
      newCode: expectedGen2,
    });
    expect(expectedGen2).not.toBe(expectedGen1);

    const afterDetail = await getBookableRoomAdmin(testEnv, "room_studio");
    expect(afterDetail?.room.codeGeneration).toBe(2);
    expect(afterDetail?.room.currentCode).toBe(expectedGen2);
    expect(afterDetail?.room.lastRotatedAt).toBeInstanceOf(Date);

    const afterList = await listBookableRoomsAdminPage(testEnv, { query: "studio" });
    expect(afterList.items[0]?.currentCode).toBe(expectedGen2);
    expect(afterList.items[0]?.lastRotatedAt).toBeInstanceOf(Date);

    expect(await rotateRoomBookingCodeAdmin(testEnv, "missing-room")).toEqual({ ok: false });
  });
});
