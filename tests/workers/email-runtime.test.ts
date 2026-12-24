import { applyD1Migrations, env } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { bookableRooms } from "@/features/booking/schema";
import { createRoomBooking, rotateRoomCode } from "@/features/booking/service";
import { createDb } from "@/platform/database";
import { sendEmail } from "@/platform/email";
import type { PlatformEnv } from "@/platform/env";
import { handleQueueBatch } from "@/platform/jobs/consumer";
import type { SendEmailJob } from "@/platform/jobs/types";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const baseEnv = env as unknown as TestEnv;

const message = {
  to: "member@example.org",
  subject: "Welcome",
  textBody: "Your account is ready.",
};

let restoreFetch: (() => void) | undefined;

function cloudflareEnv(
  send: (payload: Record<string, unknown>) => Promise<{ messageId: string }>,
): PlatformEnv {
  return {
    ...baseEnv,
    EMAIL_API_KEY: undefined,
    EMAIL_FROM: "DaTe <no-reply@example.org>",
    EMAIL: { send },
  } as unknown as PlatformEnv;
}

function resendEnv(): PlatformEnv {
  return {
    ...baseEnv,
    EMAIL: undefined,
    EMAIL_API_KEY: "re_test_key",
    EMAIL_FROM: "DaTe <no-reply@example.org>",
  } as unknown as PlatformEnv;
}

function stubFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const original = globalThis.fetch;
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    return handler(String(input), init);
  });
  globalThis.fetch = mock as unknown as typeof fetch;
  restoreFetch = () => {
    globalThis.fetch = original;
  };
  return mock;
}

afterEach(() => {
  restoreFetch?.();
  restoreFetch = undefined;
  vi.restoreAllMocks();
});

