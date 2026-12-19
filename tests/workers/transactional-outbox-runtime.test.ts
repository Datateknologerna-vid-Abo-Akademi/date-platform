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
    expect(jobs.some((j) => j.type === "booking.confirmation")).toBe(true);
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

  it("reconciles EventRegistrationRoom DO on GDPR erasure and failed self-cancellation", async () => {
    await clearOutbox();
    const db = createDb(testEnv.DB);
    const now = new Date();
    const eventId = "outbox_evt_do_reconcile";

    await db.insert(events).values({
      id: eventId,
      slug: "outbox-do-reconcile",
      titleSv: "DO Reconcile Event",
      contentSv: "Event for DO reconciliation checks.",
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

    // 1. GDPR erasure must clear the erased email from EventRegistrationRoom DO claimed_emails
    //    AND purge any pending job_outbox entries containing that email.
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

    // Seed a pending outbox row referencing that email to confirm GDPR erasure removes it.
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

    // Because DO was reconciled, registering again with that email is no longer blocked by DO.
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

    // 2. Self-cancellation when DO release fails: outbox persists event.reconcile_room,
    //    and executing that job heals the DO so the user can re-register.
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
          releaseClaimedEmail: async () => {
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

    // Before reconciliation, the DO still holds cancel-do-fail@example.org and rejects re-registration.
    const blockedBeforeReconcile = await registerEventSignup(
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
    expect(blockedBeforeReconcile).toEqual({ ok: false, code: "duplicate_email" });

    // Drain outbox and run the event.reconcile_room job on the queue consumer.
    const { env: reconcileCaptureEnv, jobs: reconcileJobs } = makeCaptureQueueEnv();
    await drainJobOutbox(reconcileCaptureEnv, undefined, { now: new Date(Date.now() + 60_000) });
    const reconcileJob = reconcileJobs.find((job) => job.type === "event.reconcile_room");
    expect(reconcileJob).toBeDefined();

    const reconcileBatch = makeQueueBatch([{ id: "reconcile-msg-1", body: reconcileJob }]);
    await handleQueueBatch(reconcileBatch.batch, okEnv, {} as ExecutionContext);
    expect(reconcileBatch.acks[0]).toHaveBeenCalledOnce();

    // After reconciliation, the user can register again cleanly.
    const allowedAfterReconcile = await registerEventSignup(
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
    expect(allowedAfterReconcile.ok).toBe(true);
  });

  it("drops failed public and admin registration ghost reservations on immediate reconciliation", async () => {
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
        contentSv: "Parent event for ghost reservation regression test.",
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
        contentSv: "Capacity-1 child event for ghost reservation regression test.",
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
        contentSv: "Admin add/delete ghost reservation regression test.",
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

    function makeFailingWriteAndReleaseEnv(captureJobs: PlatformJob[]): PlatformEnv {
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
        JOBS: {
          send: async (job: PlatformJob) => {
            captureJobs.push(job);
          },
        },
        EVENT_ROOM: {
          getByName: (name: string) => {
            const realStub = testEnv.EVENT_ROOM.getByName(name);
            return {
              reserveSlot: (...args: Parameters<typeof realStub.reserveSlot>) =>
                realStub.reserveSlot(...args),
              reconcileFromD1: (...args: Parameters<typeof realStub.reconcileFromD1>) =>
                realStub.reconcileFromD1(...args),
              getRoomSnapshot: () => realStub.getRoomSnapshot(),
              releaseClaimedEmail: async () => {
                throw new Error("Simulated DO release failure");
              },
            };
          },
        },
      } as unknown as PlatformEnv;
    }

    // 1. Public registration on capacity-1 child event: DO reserves seat, D1 batch fails,
    //    DO release fails, fallback reconcile executes immediately (< 10s).
    const publicFallbackJobs: PlatformJob[] = [];
    const failingPublicEnv = makeFailingWriteAndReleaseEnv(publicFallbackJobs);

    await expect(
      registerEventSignup(
        failingPublicEnv,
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

    const publicReconcileJob = publicFallbackJobs.find(
      (job): job is Extract<PlatformJob, { type: "event.reconcile_room" }> =>
        job.type === "event.reconcile_room",
    );
    expect(publicReconcileJob).toBeDefined();
    expect(publicReconcileJob?.storageEventId).toBe(parentEventId);
    expect(publicReconcileJob?.dropAttendeeNrs).toEqual([10]);
    expect(publicReconcileJob?.dropReservationId).toBeTruthy();

    // Execute the fallback reconciliation job immediately (within the 10-second in-flight window).
    const { env: okEnv } = makeCaptureQueueEnv();
    const publicReconcileBatch = makeQueueBatch([
      { id: "ghost-public-reconcile-1", body: publicReconcileJob },
    ]);
    await handleQueueBatch(publicReconcileBatch.batch, okEnv, {} as ExecutionContext);
    expect(publicReconcileBatch.acks[0]).toHaveBeenCalledOnce();

    const d1ChildAttendees = await db
      .select()
      .from(eventAttendees)
      .where(eq(eventAttendees.eventId, parentEventId));
    expect(d1ChildAttendees).toHaveLength(0);

    const parentRoomSnapshot = await testEnv.EVENT_ROOM.getByName(parentEventId).getRoomSnapshot();
    expect(parentRoomSnapshot.attendeeCount).toBe(0);

    // A subsequent registration on the capacity-1 child event succeeds instead of hitting child_event_full
    // and receives a monotonic attendeeNr (#20, not reusing #10).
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
      expect(recoveredPublicSignup.attendeeNr).toBe(20);
    }

    // 2. Public registration with avec (2 seats): both assigned numbers are dropped on fallback.
    const avecFallbackJobs: PlatformJob[] = [];
    const failingAvecEnv = makeFailingWriteAndReleaseEnv(avecFallbackJobs);
    await expect(
      registerEventSignup(
        failingAvecEnv,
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

    const avecReconcileJob = avecFallbackJobs.find(
      (job): job is Extract<PlatformJob, { type: "event.reconcile_room" }> =>
        job.type === "event.reconcile_room",
    );
    expect(avecReconcileJob?.dropAttendeeNrs).toEqual([30, 40]);
    expect(avecReconcileJob?.dropReservationId).toBeTruthy();

    const avecReconcileBatch = makeQueueBatch([
      { id: "ghost-avec-reconcile-1", body: avecReconcileJob },
    ]);
    await handleQueueBatch(avecReconcileBatch.batch, okEnv, {} as ExecutionContext);
    expect(avecReconcileBatch.acks[0]).toHaveBeenCalledOnce();

    const afterAvecReconcileSnapshot =
      await testEnv.EVENT_ROOM.getByName(parentEventId).getRoomSnapshot();
    expect(afterAvecReconcileSnapshot.attendeeCount).toBe(1);

    // 3. Admin registration fallback: DO reserves seat, D1 batch fails, DO release fails,
    //    fallback reconcile executes immediately and clears the ghost reservation.
    const adminFallbackJobs: PlatformJob[] = [];
    const failingAdminEnv = makeFailingWriteAndReleaseEnv(adminFallbackJobs);

    await expect(
      adminAddEventAttendee(
        failingAdminEnv,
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

    const adminReconcileJob = adminFallbackJobs.find(
      (job): job is Extract<PlatformJob, { type: "event.reconcile_room" }> =>
        job.type === "event.reconcile_room",
    );
    expect(adminReconcileJob).toBeDefined();
    expect(adminReconcileJob?.storageEventId).toBe(adminEventId);
    expect(adminReconcileJob?.dropAttendeeNrs).toEqual([10]);
    expect(adminReconcileJob?.dropReservationId).toBeTruthy();

    const adminReconcileBatch = makeQueueBatch([
      { id: "ghost-admin-reconcile-1", body: adminReconcileJob },
    ]);
    await handleQueueBatch(adminReconcileBatch.batch, okEnv, {} as ExecutionContext);
    expect(adminReconcileBatch.acks[0]).toHaveBeenCalledOnce();

    const adminRoomSnapshot = await testEnv.EVENT_ROOM.getByName(adminEventId).getRoomSnapshot();
    expect(adminRoomSnapshot.attendeeCount).toBe(0);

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
    expect(retryAdminAdd.attendeeNr).toBe(20);

    // 4. Admin deletion within 10s when DO release fails: immediate syncEventRoomWithD1
    //    passes dropAttendeeNrs so the just-deleted attendee does not linger as a ghost.
    const failingDeleteReleaseEnv = {
      ...okEnv,
      EVENT_ROOM: {
        getByName: (name: string) => {
          const realStub = testEnv.EVENT_ROOM.getByName(name);
          return {
            reserveSlot: (...args: Parameters<typeof realStub.reserveSlot>) =>
              realStub.reserveSlot(...args),
            reconcileFromD1: (...args: Parameters<typeof realStub.reconcileFromD1>) =>
              realStub.reconcileFromD1(...args),
            getRoomSnapshot: () => realStub.getRoomSnapshot(),
            releaseClaimedEmail: async () => {
              throw new Error("Simulated DO delete release failure");
            },
          };
        },
      },
    } as unknown as PlatformEnv;

    const deleted = await adminDeleteEventAttendee(
      failingDeleteReleaseEnv,
      adminEventId,
      retryAdminAdd.id,
      "outbox_reviewer",
    );
    expect(deleted).toEqual({ ok: true, deletedCount: 1 });

    const adminRoomAfterDelete = await testEnv.EVENT_ROOM.getByName(adminEventId).getRoomSnapshot();
    expect(adminRoomAfterDelete.attendeeCount).toBe(0);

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
  });

  it("dead-letters outbox entries after max attempts, cleans expired rows on daily cron, and skips permanently failed alumni rows", async () => {
    await clearOutbox();
    const db = createDb(testEnv.DB);
    const now = new Date();

    const failingEntry = prepareOutboxEntry(
      {
        type: "event.reconcile_room",
        storageEventId: "evt-max-attempts",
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
    const annBooking = prepareOutboxEntry(
      {
        type: "booking.confirmation",
        bookingId: "bk-ann",
        roomName: "Klubblokalen",
        bookerEmail: "ann@example.org",
        title: "Meeting",
        startsAtIso: now.toISOString(),
        endsAtIso: new Date(now.getTime() + 3_600_000).toISOString(),
        locale: "sv",
        icsContent: "BEGIN:VCALENDAR\r\nEND:VCALENDAR",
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
        annBooking,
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
    expect(remainingIds).not.toContain(annBooking.id);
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

  it("persists GDPR event reconciliation outbox entries atomically within each 25-row anonymization batch", async () => {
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
        contentSv: "Event for atomic GDPR batch reconciliation test.",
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

    // Intercept D1 batch calls so the 3rd event_attendees anonymization batch fails
    // after the first two 25-row batches (50 rows) commit.
    let attendeeBatchCount = 0;
    const failingThirdBatchDb = new Proxy(testEnv.DB, {
      get(target, prop, receiver) {
        if (prop === "batch") {
          return async (statements: D1PreparedStatement[]) => {
            if (statements.length === 50) {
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

    // Every single one of the 50 anonymized registrations from batches 1-2 must already
    // have its matching event.reconcile_room entry persisted in job_outbox, and none of
    // the 55 still-unanonymized events should have been queued yet.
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

    const outboxAfterFailure = await db
      .select()
      .from(jobOutbox)
      .where(eq(jobOutbox.jobType, "event.reconcile_room"));
    const queuedEventIdsAfterFailure = outboxAfterFailure
      .map((row) => (JSON.parse(row.payloadJson) as { storageEventId: string }).storageEventId)
      .sort();
    expect(queuedEventIdsAfterFailure).toEqual(committedAnonymizedEventIds);

    // Retrying GDPR erasure completes the remaining 55 registrations and leaves
    // reconciliation outbox entries covering all 105 events when DO sync is unavailable.
    const unavailableDoEnv = {
      ...makeBrokenQueueEnv(),
      EVENT_ROOM: {
        getByName: () => ({
          reconcileFromD1: async () => {
            throw new Error("DO unavailable");
          },
        }),
      },
    } as unknown as PlatformEnv;

    const retrySummary = await anonymizeGdprDataByEmail(unavailableDoEnv, targetEmail, {
      dryRun: false,
    });
    expect(retrySummary.eventRegistrationsAffected).toBe(55);

    const outboxAfterRetry = await db
      .select()
      .from(jobOutbox)
      .where(eq(jobOutbox.jobType, "event.reconcile_room"));
    const allQueuedEventIds = Array.from(
      new Set(
        outboxAfterRetry.map(
          (row) => (JSON.parse(row.payloadJson) as { storageEventId: string }).storageEventId,
        ),
      ),
    ).sort();
    expect(allQueuedEventIds).toEqual(eventRows.map((evt) => evt.id).sort());
  });
});
