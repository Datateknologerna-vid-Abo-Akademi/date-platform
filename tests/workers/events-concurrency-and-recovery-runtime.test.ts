import { applyD1Migrations, env, SELF } from "cloudflare:test";
import { defaultAssociationConfig } from "@associations/default";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { eventBillingConfigurations } from "@/features/billing/schema";
import { eventAttendees, events } from "@/features/events/schema";
import {
  adminDeleteEventAttendee,
  buildManagementExpiry,
  cancelManagedRegistration,
  getPublishedEventLiveAttendees,
  listAdminEventAttendeesPage,
  registerEventSignup,
  signSignupManagementToken,
} from "@/features/events/service";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { jobOutbox } from "@/platform/jobs/schema";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

async function listAdminEventAttendees(runtimeEnv: PlatformEnv, eventId: string) {
  return (await listAdminEventAttendeesPage(runtimeEnv, eventId, { pageSize: 100 })).items;
}

function makeQuietEnv(overrides: Partial<PlatformEnv> = {}): PlatformEnv {
  return {
    ...testEnv,
    ...overrides,
    JOBS: {
      send: async () => undefined,
    },
  } as unknown as PlatformEnv;
}

async function seedEvent(
  db: ReturnType<typeof createDb>,
  overrides: Partial<typeof events.$inferInsert> & { id: string; slug: string },
) {
  const now = new Date();
  await db.insert(events).values({
    titleSv: overrides.slug,
    contentSv: "Test event",
    eventDateStart: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000),
    eventDateEnd: new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000 + 3 * 60 * 60 * 1000),
    signUpEnabled: true,
    requireRegistrationTerms: false,
    signUpMembersOnly: false,
    signUpOpenMembers: new Date(now.getTime() - 60_000),
    signUpOpenOthers: new Date(now.getTime() - 60_000),
    signUpDeadline: new Date(now.getTime() + 6 * 24 * 60 * 60 * 1000),
    signUpCancelling: true,
    signUpCancellingDeadline: new Date(now.getTime() + 6 * 24 * 60 * 60 * 1000),
    signUpMaxParticipants: 1,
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

function nextWsMessage(ws: WebSocket, timeoutMs = 3_000): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("Timed out waiting for WebSocket message"));
    }, timeoutMs);
    ws.addEventListener(
      "message",
      (event) => {
        clearTimeout(timer);
        resolve(JSON.parse(String(event.data)) as Record<string, unknown>);
      },
      { once: true },
    );
  });
}