describe("Transactional email delivery", () => {
  beforeAll(async () => {
    await applyD1Migrations(baseEnv.DB, baseEnv.TEST_MIGRATIONS);
  });

  it("preserves the UTF-8 booking calendar through direct email.send outbox and both providers", async () => {
    const db = createDb(baseEnv.DB);
    const now = new Date("2027-01-02T10:00:00Z");
    const roomId = "email_runtime_room_abo";
    await db
      .insert(bookableRooms)
      .values({
        id: roomId,
        slug: "email-runtime-abo",
        nameSv: "Åbo",
        codeGeneration: 1,
        bookingCodeHash: "",
        bookableFromMinutes: 8 * 60,
        bookableUntilMinutes: 22 * 60,
        isActive: true,
        createdAt: now,
      })
      .onConflictDoNothing();

    const send = vi.fn(async () => ({ messageId: "ok" }));
    const jobs: unknown[] = [];
    const provider = {
      ...cloudflareEnv(send),
      JOBS: {
        send: async (job: unknown) => {
          jobs.push(job);
        },
      },
    } as unknown as PlatformEnv;

    const rotated = await rotateRoomCode(provider, roomId, now);
    expect(rotated?.code).toBeTruthy();
    const created = await createRoomBooking(provider, {
      roomId,
      title: "Kväll",
      bookerName: "Gäst",
      bookerEmail: message.to,
      startsAt: new Date("2027-01-02T16:00:00Z"),
      endsAt: new Date("2027-01-02T17:00:00Z"),
      bookingCode: rotated?.code,
      now,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.cancelCode).toBeTruthy();

    expect(jobs).toHaveLength(1);
    const emailJob = jobs[0] as SendEmailJob;
    expect(emailJob.type).toBe("email.send");
    expect(emailJob.calendar?.bookingId).toBe(created.id);
    const content = emailJob.calendar?.content ?? "";
    expect(content).toContain("BEGIN:VCALENDAR");
    expect(content).toContain("SUMMARY:Kväll");

    const run = async (body: unknown, runtimeEnv: PlatformEnv) => {
      const ack = vi.fn();
      await handleQueueBatch(
        {
          queue: "test",
          messages: [{ id: `email-runtime-${crypto.randomUUID()}`, body, ack, retry: vi.fn() }],
        } as unknown as MessageBatch<unknown>,
        runtimeEnv,
        {} as ExecutionContext,
      );
      expect(ack).toHaveBeenCalledOnce();
    };

    await run(emailJob, provider);
    const filename = `booking-${created.id}.ics`;
    const type = "text/calendar; method=PUBLISH; charset=utf-8";
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        text: expect.stringContaining(`/booking/cancel?code=${created.cancelCode}`),
        attachments: [{ filename, type, content, disposition: "attachment" }],
      }),
    );

    const mock = stubFetch(() => Response.json({ id: "ok" }));
    const resendJob = { ...emailJob, outboxId: undefined };
    await run(resendJob, resendEnv());
    const payload = JSON.parse(String(mock.mock.calls[0]?.[1]?.body));
    expect(payload.attachments).toEqual([
      {
        filename,
        content_type: type,
        content: btoa(String.fromCharCode(...new TextEncoder().encode(content))),
      },
    ]);
  });

  it("reports an unconfigured provider instead of pretending to send", async () => {
    const result = await sendEmail(
      { ...baseEnv, EMAIL: undefined, EMAIL_API_KEY: undefined } as unknown as PlatformEnv,
      message,
    );
    expect(result).toEqual({ ok: false, reason: "not_configured" });
  });

  it("prefers the Cloudflare Email Sending binding", async () => {
    const send = vi.fn(async () => ({ messageId: "cf_email_123" }));

    const result = await sendEmail(cloudflareEnv(send), {
      ...message,
      htmlBody: "<p>Your account is ready.</p>",
    });

    expect(result).toEqual({
      ok: true,
      providerMessageId: "cf_email_123",
      provider: "cloudflare",
    });
    expect(send).toHaveBeenCalledWith({
      to: "member@example.org",
      from: { email: "no-reply@example.org", name: "DaTe" },
      subject: "Welcome",
      text: "Your account is ready.",
      html: "<p>Your account is ready.</p>",
    });
  });

  it("classifies a retryable Cloudflare failure", async () => {
    const send = vi.fn(async () => {
      throw Object.assign(new Error("slow down"), { code: "E_RATE_LIMIT_EXCEEDED" });
    });

    expect(await sendEmail(cloudflareEnv(send), message)).toEqual({
      ok: false,
      reason: "retryable",
      provider: "cloudflare",
    });
  });

  it("classifies a permanent Cloudflare failure", async () => {
    const send = vi.fn(async () => {
      throw Object.assign(new Error("sender not verified"), { code: "E_SENDER_NOT_VERIFIED" });
    });

    expect(await sendEmail(cloudflareEnv(send), message)).toEqual({
      ok: false,
      reason: "rejected",
      provider: "cloudflare",
    });
  });

  it("falls back to Resend when the binding is absent", async () => {
    const mock = stubFetch(() => Response.json({ id: "email_123" }));

    const result = await sendEmail(resendEnv(), {
      ...message,
      htmlBody: "<p>Your account is ready.</p>",
    });

    expect(result).toEqual({
      ok: true,
      providerMessageId: "email_123",
      provider: "resend",
    });
    expect(mock).toHaveBeenCalledTimes(1);
    const [url, init] = mock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.method).toBe("POST");
    const headers = new Headers(init.headers);
    expect(headers.get("authorization")).toBe("Bearer re_test_key");
    expect(headers.get("content-type")).toBe("application/json");
    expect(JSON.parse(String(init.body))).toEqual({
      from: "DaTe <no-reply@example.org>",
      to: ["member@example.org"],
      subject: "Welcome",
      text: "Your account is ready.",
      html: "<p>Your account is ready.</p>",
    });
  });

  it("classifies a Resend rejection as permanent", async () => {
    stubFetch(() => new Response("invalid recipient", { status: 422 }));
    expect(await sendEmail(resendEnv(), message)).toEqual({
      ok: false,
      reason: "rejected",
      provider: "resend",
      status: 422,
    });
  });

  it("classifies a Resend outage as retryable", async () => {
    stubFetch(() => new Response("unavailable", { status: 503 }));
    expect(await sendEmail(resendEnv(), message)).toEqual({
      ok: false,
      reason: "retryable",
      provider: "resend",
      status: 503,
    });
  });

  it("acknowledges a sent queue message exactly once", async () => {
    const send = vi.fn(async () => ({ messageId: "cf_email_456" }));
    const ack = vi.fn();
    const retry = vi.fn();
    const batch = {
      queue: "date-platform-date-jobs",
      messages: [
        {
          id: "queue-message-1",
          body: {
            type: "email.send",
            to: "member@example.org",
            subject: "Welcome",
            textBody: "Your account is ready.",
            locale: "sv",
          },
          ack,
          retry,
        },
      ],
    } as unknown as MessageBatch<unknown>;

    await handleQueueBatch(batch, cloudflareEnv(send), {} as ExecutionContext);

    expect(ack).toHaveBeenCalledTimes(1);
    expect(retry).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("retries a queue message after a provider outage", async () => {
    const send = vi.fn(async () => {
      throw Object.assign(new Error("slow down"), { code: "E_RATE_LIMIT_EXCEEDED" });
    });
    const ack = vi.fn();
    const retry = vi.fn();
    const batch = {
      queue: "date-platform-date-jobs",
      messages: [
        {
          id: "queue-message-2",
          body: {
            type: "email.send",
            to: "member@example.org",
            subject: "Welcome",
            textBody: "Your account is ready.",
            locale: "sv",
          },
          ack,
          retry,
        },
      ],
    } as unknown as MessageBatch<unknown>;

    await handleQueueBatch(batch, cloudflareEnv(send), {} as ExecutionContext);

    expect(retry).toHaveBeenCalledTimes(1);
    expect(ack).not.toHaveBeenCalled();
  });

  it("blocks outbound email to RFC 2606 .invalid placeholder addresses without calling providers", async () => {
    const send = vi.fn(async () => ({ messageId: "should-not-send" }));
    const fetchMock = stubFetch(() => Response.json({ id: "should-not-send" }));

    for (const placeholder of [
      "missing-email-42@legacy.invalid",
      "no-email-123@no-email.invalid",
      "deleted-99@anonymized.invalid",
    ]) {
      expect(await sendEmail(cloudflareEnv(send), { ...message, to: placeholder })).toEqual({
        ok: false,
        reason: "placeholder_email",
      });
      expect(await sendEmail(resendEnv(), { ...message, to: placeholder })).toEqual({
        ok: false,
        reason: "placeholder_email",
      });
    }

    expect(send).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("acknowledges and skips queued emails addressed to placeholder domains", async () => {
    const send = vi.fn(async () => ({ messageId: "should-not-send" }));
    const ack = vi.fn();
    const retry = vi.fn();
    const batch = {
      queue: "date-platform-date-jobs",
      messages: [
        {
          id: "queue-message-placeholder",
          body: {
            type: "email.send",
            to: "missing-email-7@legacy.invalid",
            subject: "Activated",
            textBody: "Your account is active.",
            locale: "sv",
          },
          ack,
          retry,
        },
      ],
    } as unknown as MessageBatch<unknown>;

    await handleQueueBatch(batch, cloudflareEnv(send), {} as ExecutionContext);

    expect(ack).toHaveBeenCalledTimes(1);
    expect(retry).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
});
