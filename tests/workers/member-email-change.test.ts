import { applyD1Migrations, env } from "cloudflare:test";
import { hashPassword } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  confirmOwnEmailChange,
  EMAIL_CHANGE_TTL_MS,
  emailChangeIdentifier,
  parseEmailChangeTokenUserId,
  requestOwnEmailChange,
} from "@/features/members/email-change";
import { account, user, verification } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const baseEnv = env as unknown as TestEnv;

interface SentEmail {
  to: string;
  subject: string;
  text: string;
}

function makeEnvWithEmailSpy(options?: { failOldTo?: string }) {
  const sent: SentEmail[] = [];
  const send = vi.fn(async (payload: { to: string; subject: string; text: string }) => {
    if (options?.failOldTo && payload.to === options.failOldTo) {
      throw new Error("550 mailbox unavailable");
    }
    sent.push({ to: payload.to, subject: payload.subject, text: payload.text });
    return { messageId: `msg-${sent.length}` };
  });
  const testEnv = {
    ...baseEnv,
    PUBLIC_SITE_URL: "https://staging.example.org",
    EMAIL_API_KEY: undefined,
    EMAIL_FROM: "DaTe <no-reply@example.org>",
    EMAIL: { send },
  } as unknown as PlatformEnv;
  return { testEnv, sent, send };
}

function extractTokenFromEmailText(text: string): string {
  const match = text.match(/\/members\/verify-email\?token=([^\s]+)/);
  expect(match?.[1]).toBeTruthy();
  return decodeURIComponent(match?.[1] ?? "");
}

async function seedMember(params: {
  id: string;
  email: string;
  password?: string | null;
  emailVerified?: boolean;
}) {
  const db = createDb(baseEnv.DB);
  const now = new Date();
  await db.insert(user).values({
    id: params.id,
    name: "Test Member",
    email: params.email,
    emailVerified: params.emailVerified ?? false,
    username: `user_${params.id.slice(-12)}`,
    isActive: true,
    isSuperuser: false,
    createdAt: now,
    updatedAt: now,
  });
  if (params.password) {
    const hash = await hashPassword(params.password);
    await db.insert(account).values({
      id: `acc-${params.id}`,
      accountId: params.id,
      providerId: "credential",
      userId: params.id,
      password: hash,
      createdAt: now,
      updatedAt: now,
    });
  }
}

