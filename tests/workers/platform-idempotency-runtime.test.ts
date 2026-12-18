import { applyD1Migrations, env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  consumeWebAuthnChallenge,
  issueWebAuthnChallenge,
  linkGithubAccount,
} from "@/platform/auth/passkey";
import { account, user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { handleQueueBatch, handleScheduledEvent } from "@/platform/jobs/consumer";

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

describe("D1 job idempotency, WebAuthn challenges, and auth unique races", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const db = createDb(testEnv.DB);
    const now = new Date();
    await db.insert(user).values([
      {
        id: "sp_gh_u1",
        name: "GitHub User One",
        email: "sp-gh-1@example.invalid",
        username: "sp-gh-1",
        emailVerified: true,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "sp_gh_u2",
        name: "GitHub User Two",
        email: "sp-gh-2@example.invalid",
        username: "sp-gh-2",
        emailVerified: true,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      },
    ]);
  });

  it("issues WebAuthn challenges in D1 with a 5 minute TTL and consumes them atomically once", async () => {
    const issued = await issueWebAuthnChallenge(testEnv, "register", "sp-webauthn-user");
    const row = await testEnv.DB.prepare(
      "SELECT expires_at, created_at FROM webauthn_challenges WHERE id = ?",
    )
      .bind(issued.challengeId)
      .first<{ expires_at: number; created_at: number }>();
    expect(Number(row?.expires_at) - Number(row?.created_at)).toBe(300_000);

    const concurrent = await Promise.all([
      consumeWebAuthnChallenge(testEnv, "register", issued.challengeId, "sp-webauthn-user"),
      consumeWebAuthnChallenge(testEnv, "register", issued.challengeId, "sp-webauthn-user"),
    ]);
    expect(concurrent.filter(Boolean)).toHaveLength(1);
    expect(concurrent).toContain(issued.challenge);

    const wrongSubject = await issueWebAuthnChallenge(testEnv, "authenticate", "sp-subject-a");
    expect(
      await consumeWebAuthnChallenge(
        testEnv,
        "authenticate",
        wrongSubject.challengeId,
        "sp-subject-b",
      ),
    ).toBeNull();
    expect(
      await consumeWebAuthnChallenge(
        testEnv,
        "authenticate",
        wrongSubject.challengeId,
        "sp-subject-a",
      ),
    ).toBe(wrongSubject.challenge);

    const expiredId = "sp-expired-challenge";
    const nowMs = Date.now();
    await testEnv.DB.prepare(
      `INSERT INTO webauthn_challenges (id, purpose, subject_key, challenge, expires_at, created_at)
       VALUES (?, 'register', 'sp-expired-user', 'expired-challenge', ?, ?)`,
    )
      .bind(expiredId, nowMs - 1_000, nowMs - 301_000)
      .run();
    expect(
      await consumeWebAuthnChallenge(testEnv, "register", expiredId, "sp-expired-user"),
    ).toBeNull();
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
        `INSERT INTO webauthn_challenges (id, purpose, subject_key, challenge, expires_at, created_at)
         VALUES ('sp-cron-expired', 'register', 'sp-cron-user', 'expired', ?, ?)`,
      ).bind(nowMs - 1_000, nowMs - 301_000),
      testEnv.DB.prepare(
        `INSERT INTO webauthn_challenges (id, purpose, subject_key, challenge, expires_at, created_at)
         VALUES ('sp-cron-live', 'register', 'sp-cron-user', 'live', ?, ?)`,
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
    const expiredChallenge = await testEnv.DB.prepare(
      "SELECT id FROM webauthn_challenges WHERE id = 'sp-cron-expired'",
    ).first();
    expect(expiredChallenge).toBeNull();
    const liveChallenge = await testEnv.DB.prepare(
      "SELECT id FROM webauthn_challenges WHERE id = 'sp-cron-live'",
    ).first<{ id: string }>();
    expect(liveChallenge?.id).toBe("sp-cron-live");
  });

  it("turns a concurrent GitHub account link race into already_linked_elsewhere", async () => {
    const results = await Promise.all([
      linkGithubAccount(testEnv, "sp_gh_u1", "sp-shared-github-id"),
      linkGithubAccount(testEnv, "sp_gh_u2", "sp-shared-github-id"),
    ]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(
      results.filter((result) => !result.ok && result.code === "already_linked_elsewhere"),
    ).toHaveLength(1);
    const db = createDb(testEnv.DB);
    const rows = await db
      .select({ id: account.id, userId: account.userId })
      .from(account)
      .where(eq(account.accountId, "sp-shared-github-id"));
    expect(rows).toHaveLength(1);
  });
});
