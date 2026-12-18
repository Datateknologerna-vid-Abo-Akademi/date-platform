import { applyD1Migrations, env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { eventInvoices } from "@/features/billing/schema";
import { bookableRooms, roomBookings } from "@/features/booking/schema";
import { eventAttendees, events } from "@/features/events/schema";
import { memberProfiles } from "@/features/members/schema";
import { anonymizeGdprDataByEmail, exportGdprDataByEmail } from "@/features/members/service";
import {
  authenticateWithPasskey,
  consumeBackupCode,
  deletePasskeyForUser,
  issueWebAuthnChallenge,
  linkGithubAccount,
  listPasskeysForUser,
  memberHas2faEnabled,
  regenerateBackupCodes,
  registerPasskeyCredential,
  unlinkGithubAccount,
} from "@/platform/auth/passkey";
import { account, passkeyCredentials, session, user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { toBase64Url } from "@/platform/security/encoding";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

async function generateTestEs256KeyPair() {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const spki = new Uint8Array(
    (await crypto.subtle.exportKey("spki", pair.publicKey)) as ArrayBuffer,
  );
  return {
    privateKey: pair.privateKey,
    publicKeySpki: toBase64Url(spki),
  };
}

async function signChallenge(privateKey: CryptoKey, challenge: string): Promise<string> {
  const sig = new Uint8Array(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      privateKey,
      new TextEncoder().encode(challenge),
    ),
  );
  return toBase64Url(sig);
}

describe("Milestone 2 Workers runtime parity (Passkeys/WebAuthn, Backup Codes, GitHub OAuth, Multi-Table GDPR)", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const nowMs = Date.now();
    await testEnv.DB.batch([
      testEnv.DB.prepare(
        `INSERT OR IGNORE INTO user (id, name, username, email, email_verified, is_active, is_superuser, created_at, updated_at)
         VALUES ('m2_passkey_u1', 'Passkey Member', 'pkuser', 'pk@abo.fi', 1, 1, 0, ?, ?)`,
      ).bind(nowMs, nowMs),
      testEnv.DB.prepare(
        `INSERT OR IGNORE INTO user (id, name, username, email, email_verified, is_active, is_superuser, created_at, updated_at)
         VALUES ('m2_gdpr_u1', 'GDPR Subject', 'gdpruser', 'gdpr-subject@abo.fi', 1, 1, 0, ?, ?)`,
      ).bind(nowMs, nowMs),
      testEnv.DB.prepare(
        `INSERT OR IGNORE INTO user (id, name, username, email, email_verified, is_active, is_superuser, created_at, updated_at)
         VALUES ('m2_other_u2', 'Other Member', 'otheruser', 'other-member@abo.fi', 1, 1, 0, ?, ?)`,
      ).bind(nowMs, nowMs),
    ]);
  });

  it("WebAuthn Passkeys: registers, authenticates, blocks challenge replay & cloned counters, manages backup codes & GitHub linking", async () => {
    const userId = "m2_passkey_u1";
    const origin = "https://datateknologerna.org";
    const { privateKey, publicKeySpki } = await generateTestEs256KeyPair();

    expect(await memberHas2faEnabled(testEnv, userId)).toBe(false);

    // 1. Register passkey with real ES256 Web Crypto signature
    const regCh = await issueWebAuthnChallenge(testEnv, "register", userId);
    const regSig = await signChallenge(privateKey, regCh.challenge);
    const reg = await registerPasskeyCredential(testEnv, {
      userId,
      challengeId: regCh.challengeId,
      credentialId: "cred-yubikey-1",
      publicKeySpki,
      signature: regSig,
      origin,
      expectedOrigin: origin,
      name: "YubiKey 5",
      transports: ["usb", "nfc"],
    });
    expect(reg.ok).toBe(true);
    expect(await memberHas2faEnabled(testEnv, userId)).toBe(true);

    // Replaying the same registration challenge fails (single-use KV challenge)
    const replayReg = await registerPasskeyCredential(testEnv, {
      userId,
      challengeId: regCh.challengeId,
      credentialId: "cred-yubikey-2",
      publicKeySpki,
      signature: regSig,
      origin,
      expectedOrigin: origin,
    });
    expect(replayReg).toEqual({ ok: false, code: "invalid_or_expired_challenge" });

    // 2. Authenticate with counter=1 succeeds
    const authCh1 = await issueWebAuthnChallenge(testEnv, "authenticate", "login-sess-1");
    const authSig1 = await signChallenge(privateKey, authCh1.challenge);
    const auth1 = await authenticateWithPasskey(testEnv, {
      challengeId: authCh1.challengeId,
      subjectKey: "login-sess-1",
      credentialId: "cred-yubikey-1",
      signature: authSig1,
      newCounter: 1,
      origin,
      expectedOrigin: origin,
    });
    expect(auth1.ok).toBe(true);

    // Cloned authenticator (counter <= storedCounter=1) is rejected!
    const authCh2 = await issueWebAuthnChallenge(testEnv, "authenticate", "login-sess-2");
    const authSig2 = await signChallenge(privateKey, authCh2.challenge);
    const cloned = await authenticateWithPasskey(testEnv, {
      challengeId: authCh2.challengeId,
      subjectKey: "login-sess-2",
      credentialId: "cred-yubikey-1",
      signature: authSig2,
      newCounter: 1,
      origin,
      expectedOrigin: origin,
    });
    expect(cloned).toEqual({ ok: false, code: "cloned_authenticator_detected" });

    // 3. Single-use backup codes
    const { codes, downloadText } = await regenerateBackupCodes(testEnv, userId, 4);
    expect(codes).toHaveLength(4);
    expect(downloadText).toContain(codes[0] ?? "");
    expect(await consumeBackupCode(testEnv, userId, codes[0] ?? "")).toBe(true);
    expect(await consumeBackupCode(testEnv, userId, codes[0] ?? "")).toBe(false);

    // 4. GitHub linking prevents hijacking another user's GitHub ID and prevents unlinking last login method
    expect(await linkGithubAccount(testEnv, userId, "gh-9001")).toEqual({ ok: true });
    expect(await linkGithubAccount(testEnv, "m2_other_u2", "gh-9001")).toEqual({
      ok: false,
      code: "already_linked_elsewhere",
    });

    // User has a passkey -> unlinking GitHub is allowed
    expect(await unlinkGithubAccount(testEnv, userId)).toEqual({ ok: true });

    // Re-link GitHub, delete the passkey, and ensure unlinking GitHub is blocked when no password/passkey remains
    expect(await linkGithubAccount(testEnv, userId, "gh-9001")).toEqual({ ok: true });
    const list = await listPasskeysForUser(testEnv, userId);
    expect(list).toHaveLength(1);
    if (list[0]) {
      expect(await deletePasskeyForUser(testEnv, userId, list[0].id)).toBe(true);
    }
    expect(await unlinkGithubAccount(testEnv, userId)).toEqual({
      ok: false,
      code: "cannot_remove_last_login_method",
    });

    // Adding a password lets GitHub unlink succeed
    const db = createDb(testEnv.DB);
    await db.insert(account).values({
      id: "acc-pw-m2",
      accountId: userId,
      providerId: "credential",
      userId,
      password: "hashed-password",
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    expect(await unlinkGithubAccount(testEnv, userId)).toEqual({ ok: true });
  });

  it("GDPR export & anonymization covers profiles, events, invoices, bookings, sessions, and passkeys without affecting other members", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date();
    const uid = "m2_gdpr_u1";

    await db.insert(memberProfiles).values({
      userId: uid,
      firstName: "GDPR",
      lastName: "Subject",
      phone: "0401234567",
      address: "Domkyrkogatan 1",
      postalCode: "20500",
      city: "Åbo",
      updatedAt: now,
    });
    await db.insert(session).values({
      id: "sess-gdpr-1",
      token: "tok-gdpr-1",
      userId: uid,
      expiresAt: new Date(now.getTime() + 86_400_000),
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(passkeyCredentials).values({
      id: "pk-gdpr-1",
      userId: uid,
      credentialId: "cred-gdpr-1",
      publicKeySpki: "spki-key",
      name: "Laptop",
      counter: 2,
      createdAt: now,
    });
    await db.insert(events).values({
      id: "evt-gdpr-1",
      slug: "gdpr-sitz",
      titleSv: "GDPR Sitz",
      eventDateStart: now,
      eventDateEnd: new Date(now.getTime() + 3_600_000),
      signUpEnabled: true,
      signUpMaxParticipants: 50,
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(eventAttendees).values({
      id: "att-gdpr-1",
      eventId: "evt-gdpr-1",
      email: "gdpr-subject@abo.fi",
      firstName: "GDPR",
      lastName: "Subject",
      attendeeNr: 10,
      preferencesJson: JSON.stringify({ drink: "coffee" }),
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(eventInvoices).values({
      id: "inv-gdpr-1",
      eventId: "evt-gdpr-1",
      attendeeId: "att-gdpr-1",
      invoiceNumber: "90001",
      referenceNumber: "24000000123456",
      amountCents: 1500,
      currency: "EUR",
      invoiceDate: now,
      dueDate: new Date(now.getTime() + 14 * 86_400_000),
      createdAt: now,
    });
    await db.insert(bookableRooms).values({
      id: "room-gdpr-1",
      slug: "gdpr-room",
      nameSv: "Kansliet",
      codeGeneration: 1,
      bookingCodeHash: "",
      isActive: true,
      createdAt: now,
    });
    await db.insert(roomBookings).values({
      id: "bk-gdpr-1",
      roomId: "room-gdpr-1",
      authorId: uid,
      title: "Study",
      bookerName: "GDPR Subject",
      bookerEmail: "gdpr-subject@abo.fi",
      startsAt: now,
      endsAt: new Date(now.getTime() + 3_600_000),
      status: "confirmed",
      createdAt: now,
    });

    // Case-insensitive export captures everything cleanly
    const exported = await exportGdprDataByEmail(testEnv, "GDPR-SUBJECT@ABO.FI");
    expect(exported.users).toHaveLength(1);
    expect(exported.profiles).toHaveLength(1);
    expect(exported.eventRegistrations).toHaveLength(1);
    expect(exported.billingInvoices).toHaveLength(1);
    expect(exported.roomBookings).toHaveLength(1);
    expect(exported.passkeys).toHaveLength(1);

    // Dry-run mutates nothing
    const dry = await anonymizeGdprDataByEmail(testEnv, "gdpr-subject@abo.fi", { dryRun: true });
    expect(dry).toEqual({
      email: "gdpr-subject@abo.fi",
      dryRun: true,
      usersAffected: 1,
      eventRegistrationsAffected: 1,
      roomBookingsAffected: 1,
      passkeysRevoked: 1,
    });

    // Live anonymization scrubs PII and revokes sessions/passkeys
    const erased = await anonymizeGdprDataByEmail(testEnv, "gdpr-subject@abo.fi", {
      dryRun: false,
    });
    expect(erased.usersAffected).toBe(1);
    expect(erased.passkeysRevoked).toBe(1);

    const afterUser = await db.query.user.findFirst({ where: eq(user.id, uid) });
    expect(afterUser?.email).toBe(`deleted-${uid}@anonymized.invalid`);
    expect(afterUser?.isActive).toBe(false);

    const remainingSessions = await db.select().from(session).where(eq(session.userId, uid));
    expect(remainingSessions).toHaveLength(0);
    const remainingPasskeys = await db
      .select()
      .from(passkeyCredentials)
      .where(eq(passkeyCredentials.userId, uid));
    expect(remainingPasskeys).toHaveLength(0);

    // Other member untouched
    const other = await db.query.user.findFirst({ where: eq(user.id, "m2_other_u2") });
    expect(other?.email).toBe("other-member@abo.fi");
    expect(other?.isActive).toBe(true);
  });
});
