import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { eventsApiRoutes } from "@/api/routes/events";
import { eventAttendees, events } from "@/features/events/schema";
import {
  adminAddEventAttendee,
  createAdminEvent,
  exportAdminEventAttendeesCsv,
  getPublishedEventBySlug,
  listAdminEventAttendeesPage,
  registerEventSignup,
  updateAdminEvent,
} from "@/features/events/service";
import {
  preloadEventRegistrationContext,
  resolvePreloadedRegistrationRateLimits,
} from "@/features/events/services/registration-preload";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { makeTestPlatformEnv } from "./test-helpers";

function makeEventEnv(overrides: Partial<PlatformEnv> = {}): PlatformEnv {
  return makeTestPlatformEnv({
    JOBS: { send: async () => undefined } as unknown as PlatformEnv["JOBS"],
    ...overrides,
  });
}

async function seedTimingEvent(
  db: ReturnType<typeof createDb>,
  overrides: Partial<typeof events.$inferInsert> & { id: string; slug: string },
) {
  const now = new Date();
  await db.insert(events).values({
    titleSv: overrides.slug,
    contentSv: "Timing test event",
    eventDateStart: new Date(now.getTime() + 7 * 86_400_000),
    eventDateEnd: new Date(now.getTime() + 7 * 86_400_000 + 3 * 3_600_000),
    signUpEnabled: true,
    requireRegistrationTerms: false,
    signUpMembersOnly: false,
    signUpOpenMembers: new Date(now.getTime() - 60_000),
    signUpOpenOthers: new Date(now.getTime() - 60_000),
    signUpDeadline: new Date(now.getTime() + 6 * 86_400_000),
    signUpCancelling: true,
    signUpCancellingDeadline: new Date(now.getTime() + 6 * 86_400_000),
    signUpMaxParticipants: 10,
    attendeeNrCounter: 0,
    avecAllowed: true,
    captchaRequired: false,
    titleShine: false,
    backgroundImageLayout: "full",
    publishedAt: new Date(now.getTime() - 60_000),
    createdAt: now,
    updatedAt: now,
    ...overrides,
  });
}