describe("Events concurrency, crash recovery, idempotency, and live resync runtime", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  });

  it("lets exactly one concurrent signup claim the last child spot and agrees with the organizer list", async () => {
    const db = createDb(testEnv.DB);
    const runtimeEnv = makeQuietEnv();
    const parentId = "evt_race_parent";
    const childId = "evt_race_child";

    await seedEvent(db, {
      id: parentId,
      slug: "race-parent",
      signUpMaxParticipants: 100,
    });
    await seedEvent(db, {
      id: childId,
      slug: "race-child-last-spot",
      parentEventId: parentId,
      signUpMaxParticipants: 1,
    });

    const racers = Array.from({ length: 6 }, (_, index) =>
      registerEventSignup(
        runtimeEnv,
        {
          eventSlug: "race-child-last-spot",
          firstName: `Racer${index}`,
          lastName: "Student",
          email: `racer-${index}@abo.fi`,
          anonymous: false,
          preferences: {},
        },
        { isMember: true },
      ),
    );

    const results = await Promise.all(racers);
    const winners = results.filter((res) => res.ok);
    const losers = results.filter((res) => !res.ok);

    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(5);
    expect(losers.every((res) => !res.ok && res.code === "child_event_full")).toBe(true);

    const adminList = await listAdminEventAttendees(runtimeEnv, childId);
    const publicLive = await getPublishedEventLiveAttendees(runtimeEnv, "race-child-last-spot", {
      isMember: true,
      isAuthenticated: true,
    });

    expect(adminList).toHaveLength(1);
    expect(adminList[0]?.attendeeNr).toBe(winners[0]?.attendeeNr);
    expect(publicLive?.attendeeCount).toBe(1);
    expect(publicLive?.attendees.map((a) => a.attendeeNr)).toEqual(
      adminList.map((a) => a.attendeeNr),
    );
  });

  it("places the second concurrent standalone signup on reserve without losing either record", async () => {
    const db = createDb(testEnv.DB);
    const runtimeEnv = makeQuietEnv();
    const standaloneId = "evt_race_standalone";

    await seedEvent(db, {
      id: standaloneId,
      slug: "race-standalone-cap1",
      signUpMaxParticipants: 1,
    });

    const [first, second] = await Promise.all([
      registerEventSignup(
        runtimeEnv,
        {
          eventSlug: "race-standalone-cap1",
          firstName: "First",
          lastName: "Member",
          email: "standalone-a@abo.fi",
          anonymous: false,
          preferences: {},
        },
        { isMember: true },
      ),
      registerEventSignup(
        runtimeEnv,
        {
          eventSlug: "race-standalone-cap1",
          firstName: "Second",
          lastName: "Member",
          email: "standalone-b@abo.fi",
          anonymous: false,
          preferences: {},
        },
        { isMember: true },
      ),
    ]);

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;

    // Exactly one holds the confirmed spot and the other is flagged as reserve overflow.
    expect([first.isReserveOverflow, second.isReserveOverflow].sort()).toEqual([false, true]);
    expect(new Set([first.attendeeNr, second.attendeeNr]).size).toBe(2);
  });

  it("replays dropped-connection retries idempotently without duplicates and blocks key/email mismatches", async () => {
    const db = createDb(testEnv.DB);
    const runtimeEnv = makeQuietEnv();
    const eventId = "evt_idempotency_retry";

    await seedEvent(db, {
      id: eventId,
      slug: "idempotency-retry-event",
      signUpMaxParticipants: 10,
      avecAllowed: true,
    });

    const idempotencyKey = "client-attempt-uuid-0001";
    const first = await registerEventSignup(
      runtimeEnv,
      {
        eventSlug: "idempotency-retry-event",
        firstName: "Ada",
        lastName: "Lovelace",
        email: "ada-retry@abo.fi",
        anonymous: false,
        idempotencyKey,
        avec: {
          firstName: "Grace",
          lastName: "Hopper",
          email: "grace-retry@abo.fi",
          anonymous: false,
          preferences: {},
        },
        preferences: {},
      },
      { isMember: true },
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    // Retrying the exact same submission after a dropped response returns the original confirmation.
    const replay = await registerEventSignup(
      runtimeEnv,
      {
        eventSlug: "idempotency-retry-event",
        firstName: "Ada",
        lastName: "Lovelace",
        email: "ada-retry@abo.fi",
        anonymous: false,
        idempotencyKey,
        avec: {
          firstName: "Grace",
          lastName: "Hopper",
          email: "grace-retry@abo.fi",
          anonymous: false,
          preferences: {},
        },
        preferences: {},
      },
      { isMember: true },
    );
    expect(replay).toEqual({
      ok: true,
      attendeeId: first.attendeeId,
      attendeeNr: first.attendeeNr,
      avecAttendeeId: first.avecAttendeeId,
      avecAttendeeNr: first.avecAttendeeNr,
      isReserveOverflow: false,
      replayed: true,
    });

    // Different key for the same email is still rejected as duplicate_email (no attendeeNr leak).
    const differentKey = await registerEventSignup(
      runtimeEnv,
      {
        eventSlug: "idempotency-retry-event",
        firstName: "Ada",
        lastName: "Lovelace",
        email: "ada-retry@abo.fi",
        anonymous: false,
        idempotencyKey: "different-attempt-uuid-0002",
        preferences: {},
      },
      { isMember: true },
    );
    expect(differentKey).toEqual({ ok: false, code: "duplicate_email" });

    // Same key with a different email does not replay Ada's registration.
    const wrongEmail = await registerEventSignup(
      runtimeEnv,
      {
        eventSlug: "idempotency-retry-event",
        firstName: "Mallory",
        lastName: "Probe",
        email: "mallory@abo.fi",
        anonymous: false,
        idempotencyKey,
        preferences: {},
      },
      { isMember: true },
    );
    expect(wrongEmail).toEqual({ ok: false, code: "duplicate_email" });

    const adminRows = await listAdminEventAttendees(runtimeEnv, eventId);
    expect(adminRows).toHaveLength(2);

    // Concurrent burst with the same idempotency key on a cap-1 child event produces exactly 1 row.
    const burstChildId = "evt_idempotency_burst_child";
    await seedEvent(db, {
      id: burstChildId,
      slug: "idempotency-burst-child",
      parentEventId: eventId,
      signUpMaxParticipants: 1,
      avecAllowed: false,
    });
    const burstKey = "concurrent-idempotency-key-0001";
    const burstResults = await Promise.all(
      Array.from({ length: 5 }, () =>
        registerEventSignup(
          runtimeEnv,
          {
            eventSlug: "idempotency-burst-child",
            firstName: "Burst",
            lastName: "Retry",
            email: "burst-retry@abo.fi",
            anonymous: false,
            idempotencyKey: burstKey,
            preferences: {},
          },
          { isMember: true },
        ),
      ),
    );
    expect(burstResults.every((res) => res.ok)).toBe(true);
    const uniqueAttendeeIds = new Set(
      burstResults.filter((res) => res.ok).map((res) => res.attendeeId),
    );
    expect(uniqueAttendeeIds.size).toBe(1);
    expect(await listAdminEventAttendees(runtimeEnv, burstChildId)).toHaveLength(1);
  });

  it("atomically rolls back paired avec duplicate emails and child cap-1 avec overflow without counter leaks", async () => {
    const db = createDb(testEnv.DB);
    const runtimeEnv = makeQuietEnv();
    const parentId = "evt_atomic_avec_parent";
    const childId = "evt_atomic_avec_child";

    await seedEvent(db, {
      id: parentId,
      slug: "atomic-avec-parent",
      signUpMaxParticipants: 50,
      avecAllowed: true,
    });
    await seedEvent(db, {
      id: childId,
      slug: "atomic-avec-child-cap2",
      parentEventId: parentId,
      signUpMaxParticipants: 2,
      avecAllowed: true,
    });

    // 1. Register Bob first (#10) on the child event (1/2 seats used).
    const bob = await registerEventSignup(
      runtimeEnv,
      {
        eventSlug: "atomic-avec-child-cap2",
        firstName: "Bob",
        lastName: "Existing",
        email: "bob-existing@abo.fi",
        anonymous: false,
        preferences: {},
      },
      { isMember: true },
    );
    expect(bob.ok).toBe(true);
    if (!bob.ok) return;
    expect(bob.attendeeNr).toBe(10);

    const outboxBefore = (await db.select().from(jobOutbox)).length;

    // 2. Paired avec on child event with only 1 seat left must reject cleanly with zero partial writes.
    const capOverflowAvec = await registerEventSignup(
      runtimeEnv,
      {
        eventSlug: "atomic-avec-child-cap2",
        firstName: "Overflow",
        lastName: "Primary",
        email: "overflow-primary@abo.fi",
        anonymous: false,
        avec: {
          firstName: "Overflow",
          lastName: "Avec",
          email: "overflow-avec@abo.fi",
          anonymous: false,
          preferences: {},
        },
        preferences: {},
      },
      { isMember: true },
    );
    expect(capOverflowAvec).toEqual({ ok: false, code: "child_event_full" });

    const parentAfterCapReject = await db.query.events.findFirst({
      where: eq(events.id, parentId),
    });
    expect(parentAfterCapReject?.attendeeNrCounter).toBe(10);
    expect(await listAdminEventAttendees(runtimeEnv, parentId)).toHaveLength(1);
    expect((await db.select().from(jobOutbox)).length).toBe(outboxBefore);

    // 3. Paired avec on parent event where avec email collides with Bob must roll back
    //    the primary insert, counter update, and outbox rows atomically.
    const dupAvec = await registerEventSignup(
      runtimeEnv,
      {
        eventSlug: "atomic-avec-parent",
        firstName: "Alice",
        lastName: "New",
        email: "alice-rolled-back@abo.fi",
        anonymous: false,
        avec: {
          firstName: "Bob",
          lastName: "Duplicate",
          email: "bob-existing@abo.fi",
          anonymous: false,
          preferences: {},
        },
        preferences: {},
      },
      { isMember: true },
    );
    expect(dupAvec).toEqual({ ok: false, code: "duplicate_email" });

    const parentAfterDup = await db.query.events.findFirst({ where: eq(events.id, parentId) });
    expect(parentAfterDup?.attendeeNrCounter).toBe(10);
    const remainingAttendees = await listAdminEventAttendees(runtimeEnv, parentId);
    expect(remainingAttendees).toHaveLength(1);
    expect(remainingAttendees[0]?.email).toBe("bob-existing@abo.fi");
    expect((await db.select().from(jobOutbox)).length).toBe(outboxBefore);

    // 4. Alice can subsequently register solo cleanly and gets #20.
    const aliceSolo = await registerEventSignup(
      runtimeEnv,
      {
        eventSlug: "atomic-avec-parent",
        firstName: "Alice",
        lastName: "New",
        email: "alice-rolled-back@abo.fi",
        anonymous: false,
        preferences: {},
      },
      { isMember: true },
    );
    expect(aliceSolo.ok).toBe(true);
    if (!aliceSolo.ok) return;
    expect(aliceSolo.attendeeNr).toBe(20);
  });

  it("allocates strictly monotonic step-10 numbers past pre-existing and non-step-10 D1 rows", async () => {
    const db = createDb(testEnv.DB);
    const runtimeEnv = makeQuietEnv();
    const eventId = "evt_cold_seed_collision";
    const now = new Date();

    await seedEvent(db, {
      id: eventId,
      slug: "cold-seed-collision",
      signUpMaxParticipants: 10,
      attendeeNrCounter: 10,
    });

    // Pre-existing row #10 in D1 on a brand-new cold DO.
    await db.insert(eventAttendees).values({
      id: "att_legacy_10",
      eventId,
      email: "legacy-10@abo.fi",
      firstName: "Legacy",
      lastName: "Ten",
      anonymous: false,
      attendeeNr: 10,
      preferencesJson: "{}",
      createdAt: now,
      updatedAt: now,
    });

    // Seed the DO via a first signup, then sneak row #30 into D1 behind the DO's back
    // so the next registration collides on attendee_nr = 30 and must reconcile+retry to #40.
    const first = await registerEventSignup(
      runtimeEnv,
      {
        eventSlug: "cold-seed-collision",
        firstName: "Second",
        lastName: "User",
        email: "second-user@abo.fi",
        anonymous: false,
        preferences: {},
      },
      { isMember: true },
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.attendeeNr).toBe(20);

    // Sneak row #30 directly into D1 without telling the DO.
    await db.insert(eventAttendees).values({
      id: "att_sneaked_30",
      eventId,
      email: "sneaked-30@abo.fi",
      firstName: "Sneaked",
      lastName: "Thirty",
      anonymous: false,
      attendeeNr: 30,
      preferencesJson: "{}",
      createdAt: now,
      updatedAt: now,
    });

    const recovered = await registerEventSignup(
      runtimeEnv,
      {
        eventSlug: "cold-seed-collision",
        firstName: "Recovered",
        lastName: "User",
        email: "recovered-user@abo.fi",
        anonymous: false,
        preferences: {},
      },
      { isMember: true },
    );
    expect(recovered.ok).toBe(true);
    if (!recovered.ok) return;
    expect(recovered.attendeeNr).toBe(40);
  });

  it("sends per-child room.snapshot counts, broadcasts room.invalidate on cancel/delete, and resyncs with organizer list", async () => {
    const db = createDb(testEnv.DB);
    const runtimeEnv = makeQuietEnv({
      SIGNING_SECRET: testEnv.SIGNING_SECRET ?? "test-signing-secret",
    });
    const parentId = "evt_ws_resync_parent";
    const childId = "evt_ws_resync_child";

    await seedEvent(db, {
      id: parentId,
      slug: "ws-resync-parent",
      signUpMaxParticipants: 50,
    });
    await seedEvent(db, {
      id: childId,
      slug: "ws-resync-child",
      parentEventId: parentId,
      signUpMaxParticipants: 5,
    });

    // Register 2 attendees on the parent event first so parentCount (2) != childCount (0).
    for (const i of [1, 2]) {
      const parentReg = await registerEventSignup(
        runtimeEnv,
        {
          eventSlug: "ws-resync-parent",
          firstName: `Parent${i}`,
          lastName: "Member",
          email: `ws-parent-${i}@abo.fi`,
          anonymous: false,
          preferences: {},
        },
        { isMember: true },
      );
      expect(parentReg.ok).toBe(true);
    }

    // 1. Open WebSocket to the child event: room.snapshot must report childCount = 0 (not 2).
    const firstUpgrade = await SELF.fetch(`http://localhost/ws/events/${childId}`, {
      headers: { Upgrade: "websocket", Origin: "http://localhost" },
    });
    expect(firstUpgrade.status).toBe(101);
    const ws1 = firstUpgrade.webSocket;
    expect(ws1).toBeTruthy();
    if (!ws1) return;
    const initialSnapshotPromise = nextWsMessage(ws1);
    ws1.accept();
    const initialSnapshot = await initialSnapshotPromise;
    expect(initialSnapshot).toMatchObject({
      type: "room.snapshot",
      attendeeCount: 0,
    });

    // 2. Simulate client disconnect while a registration happens.
    ws1.close(1000, "network drop");

    const missedReg = await registerEventSignup(
      runtimeEnv,
      {
        eventSlug: "ws-resync-child",
        firstName: "Missed",
        lastName: "WhileOffline",
        email: "missed-offline@abo.fi",
        anonymous: false,
        preferences: {},
      },
      { isMember: true },
    );
    expect(missedReg.ok).toBe(true);
    if (!missedReg.ok) return;

    // 3. Reconnect: new room.snapshot reports childCount = 1, and resync endpoint matches organizer list.
    const secondUpgrade = await SELF.fetch(`http://localhost/ws/events/${childId}`, {
      headers: { Upgrade: "websocket", Origin: "http://localhost" },
    });
    expect(secondUpgrade.status).toBe(101);
    const ws2 = secondUpgrade.webSocket;
    expect(ws2).toBeTruthy();
    if (!ws2) return;
    const reconnectSnapshotPromise = nextWsMessage(ws2);
    ws2.accept();
    const reconnectSnapshot = await reconnectSnapshotPromise;
    expect(reconnectSnapshot).toMatchObject({
      type: "room.snapshot",
      attendeeCount: 1,
    });

    const liveAfterReconnect = await getPublishedEventLiveAttendees(runtimeEnv, "ws-resync-child", {
      isMember: true,
      isAuthenticated: true,
    });
    const adminAfterReconnect = await listAdminEventAttendees(runtimeEnv, childId);
    expect(liveAfterReconnect?.attendeeCount).toBe(1);
    expect(liveAfterReconnect?.attendees.map((a) => a.attendeeNr)).toEqual(
      adminAfterReconnect.map((a) => a.attendeeNr),
    );

    // 4. Self-service cancellation broadcasts room.invalidate to connected viewers.
    const childEventRow = await db.query.events.findFirst({ where: eq(events.id, childId) });
    expect(childEventRow).toBeTruthy();
    if (!childEventRow) return;

    const cancelToken = await signSignupManagementToken(
      {
        eventId: childId,
        attendeeId: missedReg.attendeeId,
        email: "missed-offline@abo.fi",
        expiresAtMs: buildManagementExpiry(childEventRow),
      },
      runtimeEnv.SIGNING_SECRET ?? "test-signing-secret",
    );

    const invalidatePromise = nextWsMessage(ws2);
    const cancelRes = await cancelManagedRegistration(runtimeEnv, "ws-resync-child", cancelToken);
    expect(cancelRes).toEqual({ ok: true });

    const invalidateMsg = await invalidatePromise;
    expect(invalidateMsg).toMatchObject({ type: "room.invalidate" });

    // 5. After resync, public live attendees and organizer list both agree (0 attendees).
    const liveAfterCancel = await getPublishedEventLiveAttendees(runtimeEnv, "ws-resync-child", {
      isMember: true,
      isAuthenticated: true,
    });
    const adminAfterCancel = await listAdminEventAttendees(runtimeEnv, childId);
    expect(liveAfterCancel?.attendeeCount).toBe(0);
    expect(liveAfterCancel?.attendees).toEqual([]);
    expect(adminAfterCancel).toEqual([]);

    // 6. Admin delete also broadcasts room.invalidate.
    const regFramePromise = nextWsMessage(ws2);
    const secondReg = await registerEventSignup(
      runtimeEnv,
      {
        eventSlug: "ws-resync-child",
        firstName: "Admin",
        lastName: "Deleted",
        email: "admin-deleted@abo.fi",
        anonymous: false,
        preferences: {},
      },
      { isMember: true },
    );
    expect(secondReg.ok).toBe(true);
    if (!secondReg.ok) return;
    const regFrame = await regFramePromise;
    expect(regFrame).toMatchObject({ type: "attendee.registered" });

    const adminDeleteInvalidate = nextWsMessage(ws2);
    const delRes = await adminDeleteEventAttendee(runtimeEnv, childId, secondReg.attendeeId);
    expect(delRes).toMatchObject({ ok: true, deletedCount: 1 });
    expect(await adminDeleteInvalidate).toMatchObject({ type: "room.invalidate" });

    ws2.close(1000, "done");
  });

  it("skips billing outbox rows when billing is disabled or unconfigured, and runs post-commit work in waitUntil", async () => {
    const db = createDb(testEnv.DB);
    await testEnv.DB.prepare("DELETE FROM job_outbox").run();
    const now = new Date();

    const unconfiguredEventId = "evt_no_billing_cfg";
    await seedEvent(db, {
      id: unconfiguredEventId,
      slug: "no-billing-cfg-sitz",
      signUpMaxParticipants: 20,
      avecAllowed: true,
    });

    const configuredEventId = "evt_with_billing_cfg";
    await seedEvent(db, {
      id: configuredEventId,
      slug: "with-billing-cfg-sitz",
      signUpMaxParticipants: 20,
      avecAllowed: true,
    });
    await db.insert(eventBillingConfigurations).values({
      id: "cfg_with_billing_sitz",
      eventId: configuredEventId,
      integrationType: "invoice",
      dueDate: new Date(now.getTime() + 14 * 86_400_000),
      basePriceCents: 1500,
      currency: "EUR",
      createdAt: now,
    });

    const sentJobs: unknown[] = [];
    const billingDisabledConfig = JSON.stringify({
      ...defaultAssociationConfig,
      features: { ...defaultAssociationConfig.features, billing: false },
    });
    const billingDisabledEnv = {
      ...testEnv,
      ASSOCIATION_CONFIG: billingDisabledConfig,
      JOBS: {
        send: async (job: unknown) => {
          sentJobs.push(job);
        },
      },
    } as unknown as PlatformEnv;

    // 1. Billing feature disabled -> 0 outbox rows and 0 Queue sends even on an event with a billing config row.
    const disabledBillingReg = await registerEventSignup(
      billingDisabledEnv,
      {
        eventSlug: "with-billing-cfg-sitz",
        firstName: "No",
        lastName: "BillingFeature",
        email: "no-billing-feature@abo.fi",
        anonymous: false,
        preferences: {},
      },
      { isMember: true },
    );
    expect(disabledBillingReg.ok).toBe(true);
    expect(await db.select().from(jobOutbox)).toHaveLength(0);
    expect(sentJobs).toHaveLength(0);

    // 2. Billing feature enabled, but event has no billing config row -> 0 outbox rows and 0 Queue sends.
    const billingEnabledEnv = {
      ...testEnv,
      ASSOCIATION_ID: "kk",
      JOBS: {
        send: async (job: unknown) => {
          sentJobs.push(job);
        },
      },
    } as unknown as PlatformEnv;
    const unconfiguredReg = await registerEventSignup(
      billingEnabledEnv,
      {
        eventSlug: "no-billing-cfg-sitz",
        firstName: "Free",
        lastName: "Event",
        email: "free-event-no-cfg@abo.fi",
        anonymous: false,
        preferences: {},
      },
      { isMember: true },
    );
    expect(unconfiguredReg.ok).toBe(true);
    expect(await db.select().from(jobOutbox)).toHaveLength(0);
    expect(sentJobs).toHaveLength(0);

    // 3. Billing enabled + billing config present + waitUntil provided:
    //    registerEventSignup returns BEFORE deferred broadcast/queue promises resolve,
    //    and once released, primary + avec outbox status updates run in a single D1 batch.
    let releaseBroadcast: (() => void) | undefined;
    const broadcastGate = new Promise<void>((resolve) => {
      releaseBroadcast = resolve;
    });
    let releaseQueue: (() => void) | undefined;
    const queueGate = new Promise<void>((resolve) => {
      releaseQueue = resolve;
    });

    const broadcastedPayloads: unknown[] = [];
    const deferredJobs: unknown[] = [];
    const waitUntilPromises: Promise<unknown>[] = [];
    const batchSpy = vi.spyOn(testEnv.DB, "batch");

    try {
      const deferredEnv = {
        ...testEnv,
        ASSOCIATION_ID: "kk",
        EVENT_ROOM: {
          getByName: () => ({
            broadcastRegistration: async (payload: unknown) => {
              await broadcastGate;
              broadcastedPayloads.push(payload);
            },
          }),
        },
        JOBS: {
          send: async (job: unknown) => {
            await queueGate;
            deferredJobs.push(job);
          },
        },
      } as unknown as PlatformEnv;

      const reg = await registerEventSignup(
        deferredEnv,
        {
          eventSlug: "with-billing-cfg-sitz",
          firstName: "Fast",
          lastName: "Path",
          email: "fast-path-primary@abo.fi",
          anonymous: false,
          preferences: {},
          avec: {
            firstName: "Fast",
            lastName: "Avec",
            email: "fast-path-avec@abo.fi",
            anonymous: false,
            preferences: {},
          },
        },
        {
          isMember: true,
          waitUntil: (promise) => {
            waitUntilPromises.push(promise);
          },
        },
      );

      // Response returned immediately after D1 commit (1 batch for atomic registration),
      // while background post-commit broadcast and Queue dispatch are still gated.
      expect(reg.ok).toBe(true);
      expect(waitUntilPromises).toHaveLength(1);
      expect(batchSpy).toHaveBeenCalledTimes(1);
      expect(broadcastedPayloads).toHaveLength(0);
      expect(deferredJobs).toHaveLength(0);

      const pendingOutbox = await db.select().from(jobOutbox);
      expect(pendingOutbox).toHaveLength(2);
      expect(pendingOutbox.every((row) => row.status === "pending")).toBe(true);

      // Release background work and verify broadcast + batched outbox dispatch complete cleanly.
      releaseBroadcast?.();
      releaseQueue?.();
      await Promise.all(waitUntilPromises);

      expect(broadcastedPayloads).toHaveLength(2);
      expect(deferredJobs).toHaveLength(2);
      // 1 batch for registration + 1 batched UPDATE for both primary & avec outbox rows.
      expect(batchSpy).toHaveBeenCalledTimes(2);

      const dispatchedOutbox = await db.select().from(jobOutbox);
      expect(dispatchedOutbox).toHaveLength(2);
      expect(dispatchedOutbox.every((row) => row.status === "dispatched")).toBe(true);
    } finally {
      batchSpy.mockRestore();
    }
  });

  it("uses covering index idx_event_attendees_event_original for child registration capacity and aggregate queries", async () => {
    const capPlan = await testEnv.DB.prepare(
      "EXPLAIN QUERY PLAN SELECT COUNT(*) FROM event_attendees WHERE event_id = ? AND original_event_id = ?",
    )
      .bind("evt_parent_plan", "evt_child_plan")
      .all<{ detail?: string }>();
    const capDetails = (capPlan.results ?? []).map((row) => row.detail ?? "").join(" ");
    expect(capDetails).toContain("COVERING INDEX idx_event_attendees_event_original");

    const aggPlan = await testEnv.DB.prepare(
      "EXPLAIN QUERY PLAN SELECT COUNT(*), SUM(CASE WHEN original_event_id = ? THEN 1 ELSE 0 END) FROM event_attendees WHERE event_id = ?",
    )
      .bind("evt_child_plan", "evt_parent_plan")
      .all<{ detail?: string }>();
    const aggDetails = (aggPlan.results ?? []).map((row) => row.detail ?? "").join(" ");
    expect(aggDetails).toContain("COVERING INDEX idx_event_attendees_event_original");
  });
});