describe("Password-gated verified email change", () => {
  beforeAll(async () => {
    await applyD1Migrations(baseEnv.DB, baseEnv.TEST_MIGRATIONS);
  });

  it("rejects wrong current password without storing a token or sending mail", async () => {
    const userId = `ec-wrongpw-${crypto.randomUUID()}`;
    await seedMember({ id: userId, email: `${userId}@abo.fi`, password: "CorrectPassword123!" });
    const { testEnv, sent } = makeEnvWithEmailSpy();

    const result = await requestOwnEmailChange(testEnv, {
      userId,
      newEmail: `${userId}-personal@example.org`,
      currentPassword: "WrongPassword123!",
      locale: "sv",
    });

    expect(result).toEqual({ ok: false, code: "invalid_current_password" });
    expect(sent).toHaveLength(0);

    const db = createDb(baseEnv.DB);
    const pending = await db
      .select()
      .from(verification)
      .where(eq(verification.identifier, emailChangeIdentifier(userId)));
    expect(pending).toHaveLength(0);
  });

  it("rejects same email and placeholder .invalid domains", async () => {
    const userId = `ec-invalid-${crypto.randomUUID()}`;
    const currentEmail = `${userId}@abo.fi`;
    await seedMember({ id: userId, email: currentEmail, password: "CorrectPassword123!" });
    const { testEnv } = makeEnvWithEmailSpy();

    expect(
      await requestOwnEmailChange(testEnv, {
        userId,
        newEmail: currentEmail.toUpperCase(),
        currentPassword: "CorrectPassword123!",
      }),
    ).toEqual({ ok: false, code: "same_email" });

    expect(
      await requestOwnEmailChange(testEnv, {
        userId,
        newEmail: "ghost@no-email.date-platform.invalid",
        currentPassword: "CorrectPassword123!",
      }),
    ).toEqual({ ok: false, code: "invalid_email" });
  });

  it("completes full request -> confirm flow even when the old school inbox bounces", async () => {
    const userId = `ec-full-${crypto.randomUUID()}`;
    const oldEmail = `${userId}@abo.fi`;
    const newEmail = `${userId}-personal@example.org`;
    await seedMember({ id: userId, email: oldEmail, password: "CorrectPassword123!" });

    const { testEnv, sent } = makeEnvWithEmailSpy({ failOldTo: oldEmail });
    const nowMs = Date.now();

    const reqResult = await requestOwnEmailChange(testEnv, {
      userId,
      newEmail: `  ${newEmail.toUpperCase()}  `,
      currentPassword: "CorrectPassword123!",
      locale: "en",
      nowMs,
    });

    expect(reqResult).toEqual({ ok: true, pendingEmail: newEmail });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe(newEmail);

    const token = extractTokenFromEmailText(sent[0]?.text ?? "");
    expect(parseEmailChangeTokenUserId(token)).toBe(userId);

    // Wrong logged-in user cannot consume the token
    const wrongAccount = await confirmOwnEmailChange(testEnv, {
      token,
      signedInUserId: "someone-else",
      nowMs: nowMs + 1000,
    });
    expect(wrongAccount).toEqual({ ok: false, code: "wrong_account" });

    // Confirming (even from another browser without session) updates email + marks verified
    const confirmResult = await confirmOwnEmailChange(testEnv, {
      token,
      signedInUserId: null,
      nowMs: nowMs + 2000,
    });
    expect(confirmResult).toEqual({ ok: true, email: newEmail });

    const db = createDb(baseEnv.DB);
    const [updated] = await db.select().from(user).where(eq(user.id, userId));
    expect(updated?.email).toBe(newEmail);
    expect(updated?.emailVerified).toBe(true);

    // Token replay is rejected
    const replay = await confirmOwnEmailChange(testEnv, {
      token,
      signedInUserId: userId,
      nowMs: nowMs + 3000,
    });
    expect(replay).toEqual({ ok: false, code: "invalid_or_expired" });
  });

  it("sends both verification mail to new inbox and security notice to working old inbox", async () => {
    const userId = `ec-notice-${crypto.randomUUID()}`;
    const oldEmail = `${userId}@abo.fi`;
    const newEmail = `${userId}-next@example.org`;
    await seedMember({ id: userId, email: oldEmail, password: "CorrectPassword123!" });

    const { testEnv, sent } = makeEnvWithEmailSpy();
    const result = await requestOwnEmailChange(testEnv, {
      userId,
      newEmail,
      currentPassword: "CorrectPassword123!",
      locale: "sv",
    });

    expect(result).toEqual({ ok: true, pendingEmail: newEmail });
    expect(sent.map((entry) => entry.to)).toEqual([newEmail, oldEmail]);
  });

  it("does not leak whether another account already uses the target email", async () => {
    const userA = `ec-enum-a-${crypto.randomUUID()}`;
    const userB = `ec-enum-b-${crypto.randomUUID()}`;
    const takenEmail = `${userB}@example.org`;
    await seedMember({ id: userA, email: `${userA}@abo.fi`, password: "CorrectPassword123!" });
    await seedMember({ id: userB, email: takenEmail, password: "OtherPassword123!" });

    const { testEnv, sent } = makeEnvWithEmailSpy();
    const result = await requestOwnEmailChange(testEnv, {
      userId: userA,
      newEmail: takenEmail,
      currentPassword: "CorrectPassword123!",
    });

    expect(result).toEqual({ ok: true, pendingEmail: takenEmail });
    // Never email the existing owner of takenEmail, while still sending the
    // caller's own security notice so the inbox cannot distinguish conflict vs free.
    expect(sent.filter((m) => m.to === takenEmail)).toHaveLength(0);
    expect(sent.filter((m) => m.to === `${userA}@abo.fi`)).toHaveLength(1);
  });

  it("rejects expired tokens and allows passwordless accounts with an active session", async () => {
    const userId = `ec-pwless-${crypto.randomUUID()}`;
    const newEmail = `${userId}-new@example.org`;
    await seedMember({ id: userId, email: `${userId}@abo.fi`, password: null });

    const { testEnv, sent } = makeEnvWithEmailSpy();
    const nowMs = Date.now();
    const reqResult = await requestOwnEmailChange(testEnv, {
      userId,
      newEmail,
      nowMs,
    });
    expect(reqResult).toEqual({ ok: true, pendingEmail: newEmail });

    const token = extractTokenFromEmailText(sent[0]?.text ?? "");
    const expired = await confirmOwnEmailChange(testEnv, {
      token,
      signedInUserId: userId,
      nowMs: nowMs + EMAIL_CHANGE_TTL_MS + 1000,
    });
    expect(expired).toEqual({ ok: false, code: "invalid_or_expired" });
  });

  it("rate limits excessive email-change requests", async () => {
    const userId = `ec-rate-${crypto.randomUUID()}`;
    await seedMember({ id: userId, email: `${userId}@abo.fi`, password: "CorrectPassword123!" });
    const { testEnv } = makeEnvWithEmailSpy();
    const nowMs = Date.now();

    for (let i = 0; i < 5; i += 1) {
      const res = await requestOwnEmailChange(testEnv, {
        userId,
        newEmail: `${userId}-${i}@example.org`,
        currentPassword: "WrongPassword!",
        nowMs: nowMs + i * 100,
      });
      expect(res).toEqual({ ok: false, code: "invalid_current_password" });
    }

    const sixth = await requestOwnEmailChange(testEnv, {
      userId,
      newEmail: `${userId}-6@example.org`,
      currentPassword: "CorrectPassword123!",
      nowMs: nowMs + 1000,
    });
    expect(sixth).toEqual({ ok: false, code: "rate_limited" });
  });
});