describe("Event registration timing and ordering guarantees", () => {
  it("enforces monotonic D1 commit timestamps across skewed clocks, avec pairs, admin adds, CSV export, and broadcasts", async () => {
    const broadcasts: Array<{ attendeeNr: number; timestamp: string }> = [];
    const env = makeEventEnv({
      EVENT_ROOM: {
        getByName: () => ({
          broadcastRegistration: async (payload: { attendeeNr: number; timestamp: string }) => {
            broadcasts.push({ attendeeNr: payload.attendeeNr, timestamp: payload.timestamp });
            return 1;
          },
          broadcastRoomInvalidate: async () => 1,
        }),
      } as unknown as PlatformEnv["EVENT_ROOM"],
    });
    const db = createDb(env.DB);
    const runId = crypto.randomUUID().slice(0, 8);
    const eventId = `evt_mono_${runId}`;
    const slug = `mono-${runId}`;
    const baseMs = Date.now();

    await seedTimingEvent(db, {
      id: eventId,
      slug,
      signUpOpenMembers: new Date(baseMs - 60_000),
      signUpOpenOthers: new Date(baseMs - 60_000),
    });

    // Attendee #10 commits with a slightly ahead isolate clock (baseMs + 5000).
    const first = await registerEventSignup(
      env,
      {
        eventSlug: slug,
        firstName: "First",
        lastName: "One",
        email: `first-${runId}@abo.fi`,
        anonymous: false,
        preferences: {},
      },
      { isMember: true, now: new Date(baseMs + 5_000) },
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.attendeeNr).toBe(10);

    // Attendee #20 + avec #30 commit second with an earlier skewed clock (baseMs + 1000).
    // D1 must clamp their created_at >= #10's committed timestamp so timestamps never invert.
    const secondWithAvec = await registerEventSignup(
      env,
      {
        eventSlug: slug,
        firstName: "Second",
        lastName: "Primary",
        email: `second-${runId}@abo.fi`,
        anonymous: false,
        preferences: {},
        avec: {
          firstName: "Second",
          lastName: "Avec",
          email: `second-avec-${runId}@abo.fi`,
          anonymous: false,
          preferences: {},
        },
      },
      { isMember: true, now: new Date(baseMs + 1_000) },
    );
    expect(secondWithAvec.ok).toBe(true);
    if (!secondWithAvec.ok) return;
    expect(secondWithAvec.attendeeNr).toBe(20);
    expect(secondWithAvec.avecAttendeeNr).toBe(30);

    // Attendee #40 commits later with wall clock baseMs + 9000.
    const third = await registerEventSignup(
      env,
      {
        eventSlug: slug,
        firstName: "Third",
        lastName: "Member",
        email: `third-${runId}@abo.fi`,
        anonymous: false,
        preferences: {},
      },
      { isMember: true, now: new Date(baseMs + 9_000) },
    );
    expect(third.ok).toBe(true);

    // Admin manual add must also preserve monotonic timestamps even if wall clock < #40.
    const adminAdded = await adminAddEventAttendee(env, eventId, {
      firstName: "Admin",
      lastName: "Added",
      email: `admin-add-${runId}@abo.fi`,
      anonymous: false,
    });
    expect(adminAdded.ok).toBe(true);

    const adminPage = await listAdminEventAttendeesPage(env, eventId, { pageSize: 20 });
    expect(adminPage.items.map((row) => row.attendeeNr)).toEqual([10, 20, 30, 40, 50]);
    const timestamps = adminPage.items.map((row) => row.createdAt.getTime());
    expect(timestamps[0]).toBe(baseMs + 5_000);
    expect(timestamps[1]).toBe(baseMs + 5_000);
    expect(timestamps[2]).toBe(baseMs + 5_000);
    expect(timestamps[3]).toBe(baseMs + 9_000);
    expect(timestamps[4]).toBeGreaterThanOrEqual(baseMs + 9_000);

    for (let i = 1; i < timestamps.length; i++) {
      const prev = timestamps[i - 1] ?? 0;
      const curr = timestamps[i] ?? 0;
      expect(curr).toBeGreaterThanOrEqual(prev);
    }

    // Broadcast timestamps must match the exact committed D1 timestamps (never the skewed input).
    expect(broadcasts).toEqual([
      { attendeeNr: 10, timestamp: new Date(baseMs + 5_000).toISOString() },
      { attendeeNr: 20, timestamp: new Date(baseMs + 5_000).toISOString() },
      { attendeeNr: 30, timestamp: new Date(baseMs + 5_000).toISOString() },
      { attendeeNr: 40, timestamp: new Date(baseMs + 9_000).toISOString() },
    ]);

    // Public list and CSV export agree on ascending attendeeNr and monotonic Registered at.
    const publicDetail = await getPublishedEventBySlug(env, slug, { isMember: true });
    expect(publicDetail?.status).toBe("ok");
    if (publicDetail?.status === "ok") {
      expect(publicDetail.attendees.map((a) => a.attendeeNr)).toEqual([10, 20, 30, 40, 50]);
    }
    const csv = await exportAdminEventAttendeesCsv(env, eventId);
    expect(csv).not.toBeNull();
    const csvLines = (csv ?? "").split("\n").slice(1);
    expect(csvLines).toHaveLength(5);
    expect(csvLines[1]).toContain(new Date(baseMs + 5_000).toISOString());
    expect(csvLines[2]).toContain(new Date(baseMs + 5_000).toISOString());
  });

  it("enforces the registration window atomically inside D1 even when preloaded context is stale", async () => {
    const env = makeEventEnv();
    const db = createDb(env.DB);
    const runId = crypto.randomUUID().slice(0, 8);
    const eventId = `evt_stale_${runId}`;
    const slug = `stale-${runId}`;
    const now = new Date();

    await seedTimingEvent(db, { id: eventId, slug });

    const preloaded = await preloadEventRegistrationContext(env, new Headers(), slug, { now });
    expect(preloaded.prefetched.event?.id).toBe(eventId);

    // Concurrently close registration in D1 after preload completed.
    await db
      .update(events)
      .set({ signUpDeadline: new Date(now.getTime() - 1_000) })
      .where(eq(events.id, eventId));

    const rejected = await registerEventSignup(
      env,
      {
        eventSlug: slug,
        firstName: "Late",
        lastName: "Racer",
        email: `late-${runId}@abo.fi`,
        anonymous: false,
        preferences: {},
      },
      {
        isMember: true,
        prefetchedContext: preloaded.prefetched,
        now,
      },
    );
    expect(rejected).toEqual({ ok: false, code: "registration_closed" });

    const [eventRow] = await db.select().from(events).where(eq(events.id, eventId));
    const rows = await db.select().from(eventAttendees).where(eq(eventAttendees.eventId, eventId));
    expect(eventRow?.attendeeNrCounter).toBe(0);
    expect(rows).toHaveLength(0);
  });

  it("keeps isReserveOverflow identical between initial signup and idempotent replay when primary+avec straddles max capacity", async () => {
    const env = makeEventEnv();
    const db = createDb(env.DB);
    const runId = crypto.randomUUID().slice(0, 8);
    const eventId = `evt_straddle_${runId}`;
    const slug = `straddle-${runId}`;

    await seedTimingEvent(db, {
      id: eventId,
      slug,
      signUpMaxParticipants: 2,
      avecAllowed: true,
    });

    // Seat 1 of 2 taken.
    const first = await registerEventSignup(
      env,
      {
        eventSlug: slug,
        firstName: "Seat",
        lastName: "One",
        email: `seat1-${runId}@abo.fi`,
        anonymous: false,
        preferences: {},
      },
      { isMember: true },
    );
    expect(first.ok).toBe(true);

    // Primary (#20, seat 2 of 2) + Avec (#30, seat 3 -> reserve) straddles max=2.
    const idempotencyKey = `straddle-key-${runId}`;
    const payload = {
      eventSlug: slug,
      firstName: "Seat",
      lastName: "Two",
      email: `seat2-${runId}@abo.fi`,
      anonymous: false,
      idempotencyKey,
      preferences: {},
      avec: {
        firstName: "Reserve",
        lastName: "Avec",
        email: `seat3-${runId}@abo.fi`,
        anonymous: false,
        preferences: {},
      },
    };
    const initial = await registerEventSignup(env, payload, { isMember: true });
    const replayed = await registerEventSignup(env, payload, { isMember: true });

    expect(initial).toMatchObject({
      ok: true,
      attendeeNr: 20,
      avecAttendeeNr: 30,
      isReserveOverflow: true,
    });
    expect(replayed).toMatchObject({
      ok: true,
      attendeeNr: 20,
      avecAttendeeNr: 30,
      isReserveOverflow: true,
      replayed: true,
    });
  });

  it("rejects inverted signup windows in createAdminEvent and updateAdminEvent", async () => {
    const env = makeEventEnv();
    const db = createDb(env.DB);
    const runId = crypto.randomUUID().slice(0, 8);
    const authorId = `timing_author_${runId}`;
    const now = new Date();
    await db.insert(user).values({
      id: authorId,
      name: "Timing Admin",
      email: `timing-admin-${runId}@abo.fi`,
      emailVerified: true,
      isActive: true,
      isSuperuser: true,
      createdAt: now,
      updatedAt: now,
    });
    const start = new Date(Date.now() + 10 * 86_400_000);
    const end = new Date(start.getTime() + 4 * 3_600_000);

    const badCreate = await createAdminEvent(env, {
      slug: `bad-window-${runId}`,
      titleSv: "Bad Window",
      contentSv: "",
      eventDateStart: start,
      eventDateEnd: end,
      signUpEnabled: true,
      signUpMembersOnly: false,
      signUpOpenMembers: new Date(start.getTime() - 86_400_000),
      signUpOpenOthers: null,
      signUpDeadline: new Date(start.getTime() - 2 * 86_400_000),
      signUpCancelling: false,
      signUpCancellingDeadline: null,
      signUpMaxParticipants: 20,
      avecAllowed: false,
      passcode: null,
      captchaRequired: false,
      titleShine: false,
      backgroundImageKey: null,
      backgroundImageLayout: "full",
      parentEventId: null,
      publishedAt: null,
      authorId,
    });
    expect(badCreate).toEqual({ ok: false, code: "invalid_dates", id: "", slug: "" });

    const goodCreate = await createAdminEvent(env, {
      slug: `good-window-${runId}`,
      titleSv: "Good Window",
      contentSv: "",
      eventDateStart: start,
      eventDateEnd: end,
      signUpEnabled: true,
      signUpMembersOnly: false,
      signUpOpenMembers: new Date(start.getTime() - 3 * 86_400_000),
      signUpOpenOthers: new Date(start.getTime() - 2 * 86_400_000),
      signUpDeadline: new Date(start.getTime() - 86_400_000),
      signUpCancelling: false,
      signUpCancellingDeadline: null,
      signUpMaxParticipants: 20,
      avecAllowed: false,
      passcode: null,
      captchaRequired: false,
      titleShine: false,
      backgroundImageKey: null,
      backgroundImageLayout: "full",
      parentEventId: null,
      publishedAt: null,
      authorId,
    });
    expect(goodCreate.ok).toBe(true);
    if (!goodCreate.ok) return;

    const badUpdate = await updateAdminEvent(env, goodCreate.id, {
      slug: goodCreate.slug,
      titleSv: "Good Window",
      contentSv: "",
      eventDateStart: start,
      eventDateEnd: end,
      signUpEnabled: true,
      signUpMembersOnly: false,
      signUpOpenMembers: new Date(start.getTime() - 86_400_000),
      signUpOpenOthers: new Date(start.getTime() + 86_400_000),
      signUpDeadline: new Date(start.getTime() - 3_600_000),
      signUpCancelling: false,
      signUpCancellingDeadline: null,
      signUpMaxParticipants: 20,
      avecAllowed: false,
      passcode: null,
      captchaRequired: false,
      titleShine: false,
      backgroundImageKey: null,
      backgroundImageLayout: "full",
      parentEventId: null,
      publishedAt: null,
    });
    expect(badUpdate).toEqual({ ok: false, code: "invalid_dates", id: "", slug: "" });
  });

  it("emits transition-bounded edge cache headers on /api/v1/events/:slug near registration opening", async () => {
    const env = makeEventEnv();
    const db = createDb(env.DB);
    const runId = crypto.randomUUID().slice(0, 8);
    const nowMs = Date.now();

    const soonSlug = `open-soon-${runId}`;
    await seedTimingEvent(db, {
      id: `evt_soon_${runId}`,
      slug: soonSlug,
      signUpOpenMembers: new Date(nowMs + 20_000),
      signUpOpenOthers: new Date(nowMs + 20_000),
    });

    const soonRes = await eventsApiRoutes.fetch(
      new Request(`https://date.example.org/${soonSlug}`),
      env,
    );
    expect(soonRes.status).toBe(200);
    const soonEdgeCache = soonRes.headers.get("cloudflare-cdn-cache-control") ?? "";
    expect(soonEdgeCache).toMatch(/^public, max-age=(?:1[0-9]|[1-9])$/);
    expect(soonEdgeCache).not.toContain("stale-while-revalidate");

    const imminentSlug = `open-imminent-${runId}`;
    await seedTimingEvent(db, {
      id: `evt_imm_${runId}`,
      slug: imminentSlug,
      signUpOpenMembers: new Date(nowMs + 3_000),
      signUpOpenOthers: new Date(nowMs + 3_000),
    });

    const immRes = await eventsApiRoutes.fetch(
      new Request(`https://date.example.org/${imminentSlug}`),
      env,
    );
    expect(immRes.status).toBe(200);
    expect(immRes.headers.get("cache-control")).toBe("private, no-store");
    vi.restoreAllMocks();
  });

  it("rejects scheduled unpublished events at arrival so they cannot skip Turnstile across publishedAt", async () => {
    const env = makeEventEnv();
    const db = createDb(env.DB);
    const runId = crypto.randomUUID().slice(0, 8);
    const slug = `sched-pub-${runId}`;
    const baseMs = Date.now();

    await seedTimingEvent(db, {
      id: `evt_sched_${runId}`,
      slug,
      captchaRequired: true,
      publishedAt: new Date(baseMs + 50),
      signUpOpenMembers: new Date(baseMs - 60_000),
      signUpOpenOthers: new Date(baseMs - 60_000),
    });

    const preloadedBeforePub = await preloadEventRegistrationContext(env, new Headers(), slug, {
      now: new Date(baseMs),
      clientKey: "203.0.113.9",
    });
    const resolvedBeforePub = resolvePreloadedRegistrationRateLimits(
      slug,
      preloadedBeforePub,
      "203.0.113.9",
    );
    expect(resolvedBeforePub.isPublished).toBe(false);
    expect(resolvedBeforePub.arrivalRejectionCode).toBe("event_not_found");

    // Once published and within open window, arrivalRejectionCode clears so Turnstile runs.
    const preloadedAfterPub = await preloadEventRegistrationContext(env, new Headers(), slug, {
      now: new Date(baseMs + 100),
      clientKey: "203.0.113.9",
    });
    const resolvedAfterPub = resolvePreloadedRegistrationRateLimits(
      slug,
      preloadedAfterPub,
      "203.0.113.9",
    );
    expect(resolvedAfterPub.isPublished).toBe(true);
    expect(resolvedAfterPub.arrivalRejectionCode).toBeNull();
  });
});
