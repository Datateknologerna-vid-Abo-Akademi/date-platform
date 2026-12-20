import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import {
  type AdminOverviewVisibility,
  getAdminOverviewSummary,
} from "@/features/admin-overview/service";
import { alumniEmailRecipients } from "@/features/alumni/schema";
import { archiveCollections, archiveDocuments } from "@/features/archive/schema";
import { bookableRooms } from "@/features/booking/schema";
import { ctfEvents } from "@/features/ctf/schema";
import { events } from "@/features/events/schema";
import { examArchives, examFiles } from "@/features/exambank/schema";
import { expenseClaims } from "@/features/expenses/schema";
import { galleryAlbums, galleryPhotos } from "@/features/gallery/schema";
import { newsPosts, staticPages } from "@/features/pages/schema";
import { pollQuestions } from "@/features/polls/schema";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

const ALL_VISIBLE: AdminOverviewVisibility = {
  events: true,
  news: true,
  pages: true,
  gallery: true,
  archive: true,
  exambank: true,
  polls: true,
  booking: true,
  ctf: true,
  alumni: true,
  members: true,
  expenses: true,
};

const NONE_VISIBLE: AdminOverviewVisibility = {
  events: false,
  news: false,
  pages: false,
  gallery: false,
  archive: false,
  exambank: false,
  polls: false,
  booking: false,
  ctf: false,
  alumni: false,
  members: false,
  expenses: false,
};

const BASE_NOW_MS = 1_800_000_000_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

