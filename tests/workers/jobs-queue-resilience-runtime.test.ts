import { applyD1Migrations, env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { buildAlumniCreateRow } from "@/features/alumni/mapping";
import { bookableRooms } from "@/features/booking/schema";
import { createRoomBooking, editRoomBooking, rotateRoomCode } from "@/features/booking/service";
import { eventAttendees, events } from "@/features/events/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { handleQueueBatch } from "@/platform/jobs/consumer";
import { buildOutboxInsertStmt, drainJobOutbox, prepareOutboxEntry } from "@/platform/jobs/outbox";
import { jobIdempotency, jobOutbox } from "@/platform/jobs/schema";
import type { PlatformJob, SendEmailJob } from "@/platform/jobs/types";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

const ALUMNI_SHEET_ID = "resilience-alumni-sheet";
const ALUMNI_HEADERS = [
  "id",
  "firstname",
  "lastname",
  "address",
  "zip",
  "city",
  "country",
  "employer",
  "work_title",
  "phone_number",
  "email",
  "tfif_membership",
  "alumni_newsletter_consent",
  "year_of_admission",
  "creation_date",
  "update_date",
  "paid_status",
  "reference",
];

let alumniSettingsJson = "";

async function exportPrivateKeyPem(): Promise<string> {
  const keyPair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const pkcs8 = await crypto.subtle.exportKey("pkcs8", keyPair.privateKey);
  const binary = String.fromCharCode(...new Uint8Array(pkcs8));
  const base64 = btoa(binary);
  const lines = base64.match(/.{1,64}/g)?.join("\n") ?? base64;
  return `-----BEGIN PRIVATE KEY-----\n${lines}\n-----END PRIVATE KEY-----\n`;
}

async function clearJobTables(): Promise<void> {
  await testEnv.DB.batch([
    testEnv.DB.prepare("DELETE FROM job_outbox"),
    testEnv.DB.prepare("DELETE FROM job_idempotency"),
  ]);
}

function makeQueueBatch(messages: Array<{ id: string; body: unknown; attempts?: number }>): {
  batch: MessageBatch<unknown>;
  acks: ReturnType<typeof vi.fn>[];
  retries: ReturnType<typeof vi.fn>[];
} {
  const acks: ReturnType<typeof vi.fn>[] = [];
  const retries: ReturnType<typeof vi.fn>[] = [];
  const wrapped = messages.map((msg) => {
    const ack = vi.fn();
    const retry = vi.fn();
    acks.push(ack);
    retries.push(retry);
    return {
      id: msg.id,
      attempts: msg.attempts ?? 1,
      body: msg.body,
      ack,
      retry,
    };
  });
  return {
    batch: {
      queue: "date-platform-date-jobs",
      messages: wrapped,
    } as unknown as MessageBatch<unknown>,
    acks,
    retries,
  };
}

describe("Queue + transactional outbox resilience and single-hop email delivery", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const privateKey = await exportPrivateKeyPem();
    alumniSettingsJson = JSON.stringify({
      auth: {
        client_email: "alumni-resilience@example.iam.gserviceaccount.com",
        private_key: privateKey,
      },
      sheet: ALUMNI_SHEET_ID,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("delivers event.send_management_link directly in one queue hop and retries on email provider HTTP 503 without false completion", async () => {
    await clearJobTables();
    const db = createDb(testEnv.DB);
    const now = new Date();
    const eventId = "resilience_mgmt_evt";
    const eventSlug = "resilience-mgmt-sitz";

    await db
      .insert(events)
      .values({
        id: eventId,
        slug: eventSlug,
        titleSv: "Resilience Sitz",
        contentSv: "Single-hop management link test.",
        eventDateStart: new Date(now.getTime() + 7 * 86_400_000),
        eventDateEnd: new Date(now.getTime() + 7 * 86_400_000 + 7_200_000),
        signUpEnabled: true,
        requireRegistrationTerms: false,
        signUpOpenMembers: new Date(now.getTime() - 60_000),
        signUpOpenOthers: new Date(now.getTime() - 60_000),
        signUpDeadline: new Date(now.getTime() + 86_400_000),
        signUpMaxParticipants: 50,
        avecAllowed: false,
        publishedAt: new Date(now.getTime() - 60_000),
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    await db
      .insert(eventAttendees)
      .values({
        id: "resilience_mgmt_att_1",
        eventId,
        email: "mgmt-resilience@example.org",
        firstName: "Ada",
        lastName: "Lovelace",
        anonymous: false,
        attendeeNr: 1,
        preferencesJson: "{}",
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();

    let resendCalls = 0;
    const resendPayloads: Array<{ to?: string[]; text?: string }> = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "https://api.resend.com/emails") {
        resendCalls++;
        if (resendCalls === 1) {
          return new Response("upstream unavailable", { status: 503 });
        }
        resendPayloads.push(
          JSON.parse(String(init?.body ?? "{}")) as { to?: string[]; text?: string },
        );
        return Response.json({ id: "resend-mgmt-ok" });
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    const secondaryJobs: unknown[] = [];
    const runtimeEnv = {
      ...testEnv,
      EMAIL: undefined,
      EMAIL_API_KEY: "re_test_resilience_key",
      EMAIL_FROM: "DaTe <no-reply@example.org>",
      SIGNING_SECRET: testEnv.SIGNING_SECRET ?? "test-signing-secret",
      JOBS: {
        send: async (job: unknown) => {
          secondaryJobs.push(job);
        },
      },
    } as unknown as PlatformEnv;

    const jobBody: PlatformJob = {
      type: "event.send_management_link",
      eventId: eventSlug,
      eventSlug,
      email: "mgmt-resilience@example.org",
      originUrl: "https://example.org",
      locale: "sv",
      outboxId: "outbox-mgmt-single-hop-1",
    };

    try {
      // Attempt 1: Resend returns 503 -> message retried, idempotency claim released, zero secondary queue hops.
      const attempt1 = makeQueueBatch([{ id: "mgmt-msg-1", body: jobBody, attempts: 1 }]);
      await handleQueueBatch(attempt1.batch, runtimeEnv, {} as ExecutionContext);
      expect(attempt1.retries[0]).toHaveBeenCalledOnce();
      expect(attempt1.acks[0]).not.toHaveBeenCalled();
      expect(secondaryJobs).toHaveLength(0);
      expect(resendCalls).toBe(1);

      const idempotencyAfter503 = await db
        .select()
        .from(jobIdempotency)
        .where(
          eq(jobIdempotency.key, "event.send_management_link:outbox:outbox-mgmt-single-hop-1"),
        );
      expect(idempotencyAfter503).toHaveLength(0);

      // Attempt 2: Resend succeeds -> message acked, email sent directly, zero secondary queue hops.
      const attempt2 = makeQueueBatch([{ id: "mgmt-msg-1", body: jobBody, attempts: 2 }]);
      await handleQueueBatch(attempt2.batch, runtimeEnv, {} as ExecutionContext);
      expect(attempt2.acks[0]).toHaveBeenCalledOnce();
      expect(attempt2.retries[0]).not.toHaveBeenCalled();
      expect(secondaryJobs).toHaveLength(0);
      expect(resendCalls).toBe(2);
      expect(resendPayloads).toHaveLength(1);
      expect(resendPayloads[0]?.to).toEqual(["mgmt-resilience@example.org"]);
      expect(resendPayloads[0]?.text).toContain(`/events/${eventSlug}/change/`);

      const idempotencyAfterOk = await db
        .select()
        .from(jobIdempotency)
        .where(
          eq(jobIdempotency.key, "event.send_management_link:outbox:outbox-mgmt-single-hop-1"),
        );
      expect(idempotencyAfterOk[0]?.status).toBe("completed");

      // Attempt 3: duplicate queue delivery with same outboxId -> acked without resending email.
      const attempt3 = makeQueueBatch([{ id: "mgmt-msg-dup", body: jobBody, attempts: 1 }]);
      await handleQueueBatch(attempt3.batch, runtimeEnv, {} as ExecutionContext);
      expect(attempt3.acks[0]).toHaveBeenCalledOnce();
      expect(resendCalls).toBe(2);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("delivers alumni.send_update_token directly in one queue hop with durable retry on directory 503 and email provider 503", async () => {
    await clearJobTables();
    const db = createDb(testEnv.DB);

    const memberRow = buildAlumniCreateRow({
      memberId: 1,
      email: "alumni-resilience@example.org",
      fullName: "Grace Hopper",
      graduationYear: 2023,
      payload: { firstName: "Grace", lastName: "Hopper" },
      reference: "240000010",
      createdAt: new Date("2026-12-01T10:00:00Z"),
    }).map((cell) => (cell === null ? "" : cell));

    let sheetsLookupCalls = 0;
    let resendCalls = 0;
    const resendPayloads: Array<{ to?: string[]; text?: string }> = [];
    const originalFetch = globalThis.fetch;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.hostname === "oauth2.googleapis.com") {
        return Response.json({ access_token: "resilience-token", expires_in: 3600 });
      }
      if (url.hostname === "sheets.googleapis.com") {
        sheetsLookupCalls++;
        if (sheetsLookupCalls === 1) {
          return new Response("sheets temporarily unavailable", { status: 503 });
        }
        return Response.json({ values: [ALUMNI_HEADERS, memberRow] });
      }
      if (String(input) === "https://api.resend.com/emails") {
        resendCalls++;
        if (resendCalls === 1) {
          return new Response("email provider unavailable", { status: 503 });
        }
        resendPayloads.push(
          JSON.parse(String(init?.body ?? "{}")) as { to?: string[]; text?: string },
        );
        return Response.json({ id: "resend-alumni-ok" });
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    const secondaryJobs: unknown[] = [];
    const runtimeEnv = {
      ...testEnv,
      ALUMNI_SETTINGS: alumniSettingsJson,
      EMAIL: undefined,
      EMAIL_API_KEY: "re_test_resilience_key",
      EMAIL_FROM: "DaTe <no-reply@example.org>",
      JOBS: {
        send: async (job: unknown) => {
          secondaryJobs.push(job);
        },
      },
    } as unknown as PlatformEnv;

    const jobBody: PlatformJob = {
      type: "alumni.send_update_token",
      token: "tok-alumni-resilience-1",
      email: "alumni-resilience@example.org",
      locale: "sv",
      outboxId: "outbox-alumni-single-hop-1",
    };

    try {
      // Attempt 1: transient Google Sheets 503 -> durable Queue retry, email provider never called.
      const attempt1 = makeQueueBatch([{ id: "alum-msg-1", body: jobBody, attempts: 1 }]);
      await handleQueueBatch(attempt1.batch, runtimeEnv, {} as ExecutionContext);
      expect(attempt1.retries[0]).toHaveBeenCalledOnce();
      expect(attempt1.acks[0]).not.toHaveBeenCalled();
      expect(sheetsLookupCalls).toBe(1);
      expect(resendCalls).toBe(0);
      expect(secondaryJobs).toHaveLength(0);

      // Attempt 2: directory lookup succeeds, Resend returns 503 -> retry, no false completion.
      const attempt2 = makeQueueBatch([{ id: "alum-msg-1", body: jobBody, attempts: 2 }]);
      await handleQueueBatch(attempt2.batch, runtimeEnv, {} as ExecutionContext);
      expect(attempt2.retries[0]).toHaveBeenCalledOnce();
      expect(attempt2.acks[0]).not.toHaveBeenCalled();
      expect(sheetsLookupCalls).toBe(2);
      expect(resendCalls).toBe(1);
      expect(secondaryJobs).toHaveLength(0);

      const idempotencyAfterEmail503 = await db
        .select()
        .from(jobIdempotency)
        .where(
          eq(jobIdempotency.key, "alumni.send_update_token:outbox:outbox-alumni-single-hop-1"),
        );
      expect(idempotencyAfterEmail503).toHaveLength(0);

      // Attempt 3: directory lookup and Resend both succeed -> acked, email sent directly, zero secondary jobs.
      const attempt3 = makeQueueBatch([{ id: "alum-msg-1", body: jobBody, attempts: 3 }]);
      await handleQueueBatch(attempt3.batch, runtimeEnv, {} as ExecutionContext);
      expect(attempt3.acks[0]).toHaveBeenCalledOnce();
      expect(attempt3.retries[0]).not.toHaveBeenCalled();
      expect(sheetsLookupCalls).toBe(3);
      expect(resendCalls).toBe(2);
      expect(secondaryJobs).toHaveLength(0);
      expect(resendPayloads).toHaveLength(1);
      expect(resendPayloads[0]?.to).toEqual(["alumni-resilience@example.org"]);
      expect(resendPayloads[0]?.text).toContain("/alumni/update/tok-alumni-resilience-1");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("enqueues direct email.send with .ics attachment for room bookings, skips placeholder emails, and performs zero foreground email I/O", async () => {
    await clearJobTables();
    const db = createDb(testEnv.DB);
    const now = new Date("2027-04-01T09:00:00Z");
    const roomId = "resilience_booking_room";

    await db
      .insert(bookableRooms)
      .values({
        id: roomId,
        slug: "resilience-booking-room",
        nameSv: "Klubblokalen",
        codeGeneration: 1,
        bookingCodeHash: "",
        bookableFromMinutes: 8 * 60,
        bookableUntilMinutes: 22 * 60,
        isActive: true,
        createdAt: now,
      })
      .onConflictDoNothing();

    const foregroundEmailSpy = vi.fn(async () => ({ messageId: "should-never-run-in-foreground" }));
    const queuedJobs: PlatformJob[] = [];
    const runtimeEnv = {
      ...testEnv,
      EMAIL: { send: foregroundEmailSpy },
      JOBS: {
        send: async (job: PlatformJob) => {
          queuedJobs.push(job);
        },
      },
    } as unknown as PlatformEnv;

    const rotated = await rotateRoomCode(runtimeEnv, roomId, now);
    expect(rotated?.code).toBeTruthy();

    // 1. Create booking with real email -> direct email.send job with .ics attachment, zero foreground email sends.
    const created = await createRoomBooking(runtimeEnv, {
      roomId,
      title: "Board Workshop",
      bookerName: "Ada",
      bookerEmail: "booker-direct@example.org",
      purpose: "Quarterly planning",
      startsAt: new Date("2027-04-02T12:00:00Z"),
      endsAt: new Date("2027-04-02T14:00:00Z"),
      bookingCode: rotated?.code,
      now,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    expect(foregroundEmailSpy).not.toHaveBeenCalled();
    expect(queuedJobs).toHaveLength(1);
    const createdJob = queuedJobs[0] as SendEmailJob;
    expect(createdJob.type).toBe("email.send");
    expect(createdJob.to).toBe("booker-direct@example.org");
    expect(createdJob.calendar?.bookingId).toBe(created.id);
    expect(createdJob.calendar?.content).toContain("BEGIN:VCALENDAR");
    expect(createdJob.calendar?.content).toContain("SUMMARY:Board Workshop");
    expect(createdJob.textBody).toContain(`/booking/cancel?code=${created.cancelCode}`);

    // 2. Editing the title enqueues another direct email.send with refreshed .ics attachment.
    queuedJobs.length = 0;
    const edited = await editRoomBooking(runtimeEnv, {
      cancelCode: created.cancelCode,
      title: "Board Workshop Updated",
      startsAt: new Date("2027-04-02T12:00:00Z"),
      endsAt: new Date("2027-04-02T14:00:00Z"),
      now,
    });
    expect(edited).toEqual({ ok: true, id: created.id, notified: true });
    expect(foregroundEmailSpy).not.toHaveBeenCalled();
    expect(queuedJobs).toHaveLength(1);
    const editedJob = queuedJobs[0] as SendEmailJob;
    expect(editedJob.type).toBe("email.send");
    expect(editedJob.calendar?.content).toContain("SUMMARY:Board Workshop Updated");

    // 3. Placeholder booker email skips outbox creation and queue dispatch completely.
    await clearJobTables();
    queuedJobs.length = 0;
    const placeholderBooking = await createRoomBooking(runtimeEnv, {
      roomId,
      title: "Placeholder Booking",
      bookerName: "Legacy Guest",
      bookerEmail: "missing-booker@legacy.invalid",
      startsAt: new Date("2027-04-03T12:00:00Z"),
      endsAt: new Date("2027-04-03T13:00:00Z"),
      bookingCode: rotated?.code,
      now,
    });
    expect(placeholderBooking.ok).toBe(true);
    expect(foregroundEmailSpy).not.toHaveBeenCalled();
    expect(queuedJobs).toHaveLength(0);
    const outboxAfterPlaceholder = await db.select().from(jobOutbox);
    expect(outboxAfterPlaceholder).toHaveLength(0);
  });

  it("retries failed queue messages and triggers a scrubbed operational alert when attempts >= 3", async () => {
    await clearJobTables();
    const alertBodies: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === "https://hooks.example.org/queue-alerts") {
        alertBodies.push(String(init?.body ?? ""));
        return new Response("ok", { status: 200 });
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    const kvStore = new Map<string, string>();
    const brokenDb = new Proxy(testEnv.DB, {
      get(target, prop, receiver) {
        if (prop === "prepare") {
          return () => {
            throw new Error("D1 unavailable while claiming job for secret-victim@example.org");
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    const alertEnv = {
      ...testEnv,
      DB: brokenDb,
      ALERT_WEBHOOK_URL: "https://hooks.example.org/queue-alerts",
      CACHE: {
        get: async (key: string) => kvStore.get(key) ?? null,
        put: async (key: string, value: string) => {
          kvStore.set(key, value);
        },
      },
    } as unknown as PlatformEnv;

    const waitUntilPromises: Promise<unknown>[] = [];
    const ctx = {
      waitUntil(promise: Promise<unknown>) {
        waitUntilPromises.push(promise);
      },
    } as unknown as ExecutionContext;

    const body: PlatformJob = {
      type: "email.send",
      to: "secret-victim@example.org",
      subject: "Alert test",
      textBody: "Body",
      locale: "sv",
    };

    try {
      // Attempt 2: retries without firing final alert yet.
      const attempt2 = makeQueueBatch([{ id: "alert-msg-1", body, attempts: 2 }]);
      await handleQueueBatch(attempt2.batch, alertEnv, ctx);
      await Promise.all(waitUntilPromises);
      expect(attempt2.retries[0]).toHaveBeenCalledOnce();
      expect(attempt2.acks[0]).not.toHaveBeenCalled();
      expect(alertBodies).toHaveLength(0);

      // Attempt 3: retries and fires operational alert with PII scrubbed.
      const attempt3 = makeQueueBatch([{ id: "alert-msg-1", body, attempts: 3 }]);
      await handleQueueBatch(attempt3.batch, alertEnv, ctx);
      await Promise.all(waitUntilPromises);
      expect(attempt3.retries[0]).toHaveBeenCalledOnce();
      expect(attempt3.acks[0]).not.toHaveBeenCalled();
      expect(alertBodies).toHaveLength(1);
      expect(alertBodies[0]).toContain("queue.job_failed_final");
      expect(alertBodies[0]).not.toContain("secret-victim@example.org");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("provides at-least-once delivery with consumer idempotency across concurrent outbox drains and duplicate queue deliveries sharing outboxId", async () => {
    // Architectural invariant: transactional outbox + Cloudflare Queues + job_idempotency
    // provide at-least-once delivery with consumer-side deduplication by outboxId.
    // (A crash strictly between an external provider HTTP 200 and the D1 completion write
    // can still trigger a retry; consumer idempotency covers overlapping drains and duplicate
    // queue deliveries after completion or while in flight.)
    await clearJobTables();
    const db = createDb(testEnv.DB);
    const t0 = new Date("2027-04-05T10:00:00Z");

    const entry = prepareOutboxEntry(
      {
        type: "email.send",
        to: "dedup-member@example.org",
        subject: "Concurrent drain dedup",
        textBody: "Should be sent once across concurrent drains and redeliveries.",
        locale: "sv",
      },
      { now: t0, initialDelayMs: 0 },
    );
    await buildOutboxInsertStmt(db, entry);

    const enqueuedJobs: PlatformJob[] = [];
    const drainEnv = {
      ...testEnv,
      JOBS: {
        send: async (job: PlatformJob) => {
          await new Promise((resolve) => setTimeout(resolve, 15));
          enqueuedJobs.push(job);
        },
      },
    } as unknown as PlatformEnv;

    // 1. Overlapping cron drains compete for the same overdue row; conditional lease claim lets only one dispatch it.
    const [drainA, drainB] = await Promise.all([
      drainJobOutbox(drainEnv, undefined, { now: t0 }),
      drainJobOutbox(drainEnv, undefined, { now: t0 }),
    ]);
    expect(drainA.claimed + drainB.claimed).toBe(1);
    expect(drainA.dispatched + drainB.dispatched).toBe(1);
    expect(enqueuedJobs).toHaveLength(1);
    const dispatchedJob = enqueuedJobs[0];
    expect(dispatchedJob?.outboxId).toBe(entry.id);

    // 2. Simulate at-least-once duplicate Queue deliveries carrying different message IDs but the same outboxId.
    const sentEmails: Array<{ to: string; subject: string }> = [];
    const consumerEnv = {
      ...testEnv,
      EMAIL_API_KEY: undefined,
      EMAIL_FROM: "DaTe <no-reply@example.org>",
      EMAIL: {
        send: async (mail: { to: string; subject: string }) => {
          await new Promise((resolve) => setTimeout(resolve, 25));
          sentEmails.push(mail);
          return { messageId: `cf-dedup-${sentEmails.length}` };
        },
      },
    } as unknown as PlatformEnv;

    const deliveryA = makeQueueBatch([{ id: "queue-delivery-a", body: dispatchedJob }]);
    const deliveryB = makeQueueBatch([{ id: "queue-delivery-b", body: dispatchedJob }]);

    await Promise.all([
      handleQueueBatch(deliveryA.batch, consumerEnv, {} as ExecutionContext),
      handleQueueBatch(deliveryB.batch, consumerEnv, {} as ExecutionContext),
    ]);

    // Exactly one consumer won the claim and sent the email; the overlapping delivery saw `in_progress` and deferred.
    expect(sentEmails).toHaveLength(1);
    const totalAcks =
      (deliveryA.acks[0]?.mock.calls.length ?? 0) + (deliveryB.acks[0]?.mock.calls.length ?? 0);
    const totalRetries =
      (deliveryA.retries[0]?.mock.calls.length ?? 0) +
      (deliveryB.retries[0]?.mock.calls.length ?? 0);
    expect(totalAcks).toBe(1);
    expect(totalRetries).toBe(1);

    // When the deferred duplicate retries after completion, claimQueueJob returns "completed" and acks without resending.
    const deliveryBRetry = makeQueueBatch([
      { id: "queue-delivery-b", body: dispatchedJob, attempts: 2 },
    ]);
    await handleQueueBatch(deliveryBRetry.batch, consumerEnv, {} as ExecutionContext);
    expect(deliveryBRetry.acks[0]).toHaveBeenCalledOnce();
    expect(deliveryBRetry.retries[0]).not.toHaveBeenCalled();
    expect(sentEmails).toHaveLength(1);
  });

  it("cleanly acks stale legacy event.reconcile_room payloads without throwing or retrying into DLQ", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const alertSpy = vi.fn();
    const batchResult = makeQueueBatch([
      {
        id: "legacy-reconcile-1",
        body: {
          type: "event.reconcile_room",
          storageEventId: "evt-retired-1",
          dropAttendeeNrs: [10],
        },
      },
    ]);

    await expect(
      handleQueueBatch(batchResult.batch, testEnv, {
        waitUntil: alertSpy,
      } as unknown as ExecutionContext),
    ).resolves.toBeUndefined();

    expect(batchResult.acks[0]).toHaveBeenCalledOnce();
    expect(batchResult.retries[0]).not.toHaveBeenCalled();
    expect(alertSpy).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(String(errorSpy.mock.calls[0]?.[0])).toContain("queue.invalid_payload");
  });

  it("still delivers transitional in-flight booking.confirmation payloads directly in one hop during rollout", async () => {
    const sentEmails: Array<{
      to: string;
      subject: string;
      attachments?: Array<{ filename: string; type: string; content: string }>;
    }> = [];
    const secondaryEnqueue = vi.fn();
    const deliveryEnv = {
      ...testEnv,
      EMAIL_API_KEY: undefined,
      EMAIL_FROM: "DaTe <no-reply@example.org>",
      EMAIL: {
        send: async (mail: {
          to: string;
          subject: string;
          attachments?: Array<{ filename: string; type: string; content: string }>;
        }) => {
          sentEmails.push(mail);
          return { messageId: "cf-transitional-booking-1" };
        },
      },
      JOBS: {
        send: secondaryEnqueue,
      },
    } as unknown as PlatformEnv;

    const batchResult = makeQueueBatch([
      {
        id: "transitional-booking-1",
        body: {
          type: "booking.confirmation",
          bookingId: "bk-inflight-1",
          roomName: "Klubblokalen",
          bookerEmail: "inflight@example.org",
          title: "In-Flight Booking",
          startsAtIso: "2027-01-01T10:00:00Z",
          endsAtIso: "2027-01-01T11:00:00Z",
          icsContent: "BEGIN:VCALENDAR\r\nSUMMARY:In-Flight Booking\r\nEND:VCALENDAR",
          locale: "sv",
        },
      },
    ]);

    await handleQueueBatch(batchResult.batch, deliveryEnv, {} as ExecutionContext);

    expect(batchResult.acks[0]).toHaveBeenCalledOnce();
    expect(batchResult.retries[0]).not.toHaveBeenCalled();
    expect(secondaryEnqueue).not.toHaveBeenCalled();
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0]?.to).toBe("inflight@example.org");
    expect(sentEmails[0]?.attachments?.[0]?.filename).toBe("booking-bk-inflight-1.ics");
  });
});
