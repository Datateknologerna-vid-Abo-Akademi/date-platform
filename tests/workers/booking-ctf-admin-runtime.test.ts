import { beforeAll, describe, expect, it } from "vitest";
import { attendanceEvents, attendancePolls } from "@/features/attendance/schema";
import {
  listAttendancePollLinksAdminPage,
  listAvailableAttendancePollsAdmin,
} from "@/features/attendance/service";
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
import {
  addCtfFlag,
  createCtfEvent,
  getCtfEventAdmin,
  listCtfEventsAdminPage,
  upsertCtfPostMortem,
} from "@/features/ctf/service";
import { pollQuestions } from "@/features/polls/schema";
import { createDb } from "@/platform/database";
import { testEnv } from "./setup";

const now = Date.now();
const day = 86_400_000;

describe("Booking admin list and change data", () => {
  beforeAll(async () => {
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

describe("CTF admin list and change data", () => {
  it("pages, searches, filters, and counts flags for the admin list", async () => {
    const nowMs = Date.now();
    const older = await createCtfEvent(testEnv, {
      slug: "winter-ctf",
      titleSv: "Vinter CTF",
      contentSv: "<p>Older</p>",
      startDate: new Date(nowMs - 7 * day),
      endDate: new Date(nowMs - 6 * day),
      publishImmediately: true,
    });
    await createCtfEvent(testEnv, {
      slug: "spring-ctf",
      titleSv: "Vår CTF",
      contentSv: "<p>Newer</p>",
      startDate: new Date(nowMs + day),
      endDate: new Date(nowMs + 2 * day),
      publishImmediately: true,
    });
    const draft = await createCtfEvent(testEnv, {
      slug: "autumn-draft",
      titleSv: "Höst CTF",
      contentSv: "<p>Draft</p>",
      startDate: new Date(nowMs + 3 * day),
      endDate: new Date(nowMs + 4 * day),
      publishImmediately: false,
    });

    await addCtfFlag(testEnv, {
      ctfId: older.id,
      slug: "first",
      title: "First flag",
      flagValue: "DATE{one}",
      clues: "<p>Clue</p>",
      solution: "<p>Solution</p>",
    });
    await addCtfFlag(testEnv, {
      ctfId: older.id,
      slug: "second",
      title: "Second flag",
      flagValue: "DATE{two}",
      clues: "",
      solution: "",
    });

    const page = await listCtfEventsAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(3);
    expect(page.totalPages).toBe(2);
    expect(page.page).toBe(1);
    expect(page.items.map((item) => item.slug)).toEqual(["autumn-draft", "spring-ctf"]);

    const secondPage = await listCtfEventsAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items).toHaveLength(1);
    expect(secondPage.items[0]?.slug).toBe("winter-ctf");
    expect(secondPage.items[0]?.flagCount).toBe(2);

    const byTitle = await listCtfEventsAdminPage(testEnv, { query: "vinter" });
    expect(byTitle.totalCount).toBe(1);
    expect(byTitle.items[0]?.slug).toBe("winter-ctf");

    const bySlug = await listCtfEventsAdminPage(testEnv, { query: "AUTUMN" });
    expect(bySlug.totalCount).toBe(1);
    expect(bySlug.items[0]?.id).toBe(draft.id);

    const drafts = await listCtfEventsAdminPage(testEnv, { status: "draft" });
    expect(drafts.items.map((item) => item.slug)).toEqual(["autumn-draft"]);

    const published = await listCtfEventsAdminPage(testEnv, { status: "published" });
    expect(published.totalCount).toBe(2);
    expect(published.items.every((item) => item.publishedAt !== null)).toBe(true);

    const clamped = await listCtfEventsAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);
  });

  it("loads one CTF with permission-scoped child data instead of the whole table", async () => {
    const created = await createCtfEvent(testEnv, {
      slug: "detail-ctf",
      titleSv: "Detail CTF",
      contentSv: "<p>Body</p>",
      startDate: new Date(Date.now() + 5 * day),
      endDate: new Date(Date.now() + 6 * day),
      publishImmediately: false,
    });
    await addCtfFlag(testEnv, {
      ctfId: created.id,
      slug: "hidden",
      title: "Hidden flag",
      flagValue: "DATE{hidden}",
      clues: "<p>Clue</p>",
      solution: "<p>Solution</p>",
    });
    await upsertCtfPostMortem(testEnv, created.id, {
      overview: "<p>Write-up</p>",
      published: true,
    });

    const full = await getCtfEventAdmin(testEnv, created.id, {
      includeEvent: true,
      includeFlags: true,
      includePostMortem: true,
    });
    expect(full).not.toBeNull();
    expect(full?.event.slug).toBe("detail-ctf");
    expect(full?.event.contentSv).toBe("<p>Body</p>");
    expect(full?.flags).toHaveLength(1);
    expect(full?.flags[0]?.flagValue).toBe("DATE{hidden}");
    expect(full?.postMortem?.overview).toBe("<p>Write-up</p>");

    const postMortemOnly = await getCtfEventAdmin(testEnv, created.id, {
      includeEvent: false,
      includeFlags: false,
      includePostMortem: true,
    });
    expect(postMortemOnly?.event.contentSv).toBe("");
    expect(postMortemOnly?.flags).toEqual([]);
    expect(postMortemOnly?.postMortem?.publishedAt).not.toBeNull();

    const flagsOnly = await getCtfEventAdmin(testEnv, created.id, {
      includeEvent: true,
      includeFlags: true,
      includePostMortem: false,
    });
    expect(flagsOnly?.postMortem).toBeNull();
    expect(flagsOnly?.flags).toHaveLength(1);

    expect(await getCtfEventAdmin(testEnv, "missing-ctf")).toBeNull();
  });
});

describe("Attendance poll links admin data", () => {
  beforeAll(async () => {
    const db = createDb(testEnv.DB);
    await db.insert(attendanceEvents).values([
      {
        id: "att_ev_spring",
        slug: "spring-gala",
        title: "Spring Gala",
        startAt: new Date(now + 10 * day),
        codeSecret: "JBSWY3DPEHPK3PXP",
        createdAt: new Date(now - 10 * day),
      },
      {
        id: "att_ev_winter",
        slug: "winter-ball",
        title: "Winter Ball",
        startAt: new Date(now + 20 * day),
        codeSecret: "KRSXG5CTMVRXEZLU",
        createdAt: new Date(now - 10 * day),
      },
      {
        id: "att_ev_summer",
        slug: "summer-picnic",
        title: "Summer Picnic",
        startAt: new Date(now + 30 * day),
        codeSecret: "MFRGGZDFMZTWQ2LK",
        createdAt: new Date(now - 10 * day),
      },
    ]);
    await db.insert(pollQuestions).values([
      { id: "att_poll_1", questionSv: "Question One", createdAt: new Date(now - 5 * day) },
      { id: "att_poll_2", questionSv: "Question Two", createdAt: new Date(now - 4 * day) },
      { id: "att_poll_3", questionSv: "Question Three", createdAt: new Date(now - 3 * day) },
      { id: "att_poll_4", questionSv: "Question Four", createdAt: new Date(now - 2 * day) },
      { id: "att_poll_5", questionSv: "Question Five", createdAt: new Date(now - day) },
    ]);
    await db.insert(attendancePolls).values([
      { id: "att_link_1", questionId: "att_poll_1", eventId: "att_ev_spring" },
      { id: "att_link_2", questionId: "att_poll_2", eventId: "att_ev_winter" },
      { id: "att_link_3", questionId: "att_poll_3", eventId: "att_ev_spring" },
      { id: "att_link_4", questionId: "att_poll_4", eventId: "att_ev_summer" },
    ]);
  });

  it("pages, searches, and lists available attendance polls", async () => {
    const page = await listAttendancePollLinksAdminPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(4);
    expect(page.totalPages).toBe(2);
    expect(page.items.map((item) => item.id)).toEqual(["att_link_4", "att_link_2"]);

    const secondPage = await listAttendancePollLinksAdminPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual(["att_link_3", "att_link_1"]);

    const byEvent = await listAttendancePollLinksAdminPage(testEnv, { query: "WINTER" });
    expect(byEvent.items.map((item) => item.id)).toEqual(["att_link_2"]);

    const byPoll = await listAttendancePollLinksAdminPage(testEnv, { query: "question one" });
    expect(byPoll.items.map((item) => item.id)).toEqual(["att_link_1"]);

    const bySlug = await listAttendancePollLinksAdminPage(testEnv, { query: "spring-gala" });
    expect(bySlug.items.map((item) => item.id)).toEqual(["att_link_3", "att_link_1"]);

    const clamped = await listAttendancePollLinksAdminPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);

    const available = await listAvailableAttendancePollsAdmin(testEnv);
    expect(available.map((poll) => poll.id)).toEqual(["att_poll_5"]);
    const limited = await listAvailableAttendancePollsAdmin(testEnv, 1);
    expect(limited.map((poll) => poll.id)).toEqual(["att_poll_5"]);
  });
});
