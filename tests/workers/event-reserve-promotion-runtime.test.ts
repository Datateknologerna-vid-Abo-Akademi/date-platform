import { describe, expect, it, vi } from "vitest";
import { eventAttendees, events } from "@/features/events/schema";
import {
  adminBulkDeleteEventAttendees,
  adminDeleteEventAttendee,
  cancelManagedRegistration,
  signSignupManagementToken,
} from "@/features/events/service";
import {
  captureReserveWaitlistSnapshot,
  notifyPromotedReserveAttendees,
} from "@/features/events/services/reserve-promotion";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { handleQueueBatch } from "@/platform/jobs/consumer";
import type { SendEmailJob } from "@/platform/jobs/types";
import { testEnv as baseEnv } from "./setup";

function envWithQueueCapture() {
  const queued: unknown[] = [];
  const sentEmails: Array<Record<string, unknown>> = [];
  const signingSecret = baseEnv.SIGNING_SECRET ?? "test-signing-secret";
  const env = {
    ...baseEnv,
    SIGNING_SECRET: signingSecret,
    EMAIL_API_KEY: undefined,
    EMAIL_FROM: "DaTe <no-reply@example.org>",
    EMAIL: {
      send: vi.fn(async (payload: Record<string, unknown>) => {
        sentEmails.push(payload);
        return { messageId: `msg_${sentEmails.length}` };
      }),
    },
    JOBS: {
      send: vi.fn(async (payload: unknown) => {
        queued.push(payload);
      }),
    },
  } as unknown as PlatformEnv;
  return { env, queued, sentEmails, signingSecret };
}

async function flushQueuedJobs(env: PlatformEnv, queued: unknown[]) {
  const messages = queued.map((body, idx) => ({
    id: `q_${idx}_${crypto.randomUUID()}`,
    timestamp: new Date(),
    body,
    attempts: 1,
    ack: vi.fn(),
    retry: vi.fn(),
  }));
  await handleQueueBatch(
    {
      queue: "date-platform-jobs",
      messages,
      ackAll: vi.fn(),
      retryAll: vi.fn(),
    } as unknown as MessageBatch<unknown>,
    env,
    { waitUntil: vi.fn(), passThroughOnException: vi.fn() } as unknown as ExecutionContext,
  );
  return messages;
}

