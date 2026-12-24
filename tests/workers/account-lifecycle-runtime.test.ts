import { applyD1Migrations, env } from "cloudflare:test";
import { hashPassword } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  anonymizeGdprDataByEmail,
  bulkSetMembersActive,
  createAdminMember,
  exportGdprDataByEmail,
  getMemberTwoFactorSummaryAdmin,
  setMemberActiveStatus,
  updateAdminMember,
} from "@/features/members/service";
import { createAuth } from "@/platform/auth";
import { account, passkey, user, verification } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { isPlaceholderEmail } from "@/platform/email/placeholder";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

describe("Account lifecycle runtime", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  });

  it("emails a reset link and consumes its token to change the password", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date();
    const send = vi.fn(async (_message: Record<string, unknown>) => ({
      messageId: "reset_email_1",
    }));
    const authEnv = {
      ...testEnv,
      EMAIL: { send },
      EMAIL_FROM: "DaTe <no-reply@example.org>",
    } as unknown as PlatformEnv;
    const auth = createAuth(authEnv);
    const oldPassword = "old-password-123";
    const newPassword = "new-password-456";

    await db.insert(user).values({
      id: "user_reset_test",
      name: "Reset Test",
      email: "reset-test@example.org",
      emailVerified: true,
      username: "reset-test",
      displayUsername: "reset-test",
      twoFactorEnabled: false,
      isActive: true,
      isSuperuser: false,
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(account).values({
      id: "account_reset_test",
      accountId: "user_reset_test",
      providerId: "credential",
      userId: "user_reset_test",
      password: await hashPassword(oldPassword),
      createdAt: now,
      updatedAt: now,
    });

    const request = await auth.api.requestPasswordReset({
      body: {
        email: "reset-test@example.org",
        redirectTo: "http://localhost:8787/reset-password",
      },
    });
    expect(request.status).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);

    const payload = send.mock.calls[0]?.[0] as { to: string; text: string } | undefined;
    expect(payload?.to).toBe("reset-test@example.org");
    expect(payload?.text).toContain("/api/auth/reset-password/");
    expect(payload?.text).toContain("callbackURL=http%3A%2F%2Flocalhost%3A8787%2Freset-password");

    const resetRows = await db.select().from(verification);
    const resetToken = resetRows
      .map((row) => row.identifier)
      .find((identifier) => identifier.startsWith("reset-password:"));
    expect(resetToken).toBeTruthy();
    if (!resetToken) return;

    const result = await auth.api.resetPassword({
      body: {
        newPassword,
        token: resetToken.slice("reset-password:".length),
      },
    });
    expect(result.status).toBe(true);

    await expect(
      auth.api.signInEmail({
        body: { email: "reset-test@example.org", password: oldPassword },
      }),
    ).rejects.toBeTruthy();

    const signIn = await auth.api.signInEmail({
      body: { email: "reset-test@example.org", password: newPassword },
    });
    expect(signIn.user.email).toBe("reset-test@example.org");
  });

  it("includes plugin passkeys in 2FA detection and GDPR export", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date();

    await db.insert(user).values({
      id: "user_passkey_test",
      name: "Passkey Test",
      email: "passkey-test@example.org",
      emailVerified: true,
      username: "passkey-test",
      displayUsername: "passkey-test",
      twoFactorEnabled: false,
      isActive: true,
      isSuperuser: false,
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(passkey).values({
      id: "passkey_test_row",
      name: "Test key",
      publicKey: "test-public-key",
      userId: "user_passkey_test",
      credentialID: "test-credential-id",
      counter: 0,
      deviceType: "singleDevice",
      backedUp: false,
      createdAt: now,
    });

    const summary = await getMemberTwoFactorSummaryAdmin(testEnv, "user_passkey_test");
    expect(summary.passkeys).toHaveLength(1);

    const exported = await exportGdprDataByEmail(testEnv, "passkey-test@example.org");
    expect(exported.passkeys.some((row) => row.id === "passkey_test_row")).toBe(true);

    const erased = await anonymizeGdprDataByEmail(testEnv, "passkey-test@example.org", {
      dryRun: false,
    });
    expect(erased.passkeysRevoked).toBeGreaterThanOrEqual(1);
    expect(
      await db
        .select({ id: passkey.id })
        .from(passkey)
        .where(eq(passkey.userId, "user_passkey_test")),
    ).toEqual([]);
  });

  it("supports admin opt-in email-less accounts while guarding outbound emails", async () => {
    const db = createDb(testEnv.DB);
    const send = vi.fn(async (_message: Record<string, unknown>) => ({
      messageId: "should-not-send",
    }));
    const jobsSend = vi.fn(async (_payload: unknown) => undefined);
    const guardedEnv = {
      ...testEnv,
      EMAIL: { send },
      EMAIL_FROM: "DaTe <no-reply@example.org>",
      JOBS: { send: jobsSend },
    } as unknown as PlatformEnv;

    const missingWithoutOverride = await createAdminMember(guardedEnv, {
      name: "No Override",
      email: "",
      allowMissingEmail: false,
      username: "no-override-user",
      password: "secure-password-123",
      firstName: "No",
      lastName: "Override",
      membershipTypeId: null,
      isActive: true,
    });
    expect(missingWithoutOverride).toEqual({ ok: false, code: "missing_email" });

    const manualInvalidEmail = await createAdminMember(guardedEnv, {
      name: "Manual Invalid",
      email: "fake@legacy.invalid",
      allowMissingEmail: true,
      username: "manual-invalid-user",
      password: "secure-password-123",
      firstName: "Manual",
      lastName: "Invalid",
      membershipTypeId: null,
      isActive: true,
    });
    expect(manualInvalidEmail).toEqual({ ok: false, code: "invalid_email" });

    const created = await createAdminMember(guardedEnv, {
      name: "Email-less Member",
      email: "",
      allowMissingEmail: true,
      username: "noemail-member",
      password: "secure-password-123",
      firstName: "Email-less",
      lastName: "Member",
      membershipTypeId: null,
      isActive: false,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    expect(created.isPlaceholderEmail).toBe(true);
    expect(created.email).toBe(`no-email-${created.id}@no-email.invalid`);
    expect(isPlaceholderEmail(created.email)).toBe(true);

    const [createdUser] = await db.select().from(user).where(eq(user.id, created.id)).limit(1);
    expect(createdUser?.emailVerified).toBe(false);

    // Activating a placeholder-email account via all admin activation paths must
    // keep emailVerified=false and never enqueue an activation email.
    await setMemberActiveStatus(guardedEnv, created.id, true);
    expect(jobsSend).not.toHaveBeenCalled();

    const [afterActivate] = await db.select().from(user).where(eq(user.id, created.id)).limit(1);
    expect(afterActivate?.isActive).toBe(true);
    expect(afterActivate?.emailVerified).toBe(false);

    // Password reset against the placeholder address returns cleanly without calling provider.
    const auth = createAuth(guardedEnv);
    const resetRes = await auth.api.requestPasswordReset({
      body: {
        email: created.email,
        redirectTo: "http://localhost:8787/reset-password",
      },
    });
    expect(resetRes.status).toBe(true);
    expect(send).not.toHaveBeenCalled();

    // The member can still sign in using their username + password.
    const signIn = await auth.api.signInUsername({
      body: {
        username: "noemail-member",
        password: "secure-password-123",
      },
    });
    expect(signIn.user.id).toBe(created.id);

    // Editing without the override cannot leave email empty.
    const rejectedUpdate = await updateAdminMember(guardedEnv, created.id, {
      name: "Email-less Member",
      email: "",
      allowMissingEmail: false,
      username: "noemail-member",
      isActive: true,
      membershipTypeId: null,
      yearOfAdmission: 2026,
      archiveAccessEligible: false,
    });
    expect(rejectedUpdate).toEqual({ ok: false, code: "missing_email" });

    // Editing with the override preserves the existing placeholder email cleanly.
    const keptPlaceholder = await updateAdminMember(guardedEnv, created.id, {
      name: "Email-less Member Updated",
      email: "",
      allowMissingEmail: true,
      username: "noemail-member",
      isActive: false,
      membershipTypeId: null,
      yearOfAdmission: 2026,
      archiveAccessEligible: false,
    });
    expect(keptPlaceholder).toEqual({ ok: true });
    const [afterKeptPlaceholder] = await db
      .select()
      .from(user)
      .where(eq(user.id, created.id))
      .limit(1);
    expect(afterKeptPlaceholder?.email).toBe(created.email);
    expect(afterKeptPlaceholder?.emailVerified).toBe(false);

    // Bulk activating a placeholder member also skips activation emails and keeps emailVerified=false.
    await bulkSetMembersActive(guardedEnv, [created.id], true);
    expect(jobsSend).not.toHaveBeenCalled();
    const [afterBulkActivate] = await db
      .select()
      .from(user)
      .where(eq(user.id, created.id))
      .limit(1);
    expect(afterBulkActivate?.isActive).toBe(true);
    expect(afterBulkActivate?.emailVerified).toBe(false);

    // Upgrading to a real email works without the override and marks emailVerified=true when active.
    const upgraded = await updateAdminMember(guardedEnv, created.id, {
      name: "Member With Real Email",
      email: "real-member@example.org",
      allowMissingEmail: false,
      username: "noemail-member",
      isActive: true,
      membershipTypeId: null,
      yearOfAdmission: 2026,
      archiveAccessEligible: false,
    });
    expect(upgraded).toEqual({ ok: true });
    const [afterUpgrade] = await db.select().from(user).where(eq(user.id, created.id)).limit(1);
    expect(afterUpgrade?.email).toBe("real-member@example.org");
    expect(afterUpgrade?.emailVerified).toBe(true);
  });

  it("signs in migrated mixed-case and legacy Unicode/space usernames", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date();
    const auth = createAuth(testEnv);
    const password = "mixed-case-password-123";
    const passwordHash = await hashPassword(password);

    for (const sample of [
      {
        id: "user_mixed_case_test",
        email: "mixed-case@example.org",
        username: "MixedCaseUser",
      },
      {
        id: "user_unicode_space_test",
        email: "unicode-space@example.org",
        username: "Åke Test",
      },
    ]) {
      await db.insert(user).values({
        id: sample.id,
        name: sample.username,
        email: sample.email,
        emailVerified: true,
        username: sample.username,
        displayUsername: sample.username,
        twoFactorEnabled: false,
        isActive: true,
        isSuperuser: false,
        createdAt: now,
        updatedAt: now,
      });
      await db.insert(account).values({
        id: `acct_${sample.id}`,
        accountId: sample.id,
        providerId: "credential",
        userId: sample.id,
        password: passwordHash,
        createdAt: now,
        updatedAt: now,
      });

      const signIn = await auth.api.signInUsername({
        body: { username: sample.username, password },
      });
      expect(signIn.user.id).toBe(sample.id);
    }
  });
});