describe("Admin overview Workers runtime", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    const createdAt = new Date(BASE_NOW_MS - 30 * DAY);

    // Members: 2 active, 1 inactive
    await db.insert(user).values([
      {
        id: "u_active_1",
        name: "Active One",
        email: "active1@example.org",
        isActive: true,
        createdAt,
        updatedAt: createdAt,
      },
      {
        id: "u_active_2",
        name: "Active Two",
        email: "active2@example.org",
        isActive: true,
        createdAt,
        updatedAt: createdAt,
      },
      {
        id: "u_inactive_1",
        name: "Inactive One",
        email: "inactive1@example.org",
        isActive: false,
        createdAt,
        updatedAt: createdAt,
      },
    ]);

    // Events (7 total):
    // - 2 past events (both published)
    // - 5 upcoming events: 2 published, 1 scheduled (future publishedAt), 2 drafts (publishedAt null)
    // At BASE_NOW_MS: total=7, published=4, upcoming=5
    const seededEvents: Array<typeof events.$inferInsert> = [
      {
        id: "ev_past_older",
        slug: "past-older",
        titleSv: "Past Older",
        eventDateStart: new Date(BASE_NOW_MS - 10 * DAY),
        eventDateEnd: new Date(BASE_NOW_MS - 10 * DAY + 2 * HOUR),
        signUpMaxParticipants: 40,
        publishedAt: new Date(BASE_NOW_MS - 20 * DAY),
        createdAt,
        updatedAt: createdAt,
      },
      {
        id: "ev_past_recent",
        slug: "past-recent",
        titleSv: "Past Recent",
        eventDateStart: new Date(BASE_NOW_MS - 2 * DAY),
        eventDateEnd: new Date(BASE_NOW_MS - 2 * DAY + 2 * HOUR),
        signUpMaxParticipants: 50,
        publishedAt: new Date(BASE_NOW_MS - 5 * DAY),
        createdAt,
        updatedAt: createdAt,
      },
      {
        id: "ev_up_3",
        slug: "upcoming-3",
        titleSv: "Upcoming 3",
        eventDateStart: new Date(BASE_NOW_MS + 3 * DAY),
        eventDateEnd: new Date(BASE_NOW_MS + 3 * DAY + 2 * HOUR),
        signUpMaxParticipants: 30,
        publishedAt: null,
        createdAt,
        updatedAt: createdAt,
      },
      {
        id: "ev_up_1",
        slug: "upcoming-1",
        titleSv: "Upcoming 1",
        eventDateStart: new Date(BASE_NOW_MS + 1 * DAY),
        eventDateEnd: new Date(BASE_NOW_MS + 1 * DAY + 2 * HOUR),
        signUpMaxParticipants: 100,
        publishedAt: new Date(BASE_NOW_MS - 1 * DAY),
        createdAt,
        updatedAt: createdAt,
      },
      {
        id: "ev_up_5",
        slug: "upcoming-5",
        titleSv: "Upcoming 5",
        eventDateStart: new Date(BASE_NOW_MS + 5 * DAY),
        eventDateEnd: new Date(BASE_NOW_MS + 5 * DAY + 2 * HOUR),
        signUpMaxParticipants: 20,
        publishedAt: null,
        createdAt,
        updatedAt: createdAt,
      },
      {
        id: "ev_up_2",
        slug: "upcoming-2",
        titleSv: "Upcoming 2",
        eventDateStart: new Date(BASE_NOW_MS + 2 * DAY),
        eventDateEnd: new Date(BASE_NOW_MS + 2 * DAY + 2 * HOUR),
        signUpMaxParticipants: 80,
        publishedAt: new Date(BASE_NOW_MS),
        createdAt,
        updatedAt: createdAt,
      },
      {
        id: "ev_up_4",
        slug: "upcoming-4",
        titleSv: "Upcoming 4",
        eventDateStart: new Date(BASE_NOW_MS + 4 * DAY),
        eventDateEnd: new Date(BASE_NOW_MS + 4 * DAY + 2 * HOUR),
        signUpMaxParticipants: 60,
        publishedAt: new Date(BASE_NOW_MS + 1 * DAY),
        createdAt,
        updatedAt: createdAt,
      },
    ];
    for (const row of seededEvents) {
      await db.insert(events).values(row);
    }

    // News: 2 published, 1 draft
    await db.insert(newsPosts).values([
      {
        id: "news_1",
        slug: "news-1",
        titleSv: "News 1",
        publishedAt: new Date(BASE_NOW_MS - 3 * DAY),
        createdAt,
        updatedAt: createdAt,
      },
      {
        id: "news_2",
        slug: "news-2",
        titleSv: "News 2",
        publishedAt: new Date(BASE_NOW_MS - 1 * DAY),
        createdAt,
        updatedAt: createdAt,
      },
      {
        id: "news_draft",
        slug: "news-draft",
        titleSv: "News Draft",
        publishedAt: null,
        createdAt,
        updatedAt: createdAt,
      },
    ]);

    // Static pages: 1 published, 2 hidden
    await db.insert(staticPages).values([
      {
        id: "page_pub",
        slug: "about",
        titleSv: "About",
        published: true,
        updatedAt: createdAt,
      },
      {
        id: "page_hidden_1",
        slug: "hidden-1",
        titleSv: "Hidden 1",
        published: false,
        updatedAt: createdAt,
      },
      {
        id: "page_hidden_2",
        slug: "hidden-2",
        titleSv: "Hidden 2",
        published: false,
        updatedAt: createdAt,
      },
    ]);

    // Gallery: 1 album, 2 photos
    await db.insert(galleryAlbums).values({
      id: "album_1",
      slug: "album-1",
      titleSv: "Album 1",
      createdAt,
    });
    await db.insert(galleryPhotos).values([
      {
        id: "photo_1",
        albumId: "album_1",
        storageKey: "gallery/album-1/1.jpg",
        createdAt,
      },
      {
        id: "photo_2",
        albumId: "album_1",
        storageKey: "gallery/album-1/2.jpg",
        createdAt,
      },
    ]);

    // Archive: 1 collection, 3 documents
    await db.insert(archiveCollections).values({
      id: "arch_col_1",
      slug: "minutes",
      titleSv: "Minutes",
      publishedAt: createdAt,
      createdAt,
    });
    await db.insert(archiveDocuments).values([
      {
        id: "arch_doc_1",
        collectionId: "arch_col_1",
        title: "Doc 1",
        storageKey: "archive/1.pdf",
        createdAt,
      },
      {
        id: "arch_doc_2",
        collectionId: "arch_col_1",
        title: "Doc 2",
        storageKey: "archive/2.pdf",
        createdAt,
      },
      {
        id: "arch_doc_3",
        collectionId: "arch_col_1",
        title: "Doc 3",
        storageKey: "archive/3.pdf",
        createdAt,
      },
    ]);

    // Exambank: 2 archives, 1 file
    await db.insert(examArchives).values([
      {
        id: "exam_1",
        slug: "cs101",
        title: "CS101",
        publishedAt: createdAt,
        createdAt,
      },
      {
        id: "exam_2",
        slug: "cs102",
        title: "CS102",
        publishedAt: createdAt,
        createdAt,
      },
    ]);
    await db.insert(examFiles).values({
      id: "exam_file_1",
      archiveId: "exam_1",
      title: "CS101 2026",
      storageKey: "exambank/cs101-2026.pdf",
      createdAt,
    });

    // Polls (4 total): 1 open, 1 ended, 1 draft, 1 scheduled (future publishedAt)
    await db.insert(pollQuestions).values([
      {
        id: "poll_open",
        questionSv: "Open poll?",
        ended: false,
        publishedAt: new Date(BASE_NOW_MS - 1 * DAY),
        createdAt,
      },
      {
        id: "poll_ended",
        questionSv: "Ended poll?",
        ended: true,
        publishedAt: new Date(BASE_NOW_MS - 5 * DAY),
        createdAt,
      },
      {
        id: "poll_draft",
        questionSv: "Draft poll?",
        ended: false,
        publishedAt: null,
        createdAt,
      },
      {
        id: "poll_scheduled",
        questionSv: "Scheduled poll?",
        ended: false,
        publishedAt: new Date(BASE_NOW_MS + 2 * DAY),
        createdAt,
      },
    ]);

    // Booking: 2 active rooms, 1 inactive room
    await db.insert(bookableRooms).values([
      {
        id: "room_1",
        slug: "sauna",
        nameSv: "Sauna",
        isActive: true,
        createdAt,
      },
      {
        id: "room_2",
        slug: "clubroom",
        nameSv: "Clubroom",
        isActive: true,
        createdAt,
      },
      {
        id: "room_3",
        slug: "storage",
        nameSv: "Storage",
        isActive: false,
        createdAt,
      },
    ]);

    // CTF (3 total): 1 published, 1 scheduled, 1 draft
    await db.insert(ctfEvents).values([
      {
        id: "ctf_pub",
        slug: "ctf-pub",
        titleSv: "CTF Published",
        startDate: new Date(BASE_NOW_MS - 1 * DAY),
        endDate: new Date(BASE_NOW_MS + 1 * DAY),
        publishedAt: new Date(BASE_NOW_MS - 2 * DAY),
        createdAt,
      },
      {
        id: "ctf_sched",
        slug: "ctf-sched",
        titleSv: "CTF Scheduled",
        startDate: new Date(BASE_NOW_MS + 5 * DAY),
        endDate: new Date(BASE_NOW_MS + 6 * DAY),
        publishedAt: new Date(BASE_NOW_MS + 1 * DAY),
        createdAt,
      },
      {
        id: "ctf_draft",
        slug: "ctf-draft",
        titleSv: "CTF Draft",
        startDate: new Date(BASE_NOW_MS + 10 * DAY),
        endDate: new Date(BASE_NOW_MS + 11 * DAY),
        publishedAt: null,
        createdAt,
      },
    ]);

    // Alumni: 2 recipients
    await db.insert(alumniEmailRecipients).values([
      { id: "alum_1", email: "alum1@example.org" },
      { id: "alum_2", email: "alum2@example.org" },
    ]);

    // Expenses: 2 pending, 1 approved, 1 rejected
    await db.insert(expenseClaims).values([
      {
        id: "exp_pending_1",
        recipientName: "Alice",
        description: "Coffee",
        amountCents: 1500,
        paymentMethod: "bank",
        status: "pending",
        createdAt,
      },
      {
        id: "exp_pending_2",
        recipientName: "Bob",
        description: "Snacks",
        amountCents: 2500,
        paymentMethod: "cash",
        status: "pending",
        createdAt,
      },
      {
        id: "exp_approved",
        recipientName: "Carol",
        description: "Badges",
        amountCents: 4000,
        paymentMethod: "bank",
        status: "approved",
        createdAt,
      },
      {
        id: "exp_rejected",
        recipientName: "Dave",
        description: "Unapproved item",
        amountCents: 9900,
        paymentMethod: "bank",
        status: "rejected",
        createdAt,
      },
    ]);
  });

  it("computes accurate counts across all 12 sections in one D1 batch round trip", async () => {
    const batchCalls: number[] = [];
    const spyingEnv: PlatformEnv = {
      ...testEnv,
      DB: {
        prepare: (query: string) => testEnv.DB.prepare(query),
        batch: async <T = unknown>(statements: D1PreparedStatement[]) => {
          batchCalls.push(statements.length);
          return testEnv.DB.batch<T>(statements);
        },
      } as unknown as D1Database,
    };

    const summary = await getAdminOverviewSummary(spyingEnv, ALL_VISIBLE, BASE_NOW_MS);

    expect(batchCalls).toEqual([3]);
    expect(summary.counts).toEqual({
      membersTotal: 3,
      membersActive: 2,
      eventsTotal: 7,
      eventsPublished: 4,
      eventsUpcoming: 5,
      newsTotal: 3,
      newsDrafts: 1,
      pagesTotal: 3,
      pagesHidden: 2,
      galleryAlbums: 1,
      galleryPhotos: 2,
      archiveCollections: 1,
      archiveDocuments: 3,
      examArchives: 2,
      examFiles: 1,
      pollsTotal: 4,
      pollsOpen: 1,
      bookingRooms: 3,
      bookingActiveRooms: 2,
      ctfTotal: 3,
      ctfPublished: 1,
      alumniRecipients: 2,
      expensesPending: 2,
    });
  });

  it("omits disabled sections from SQL projections and returns zero counts for them", async () => {
    const preparedSql: string[] = [];
    const spyingEnv: PlatformEnv = {
      ...testEnv,
      DB: {
        prepare: (query: string) => {
          preparedSql.push(query);
          return testEnv.DB.prepare(query);
        },
        batch: <T = unknown>(statements: D1PreparedStatement[]) => testEnv.DB.batch<T>(statements),
      } as unknown as D1Database,
    };

    const partial = await getAdminOverviewSummary(
      spyingEnv,
      {
        ...NONE_VISIBLE,
        news: true,
        polls: true,
        expenses: true,
      },
      BASE_NOW_MS,
    );

    expect(preparedSql).toHaveLength(1);
    expect(preparedSql[0]).toContain("news_posts");
    expect(preparedSql[0]).toContain("poll_questions");
    expect(preparedSql[0]).toContain("expense_claims");
    expect(preparedSql[0]).not.toContain("FROM events");
    expect(preparedSql[0]).not.toContain("FROM user");
    expect(preparedSql[0]).not.toContain("FROM static_pages");
    expect(preparedSql[0]).not.toContain("FROM ctf_events");

    expect(partial.counts.newsTotal).toBe(3);
    expect(partial.counts.newsDrafts).toBe(1);
    expect(partial.counts.pollsTotal).toBe(4);
    expect(partial.counts.pollsOpen).toBe(1);
    expect(partial.counts.expensesPending).toBe(2);

    expect(partial.counts.membersTotal).toBe(0);
    expect(partial.counts.eventsTotal).toBe(0);
    expect(partial.counts.pagesTotal).toBe(0);
    expect(partial.counts.ctfTotal).toBe(0);
    expect(partial.featuredEvents).toEqual([]);
    expect(partial.hasUpcomingEvents).toBe(false);

    // When all sections are hidden, no SQL statements are prepared or executed.
    preparedSql.length = 0;
    const empty = await getAdminOverviewSummary(spyingEnv, NONE_VISIBLE, BASE_NOW_MS);
    expect(preparedSql).toHaveLength(0);
    expect(empty.featuredEvents).toEqual([]);
    expect(empty.hasUpcomingEvents).toBe(false);
    expect(empty.counts.newsTotal).toBe(0);
  });

  it("orders upcoming featured events ascending (max 4) and falls back to recent descending when none are upcoming", async () => {
    const withUpcoming = await getAdminOverviewSummary(
      testEnv,
      { ...NONE_VISIBLE, events: true },
      BASE_NOW_MS,
    );

    expect(withUpcoming.hasUpcomingEvents).toBe(true);
    expect(withUpcoming.featuredEvents).toHaveLength(4);
    expect(withUpcoming.featuredEvents.map((e) => e.id)).toEqual([
      "ev_up_1",
      "ev_up_2",
      "ev_up_3",
      "ev_up_4",
    ]);
    expect(withUpcoming.featuredEvents[0]).toEqual({
      id: "ev_up_1",
      slug: "upcoming-1",
      titleSv: "Upcoming 1",
      eventDateStart: BASE_NOW_MS + 1 * DAY,
      signUpMaxParticipants: 100,
      publishedAt: BASE_NOW_MS - 1 * DAY,
    });
    expect(withUpcoming.featuredEvents[2]?.publishedAt).toBeNull();

    // Advance clock past all seeded events so fallback recent events are returned descending (max 4).
    const farFutureMs = BASE_NOW_MS + 30 * DAY;
    const fallbackRecent = await getAdminOverviewSummary(
      testEnv,
      { ...NONE_VISIBLE, events: true },
      farFutureMs,
    );

    expect(fallbackRecent.hasUpcomingEvents).toBe(false);
    expect(fallbackRecent.counts.eventsUpcoming).toBe(0);
    expect(fallbackRecent.counts.eventsPublished).toBe(5);
    expect(fallbackRecent.featuredEvents).toHaveLength(4);
    expect(fallbackRecent.featuredEvents.map((e) => e.id)).toEqual([
      "ev_up_5",
      "ev_up_4",
      "ev_up_3",
      "ev_up_2",
    ]);
  });
});
