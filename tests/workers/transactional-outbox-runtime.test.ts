import { applyD1Migrations, env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { alumniSubmissions } from "@/features/alumni/schema";
import {
  createAndDispatchAlumniUpdateToken,
  retryAlumniSubmissionSyncAdmin,
  submitAlumniForm,
} from "@/features/alumni/service";
import { recoverPendingAlumniSubmissions } from "@/features/alumni/sync";
import { eventBillingConfigurations, eventInvoices } from "@/features/billing/schema";
import { bookableRooms } from "@/features/booking/schema";
import { createRoomBooking } from "@/features/booking/service";
import { eventAttendees, events } from "@/features/events/schema";
import {
  adminAddEventAttendee,
  adminDeleteEventAttendee,
  buildManagementExpiry,
  cancelManagedRegistration,
  registerEventSignup,
  signSignupManagementToken,
} from "@/features/events/service";
import { decideExpenseClaim, submitExpenseClaim } from "@/features/expenses/service";
import { feedbackRecipients } from "@/features/feedback/schema";
import { submitFeedback } from "@/features/feedback/service";
import { harassmentRecipients } from "@/features/harassment/schema";
import { submitHarassmentReport } from "@/features/harassment/service";
import {
  anonymizeGdprDataByEmail,
  registerPublicMember,
  setMemberActiveStatus,
  updateAdminMember,
} from "@/features/members/service";
import { user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { handleQueueBatch, handleScheduledEvent } from "@/platform/jobs/consumer";
import {
  buildOutboxInsertStmt,
  drainJobOutbox,
  OUTBOX_MAX_ATTEMPTS,
  prepareOutboxEntry,
  purgeOutboxEntriesForEmail,
} from "@/platform/jobs/outbox";
import { jobOutbox } from "@/platform/jobs/schema";
import type { PlatformJob } from "@/platform/jobs/types";
import { adminAuditLog } from "@/platform/permissions/schema";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

function makeBrokenQueueEnv(overrides: Partial<PlatformEnv> = {}): PlatformEnv {
  return {
    ...testEnv,
    ...overrides,
    JOBS: {
      send: async () => {
        throw new Error("Queue outage simulated");
      },
    },
  } as unknown as PlatformEnv;
}

function makeCaptureQueueEnv(overrides: Partial<PlatformEnv> = {}): {
  env: PlatformEnv;
  jobs: PlatformJob[];
} {
  const jobs: PlatformJob[] = [];
  return {
    jobs,
    env: {
      ...testEnv,
      ...overrides,
      JOBS: {
        send: async (job: PlatformJob) => {
          jobs.push(job);
        },
      },
    } as unknown as PlatformEnv,
  };
}

function makeQueueBatch(messages: Array<{ id: string; body: unknown }>) {
  const acks = messages.map(() => vi.fn());
  const retries = messages.map(() => vi.fn());
  return {
    batch: {
      queue: "date-platform-local-jobs",
      messages: messages.map((msg, idx) => ({
        id: msg.id,
        body: msg.body,
        attempts: 1,
        ack: acks[idx],
        retry: retries[idx],
      })),
    } as unknown as MessageBatch<unknown>,
    acks,
    retries,
  };
}

async function clearOutbox(): Promise<void> {
  await testEnv.DB.prepare("DELETE FROM job_outbox").run();
}

describe("Transactional job outbox and cross-store consistency", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    const now = new Date();
    await db
      .insert(user)
      .values([
        {
          id: "outbox_submitter",
          name: "Outbox Submitter",
          email: "outbox-submitter@example.org",
          username: "outbox_submitter",
          emailVerified: true,
          isActive: true,
          isSuperuser: false,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: "outbox_reviewer",
          name: "Outbox Reviewer",
          email: "outbox-reviewer@example.org",
          username: "outbox_reviewer",
          emailVerified: true,
          isActive: true,
          isSuperuser: true,
          createdAt: now,
          updatedAt: now,
        },
      ])
      .onConflictDoNothing();
  });

  it("recovers event registration invoices via 5-minute cron and deduplicates re-dispatched outbox emails", async () => {
    await clearOutbox();
    const db = createDb(testEnv.DB);
    const now = new Date();
    const eventId = "outbox_evt_paid";

    await db.insert(events).values({
      id: eventId,
      slug: "outbox-paid-sitz",
      titleSv: "Outbox Paid Sitz",
      contentSv: "Paid event for outbox recovery test.",
      eventDateStart: new Date(now.getTime() + 7 * 86_400_000),
      eventDateEnd: new Date(now.getTime() + 7 * 86_400_000 + 7_200_000),
      signUpEnabled: true,
      requireRegistrationTerms: false,
      signUpOpenMembers: new Date(now.getTime() - 60_000),
      signUpOpenOthers: new Date(now.getTime() - 60_000),
      signUpDeadline: new Date(now.getTime() + 86_400_000),
      signUpMaxParticipants: 20,
      avecAllowed: true,
      publishedAt: new Date(now.getTime() - 60_000),
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(eventBillingConfigurations).values({
      id: "outbox_billing_cfg",
      eventId,
      integrationType: "invoice",
      dueDate: new Date(now.getTime() + 14 * 86_400_000),
      basePriceCents: 1500,
      currency: "EUR",
      createdAt: now,
    });

    // Simulate Queue outage during registration (primary + avec).
    const brokenEnv = makeBrokenQueueEnv({ ASSOCIATION_ID: "kk" });
    const reg = await registerEventSignup(
      brokenEnv,
      {
        eventSlug: "outbox-paid-sitz",
        firstName: "Ada",
        lastName: "Outbox",
        email: "ada-outbox@example.org",
        anonymous: false,
        preferences: {},
        avec: {
          firstName: "Charles",
          lastName: "Babbage",
          email: "charles-outbox@example.org",
          anonymous: false,
          preferences: {},
        },
      },
      { isMember: true, locale: "sv" },
    );
    expect(reg.ok).toBe(true);
    if (!reg.ok) return;
    expect(reg.postCommitWarning).toBe("invoice_queue_failed");

    const pendingBefore = await db.select().from(jobOutbox).where(eq(jobOutbox.status, "pending"));
    expect(pendingBefore).toHaveLength(2);
    expect(pendingBefore.every((row) => row.jobType === "billing.create_event_invoice")).toBe(true);

    // 5-minute cron drains the outbox onto the queue and scrubs payload_json.
    const { env: captureEnv, jobs: queuedJobs } = makeCaptureQueueEnv({ ASSOCIATION_ID: "kk" });
    await handleScheduledEvent(
      {
        cron: "*/5 * * * *",
        scheduledTime: Date.now() + 5_000,
        noRetry: () => {},
      } as unknown as ScheduledController,
      captureEnv,
      {} as ExecutionContext,
    );

    expect(queuedJobs).toHaveLength(2);
    expect(queuedJobs.every((job) => job.type === "billing.create_event_invoice")).toBe(true);

    const rowsAfterDrain = await db.select().from(jobOutbox);
    expect(rowsAfterDrain.every((row) => row.status === "dispatched")).toBe(true);
    expect(rowsAfterDrain.every((row) => row.payloadJson === "{}")).toBe(true);
    expect(rowsAfterDrain.every((row) => row.recipientEmail === null)).toBe(true);
    expect(rowsAfterDrain.every((row) => row.subjectEmail === null)).toBe(true);

    // Process the recovered billing jobs; each creates an invoice AND writes+dispatches email.send via outbox.
    const { env: billingCaptureEnv, jobs: emailJobs } = makeCaptureQueueEnv({
      ASSOCIATION_ID: "kk",
    });
    const billingBatch = makeQueueBatch(
      queuedJobs.map((job, idx) => ({ id: `billing-msg-${idx}`, body: job })),
    );
    await handleQueueBatch(billingBatch.batch, billingCaptureEnv, {} as ExecutionContext);

    const invoices = await db
      .select()
      .from(eventInvoices)
      .where(eq(eventInvoices.eventId, eventId));
    expect(invoices).toHaveLength(2);
    expect(emailJobs).toHaveLength(2);
    expect(emailJobs.every((job) => job.type === "email.send" && Boolean(job.outboxId))).toBe(true);

    // Deliver the SAME outbox email job twice with DIFFERENT Cloudflare Queue message IDs
    // (simulating a crash between JOBS.send and marking outbox dispatched): must only send once.
    const sentEmails: Array<Record<string, unknown>> = [];
    const emailEnv = {
      ...testEnv,
      EMAIL_API_KEY: undefined,
      EMAIL_FROM: "KK <no-reply@example.org>",
      EMAIL: {
        send: async (payload: Record<string, unknown>) => {
          sentEmails.push(payload);
          return { messageId: `cf-${sentEmails.length}` };
        },
      },
    } as unknown as PlatformEnv;

    const firstDelivery = makeQueueBatch([{ id: "cf-msg-id-1", body: emailJobs[0] }]);
    await handleQueueBatch(firstDelivery.batch, emailEnv, {} as ExecutionContext);
    const secondDelivery = makeQueueBatch([{ id: "cf-msg-id-2", body: emailJobs[0] }]);
    await handleQueueBatch(secondDelivery.batch, emailEnv, {} as ExecutionContext);

    expect(sentEmails).toHaveLength(1);
    expect(firstDelivery.acks[0]).toHaveBeenCalledOnce();
    expect(secondDelivery.acks[0]).toHaveBeenCalledOnce();
  });

  it("persists outbox entries across booking, harassment, feedback, expenses, members, and alumni under Queue outage", async () => {
    await clearOutbox();
    const db = createDb(testEnv.DB);
    const now = new Date();
    const brokenEnv = makeBrokenQueueEnv();

    await db
      .insert(bookableRooms)
      .values({
        id: "outbox_room_1",
        slug: "outbox-room",
        nameSv: "Klubblokalen",
        isActive: true,
        bookingCodeHash: "",
        createdAt: now,
      })
      .onConflictDoNothing();
    await db
      .insert(harassmentRecipients)
      .values({ id: "outbox_harass_rcpt", email: "harass-contact@example.org", isActive: true })
      .onConflictDoNothing();
    await db
      .insert(feedbackRecipients)
      .values({ id: "outbox_feedback_rcpt", email: "feedback-board@example.org", isActive: true })
      .onConflictDoNothing();

    // 1. Anonymous room booking (carries cancel code + ICS)
    const bookingStart = new Date(now.getTime() + 48 * 3_600_000);
    bookingStart.setUTCMinutes(0, 0, 0);
    const bookingEnd = new Date(bookingStart.getTime() + 2 * 3_600_000);
    const bookingRes = await createRoomBooking(brokenEnv, {
      roomId: "outbox_room_1",
      title: "Outbox Study Session",
      bookerName: "Grace",
      bookerEmail: "grace-booking@example.org",
      startsAt: bookingStart,
      endsAt: bookingEnd,
      authorId: "outbox_submitter",
      now,
    });
    expect(bookingRes.ok).toBe(true);

    // 2. Harassment report
    const harassRes = await submitHarassmentReport(brokenEnv, {
      email: "reporter@example.org",
      message: "Important welfare report",
      consent: true,
    });
    expect(harassRes.notifiedCount).toBe(0);

    // 3. Feedback submission
    const feedbackRes = await submitFeedback(brokenEnv, {
      email: "member@example.org",
      message: "Helpful feedback",
      consent: true,
    });
    expect(feedbackRes.notifiedCount).toBe(0);

    // 4. Expense claim submission + decision email
    const claimRes = await submitExpenseClaim(brokenEnv, "outbox_submitter", {
      recipientName: "Outbox Submitter",
      description: "Coffee for meeting",
      amountCents: 1250,
      paymentMethod: "cash",
      bankAccount: "",
    });
    expect(claimRes.ok).toBe(true);
    if (!claimRes.ok) return;
    const todayIso = now.toISOString().slice(0, 10);
    const decisionRes = await decideExpenseClaim(brokenEnv, claimRes.claimId, "outbox_reviewer", {
      decision: "approved",
      decisionDate: todayIso,
      decisionNote: "Approved",
    });
    expect(decisionRes.ok).toBe(true);

    // 5. Member signup + activation + admin update
    const signupRes = await registerPublicMember(brokenEnv, {
      username: "outbox_new_member",
      email: "outbox-new-member@example.org",
      firstName: "New",
      lastName: "Member",
      password: "VeryStrongPassword123!",
      city: "Åbo",
      consent: true,
    });
    expect(signupRes.ok).toBe(true);
    if (!signupRes.ok) return;
    await setMemberActiveStatus(brokenEnv, signupRes.userId, true);
    await setMemberActiveStatus(brokenEnv, signupRes.userId, false);
    const adminUpdate = await updateAdminMember(brokenEnv, signupRes.userId, {
      name: "New Member Updated",
      email: "outbox-new-member@example.org",
      username: "outbox_new_member",
      isActive: true,
      membershipTypeId: null,
      yearOfAdmission: 2024,
      archiveAccessEligible: false,
    });
    expect(adminUpdate.ok).toBe(true);

    // 6. Alumni submission + update token request
    const alumniEnv = makeBrokenQueueEnv({ ASSOCIATION_ID: "date" });
    const alumniForm = await submitAlumniForm(alumniEnv, {
      email: "outbox-alum@example.org",
      fullName: "Outbox Alum",
      operation: "CREATE",
    });
    expect(alumniForm.ok).toBe(true);
    const tokenRes = await createAndDispatchAlumniUpdateToken(
      alumniEnv,
      "outbox-alum@example.org",
      "sv",
    );
    expect(tokenRes).not.toBeNull();

    // Drain ALL accumulated outbox entries via the 5-minute cron.
    const { env: captureEnv, jobs } = makeCaptureQueueEnv({ ASSOCIATION_ID: "date" });
    const summary = await drainJobOutbox(captureEnv, undefined, {
      now: new Date(Date.now() + 60_000),
    });

    expect(summary.dispatched).toBeGreaterThanOrEqual(9);
    expect(summary.failed).toBe(0);
    expect(
      jobs.some(
        (j) =>
          j.type === "email.send" &&
          j.to === "grace-booking@example.org" &&
          typeof j.calendar?.content === "string" &&
          j.calendar.content.includes("BEGIN:VCALENDAR"),
      ),
    ).toBe(true);
    expect(jobs.some((j) => j.type === "expense.notify_board")).toBe(true);
    expect(jobs.some((j) => j.type === "alumni.sync_sheet")).toBe(true);
    expect(jobs.some((j) => j.type === "alumni.send_update_token")).toBe(true);
    const emailRecipients = jobs
      .filter((j): j is Extract<PlatformJob, { type: "email.send" }> => j.type === "email.send")
      .map((j) => j.to);
    expect(emailRecipients).toContain("harass-contact@example.org");
    expect(emailRecipients).toContain("feedback-board@example.org");
    expect(emailRecipients).toContain("outbox-submitter@example.org");
    expect(emailRecipients).toContain("outbox-new-member@example.org");
  });

  it("keeps GDPR erasure, self-cancellation, and legacy event.reconcile_room acks independent of DO state", async () => {
    await clearOutbox();
    const db = createDb(testEnv.DB);
    const now = new Date();
    const eventId = "outbox_evt_do_reconcile";

    await db.insert(events).values({
      id: eventId,
      slug: "outbox-do-reconcile",
      titleSv: "Pure D1 Cancel Event",
      contentSv: "Event for pure-D1 GDPR and cancellation checks.",
      eventDateStart: new Date(now.getTime() + 7 * 86_400_000),
      eventDateEnd: new Date(now.getTime() + 7 * 86_400_000 + 7_200_000),
      signUpEnabled: true,
      requireRegistrationTerms: false,
      signUpOpenMembers: new Date(now.getTime() - 60_000),
      signUpOpenOthers: new Date(now.getTime() - 60_000),
      signUpDeadline: new Date(now.getTime() + 86_400_000),
      signUpCancelling: true,
      signUpCancellingDeadline: new Date(now.getTime() + 86_400_000),
      signUpMaxParticipants: 20,
      avecAllowed: false,
      publishedAt: new Date(now.getTime() - 60_000),
      createdAt: now,
      updatedAt: now,
    });

    const { env: okEnv } = makeCaptureQueueEnv();

    // 1. GDPR erasure purges pending email outbox entries and immediately frees the
    //    email in D1 without needing any DO state reconciliation.
    const gdprReg = await registerEventSignup(
      okEnv,
      {
        eventSlug: "outbox-do-reconcile",
        firstName: "Erase",
        lastName: "Me",
        email: "erase-do@example.org",
        anonymous: false,
        preferences: {},
      },
      { isMember: true },
    );
    expect(gdprReg.ok).toBe(true);

    const pendingEmailEntry = prepareOutboxEntry(
      {
        type: "email.send",
        to: "erase-do@example.org",
        subject: "Pending",
        textBody: "Should be purged",
        locale: "sv",
      },
      { now },
    );
    await buildOutboxInsertStmt(db, pendingEmailEntry);

    const erased = await anonymizeGdprDataByEmail(okEnv, "erase-do@example.org", { dryRun: false });
    expect(erased.eventRegistrationsAffected).toBe(1);

    const remainingOutboxForEmail = await db
      .select()
      .from(jobOutbox)
      .where(eq(jobOutbox.id, pendingEmailEntry.id));
    expect(remainingOutboxForEmail).toHaveLength(0);

    const reRegisterAfterGdpr = await registerEventSignup(
      okEnv,
      {
        eventSlug: "outbox-do-reconcile",
        firstName: "Fresh",
        lastName: "Signup",
        email: "erase-do@example.org",
        anonymous: false,
        preferences: {},
      },
      { isMember: true },
    );
    expect(reRegisterAfterGdpr.ok).toBe(true);

    // 2. Self-cancellation when the live WS DO is unreachable still deletes cleanly in D1
    //    and immediately allows re-registration with zero reconcile outbox rows.
    const cancelReg = await registerEventSignup(
      okEnv,
      {
        eventSlug: "outbox-do-reconcile",
        firstName: "Cancel",
        lastName: "Target",
        email: "cancel-do-fail@example.org",
        anonymous: false,
        preferences: {},
      },
      { isMember: true },
    );
    expect(cancelReg.ok).toBe(true);
    if (!cancelReg.ok) return;

    const token = await signSignupManagementToken(
      {
        eventId,
        attendeeId: cancelReg.attendeeId,
        email: "cancel-do-fail@example.org",
        expiresAtMs: buildManagementExpiry({
          signUpDeadline: new Date(now.getTime() + 86_400_000),
          eventDateEnd: new Date(now.getTime() + 7 * 86_400_000 + 7_200_000),
          signUpCancelling: true,
          signUpCancellingDeadline: new Date(now.getTime() + 86_400_000),
        }),
      },
      testEnv.SIGNING_SECRET ?? "test-secret",
    );

    const brokenDoAndQueueEnv = {
      ...makeBrokenQueueEnv(),
      SIGNING_SECRET: testEnv.SIGNING_SECRET ?? "test-secret",
      EVENT_ROOM: {
        getByName: () => ({
          broadcastRoomInvalidate: async () => {
            throw new Error("DO temporarily unreachable");
          },
        }),
      },
    } as unknown as PlatformEnv;

    const cancelled = await cancelManagedRegistration(
      brokenDoAndQueueEnv,
      "outbox-do-reconcile",
      token,
      now,
    );
    expect(cancelled).toEqual({ ok: true });

    // Re-registration succeeds immediately in D1 without waiting on any DO reconciliation.
    const allowedImmediately = await registerEventSignup(
      okEnv,
      {
        eventSlug: "outbox-do-reconcile",
        firstName: "Cancel",
        lastName: "Target",
        email: "cancel-do-fail@example.org",
        anonymous: false,
        preferences: {},
      },
      { isMember: true },
    );
    expect(allowedImmediately.ok).toBe(true);

    // 3. Any in-flight retired event.reconcile_room queue message is safely acked via invalid-payload handling.
    const legacyReconcileBatch = makeQueueBatch([
      {
        id: "reconcile-msg-legacy-1",
        body: { type: "event.reconcile_room", storageEventId: eventId },
      },
    ]);
    await handleQueueBatch(legacyReconcileBatch.batch, okEnv, {} as ExecutionContext);
    expect(legacyReconcileBatch.acks[0]).toHaveBeenCalledOnce();
  });

  it("leaves zero ghost rows or leaked capacity when a pure-D1 registration batch fails transiently", async () => {
    await clearOutbox();
    const db = createDb(testEnv.DB);
    const now = new Date();
    const parentEventId = "outbox_evt_ghost_parent";
    const childEventId = "outbox_evt_ghost_child";
    const adminEventId = "outbox_evt_ghost_admin";

    await db.insert(events).values([
      {
        id: parentEventId,
        slug: "outbox-ghost-parent",
        titleSv: "Ghost Parent Event",
        contentSv: "Parent event for transient batch failure regression test.",
        eventDateStart: new Date(now.getTime() + 7 * 86_400_000),
        eventDateEnd: new Date(now.getTime() + 7 * 86_400_000 + 7_200_000),
        signUpEnabled: true,
        requireRegistrationTerms: false,
        signUpOpenMembers: new Date(now.getTime() - 60_000),
        signUpOpenOthers: new Date(now.getTime() - 60_000),
        signUpDeadline: new Date(now.getTime() + 86_400_000),
        signUpMaxParticipants: 10,
        avecAllowed: true,
        publishedAt: new Date(now.getTime() - 60_000),
        createdAt: now,
        updatedAt: now,
      },
      {
        id: childEventId,
        slug: "outbox-ghost-child",
        parentEventId,
        titleSv: "Ghost Child Event",
        contentSv: "Capacity-1 child event for transient batch failure regression test.",
        eventDateStart: new Date(now.getTime() + 7 * 86_400_000),
        eventDateEnd: new Date(now.getTime() + 7 * 86_400_000 + 7_200_000),
        signUpEnabled: true,
        requireRegistrationTerms: false,
        signUpOpenMembers: new Date(now.getTime() - 60_000),
        signUpOpenOthers: new Date(now.getTime() - 60_000),
        signUpDeadline: new Date(now.getTime() + 86_400_000),
        signUpMaxParticipants: 1,
        avecAllowed: false,
        publishedAt: new Date(now.getTime() - 60_000),
        createdAt: now,
        updatedAt: now,
      },
      {
        id: adminEventId,
        slug: "outbox-ghost-admin",
        titleSv: "Ghost Admin Event",
        contentSv: "Admin add/delete transient batch failure regression test.",
        eventDateStart: new Date(now.getTime() + 7 * 86_400_000),
        eventDateEnd: new Date(now.getTime() + 7 * 86_400_000 + 7_200_000),
        signUpEnabled: true,
        requireRegistrationTerms: false,
        signUpOpenMembers: new Date(now.getTime() - 60_000),
        signUpOpenOthers: new Date(now.getTime() - 60_000),
        signUpDeadline: new Date(now.getTime() + 86_400_000),
        signUpMaxParticipants: 5,
        avecAllowed: false,
        publishedAt: new Date(now.getTime() - 60_000),
        createdAt: now,
        updatedAt: now,
      },
    ]);

    function makeFailingWriteEnv(): PlatformEnv {
      const failingDb = {
        prepare: (query: string) => testEnv.DB.prepare(query),
        exec: (query: string) => testEnv.DB.exec(query),
        dump: () => testEnv.DB.dump(),
        withSession: (constraintOrBookmark?: string) =>
          testEnv.DB.withSession(constraintOrBookmark),
        batch: async () => {
          throw new Error("Simulated transient D1 batch failure");
        },
      };
      return {
        ...testEnv,
        DB: failingDb,
        JOBS: { send: async () => undefined },
      } as unknown as PlatformEnv;
    }

    const failingEnv = makeFailingWriteEnv();
    const { env: okEnv } = makeCaptureQueueEnv();

    // 1. Public registration on capacity-1 child event fails transiently -> 0 attendees, 0 outbox rows,
    //    and immediate retry succeeds with #10.
    await expect(
      registerEventSignup(
        failingEnv,
        {
          eventSlug: "outbox-ghost-child",
          firstName: "Ghost",
          lastName: "Public",
          email: "ghost-public@example.org",
          anonymous: false,
          preferences: {},
        },
        { isMember: true },
      ),
    ).rejects.toThrow("Simulated transient D1 batch failure");

    expect(
      await db.select().from(eventAttendees).where(eq(eventAttendees.eventId, parentEventId)),
    ).toHaveLength(0);
    expect(await db.select().from(jobOutbox)).toHaveLength(0);

    const recoveredPublicSignup = await registerEventSignup(
      okEnv,
      {
        eventSlug: "outbox-ghost-child",
        firstName: "Recovered",
        lastName: "Public",
        email: "recovered-public@example.org",
        anonymous: false,
        preferences: {},
      },
      { isMember: true },
    );
    expect(recoveredPublicSignup.ok).toBe(true);
    if (recoveredPublicSignup.ok) {
      expect(recoveredPublicSignup.attendeeNr).toBe(10);
    }

    // 2. Public registration with avec fails transiently -> 0 new attendees, parent count stays 1.
    await expect(
      registerEventSignup(
        failingEnv,
        {
          eventSlug: "outbox-ghost-parent",
          firstName: "Ghost",
          lastName: "Primary",
          email: "ghost-primary@example.org",
          anonymous: false,
          preferences: {},
          avec: {
            firstName: "Ghost",
            lastName: "Avec",
            email: "ghost-avec@example.org",
            anonymous: false,
            preferences: {},
          },
        },
        { isMember: true },
      ),
    ).rejects.toThrow("Simulated transient D1 batch failure");

    expect(
      await db.select().from(eventAttendees).where(eq(eventAttendees.eventId, parentEventId)),
    ).toHaveLength(1);

    // 3. Admin registration fails transiently -> 0 attendees, retry succeeds cleanly.
    await expect(
      adminAddEventAttendee(
        failingEnv,
        adminEventId,
        {
          firstName: "Ghost",
          lastName: "Admin",
          email: "ghost-admin@example.org",
          anonymous: false,
        },
        "outbox_reviewer",
      ),
    ).rejects.toThrow("Simulated transient D1 batch failure");

    expect(
      await db.select().from(eventAttendees).where(eq(eventAttendees.eventId, adminEventId)),
    ).toHaveLength(0);

    const retryAdminAdd = await adminAddEventAttendee(
      okEnv,
      adminEventId,
      {
        firstName: "Ghost",
        lastName: "Admin",
        email: "ghost-admin@example.org",
        anonymous: false,
      },
      "outbox_reviewer",
    );
    expect(retryAdminAdd.ok).toBe(true);
    if (!retryAdminAdd.ok) return;
    expect(retryAdminAdd.attendeeNr).toBe(10);

    // 4. Admin deletion when DO broadcast throws still deletes cleanly in D1 and allows re-adding.
    const failingDeleteBroadcastEnv = {
      ...okEnv,
      EVENT_ROOM: {
        getByName: () => ({
          broadcastRoomInvalidate: async () => {
            throw new Error("Simulated DO invalidate failure");
          },
        }),
      },
    } as unknown as PlatformEnv;

    const deleted = await adminDeleteEventAttendee(
      failingDeleteBroadcastEnv,
      adminEventId,
      retryAdminAdd.id,
      "outbox_reviewer",
    );
    expect(deleted).toEqual({ ok: true, deletedCount: 1 });

    const reAddAfterDelete = await adminAddEventAttendee(
      okEnv,
      adminEventId,
      {
        firstName: "Ghost",
        lastName: "Admin",
        email: "ghost-admin@example.org",
        anonymous: false,
      },
      "outbox_reviewer",
    );
    expect(reAddAfterDelete.ok).toBe(true);
    if (reAddAfterDelete.ok) {
      expect(reAddAfterDelete.attendeeNr).toBe(20);
    }
  });

  it("dead-letters outbox entries after max attempts, cleans expired rows on daily cron, and skips permanently failed alumni rows", async () => {
    await clearOutbox();
    const db = createDb(testEnv.DB);
    const now = new Date();

    const failingEntry = prepareOutboxEntry(
      {
        type: "email.send",
        to: "deadletter-max-attempts@example.org",
        subject: "Max attempts",
        textBody: "Dead-letter outbox test",
        locale: "sv",
      },
      { now, initialDelayMs: 0 },
    );
    await db.insert(jobOutbox).values({
      id: failingEntry.id,
      jobType: failingEntry.jobType,
      payloadJson: failingEntry.payloadJson,
      status: "pending",
      attempts: OUTBOX_MAX_ATTEMPTS - 1,
      nextAttemptAt: new Date(now.getTime() - 1_000),
      createdAt: now,
      updatedAt: now,
    });

    const brokenEnv = makeBrokenQueueEnv();
    const drainResult = await drainJobOutbox(brokenEnv, undefined, { now });
    expect(drainResult.failed).toBe(1);

    const [failedRow] = await db.select().from(jobOutbox).where(eq(jobOutbox.id, failingEntry.id));
    expect(failedRow?.status).toBe("failed");
    expect(failedRow?.attempts).toBe(OUTBOX_MAX_ATTEMPTS);
    expect(failedRow?.payloadJson).toBe("{}");
    expect(failedRow?.recipientEmail).toBeNull();
    expect(failedRow?.subjectEmail).toBeNull();

    // Concurrent identical expense decisions must insert at most 1 audit log and 1 decision email outbox row.
    const raceClaim = await submitExpenseClaim(brokenEnv, "outbox_submitter", {
      recipientName: "Race Submitter",
      description: "Concurrent decision test",
      amountCents: 990,
      paymentMethod: "cash",
      bankAccount: "",
    });
    expect(raceClaim.ok).toBe(true);
    if (!raceClaim.ok) return;
    const todayIso = now.toISOString().slice(0, 10);
    const raceDecisions = await Promise.all([
      decideExpenseClaim(brokenEnv, raceClaim.claimId, "outbox_reviewer", {
        decision: "approved",
        decisionDate: todayIso,
        decisionNote: "Race approval",
      }),
      decideExpenseClaim(brokenEnv, raceClaim.claimId, "outbox_reviewer", {
        decision: "approved",
        decisionDate: todayIso,
        decisionNote: "Race approval",
      }),
    ]);
    expect(raceDecisions.filter((res) => res.ok)).toHaveLength(1);
    expect(raceDecisions.filter((res) => !res.ok && res.code === "not_pending")).toHaveLength(1);
    const raceAudits = await db
      .select()
      .from(adminAuditLog)
      .where(eq(adminAuditLog.targetId, raceClaim.claimId));
    expect(raceAudits).toHaveLength(1);
    const raceOutboxEmails = await db
      .select()
      .from(jobOutbox)
      .where(eq(jobOutbox.jobType, "email.send"));
    expect(
      raceOutboxEmails.filter((row) => row.id.startsWith(`expense:decision:${raceClaim.claimId}:`)),
    ).toHaveLength(1);

    // Seed an old dispatched row (> 7 days) and verify daily cron removes it.
    const oldDate = new Date(now.getTime() - 10 * 86_400_000);
    await db.insert(jobOutbox).values({
      id: "outbox-old-dispatched",
      jobType: "email.send",
      payloadJson: "{}",
      status: "dispatched",
      attempts: 1,
      nextAttemptAt: oldDate,
      createdAt: oldDate,
      updatedAt: oldDate,
      dispatchedAt: oldDate,
    });

    const { env: okEnv, jobs } = makeCaptureQueueEnv();
    await handleScheduledEvent(
      {
        cron: "0 3 * * *",
        scheduledTime: now.getTime(),
        noRetry: () => {},
      } as unknown as ScheduledController,
      okEnv,
      {} as ExecutionContext,
    );

    const oldRowAfter = await db
      .select()
      .from(jobOutbox)
      .where(eq(jobOutbox.id, "outbox-old-dispatched"));
    expect(oldRowAfter).toHaveLength(0);
    const recentFailedAfter = await db
      .select()
      .from(jobOutbox)
      .where(eq(jobOutbox.id, failingEntry.id));
    expect(recentFailedAfter).toHaveLength(1);

    // Alumni submission marked syncFailedAt is skipped by daily recovery until admin retries it.
    const permId = "outbox_perm_failed_alum";
    await db
      .insert(alumniSubmissions)
      .values({
        id: permId,
        email: "perm-fail@example.org",
        fullName: "Permanent Fail",
        operation: "CREATE",
        payloadJson: "{}",
        syncFailedAt: now,
        createdAt: now,
      })
      .onConflictDoNothing();

    jobs.length = 0;
    await recoverPendingAlumniSubmissions(okEnv);
    expect(jobs.some((j) => j.type === "alumni.sync_sheet" && j.alumniRecordId === permId)).toBe(
      false,
    );

    const retried = await retryAlumniSubmissionSyncAdmin(okEnv, permId);
    expect(retried).toEqual({ ok: true });
    expect(jobs.some((j) => j.type === "alumni.sync_sheet" && j.alumniRecordId === permId)).toBe(
      true,
    );
  });

  it("purges only exact recipient or subject matches on GDPR erasure without deleting substring-matching jobs", async () => {
    await clearOutbox();
    const db = createDb(testEnv.DB);
    const now = new Date();

    const annDirect = prepareOutboxEntry(
      {
        type: "email.send",
        to: "Ann@Example.org",
        subject: "Direct email to Ann",
        textBody: "Hello Ann",
        locale: "sv",
      },
      { now },
    );
    const joannDirect = prepareOutboxEntry(
      {
        type: "email.send",
        to: "joann@example.org",
        subject: "Direct email to Joann",
        textBody: "Hello Joann",
        locale: "sv",
      },
      { now },
    );
    const aliceDirect = prepareOutboxEntry(
      {
        type: "email.send",
        to: "alice@example.org",
        subject: "Direct email to Alice",
        textBody: "Mentions ann@example.org in unrelated text",
        locale: "sv",
      },
      { now },
    );
    const adminNotifyForAnn = prepareOutboxEntry(
      {
        type: "email.send",
        to: "board@example.org",
        subject: "New signup: Ann",
        textBody: "Email: ann@example.org",
        locale: "sv",
      },
      { now, subjectEmail: "ANN@example.org" },
    );
    const adminNotifyForJoann = prepareOutboxEntry(
      {
        type: "email.send",
        to: "board@example.org",
        subject: "New signup: Joann",
        textBody: "Email: joann@example.org",
        locale: "sv",
      },
      { now, subjectEmail: "joann@example.org" },
    );
    const annManagementLink = prepareOutboxEntry(
      {
        type: "event.send_management_link",
        eventId: "evt-ann",
        eventSlug: "evt-ann",
        email: "ann@example.org",
        originUrl: "https://example.org",
        locale: "sv",
      },
      { now },
    );
    const joannToken = prepareOutboxEntry(
      {
        type: "alumni.send_update_token",
        token: "tok-joann",
        email: "joann@example.org",
        locale: "sv",
      },
      { now },
    );

    await db.batch([
      buildOutboxInsertStmt(db, annDirect),
      ...[
        joannDirect,
        aliceDirect,
        adminNotifyForAnn,
        adminNotifyForJoann,
        annManagementLink,
        joannToken,
      ].map((entry) => buildOutboxInsertStmt(db, entry)),
    ]);

    const purged = await purgeOutboxEntriesForEmail(testEnv, "  ANN@Example.ORG ");
    expect(purged).toBe(3);

    const remainingIds = (await db.select({ id: jobOutbox.id }).from(jobOutbox)).map(
      (row) => row.id,
    );
    expect(remainingIds).not.toContain(annDirect.id);
    expect(remainingIds).not.toContain(adminNotifyForAnn.id);
    expect(remainingIds).not.toContain(annManagementLink.id);
    expect(remainingIds).toContain(joannDirect.id);
    expect(remainingIds).toContain(aliceDirect.id);
    expect(remainingIds).toContain(adminNotifyForJoann.id);
    expect(remainingIds).toContain(joannToken.id);

    // End-to-end: member signup admin notifications are addressed to the association inbox,
    // so they must carry `subject_email` and be purged only for the erased applicant.
    await clearOutbox();
    const brokenEnv = makeBrokenQueueEnv();
    const annSignup = await registerPublicMember(brokenEnv, {
      username: "ann_gdpr_signup",
      email: "ann-signup@example.org",
      firstName: "Ann",
      lastName: "Signup",
      password: "VeryStrongPassword123!",
      city: "Åbo",
      consent: true,
    });
    expect(annSignup.ok).toBe(true);
    const joannSignup = await registerPublicMember(brokenEnv, {
      username: "joann_gdpr_signup",
      email: "joann-signup@example.org",
      firstName: "Joann",
      lastName: "Signup",
      password: "VeryStrongPassword123!",
      city: "Åbo",
      consent: true,
    });
    expect(joannSignup.ok).toBe(true);

    await anonymizeGdprDataByEmail(brokenEnv, "ann-signup@example.org", { dryRun: false });
    const remainingSignupOutbox = await db
      .select({
        subjectEmail: jobOutbox.subjectEmail,
      })
      .from(jobOutbox)
      .where(eq(jobOutbox.jobType, "email.send"));
    expect(remainingSignupOutbox.map((row) => row.subjectEmail)).toEqual([
      "joann-signup@example.org",
    ]);
  });

  it("anonymizes large GDPR event histories in resumable 25-row batches without requiring DO reconciliation outbox rows", async () => {
    await clearOutbox();
    const db = createDb(testEnv.DB);
    const now = new Date();
    const totalEvents = 105;
    const targetEmail = "large-history-gdpr@example.org";

    const eventRows = Array.from({ length: totalEvents }, (_, idx) => {
      const suffix = String(idx + 1).padStart(3, "0");
      return {
        id: `gdpr_batch_evt_${suffix}`,
        slug: `gdpr-batch-evt-${suffix}`,
        titleSv: `GDPR Batch Event ${suffix}`,
        contentSv: "Event for atomic GDPR batch anonymization test.",
        eventDateStart: new Date(now.getTime() + 7 * 86_400_000),
        eventDateEnd: new Date(now.getTime() + 7 * 86_400_000 + 7_200_000),
        signUpEnabled: true,
        requireRegistrationTerms: false,
        signUpOpenMembers: new Date(now.getTime() - 60_000),
        signUpOpenOthers: new Date(now.getTime() - 60_000),
        signUpDeadline: new Date(now.getTime() + 86_400_000),
        signUpMaxParticipants: 20,
        avecAllowed: false,
        publishedAt: new Date(now.getTime() - 60_000),
        createdAt: now,
        updatedAt: now,
      };
    });
    const attendeeRows = eventRows.map((evt, idx) => ({
      id: `gdpr_batch_att_${String(idx + 1).padStart(3, "0")}`,
      eventId: evt.id,
      email: targetEmail,
      firstName: "Large",
      lastName: "History",
      anonymous: false,
      attendeeNr: 1,
      preferencesJson: "{}",
      createdAt: now,
      updatedAt: now,
    }));

    for (let i = 0; i < eventRows.length; i += 15) {
      const stmts = eventRows.slice(i, i + 15).map((row) => db.insert(events).values(row));
      if (stmts[0]) {
        await db.batch([stmts[0], ...stmts.slice(1)]);
      }
    }
    for (let i = 0; i < attendeeRows.length; i += 15) {
      const stmts = attendeeRows
        .slice(i, i + 15)
        .map((row) => db.insert(eventAttendees).values(row));
      if (stmts[0]) {
        await db.batch([stmts[0], ...stmts.slice(1)]);
      }
    }

    // Intercept D1 batch calls so the 3rd 25-row event_attendees anonymization batch fails
    // after the first two 25-row batches (50 rows) commit.
    let attendeeBatchCount = 0;
    const failingThirdBatchDb = new Proxy(testEnv.DB, {
      get(target, prop, receiver) {
        if (prop === "batch") {
          return async (statements: D1PreparedStatement[]) => {
            if (statements.length === 25) {
              attendeeBatchCount++;
              if (attendeeBatchCount === 3) {
                throw new Error("Simulated D1 failure between GDPR anonymization batches");
              }
            }
            return target.batch(statements);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const failingEnv = {
      ...makeBrokenQueueEnv(),
      DB: failingThirdBatchDb,
    } as unknown as PlatformEnv;

    await expect(
      anonymizeGdprDataByEmail(failingEnv, targetEmail, { dryRun: false }),
    ).rejects.toThrow("Simulated D1 failure between GDPR anonymization batches");

    const attendeesAfterFailure = await db
      .select({
        id: eventAttendees.id,
        eventId: eventAttendees.eventId,
        email: eventAttendees.email,
      })
      .from(eventAttendees)
      .where(eq(eventAttendees.firstName, "Anonym"));
    const committedAnonymizedEventIds = attendeesAfterFailure
      .filter((row) => row.eventId.startsWith("gdpr_batch_evt_"))
      .map((row) => row.eventId)
      .sort();
    expect(committedAnonymizedEventIds).toHaveLength(50);

    // Retrying GDPR erasure completes the remaining 55 registrations even when DO is unavailable.
    const unavailableDoEnv = {
      ...makeBrokenQueueEnv(),
      EVENT_ROOM: {
        getByName: () => ({
          broadcastRoomInvalidate: async () => {
            throw new Error("DO unavailable");
          },
        }),
      },
    } as unknown as PlatformEnv;

    const retrySummary = await anonymizeGdprDataByEmail(unavailableDoEnv, targetEmail, {
      dryRun: false,
    });
    expect(retrySummary.eventRegistrationsAffected).toBe(55);

    const attendeesAfterRetry = await db
      .select({ eventId: eventAttendees.eventId })
      .from(eventAttendees)
      .where(eq(eventAttendees.firstName, "Anonym"));
    const allAnonymizedEventIds = attendeesAfterRetry
      .filter((row) => row.eventId.startsWith("gdpr_batch_evt_"))
      .map((row) => row.eventId)
      .sort();
    expect(allAnonymizedEventIds).toEqual(eventRows.map((evt) => evt.id).sort());

    const reconcileOutboxRows = await db
      .select()
      .from(jobOutbox)
      .where(eq(jobOutbox.jobType, "event.reconcile_room"));
    expect(reconcileOutboxRows).toHaveLength(0);
  });
});