describe("Event reserve-list promotion emails (D1 + Queue)", () => {
  it("emails promoted reserve attendee on self-service cancellation and delivers via queue", async () => {
    const db = createDb(baseEnv.DB);
    const { env, queued, sentEmails, signingSecret } = envWithQueueCapture();
    const now = new Date("2027-02-01T12:00:00.000Z");
    const eventId = crypto.randomUUID();
    const slug = `reserve-cancel-${crypto.randomUUID().slice(0, 8)}`;

    await db.insert(events).values({
      id: eventId,
      slug,
      titleSv: "Vårsitz",
      titleEn: "Spring Sitz",
      contentSv: "",
      eventDateStart: new Date("2027-02-15T18:00:00.000Z"),
      eventDateEnd: new Date("2027-02-15T23:00:00.000Z"),
      publishedAt: new Date("2027-01-15T12:00:00.000Z"),
      signUpEnabled: true,
      signUpCancelling: true,
      signUpCancellingDeadline: new Date("2027-02-10T18:00:00.000Z"),
      signUpDeadline: new Date("2027-02-10T18:00:00.000Z"),
      signUpMaxParticipants: 2,
      createdAt: now,
      updatedAt: now,
    });

    const a1 = crypto.randomUUID();
    const a2 = crypto.randomUUID();
    const a3 = crypto.randomUUID();
    const a4 = crypto.randomUUID();

    await db.insert(eventAttendees).values([
      {
        id: a1,
        eventId,
        email: "first@example.com",
        firstName: "First",
        lastName: "Person",
        attendeeNr: 10,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: a2,
        eventId,
        email: "second@example.com",
        firstName: "Second",
        lastName: "Person",
        attendeeNr: 20,
        createdAt: new Date(now.getTime() + 1000),
        updatedAt: new Date(now.getTime() + 1000),
      },
      {
        id: a3,
        eventId,
        email: "reserve1@example.com",
        firstName: "Reserve",
        lastName: "One",
        attendeeNr: 30,
        createdAt: new Date(now.getTime() + 2000),
        updatedAt: new Date(now.getTime() + 2000),
      },
      {
        id: a4,
        eventId,
        email: "reserve2@example.com",
        firstName: "Reserve",
        lastName: "Two",
        attendeeNr: 40,
        createdAt: new Date(now.getTime() + 3000),
        updatedAt: new Date(now.getTime() + 3000),
      },
    ]);

    // Cancelling a reserve attendee does NOT notify anyone
    const reserveToken = await signSignupManagementToken(
      {
        eventId,
        attendeeId: a4,
        email: "reserve2@example.com",
        expiresAtMs: new Date("2027-02-10T18:00:00.000Z").getTime(),
      },
      signingSecret,
    );
    expect(await cancelManagedRegistration(env, slug, reserveToken, now)).toEqual({ ok: true });
    expect(queued).toHaveLength(0);

    // Cancelling a confirmed attendee promotes reserve #1 (a3) into spot #2
    const confirmedToken = await signSignupManagementToken(
      {
        eventId,
        attendeeId: a1,
        email: "first@example.com",
        expiresAtMs: new Date("2027-02-10T18:00:00.000Z").getTime(),
      },
      signingSecret,
    );
    expect(await cancelManagedRegistration(env, slug, confirmedToken, now)).toEqual({ ok: true });
    expect(queued).toHaveLength(1);

    const job = queued[0] as SendEmailJob;
    expect(job.type).toBe("email.send");
    expect(job.to).toBe("reserve1@example.com");
    expect(job.subject).toContain("Vårsitz");
    expect(job.textBody).toContain("reservlistan");
    expect(job.textBody).toContain(`/events/${slug}`);
    expect(job.outboxId).toBe(`event-reserve-promoted:${eventId}:${a3}`);

    const messages = await flushQueuedJobs(env, queued);
    expect(messages[0]?.ack).toHaveBeenCalledTimes(1);
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0]?.to).toBe("reserve1@example.com");
  });

  it("promotes both next reserve attendees when cancelling a confirmed attendee with an avec", async () => {
    const db = createDb(baseEnv.DB);
    const { env, queued, signingSecret } = envWithQueueCapture();
    const now = new Date("2027-02-01T12:00:00.000Z");
    const eventId = crypto.randomUUID();
    const slug = `reserve-avec-${crypto.randomUUID().slice(0, 8)}`;

    await db.insert(events).values({
      id: eventId,
      slug,
      titleSv: "Årsfest",
      contentSv: "",
      eventDateStart: new Date("2027-02-15T18:00:00.000Z"),
      eventDateEnd: new Date("2027-02-15T23:00:00.000Z"),
      publishedAt: new Date("2027-01-15T12:00:00.000Z"),
      signUpEnabled: true,
      avecAllowed: true,
      signUpCancelling: true,
      signUpCancellingDeadline: new Date("2027-02-10T18:00:00.000Z"),
      signUpDeadline: new Date("2027-02-10T18:00:00.000Z"),
      signUpMaxParticipants: 2,
      createdAt: now,
      updatedAt: now,
    });

    const primaryId = crypto.randomUUID();
    const avecId = crypto.randomUUID();
    const r1 = crypto.randomUUID();
    const r2 = crypto.randomUUID();

    await db.insert(eventAttendees).values([
      {
        id: primaryId,
        eventId,
        email: "primary@example.com",
        firstName: "Primary",
        lastName: "User",
        attendeeNr: 10,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: avecId,
        eventId,
        email: "avec@example.com",
        firstName: "Avec",
        lastName: "User",
        attendeeNr: 20,
        avecForId: primaryId,
        createdAt: new Date(now.getTime() + 1000),
        updatedAt: new Date(now.getTime() + 1000),
      },
      {
        id: r1,
        eventId,
        email: "r1@example.com",
        firstName: "R",
        lastName: "One",
        attendeeNr: 30,
        createdAt: new Date(now.getTime() + 2000),
        updatedAt: new Date(now.getTime() + 2000),
      },
      {
        id: r2,
        eventId,
        email: "r2@example.com",
        firstName: "R",
        lastName: "Two",
        attendeeNr: 40,
        createdAt: new Date(now.getTime() + 3000),
        updatedAt: new Date(now.getTime() + 3000),
      },
    ]);

    const token = await signSignupManagementToken(
      {
        eventId,
        attendeeId: primaryId,
        email: "primary@example.com",
        expiresAtMs: new Date("2027-02-10T18:00:00.000Z").getTime(),
      },
      signingSecret,
    );
    expect(await cancelManagedRegistration(env, slug, token, now)).toEqual({ ok: true });

    const recipients = queued.map((item) => (item as SendEmailJob).to);
    expect(recipients).toEqual(["r1@example.com", "r2@example.com"]);
  });

  it("handles admin bulk delete without notifying deleted reserve attendees and skips placeholders/ended events", async () => {
    const db = createDb(baseEnv.DB);
    const { env, queued } = envWithQueueCapture();
    const futureStart = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const futureEnd = new Date(futureStart.getTime() + 4 * 60 * 60 * 1000);
    const now = new Date();
    const eventId = crypto.randomUUID();

    await db.insert(events).values({
      id: eventId,
      slug: `reserve-bulk-${crypto.randomUUID().slice(0, 8)}`,
      titleSv: "Sitz Bulk",
      contentSv: "",
      eventDateStart: futureStart,
      eventDateEnd: futureEnd,
      publishedAt: new Date(Date.now() - 60_000),
      signUpEnabled: true,
      signUpMaxParticipants: 2,
      createdAt: now,
      updatedAt: now,
    });

    const c1 = crypto.randomUUID();
    const c2 = crypto.randomUUID();
    const r1Deleted = crypto.randomUUID();
    const r2Placeholder = crypto.randomUUID();
    const r3Promoted = crypto.randomUUID();

    await db.insert(eventAttendees).values([
      {
        id: c1,
        eventId,
        email: "c1@example.com",
        firstName: "C",
        lastName: "One",
        attendeeNr: 10,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: c2,
        eventId,
        email: "c2@example.com",
        firstName: "C",
        lastName: "Two",
        attendeeNr: 20,
        createdAt: new Date(now.getTime() + 1000),
        updatedAt: new Date(now.getTime() + 1000),
      },
      {
        id: r1Deleted,
        eventId,
        email: "r1-deleted@example.com",
        firstName: "R",
        lastName: "Deleted",
        attendeeNr: 30,
        createdAt: new Date(now.getTime() + 2000),
        updatedAt: new Date(now.getTime() + 2000),
      },
      {
        id: r2Placeholder,
        eventId,
        email: "legacy@no-email.invalid",
        firstName: "R",
        lastName: "Placeholder",
        attendeeNr: 40,
        createdAt: new Date(now.getTime() + 3000),
        updatedAt: new Date(now.getTime() + 3000),
      },
      {
        id: r3Promoted,
        eventId,
        email: "r3-promoted@example.com",
        firstName: "R",
        lastName: "Promoted",
        attendeeNr: 50,
        createdAt: new Date(now.getTime() + 4000),
        updatedAt: new Date(now.getTime() + 4000),
      },
    ]);

    // Bulk-delete both confirmed seats AND r1Deleted in one batch:
    // r1Deleted must NOT be emailed; r2Placeholder is skipped; r3Promoted gets promoted once.
    const bulkResult = await adminBulkDeleteEventAttendees(env, eventId, [c1, c2, r1Deleted]);
    expect(bulkResult).toEqual({
      deletedCount: 3,
      skippedInvoicedCount: 0,
      skippedMissingCount: 0,
    });
    expect(queued.map((item) => (item as SendEmailJob).to)).toEqual(["r3-promoted@example.com"]);

    // Ended events must NOT send promotion emails when an admin removes an attendee
    const endedEventId = crypto.randomUUID();
    const endedC1 = crypto.randomUUID();
    const endedR1 = crypto.randomUUID();
    await db.insert(events).values({
      id: endedEventId,
      slug: `reserve-ended-${crypto.randomUUID().slice(0, 8)}`,
      titleSv: "Old Event",
      contentSv: "",
      eventDateStart: new Date("2025-01-01T18:00:00.000Z"),
      eventDateEnd: new Date("2025-01-01T22:00:00.000Z"),
      publishedAt: new Date("2024-12-01T12:00:00.000Z"),
      signUpEnabled: true,
      signUpMaxParticipants: 1,
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(eventAttendees).values([
      {
        id: endedC1,
        eventId: endedEventId,
        email: "ended-c1@example.com",
        firstName: "Old",
        lastName: "One",
        attendeeNr: 10,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: endedR1,
        eventId: endedEventId,
        email: "ended-r1@example.com",
        firstName: "Old",
        lastName: "Reserve",
        attendeeNr: 20,
        createdAt: new Date(now.getTime() + 1000),
        updatedAt: new Date(now.getTime() + 1000),
      },
    ]);
    const queuedBeforeEnded = queued.length;
    expect(await adminDeleteEventAttendee(env, endedEventId, endedC1)).toEqual({
      ok: true,
      deletedCount: 1,
    });
    expect(queued).toHaveLength(queuedBeforeEnded);
  });

  it("notifies promoted parent-pool reserve attendee when a child-event attendee is deleted", async () => {
    const db = createDb(baseEnv.DB);
    const { env, queued } = envWithQueueCapture();
    const futureStart = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const futureEnd = new Date(futureStart.getTime() + 4 * 60 * 60 * 1000);
    const now = new Date();
    const parentId = crypto.randomUUID();
    const childId = crypto.randomUUID();
    const childSlug = `reserve-child-${crypto.randomUUID().slice(0, 8)}`;

    await db.insert(events).values([
      {
        id: parentId,
        slug: `reserve-parent-${crypto.randomUUID().slice(0, 8)}`,
        titleSv: "Årsfest",
        contentSv: "",
        eventDateStart: futureStart,
        eventDateEnd: futureEnd,
        publishedAt: new Date(Date.now() - 60_000),
        signUpEnabled: true,
        signUpMaxParticipants: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: childId,
        slug: childSlug,
        titleSv: "Årsfest (Gulisar)",
        contentSv: "",
        eventDateStart: futureStart,
        eventDateEnd: futureEnd,
        publishedAt: new Date(Date.now() - 60_000),
        parentEventId: parentId,
        signUpEnabled: true,
        signUpMaxParticipants: 1,
        createdAt: now,
        updatedAt: now,
      },
    ]);

    const childAttendee = crypto.randomUUID();
    const parentReserve = crypto.randomUUID();
    await db.insert(eventAttendees).values([
      {
        id: childAttendee,
        eventId: parentId,
        originalEventId: childId,
        email: "child-confirmed@example.com",
        firstName: "Child",
        lastName: "Confirmed",
        attendeeNr: 10,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: parentReserve,
        eventId: parentId,
        email: "parent-reserve@example.com",
        firstName: "Parent",
        lastName: "Reserve",
        attendeeNr: 20,
        createdAt: new Date(now.getTime() + 1000),
        updatedAt: new Date(now.getTime() + 1000),
      },
    ]);

    expect(await adminDeleteEventAttendee(env, childId, childAttendee)).toEqual({
      ok: true,
      deletedCount: 1,
    });
    expect(queued).toHaveLength(1);
    const job = queued[0] as SendEmailJob;
    expect(job.to).toBe("parent-reserve@example.com");
    expect(job.subject).toContain("Årsfest");
  });

  it("isolates malformed emails in a batch, deduplicates concurrent promotions, and respects child publication", async () => {
    const db = createDb(baseEnv.DB);
    const { env, queued } = envWithQueueCapture();
    const futureStart = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const futureEnd = new Date(futureStart.getTime() + 4 * 60 * 60 * 1000);
    const now = new Date();
    const parentId = crypto.randomUUID();
    const publishedChildId = crypto.randomUUID();
    const draftChildId = crypto.randomUUID();
    const parentSlug = `reserve-iso-parent-${crypto.randomUUID().slice(0, 8)}`;
    const publishedChildSlug = `reserve-iso-pub-child-${crypto.randomUUID().slice(0, 8)}`;

    await db.insert(events).values([
      {
        id: parentId,
        slug: parentSlug,
        titleSv: "Parent Event",
        contentSv: "",
        eventDateStart: futureStart,
        eventDateEnd: futureEnd,
        publishedAt: new Date(Date.now() - 60_000),
        signUpEnabled: true,
        signUpMaxParticipants: 3,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: publishedChildId,
        slug: publishedChildSlug,
        titleSv: "Published Sub-Event",
        contentSv: "",
        eventDateStart: futureStart,
        eventDateEnd: futureEnd,
        publishedAt: new Date(Date.now() - 60_000),
        parentEventId: parentId,
        signUpEnabled: true,
        signUpMaxParticipants: 5,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: draftChildId,
        slug: `reserve-iso-draft-child-${crypto.randomUUID().slice(0, 8)}`,
        titleSv: "Unpublished Sub-Event",
        contentSv: "",
        eventDateStart: futureStart,
        eventDateEnd: futureEnd,
        publishedAt: null,
        parentEventId: parentId,
        signUpEnabled: true,
        signUpMaxParticipants: 5,
        createdAt: now,
        updatedAt: now,
      },
    ]);

    const c1 = crypto.randomUUID();
    const c2 = crypto.randomUUID();
    const c3 = crypto.randomUUID();
    const rBad = crypto.randomUUID();
    const rPubChild = crypto.randomUUID();
    const rDraftChild = crypto.randomUUID();

    await db.insert(eventAttendees).values([
      {
        id: c1,
        eventId: parentId,
        email: "c1@example.com",
        firstName: "C",
        lastName: "1",
        attendeeNr: 10,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: c2,
        eventId: parentId,
        email: "c2@example.com",
        firstName: "C",
        lastName: "2",
        attendeeNr: 20,
        createdAt: new Date(now.getTime() + 1000),
        updatedAt: new Date(now.getTime() + 1000),
      },
      {
        id: c3,
        eventId: parentId,
        email: "c3@example.com",
        firstName: "C",
        lastName: "3",
        attendeeNr: 30,
        createdAt: new Date(now.getTime() + 2000),
        updatedAt: new Date(now.getTime() + 2000),
      },
      {
        id: rBad,
        eventId: parentId,
        email: "malformed@localhost",
        firstName: "Bad",
        lastName: "Mail",
        attendeeNr: 40,
        createdAt: new Date(now.getTime() + 3000),
        updatedAt: new Date(now.getTime() + 3000),
      },
      {
        id: rPubChild,
        eventId: parentId,
        originalEventId: publishedChildId,
        email: "pub-child@example.com",
        firstName: "Pub",
        lastName: "Child",
        attendeeNr: 50,
        createdAt: new Date(now.getTime() + 4000),
        updatedAt: new Date(now.getTime() + 4000),
      },
      {
        id: rDraftChild,
        eventId: parentId,
        originalEventId: draftChildId,
        email: "draft-child@example.com",
        firstName: "Draft",
        lastName: "Child",
        attendeeNr: 60,
        createdAt: new Date(now.getTime() + 5000),
        updatedAt: new Date(now.getTime() + 5000),
      },
    ]);

    const snapshotBefore = await captureReserveWaitlistSnapshot(env, parentId, now);
    expect(snapshotBefore).not.toBeNull();

    // Removing all 3 confirmed seats promotes rBad (skipped), rPubChild (published child title/link),
    // and rDraftChild (falls back to published parent title/link instead of 404 child URL).
    await adminBulkDeleteEventAttendees(env, parentId, [c1, c2, c3]);

    expect(queued).toHaveLength(2);
    const pubJob = queued[0] as SendEmailJob;
    const draftJob = queued[1] as SendEmailJob;
    expect(pubJob.to).toBe("pub-child@example.com");
    expect(pubJob.subject).toContain("Published Sub-Event");
    expect(pubJob.textBody).toContain(`/events/${publishedChildSlug}`);
    expect(draftJob.to).toBe("draft-child@example.com");
    expect(draftJob.subject).toContain("Parent Event");
    expect(draftJob.textBody).toContain(`/events/${parentSlug}`);

    // Re-running promotion notification with the same pre-delete snapshot is idempotent (0 duplicates)
    const replay = await notifyPromotedReserveAttendees(env, snapshotBefore, { now });
    expect(replay).toEqual({ promotedAttendeeIds: [], queuedCount: 0 });
    expect(queued).toHaveLength(2);

    // Unpublished and unlimited events produce null snapshots
    const draftEventId = crypto.randomUUID();
    const unlimitedEventId = crypto.randomUUID();
    await db.insert(events).values([
      {
        id: draftEventId,
        slug: `reserve-draft-${crypto.randomUUID().slice(0, 8)}`,
        titleSv: "Draft",
        contentSv: "",
        eventDateStart: futureStart,
        eventDateEnd: futureEnd,
        publishedAt: null,
        signUpEnabled: true,
        signUpMaxParticipants: 1,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: unlimitedEventId,
        slug: `reserve-unlimited-${crypto.randomUUID().slice(0, 8)}`,
        titleSv: "Unlimited",
        contentSv: "",
        eventDateStart: futureStart,
        eventDateEnd: futureEnd,
        publishedAt: new Date(Date.now() - 60_000),
        signUpEnabled: true,
        signUpMaxParticipants: 0,
        createdAt: now,
        updatedAt: now,
      },
    ]);
    expect(await captureReserveWaitlistSnapshot(env, draftEventId, now)).toBeNull();
    expect(await captureReserveWaitlistSnapshot(env, unlimitedEventId, now)).toBeNull();
  });
});
