import { applyD1Migrations, env, SELF } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { eventInvoices } from "@/features/billing/schema";
import { eventAttendees, eventRegistrationFields, events } from "@/features/events/schema";
import {
  adminBulkDeleteEventAttendees,
  adminDeleteEventAttendee,
  buildManagementExpiry,
  cancelManagedRegistration,
  createAdminEvent,
  eventRequiresAuthForManagement,
  getManagedRegistration,
  getPublishedEventBySlug,
  listAdminEventAttendeesPage,
  listPublishedEventsForFeed,
  registerEventSignup,
  resolveEventLiveSocketAccess,
  signSignupManagementToken,
  updateManagedRegistration,
} from "@/features/events/service";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { adminAuditLog } from "@/platform/permissions/schema";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;
const DAY_MS = 86_400_000;

describe("Events Wave 1C parity and security runtime", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    const now = new Date();
    await db
      .insert(user)
      .values({
        id: "wave1c_admin",
        name: "Wave 1C Admin",
        email: "wave1c-admin@example.invalid",
        emailVerified: true,
        isActive: true,
        isSuperuser: true,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();
  });

  it("enforces members_only across detail, API, feeds, WebSocket, and management links", async () => {
    const now = new Date();
    const start = new Date(now.getTime() + 5 * DAY_MS);
    const end = new Date(start.getTime() + 4 * 60 * 60 * 1000);
    const deadline = new Date(now.getTime() + 4 * DAY_MS);

    const openEvent = await createAdminEvent(testEnv, {
      slug: "wave1c-open-sitz",
      titleSv: "Open Sitz",
      contentSv: "<p>Open details</p>",
      eventDateStart: start,
      eventDateEnd: end,
      signUpEnabled: true,
      requireRegistrationTerms: false,
      signUpMembersOnly: false,
      signUpOpenMembers: new Date(now.getTime() - 60_000),
      signUpOpenOthers: new Date(now.getTime() - 60_000),
      signUpDeadline: deadline,
      signUpCancelling: true,
      signUpCancellingDeadline: deadline,
      signUpMaxParticipants: 40,
      avecAllowed: false,
      passcode: null,
      captchaRequired: false,
      titleShine: false,
      backgroundImageKey: null,
      backgroundImageLayout: "full",
      parentEventId: null,
      publishedAt: new Date(now.getTime() - 60_000),
      authorId: "wave1c_admin",
    });
    expect(openEvent.ok).toBe(true);

    const membersEvent = await createAdminEvent(testEnv, {
      slug: "wave1c-members-only-sitz",
      titleSv: "Members Only Sitz",
      contentSv: "<p>Secret member venue in basement 99</p>",
      eventDateStart: start,
      eventDateEnd: end,
      signUpEnabled: true,
      requireRegistrationTerms: false,
      signUpMembersOnly: true,
      signUpOpenMembers: new Date(now.getTime() - 60_000),
      signUpOpenOthers: new Date(now.getTime() - 60_000),
      signUpDeadline: deadline,
      signUpCancelling: true,
      signUpCancellingDeadline: deadline,
      signUpMaxParticipants: 40,
      avecAllowed: false,
      passcode: null,
      captchaRequired: false,
      titleShine: false,
      backgroundImageKey: null,
      backgroundImageLayout: "full",
      parentEventId: null,
      publishedAt: new Date(now.getTime() - 60_000),
      authorId: "wave1c_admin",
    });
    expect(membersEvent.ok).toBe(true);
    if (!membersEvent.ok) return;

    const passcodeEvent = await createAdminEvent(testEnv, {
      slug: "wave1c-passcode-sitz",
      titleSv: "Passcode Sitz",
      contentSv: "<p>Hidden passcode venue</p>",
      eventDateStart: start,
      eventDateEnd: end,
      signUpEnabled: true,
      requireRegistrationTerms: false,
      signUpMembersOnly: false,
      signUpOpenMembers: new Date(now.getTime() - 60_000),
      signUpOpenOthers: new Date(now.getTime() - 60_000),
      signUpDeadline: deadline,
      signUpCancelling: false,
      signUpCancellingDeadline: null,
      signUpMaxParticipants: 40,
      avecAllowed: false,
      passcode: "top-secret-42",
      captchaRequired: false,
      titleShine: false,
      backgroundImageKey: null,
      backgroundImageLayout: "full",
      parentEventId: null,
      publishedAt: new Date(now.getTime() - 60_000),
      authorId: "wave1c_admin",
    });
    expect(passcodeEvent.ok).toBe(true);

    // 1. Unauthenticated event detail returns requires_auth without body, fields, or attendees
    const unauthDetail = await getPublishedEventBySlug(testEnv, "wave1c-members-only-sitz", {
      isAuthenticated: false,
    });
    expect(unauthDetail).toEqual({
      status: "requires_auth",
      slug: "wave1c-members-only-sitz",
      titleSv: "Members Only Sitz",
      titleEn: null,
      titleFi: null,
    });

    const authDetail = await getPublishedEventBySlug(testEnv, "wave1c-members-only-sitz", {
      isAuthenticated: true,
      isMember: true,
    });
    expect(authDetail?.status).toBe("ok");
    if (authDetail?.status === "ok") {
      expect(authDetail.event.contentSv).toContain("basement 99");
    }

    // 2. JSON API detail returns 401 with no-store and no content leak
    const apiDetailRes = await SELF.fetch(
      "http://localhost/api/v1/events/wave1c-members-only-sitz",
    );
    expect(apiDetailRes.status).toBe(401);
    expect(apiDetailRes.headers.get("cache-control")).toBe("private, no-store");
    const apiDetailBody = await apiDetailRes.text();
    expect(apiDetailBody).not.toContain("basement 99");

    // 3. Public feed, JSON API list, and ICS feed exclude BOTH members_only AND passcode events
    const feedItems = await listPublishedEventsForFeed(testEnv);
    const feedSlugs = feedItems.map((item) => item.slug);
    expect(feedSlugs).toContain("wave1c-open-sitz");
    expect(feedSlugs).not.toContain("wave1c-members-only-sitz");
    expect(feedSlugs).not.toContain("wave1c-passcode-sitz");

    const jsonListRes = await SELF.fetch("http://localhost/api/v1/events");
    expect(jsonListRes.status).toBe(200);
    const jsonListText = await jsonListRes.text();
    expect(jsonListText).toContain("wave1c-open-sitz");
    expect(jsonListText).not.toContain("wave1c-members-only-sitz");
    expect(jsonListText).not.toContain("wave1c-passcode-sitz");

    const icsRes = await SELF.fetch("http://localhost/api/v1/events/feed.ics");
    expect(icsRes.status).toBe(200);
    const icsText = await icsRes.text();
    expect(icsText).toContain("wave1c-open-sitz");
    expect(icsText).not.toContain("wave1c-members-only-sitz");
    expect(icsText).not.toContain("wave1c-passcode-sitz");

    // 4. WebSocket access denied for unauthenticated members_only requests
    expect(await resolveEventLiveSocketAccess(testEnv, membersEvent.id, null)).toEqual({
      allowed: false,
    });
    expect(
      await resolveEventLiveSocketAccess(testEnv, membersEvent.id, null, {
        isAuthenticated: false,
      }),
    ).toEqual({ allowed: false });
    expect(
      await resolveEventLiveSocketAccess(testEnv, membersEvent.id, null, {
        isAuthenticated: true,
      }),
    ).toMatchObject({
      allowed: true,
      storageEventId: membersEvent.id,
      eventSlug: "wave1c-members-only-sitz",
      requiresAuth: true,
    });

    const wsRes = await SELF.fetch(`http://localhost/ws/events/${membersEvent.id}`);
    expect(wsRes.status).toBe(403);

    // 5. Management link lookup, update, and cancel require auth on members_only events
    const reg = await registerEventSignup(
      testEnv,
      {
        eventSlug: "wave1c-members-only-sitz",
        firstName: "Maja",
        lastName: "Medlem",
        email: "maja-wave1c@example.invalid",
        anonymous: false,
        preferences: {},
      },
      { isMember: true, isAuthenticated: true },
    );
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;

    const token = await signSignupManagementToken(
      {
        eventId: membersEvent.id,
        attendeeId: reg.attendeeId,
        email: "maja-wave1c@example.invalid",
        expiresAtMs: buildManagementExpiry({ signUpDeadline: deadline, eventDateEnd: end }),
      },
      testEnv.SIGNING_SECRET ?? "",
    );

    expect(await eventRequiresAuthForManagement(testEnv, "wave1c-members-only-sitz")).toBe(true);
    expect(await eventRequiresAuthForManagement(testEnv, "wave1c-open-sitz")).toBe(false);

    expect(
      await getManagedRegistration(testEnv, "wave1c-members-only-sitz", token, now, {
        isAuthenticated: false,
      }),
    ).toBeNull();
    expect(
      await updateManagedRegistration(
        testEnv,
        "wave1c-members-only-sitz",
        token,
        { firstName: "Maja", lastName: "Changed", anonymous: false },
        now,
        { isAuthenticated: false },
      ),
    ).toEqual({ ok: false, code: "auth_required" });
    expect(
      await cancelManagedRegistration(testEnv, "wave1c-members-only-sitz", token, now, {
        isAuthenticated: false,
      }),
    ).toEqual({ ok: false, code: "auth_required" });

    // Authenticated user can manage and cancel cleanly
    const authedState = await getManagedRegistration(
      testEnv,
      "wave1c-members-only-sitz",
      token,
      now,
      { isAuthenticated: true },
    );
    expect(authedState?.attendee.id).toBe(reg.attendeeId);
    expect(
      await updateManagedRegistration(
        testEnv,
        "wave1c-members-only-sitz",
        token,
        { firstName: "Maja", lastName: "Updated", anonymous: false },
        now,
        { isAuthenticated: true },
      ),
    ).toEqual({ ok: true });
    expect(
      await cancelManagedRegistration(testEnv, "wave1c-members-only-sitz", token, now, {
        isAuthenticated: true,
      }),
    ).toEqual({ ok: true });
  });

  it("supports commodore early-access bypass before signup open timestamps", async () => {
    const now = new Date();
    const openMembers = new Date(now.getTime() + 2 * DAY_MS);
    const openOthers = new Date(now.getTime() + 4 * DAY_MS);
    const deadline = new Date(now.getTime() + 8 * DAY_MS);
    const start = new Date(now.getTime() + 10 * DAY_MS);
    const end = new Date(start.getTime() + 3 * 60 * 60 * 1000);

    const created = await createAdminEvent(testEnv, {
      slug: "wave1c-commodore-early",
      titleSv: "Commodore Early Event",
      contentSv: "<p>Early access test</p>",
      eventDateStart: start,
      eventDateEnd: end,
      signUpEnabled: true,
      requireRegistrationTerms: false,
      signUpMembersOnly: false,
      signUpOpenMembers: openMembers,
      signUpOpenOthers: openOthers,
      signUpDeadline: deadline,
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
      publishedAt: new Date(now.getTime() - 60_000),
      authorId: "wave1c_admin",
    });
    expect(created.ok).toBe(true);

    const regularDetail = await getPublishedEventBySlug(testEnv, "wave1c-commodore-early", {
      isAuthenticated: true,
      isMember: true,
      actorGroups: ["styrelsen"],
      now,
    });
    expect(regularDetail?.status).toBe("ok");
    if (regularDetail?.status === "ok") {
      expect(regularDetail.registrationState.canRegisterNow).toBe(false);
    }

    const commodoreDetail = await getPublishedEventBySlug(testEnv, "wave1c-commodore-early", {
      isAuthenticated: true,
      isMember: false,
      actorGroups: ["Commodore"],
      now,
    });
    expect(commodoreDetail?.status).toBe("ok");
    if (commodoreDetail?.status === "ok") {
      expect(commodoreDetail.registrationState.canRegisterNow).toBe(true);
      expect(commodoreDetail.registrationState.nextSignupTime).toBeNull();
    }

    const regularReg = await registerEventSignup(
      testEnv,
      {
        eventSlug: "wave1c-commodore-early",
        firstName: "Regular",
        lastName: "Member",
        email: "regular-early@example.invalid",
        anonymous: false,
        preferences: {},
      },
      { isMember: true, isAuthenticated: true, actorGroups: ["styrelsen"], now },
    );
    expect(regularReg).toEqual({ ok: false, code: "registration_closed" });

    const commodoreReg = await registerEventSignup(
      testEnv,
      {
        eventSlug: "wave1c-commodore-early",
        firstName: "Early",
        lastName: "Commodore",
        email: "commodore-early@example.invalid",
        anonymous: false,
        preferences: {},
      },
      { isMember: false, isAuthenticated: true, actorGroups: ["Commodore"], now },
    );
    expect(commodoreReg.ok).toBe(true);
  });

  it("does not serialize attendee PII in loader or API payloads when showAttendeeList is false", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date();
    const pastStart = new Date(now.getTime() - 40 * DAY_MS);
    const pastEnd = new Date(now.getTime() - 39 * DAY_MS);
    const eventId = crypto.randomUUID();

    await db.insert(events).values({
      id: eventId,
      slug: "wave1c-old-past-event",
      titleSv: "Old Past Event",
      contentSv: "<p>Archive description</p>",
      eventDateStart: pastStart,
      eventDateEnd: pastEnd,
      signUpEnabled: true,
      signUpMembersOnly: false,
      signUpMaxParticipants: 10,
      publishedAt: new Date(pastStart.getTime() - DAY_MS),
      createdAt: pastStart,
      updatedAt: pastStart,
    });

    await db.insert(eventRegistrationFields).values({
      id: crypto.randomUUID(),
      eventId,
      name: "table_group",
      labelSv: "Bord",
      fieldType: "text",
      required: false,
      publicInfo: true,
      hideForAvec: false,
      choiceNumber: 10,
    });

    await db.insert(eventAttendees).values([
      {
        id: crypto.randomUUID(),
        eventId,
        email: "past-pii-1@example.invalid",
        firstName: "SecretPast",
        lastName: "AttendeeOne",
        anonymous: false,
        attendeeNr: 10,
        preferencesJson: JSON.stringify({ table_group: "GoldenTable42" }),
        createdAt: pastStart,
        updatedAt: pastStart,
      },
      {
        id: crypto.randomUUID(),
        eventId,
        email: "past-pii-2@example.invalid",
        firstName: "SecretPast",
        lastName: "AttendeeTwo",
        anonymous: false,
        attendeeNr: 20,
        preferencesJson: JSON.stringify({ table_group: "SilverTable99" }),
        createdAt: pastStart,
        updatedAt: pastStart,
      },
    ]);

    const detail = await getPublishedEventBySlug(testEnv, "wave1c-old-past-event", { now });
    expect(detail?.status).toBe("ok");
    if (detail?.status !== "ok") return;
    expect(detail.registrationState.showAttendeeList).toBe(false);
    expect(detail.attendees).toEqual([]);
    expect(detail.attendeeCount).toBe(2);

    const apiRes = await SELF.fetch("http://localhost/api/v1/events/wave1c-old-past-event");
    expect(apiRes.status).toBe(200);
    const apiBody = await apiRes.text();
    expect(apiBody).not.toContain("SecretPast");
    expect(apiBody).not.toContain("AttendeeOne");
    expect(apiBody).not.toContain("GoldenTable42");
  });

  it("blocks child-event attendees from opening management links on the parent event", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date();
    const start = new Date(now.getTime() + 10 * DAY_MS);
    const end = new Date(start.getTime() + 4 * 60 * 60 * 1000);
    const deadline = new Date(now.getTime() + 8 * DAY_MS);

    const parent = await createAdminEvent(testEnv, {
      slug: "wave1c-parent-gala",
      titleSv: "Parent Gala",
      contentSv: "<p>Parent</p>",
      eventDateStart: start,
      eventDateEnd: end,
      signUpEnabled: true,
      requireRegistrationTerms: false,
      signUpMembersOnly: false,
      signUpOpenMembers: new Date(now.getTime() - 60_000),
      signUpOpenOthers: new Date(now.getTime() - 60_000),
      signUpDeadline: deadline,
      signUpCancelling: true,
      signUpCancellingDeadline: deadline,
      signUpMaxParticipants: 100,
      avecAllowed: false,
      passcode: null,
      captchaRequired: false,
      titleShine: false,
      backgroundImageKey: null,
      backgroundImageLayout: "full",
      parentEventId: null,
      publishedAt: new Date(now.getTime() - 60_000),
      authorId: "wave1c_admin",
    });
    expect(parent.ok).toBe(true);
    if (!parent.ok) return;

    const child = await createAdminEvent(testEnv, {
      slug: "wave1c-child-quota",
      titleSv: "Child Quota",
      contentSv: "<p>Child</p>",
      eventDateStart: start,
      eventDateEnd: end,
      signUpEnabled: true,
      requireRegistrationTerms: false,
      signUpMembersOnly: false,
      signUpOpenMembers: new Date(now.getTime() - 60_000),
      signUpOpenOthers: new Date(now.getTime() - 60_000),
      signUpDeadline: deadline,
      signUpCancelling: true,
      signUpCancellingDeadline: deadline,
      signUpMaxParticipants: 20,
      avecAllowed: false,
      passcode: null,
      captchaRequired: false,
      titleShine: false,
      backgroundImageKey: null,
      backgroundImageLayout: "full",
      parentEventId: parent.id,
      publishedAt: new Date(now.getTime() - 60_000),
      authorId: "wave1c_admin",
    });
    expect(child.ok).toBe(true);
    if (!child.ok) return;

    const childReg = await registerEventSignup(
      testEnv,
      {
        eventSlug: "wave1c-child-quota",
        firstName: "Child",
        lastName: "Guest",
        email: "child-guest@example.invalid",
        anonymous: false,
        preferences: {},
      },
      { isMember: true },
    );
    expect(childReg.ok).toBe(true);
    if (!childReg.ok) return;

    const parentReg = await registerEventSignup(
      testEnv,
      {
        eventSlug: "wave1c-parent-gala",
        firstName: "Parent",
        lastName: "Guest",
        email: "parent-guest@example.invalid",
        anonymous: false,
        preferences: {},
      },
      { isMember: true },
    );
    expect(parentReg.ok).toBe(true);
    if (!parentReg.ok) return;

    // Explicit legacy row with originalEventId === parent.id also remains manageable on parent
    const explicitParentAttendeeId = crypto.randomUUID();
    await db.insert(eventAttendees).values({
      id: explicitParentAttendeeId,
      eventId: parent.id,
      originalEventId: parent.id,
      email: "parent-explicit@example.invalid",
      firstName: "Explicit",
      lastName: "Parent",
      anonymous: false,
      attendeeNr: 999,
      preferencesJson: "{}",
      createdAt: now,
      updatedAt: now,
    });

    const expiry = buildManagementExpiry({ signUpDeadline: deadline, eventDateEnd: end });
    const secret = testEnv.SIGNING_SECRET ?? "";

    // Child attendee token targeting parent event MUST be rejected
    const wrongParentToken = await signSignupManagementToken(
      {
        eventId: parent.id,
        attendeeId: childReg.attendeeId,
        email: "child-guest@example.invalid",
        expiresAtMs: expiry,
      },
      secret,
    );
    expect(
      await getManagedRegistration(testEnv, "wave1c-parent-gala", wrongParentToken),
    ).toBeNull();

    // Child attendee token targeting child event MUST succeed
    const validChildToken = await signSignupManagementToken(
      {
        eventId: child.id,
        attendeeId: childReg.attendeeId,
        email: "child-guest@example.invalid",
        expiresAtMs: expiry,
      },
      secret,
    );
    const childManaged = await getManagedRegistration(
      testEnv,
      "wave1c-child-quota",
      validChildToken,
    );
    expect(childManaged?.attendee.id).toBe(childReg.attendeeId);

    // Parent attendees (originalEventId null or parent.id) MUST succeed on parent event
    const validParentToken = await signSignupManagementToken(
      {
        eventId: parent.id,
        attendeeId: parentReg.attendeeId,
        email: "parent-guest@example.invalid",
        expiresAtMs: expiry,
      },
      secret,
    );
    expect(
      (await getManagedRegistration(testEnv, "wave1c-parent-gala", validParentToken))?.attendee.id,
    ).toBe(parentReg.attendeeId);

    const explicitParentToken = await signSignupManagementToken(
      {
        eventId: parent.id,
        attendeeId: explicitParentAttendeeId,
        email: "parent-explicit@example.invalid",
        expiresAtMs: expiry,
      },
      secret,
    );
    expect(
      (await getManagedRegistration(testEnv, "wave1c-parent-gala", explicitParentToken))?.attendee
        .id,
    ).toBe(explicitParentAttendeeId);
  });

  it("allows admins to cleanly delete invoiced attendees with atomic invoice cleanup and DO reconciliation", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date();
    const start = new Date(now.getTime() + 12 * DAY_MS);
    const end = new Date(start.getTime() + 3 * 60 * 60 * 1000);
    const deadline = new Date(now.getTime() + 10 * DAY_MS);

    const created = await createAdminEvent(testEnv, {
      slug: "wave1c-invoiced-delete-sitz",
      titleSv: "Invoiced Delete Sitz",
      contentSv: "<p>Billing test</p>",
      eventDateStart: start,
      eventDateEnd: end,
      signUpEnabled: true,
      requireRegistrationTerms: false,
      signUpMembersOnly: false,
      signUpOpenMembers: new Date(now.getTime() - 60_000),
      signUpOpenOthers: new Date(now.getTime() - 60_000),
      signUpDeadline: deadline,
      signUpCancelling: false,
      signUpCancellingDeadline: null,
      signUpMaxParticipants: 20,
      avecAllowed: true,
      passcode: null,
      captchaRequired: false,
      titleShine: false,
      backgroundImageKey: null,
      backgroundImageLayout: "full",
      parentEventId: null,
      publishedAt: new Date(now.getTime() - 60_000),
      authorId: "wave1c_admin",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const reg = await registerEventSignup(
      testEnv,
      {
        eventSlug: "wave1c-invoiced-delete-sitz",
        firstName: "Invoiced",
        lastName: "Primary",
        email: "invoiced-primary@example.invalid",
        anonymous: false,
        preferences: {},
        avec: {
          firstName: "Invoiced",
          lastName: "Avec",
          email: "invoiced-avec@example.invalid",
          anonymous: false,
          preferences: {},
        },
      },
      { isMember: true },
    );
    expect(reg.ok).toBe(true);
    if (!reg.ok || !reg.avecAttendeeId) return;

    const freeReg = await registerEventSignup(
      testEnv,
      {
        eventSlug: "wave1c-invoiced-delete-sitz",
        firstName: "Uninvoiced",
        lastName: "Guest",
        email: "uninvoiced-guest@example.invalid",
        anonymous: false,
        preferences: {},
      },
      { isMember: true },
    );
    expect(freeReg.ok).toBe(true);
    if (!freeReg.ok) return;

    await db.insert(eventInvoices).values([
      {
        id: crypto.randomUUID(),
        eventId: created.id,
        attendeeId: reg.attendeeId,
        invoiceNumber: "INV-WAVE1C-001",
        referenceNumber: "7770001001",
        amountCents: 2500,
        invoiceDate: now,
        dueDate: start,
        createdAt: now,
      },
      {
        id: crypto.randomUUID(),
        eventId: created.id,
        attendeeId: reg.avecAttendeeId,
        invoiceNumber: "INV-WAVE1C-002",
        referenceNumber: "7770001002",
        amountCents: 2500,
        invoiceDate: now,
        dueDate: start,
        createdAt: now,
      },
    ]);

    // Admin attendee list reports hasInvoice accurately
    const page = await listAdminEventAttendeesPage(testEnv, created.id);
    const byId = new Map(page.items.map((item) => [item.id, item]));
    expect(byId.get(reg.attendeeId)?.hasInvoice).toBe(true);
    expect(byId.get(reg.avecAttendeeId)?.hasInvoice).toBe(true);
    expect(byId.get(freeReg.attendeeId)?.hasInvoice).toBe(false);

    // Explicit deleteInvoice: false refuses deletion cleanly
    expect(
      await adminDeleteEventAttendee(testEnv, created.id, reg.attendeeId, "wave1c_admin", {
        deleteInvoice: false,
      }),
    ).toEqual({ ok: false, code: "has_invoice" });

    // Bulk delete default continues to skip invoiced attendees
    expect(
      await adminBulkDeleteEventAttendees(testEnv, created.id, [reg.attendeeId], "wave1c_admin"),
    ).toEqual({ deletedCount: 0, skippedInvoicedCount: 1, skippedMissingCount: 0 });

    // Deleting with deleteInvoice: true atomically removes invoices and primary + avec
    const deleted = await adminDeleteEventAttendee(
      testEnv,
      created.id,
      reg.attendeeId,
      "wave1c_admin",
      { deleteInvoice: true },
    );
    expect(deleted).toEqual({ ok: true, deletedCount: 2, deletedInvoiceCount: 2 });

    const remainingInvoices = await db
      .select({ id: eventInvoices.id })
      .from(eventInvoices)
      .where(eq(eventInvoices.eventId, created.id));
    expect(remainingInvoices).toEqual([]);

    const auditRows = await db
      .select()
      .from(adminAuditLog)
      .where(eq(adminAuditLog.targetId, reg.attendeeId));
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]?.action).toBe("event.attendee.delete");
    expect(auditRows[0]?.summary).toContain("deleted 2 linked invoices");

    // DO room was reconciled so freed email can re-register immediately
    const reReg = await registerEventSignup(
      testEnv,
      {
        eventSlug: "wave1c-invoiced-delete-sitz",
        firstName: "Invoiced",
        lastName: "Primary",
        email: "invoiced-primary@example.invalid",
        anonymous: false,
        preferences: {},
      },
      { isMember: true },
    );
    expect(reReg.ok).toBe(true);
  });
});
