import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { attendanceEvents, attendancePolls } from "@/features/attendance/schema";
import {
  listAttendancePollLinksAdminPage,
  listAvailableAttendancePollsAdmin,
} from "@/features/attendance/service";
import { pollQuestions } from "@/features/polls/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;
const now = Date.now();
const day = 86_400_000;

describe("Attendance poll links admin data", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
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
      {
        id: "att_poll_1",
        questionSv: "Question One",
        createdAt: new Date(now - 5 * day),
      },
      {
        id: "att_poll_2",
        questionSv: "Question Two",
        createdAt: new Date(now - 4 * day),
      },
      {
        id: "att_poll_3",
        questionSv: "Question Three",
        createdAt: new Date(now - 3 * day),
      },
      {
        id: "att_poll_4",
        questionSv: "Question Four",
        createdAt: new Date(now - 2 * day),
      },
      {
        id: "att_poll_5",
        questionSv: "Question Five",
        createdAt: new Date(now - day),
      },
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
