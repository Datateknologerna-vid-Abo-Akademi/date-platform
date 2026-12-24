import { applyD1Migrations, env } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { eventInvoices } from "@/features/billing/schema";
import { bookableRooms, roomBookings } from "@/features/booking/schema";
import { eventAttendees, events } from "@/features/events/schema";
import { memberProfiles } from "@/features/members/schema";
import { anonymizeGdprDataByEmail, exportGdprDataByEmail } from "@/features/members/service";
import { unlinkGithubAccount } from "@/platform/auth/passkey";
import { account, passkey, session, user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

describe("Milestone 2 Workers runtime parity (GitHub unlink guard, Multi-Table GDPR)", () => {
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

  it("GitHub unlink refuses removing the last login method until a passkey or password exists", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date();
    const userId = "m2_passkey_u1";

    await db.insert(account).values({
      id: "acc-gh-m2",
      accountId: "gh-9001",
      providerId: "github",
      userId,
      createdAt: now,
      updatedAt: now,
    });

    // Only GitHub linked -> unlinking is blocked
    expect(await unlinkGithubAccount(testEnv, userId)).toEqual({
      ok: false,
      code: "cannot_remove_last_login_method",
    });

    // Adding a Better Auth passkey lets GitHub unlink succeed
    await db.insert(passkey).values({
      id: "pk-m2-1",
      name: "YubiKey 5",
      publicKey: "pub-key-m2",
      userId,
      credentialID: "cred-yubikey-m2",
      counter: 0,
      createdAt: now,
    });
    expect(await unlinkGithubAccount(testEnv, userId)).toEqual({ ok: true });

    // Re-link GitHub, remove passkey, add password -> unlinking succeeds
    await db.insert(account).values({
      id: "acc-gh-m2-2",
      accountId: "gh-9001",
      providerId: "github",
      userId,
      createdAt: now,
      updatedAt: now,
    });
    await db.delete(passkey).where(eq(passkey.id, "pk-m2-1"));
    expect(await unlinkGithubAccount(testEnv, userId)).toEqual({
      ok: false,
      code: "cannot_remove_last_login_method",
    });

    await db.insert(account).values({
      id: "acc-pw-m2",
      accountId: userId,
      providerId: "credential",
      userId,
      password: "hashed-password",
      createdAt: now,
      updatedAt: now,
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
    await db.insert(passkey).values({
      id: "pk-gdpr-1",
      userId: uid,
      credentialID: "cred-gdpr-1",
      publicKey: "pub-key-gdpr",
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
    const remainingPasskeys = await db.select().from(passkey).where(eq(passkey.userId, uid));
    expect(remainingPasskeys).toHaveLength(0);

    // Other member untouched
    const other = await db.query.user.findFirst({ where: eq(user.id, "m2_other_u2") });
    expect(other?.email).toBe("other-member@abo.fi");
    expect(other?.isActive).toBe(true);
  });
});
