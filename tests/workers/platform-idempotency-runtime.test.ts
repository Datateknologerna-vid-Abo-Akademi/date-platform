import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { PlatformEnv } from "@/platform/env";
import { handleQueueBatch, handleScheduledEvent } from "@/platform/jobs/consumer";
import { deliverOperationalAlert } from "@/platform/observability/alerts";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

function cloudflareEnv(
  send: (payload: Record<string, unknown>) => Promise<{ messageId: string }>,
): PlatformEnv {
  return {
    ...testEnv,
    EMAIL_API_KEY: undefined,
    EMAIL_FROM: "DaTe <no-reply@example.org>",
    EMAIL: { send },
  } as unknown as PlatformEnv;
}

function emailBatch(messageId: string, overrides: Record<string, unknown> = {}) {
  const ack = vi.fn();
  const retry = vi.fn();
  return {
    batch: {
      queue: "date-platform-date-jobs",
      messages: [
        {
          id: messageId,
          body: {
            type: "email.send",
            to: "member@example.org",
            subject: "Welcome",
            textBody: "Your account is ready.",
            locale: "sv",
            ...overrides,
          },
          ack,
          retry,
        },
      ],
    } as unknown as MessageBatch<unknown>,
    ack,
    retry,
  };
}

describe("D1 job idempotency and scheduled cleanup", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  });

  it("skips duplicate email deliveries, releases retryable failures, and cleans old markers", async () => {
    const send = vi.fn(async () => ({ messageId: "cf-email-1" }));
    const provider = cloudflareEnv(send);

    const first = emailBatch("sp-email-message-1");
    await handleQueueBatch(first.batch, provider, {} as ExecutionContext);
    expect(send).toHaveBeenCalledTimes(1);
    expect(first.ack).toHaveBeenCalledTimes(1);
    expect(first.retry).not.toHaveBeenCalled();

    const duplicate = emailBatch("sp-email-message-1");
    await handleQueueBatch(duplicate.batch, provider, {} as ExecutionContext);
    expect(send).toHaveBeenCalledTimes(1);
    expect(duplicate.ack).toHaveBeenCalledTimes(1);
    expect(duplicate.retry).not.toHaveBeenCalled();

    let attempt = 0;
    const flakySend = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) {
        throw Object.assign(new Error("slow down"), { code: "E_RATE_LIMIT_EXCEEDED" });
      }
      return { messageId: "cf-email-2" };
    });
    const flakyProvider = cloudflareEnv(flakySend);
    const retryable = emailBatch("sp-email-message-2");
    await handleQueueBatch(retryable.batch, flakyProvider, {} as ExecutionContext);
    expect(retryable.retry).toHaveBeenCalledTimes(1);
    expect(retryable.ack).not.toHaveBeenCalled();
    expect(flakySend).toHaveBeenCalledTimes(1);

    const retried = emailBatch("sp-email-message-2");
    await handleQueueBatch(retried.batch, flakyProvider, {} as ExecutionContext);
    expect(flakySend).toHaveBeenCalledTimes(2);
    expect(retried.ack).toHaveBeenCalledTimes(1);
    expect(retried.retry).not.toHaveBeenCalled();

    const retriedDuplicate = emailBatch("sp-email-message-2");
    await handleQueueBatch(retriedDuplicate.batch, flakyProvider, {} as ExecutionContext);
    expect(flakySend).toHaveBeenCalledTimes(2);
    expect(retriedDuplicate.ack).toHaveBeenCalledTimes(1);

    const placeholderSend = vi.fn(async () => ({ messageId: "should-not-send" }));
    const placeholderProvider = cloudflareEnv(placeholderSend);
    const placeholder = emailBatch("sp-email-placeholder", {
      to: "missing-email-9@legacy.invalid",
    });
    await handleQueueBatch(placeholder.batch, placeholderProvider, {} as ExecutionContext);
    expect(placeholderSend).not.toHaveBeenCalled();
    expect(placeholder.ack).toHaveBeenCalledTimes(1);
    const placeholderDuplicate = emailBatch("sp-email-placeholder", {
      to: "missing-email-9@legacy.invalid",
    });
    await handleQueueBatch(placeholderDuplicate.batch, placeholderProvider, {} as ExecutionContext);
    expect(placeholderSend).not.toHaveBeenCalled();
    expect(placeholderDuplicate.ack).toHaveBeenCalledTimes(1);

    const slowSend = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      return { messageId: "cf-email-3" };
    });
    const slowProvider = cloudflareEnv(slowSend);
    const concurrentA = emailBatch("sp-email-concurrent");
    const concurrentB = emailBatch("sp-email-concurrent");
    await Promise.all([
      handleQueueBatch(concurrentA.batch, slowProvider, {} as ExecutionContext),
      handleQueueBatch(concurrentB.batch, slowProvider, {} as ExecutionContext),
    ]);
    expect(slowSend).toHaveBeenCalledTimes(1);

    const nowMs = Date.now();
    const oldMs = nowMs - 8 * 24 * 60 * 60 * 1000;
    const recentMs = nowMs - 60 * 60 * 1000;
    await testEnv.DB.batch([
      testEnv.DB.prepare(
        `INSERT INTO job_idempotency (key, job_type, message_id, status, created_at, updated_at)
         VALUES ('email.send:sp-old-marker', 'email.send', 'sp-old-marker', 'completed', ?, ?)`,
      ).bind(oldMs, oldMs),
      testEnv.DB.prepare(
        `INSERT INTO job_idempotency (key, job_type, message_id, status, created_at, updated_at)
         VALUES ('email.send:sp-recent-marker', 'email.send', 'sp-recent-marker', 'completed', ?, ?)`,
      ).bind(recentMs, recentMs),
      testEnv.DB.prepare(
        `INSERT INTO app_cache (key, value, expires_at, updated_at)
         VALUES ('sp-cron-expired', 'stale', ?, ?)`,
      ).bind(nowMs - 1_000, nowMs - 61_000),
      testEnv.DB.prepare(
        `INSERT INTO app_cache (key, value, expires_at, updated_at)
         VALUES ('sp-cron-live', 'fresh', ?, ?)`,
      ).bind(nowMs + 300_000, nowMs),
    ]);

    await handleScheduledEvent(
      {
        cron: "0 3 * * *",
        scheduledTime: nowMs,
        noRetry: () => {},
      } as unknown as ScheduledController,
      testEnv,
      {} as ExecutionContext,
    );

    const oldMarker = await testEnv.DB.prepare(
      "SELECT key FROM job_idempotency WHERE key = 'email.send:sp-old-marker'",
    ).first();
    expect(oldMarker).toBeNull();
    const recentMarker = await testEnv.DB.prepare(
      "SELECT key FROM job_idempotency WHERE key = 'email.send:sp-recent-marker'",
    ).first<{ key: string }>();
    expect(recentMarker?.key).toBe("email.send:sp-recent-marker");
    const expiredCache = await testEnv.DB.prepare(
      "SELECT key FROM app_cache WHERE key = 'sp-cron-expired'",
    ).first();
    expect(expiredCache).toBeNull();
    const liveCache = await testEnv.DB.prepare(
      "SELECT key FROM app_cache WHERE key = 'sp-cron-live'",
    ).first<{ key: string }>();
    expect(liveCache?.key).toBe("sp-cron-live");
  });

  it("rejects 3xx alert webhook redirects in workerd without throwing and accepts 2xx", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
        // Construct a real workerd Request so runtime option validation (including
        // redirect mode and AbortSignal.timeout) runs against workerd itself.
        const req = new Request(input, init);
        expect(req.redirect).toBe("manual");
        expect(req.signal).toBeDefined();
        if (new URL(req.url).pathname === "/redirect") {
          return new Response(null, {
            status: 302,
            headers: { Location: "https://internal.example.org/secret" },
          });
        }
        return new Response(null, { status: 204 });
      });
    try {
      const redirected = await deliverOperationalAlert(
        {
          ASSOCIATION_ID: "date",
          ALERT_WEBHOOK_URL: "https://hooks.example.org/redirect",
        },
        { event: "worker.error", summary: "redirect test" },
      );
      expect(redirected).toBe(false);

      const delivered = await deliverOperationalAlert(
        {
          ASSOCIATION_ID: "date",
          ALERT_WEBHOOK_URL: "https://hooks.example.org/ok",
        },
        { event: "worker.error", summary: "ok test" },
      );
      expect(delivered).toBe(true);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
