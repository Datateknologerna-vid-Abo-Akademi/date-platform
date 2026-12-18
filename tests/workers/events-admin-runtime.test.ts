import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { eventAttendees, events } from "@/features/events/schema";
import { listAdminEventAttendeesPage, listAdminEventsPage } from "@/features/events/service";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

describe("Events admin list data", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    const now = Date.now();
    const day = 86_400_000;
    await db.insert(events).values([
      {
        id: "evt_published",
        slug: "published-event",
        titleSv: "Publicerad fest",
        titleEn: "Published party",
        eventDateStart: new Date(now - 2 * day),
        eventDateEnd: new Date(now - day),
        signUpEnabled: true,
        signUpMaxParticipants: 20,
        publishedAt: new Date(now - 3 * day),
        createdAt: new Date(now - 4 * day),
        updatedAt: new Date(now - 4 * day),
      },
      {
        id: "evt_draft",
        slug: "draft-event",
        titleSv: "Utkastfest",
        eventDateStart: new Date(now + 5 * day),
        eventDateEnd: new Date(now + 6 * day),
        signUpEnabled: false,
        signUpMaxParticipants: 0,
        publishedAt: null,
        createdAt: new Date(now - 2 * day),
        updatedAt: new Date(now - 2 * day),
      },
      {
        id: "evt_scheduled",
        slug: "scheduled-event",
        titleSv: "Schemalagd fest",
        eventDateStart: new Date(now + 10 * day),
        eventDateEnd: new Date(now + 11 * day),
        signUpEnabled: true,
        signUpMaxParticipants: 10,
        publishedAt: new Date(now + 2 * day),
        createdAt: new Date(now - day),
        updatedAt: new Date(now - day),
      },
    ]);
    await db.insert(eventAttendees).values([
      {
        id: "att_first",
        eventId: "evt_published",
        email: "first@example.invalid",
        firstName: "First",
        lastName: "Attendee",
        attendeeNr: 10,
        createdAt: new Date(now),
        updatedAt: new Date(now),
      },
      {
        id: "att_second",
        eventId: "evt_published",
        email: "second@example.invalid",
        firstName: "Second",
        lastName: "Attendee",
        attendeeNr: 20,
        createdAt: new Date(now + 1),
        updatedAt: new Date(now + 1),
      },
    ]);
  });

  it("pages, searches, and filters events on the server", async () => {
    const page = await listAdminEventsPage(testEnv, { pageSize: 2 });
    expect(page.totalCount).toBe(3);
    expect(page.totalPages).toBe(2);
    expect(page.page).toBe(1);
    expect(page.items.map((item) => item.id)).toEqual(["evt_scheduled", "evt_draft"]);
    expect(page.items.map((item) => item.attendeeCount)).toEqual([0, 0]);

    const secondPage = await listAdminEventsPage(testEnv, { page: 2, pageSize: 2 });
    expect(secondPage.items).toHaveLength(1);
    expect(secondPage.items[0]?.id).toBe("evt_published");
    expect(secondPage.items[0]?.signUpMaxParticipants).toBe(20);
    expect(secondPage.items[0]?.attendeeCount).toBe(2);

    const byTitle = await listAdminEventsPage(testEnv, { query: "publicerad" });
    expect(byTitle.totalCount).toBe(1);
    expect(byTitle.items[0]?.id).toBe("evt_published");

    const byEnglishTitle = await listAdminEventsPage(testEnv, { query: "published party" });
    expect(byEnglishTitle.totalCount).toBe(1);
    expect(byEnglishTitle.items[0]?.id).toBe("evt_published");

    const bySlug = await listAdminEventsPage(testEnv, { query: "DRAFT-EVENT" });
    expect(bySlug.totalCount).toBe(1);
    expect(bySlug.items[0]?.id).toBe("evt_draft");

    const published = await listAdminEventsPage(testEnv, { status: "published" });
    expect(published.items.map((item) => item.id)).toEqual(["evt_published"]);

    const scheduled = await listAdminEventsPage(testEnv, { status: "scheduled" });
    expect(scheduled.items.map((item) => item.id)).toEqual(["evt_scheduled"]);

    const drafts = await listAdminEventsPage(testEnv, { status: "draft" });
    expect(drafts.items.map((item) => item.id)).toEqual(["evt_draft"]);

    const open = await listAdminEventsPage(testEnv, { registration: "open" });
    expect(open.items.map((item) => item.id)).toEqual(["evt_scheduled", "evt_published"]);

    const closed = await listAdminEventsPage(testEnv, { registration: "closed" });
    expect(closed.items.map((item) => item.id)).toEqual(["evt_draft"]);

    const now = Date.now();
    const byDate = await listAdminEventsPage(testEnv, {
      startsFrom: new Date(now + 4 * 86_400_000).toISOString(),
      startsTo: new Date(now + 7 * 86_400_000).toISOString(),
    });
    expect(byDate.totalCount).toBe(1);
    expect(byDate.items[0]?.id).toBe("evt_draft");

    const clamped = await listAdminEventsPage(testEnv, { page: 99, pageSize: 2 });
    expect(clamped.page).toBe(2);
  });

  it("pages and searches event attendees with seat positions", async () => {
    const page = await listAdminEventAttendeesPage(testEnv, "evt_published", { pageSize: 1 });
    expect(page.totalCount).toBe(2);
    expect(page.totalPages).toBe(2);
    expect(page.items[0]?.id).toBe("att_first");
    expect(page.items[0]?.position).toBe(0);

    const secondPage = await listAdminEventAttendeesPage(testEnv, "evt_published", {
      page: 2,
      pageSize: 1,
    });
    expect(secondPage.items[0]?.id).toBe("att_second");
    expect(secondPage.items[0]?.position).toBe(1);

    const byEmail = await listAdminEventAttendeesPage(testEnv, "evt_published", {
      query: "SECOND@EXAMPLE",
    });
    expect(byEmail.totalCount).toBe(1);
    expect(byEmail.items[0]?.id).toBe("att_second");

    const byNumber = await listAdminEventAttendeesPage(testEnv, "evt_published", {
      query: "10",
    });
    expect(byNumber.totalCount).toBe(1);
    expect(byNumber.items[0]?.id).toBe("att_first");

    const missing = await listAdminEventAttendeesPage(testEnv, "missing_event");
    expect(missing.totalCount).toBe(0);
    expect(missing.items).toEqual([]);
  });
});
