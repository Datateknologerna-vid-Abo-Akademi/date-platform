import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { getBookableRoomById } from "@/features/booking/service";
import { getMemberTwoFactorSummaryAdmin } from "@/features/members/service";
import { createAuth } from "@/platform/auth";
import { hashDjangoPbkdf2Sha256 } from "@/platform/auth/django-password";
import type { PlatformEnv } from "@/platform/env";
import { hexToBytes } from "../../scripts/migrate-from-django/auth-factors";
import {
  mapDjangoDumpToD1Sql,
  mapDjangoDumpToD1SqlAsync,
} from "../../scripts/migrate-from-django/mappers";
import type { DjangoDumpObject } from "../../scripts/migrate-from-django/types";
import dump from "../fixtures/django/anonymized-dump.json";
import postgresSeededDump from "../fixtures/django/postgres-seeded-dump.json";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

describe("Anonymized Django dump import", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  });

  it("maps and applies the representative anonymized fixture without FK failures", async () => {
    const report = mapDjangoDumpToD1Sql(dump as DjangoDumpObject[], "date", 1_760_000_000_000);
    expect(report.counts.users).toBe(3);
    expect(report.counts.events).toBe(2);
    expect(report.counts.newsPosts).toBe(4);
    expect(report.counts.publications).toBe(1);
    expect(report.counts.publicationCollections).toBe(1);
    expect(report.counts.navigationItems).toBeGreaterThan(0);

    await testEnv.DB.batch(report.statements.map((entry) => testEnv.DB.prepare(entry.sql)));

    const events = await testEnv.DB.prepare(
      "SELECT slug, sign_up_members_only, sign_up_open_members FROM events ORDER BY slug",
    ).all<{ slug: string; sign_up_members_only: number; sign_up_open_members: number }>();
    expect(events.results.map((row) => row.slug)).toEqual(["arsfest-2025", "valentines-sitsit"]);
    const valentines = events.results.find((row) => row.slug === "valentines-sitsit");
    expect(valentines?.sign_up_members_only).toBe(0);
    expect(valentines?.sign_up_open_members).toBeGreaterThan(0);

    const published = await testEnv.DB.prepare("SELECT COUNT(*) AS count FROM publications").first<{
      count: number;
    }>();
    expect(published?.count).toBe(1);

    const pages = await testEnv.DB.prepare("SELECT COUNT(*) AS count FROM static_pages").first<{
      count: number;
    }>();
    expect(pages?.count).toBe(2);
  });

  it("preserves imported payment amounts, restricted poll voter locks, and booking instructions", async () => {
    const seed: DjangoDumpObject[] = [
      {
        model: "members.subscription",
        pk: 9201,
        fields: {
          name: "Seed plan",
          price: "15.00",
          does_expire: true,
          renewal_scale: "year",
          renewal_period: 1,
        },
      },
      {
        model: "members.member",
        pk: 9201,
        fields: {
          username: "seed-poll-member",
          email: "seed-poll-member@example.test",
          first_name: "Seed",
          last_name: "Member",
          is_active: true,
        },
      },
      {
        model: "members.subscriptionpayment",
        pk: 9201,
        fields: {
          member: 9201,
          subscription: 9201,
          date_paid: "2026-09-01T10:00:00Z",
          date_expires: "2027-09-01T10:00:00Z",
          amount_paid: "12.35",
        },
      },
      {
        model: "polls.question",
        pk: 9201,
        fields: {
          question_text: "Restricted poll",
          voting_options: 3,
          published_time: "2026-01-01T00:00:00Z",
        },
      },
      {
        model: "polls.choice",
        pk: 9201,
        fields: { question: 9201, choice_text: "Yes", votes: 8 },
      },
      {
        model: "polls.vote",
        pk: 9201,
        fields: { question: 9201, user: 9201, voted_at: "2026-02-01T00:00:00Z" },
      },
      {
        model: "booking.bookingsettings",
        pk: 1,
        fields: { code_instructions: "Ask the board for today's code." },
      },
    ];
    const report = mapDjangoDumpToD1Sql(seed, "date", 1_760_000_000_000);

    await testEnv.DB.batch(report.statements.map((entry) => testEnv.DB.prepare(entry.sql)));
    await testEnv.DB.batch(report.statements.map((entry) => testEnv.DB.prepare(entry.sql)));

    const payment = await testEnv.DB.prepare(
      "SELECT amount_paid_cents FROM subscription_payments WHERE legacy_id = 9201",
    ).first<{ amount_paid_cents: number | null }>();
    expect(payment?.amount_paid_cents).toBe(1235);

    const voter = await testEnv.DB.prepare(
      "SELECT poll_votes.choice_id, poll_questions.restriction FROM poll_votes JOIN poll_questions ON poll_questions.id = poll_votes.question_id WHERE poll_questions.legacy_id = 9201",
    ).all<{ choice_id: string | null; restriction: string }>();
    expect(voter.results).toEqual([{ choice_id: null, restriction: "ordinary_members" }]);

    const bookingSettings = await testEnv.DB.prepare(
      "SELECT code_instructions FROM booking_settings WHERE id = 'association-settings'",
    ).first<{ code_instructions: string }>();
    expect(bookingSettings?.code_instructions).toBe("Ask the board for today's code.");

    const choice = await testEnv.DB.prepare(
      "SELECT votes FROM poll_choices WHERE legacy_id = 9201",
    ).first<{ votes: number }>();
    expect(choice?.votes).toBe(8);
  });

  it("imports distinct Django notification recipients on a rerun", async () => {
    const report = mapDjangoDumpToD1Sql(
      [
        {
          model: "harassment.harassmentemailrecipient",
          pk: 9201,
          fields: { recipient_email: "First@example.test" },
        },
        {
          model: "harassment.harassmentemailrecipient",
          pk: 9202,
          fields: { recipient_email: "second@example.test" },
        },
        {
          model: "feedback.feedbackemailrecipient",
          pk: 9201,
          fields: { recipient_email: "feedback@example.test" },
        },
        {
          model: "alumni.alumniemailrecipient",
          pk: 9201,
          fields: { recipient_email: "alumni@example.test" },
        },
      ],
      "date",
    );
    const apply = () =>
      testEnv.DB.batch(report.statements.map(({ sql }) => testEnv.DB.prepare(sql)));
    await apply();
    await apply();

    const recipients = await testEnv.DB.prepare(`
      SELECT email FROM harassment_recipients WHERE legacy_id IN (9201, 9202)
      UNION ALL SELECT email FROM feedback_recipients WHERE legacy_id = 9201
      UNION ALL SELECT email FROM alumni_email_recipients WHERE legacy_id = 9201
      ORDER BY email
    `).all<{ email: string }>();
    expect(recipients.results.map(({ email }) => email)).toEqual([
      "alumni@example.test",
      "feedback@example.test",
      "first@example.test",
      "second@example.test",
    ]);
  });

  it("imports a dump exported from a seeded Django PostgreSQL database", async () => {
    const report = mapDjangoDumpToD1Sql(
      postgresSeededDump as DjangoDumpObject[],
      "date",
      1_760_000_000_000,
    );
    expect(report.counts.users).toBe(1);
    expect(report.counts.subscriptionPayments).toBe(1);
    expect(report.counts.pollVotes).toBe(1);
    expect(report.counts.bookingSettings).toBe(1);
    expect(report.counts.bookingRooms).toBe(1);
    expect(report.warnings).toEqual([]);

    for (let offset = 0; offset < report.statements.length; offset += 50) {
      const batch = report.statements.slice(offset, offset + 50);
      await testEnv.DB.batch(batch.map((entry) => testEnv.DB.prepare(entry.sql)));
    }

    const payment = await testEnv.DB.prepare(
      "SELECT amount_paid_cents FROM subscription_payments WHERE user_id = 'legacy_user_2'",
    ).first<{ amount_paid_cents: number | null }>();
    expect(payment?.amount_paid_cents).toBe(1235);

    const restrictedVote = await testEnv.DB.prepare(
      "SELECT poll_votes.choice_id FROM poll_votes JOIN poll_questions ON poll_questions.id = poll_votes.question_id WHERE poll_questions.question_sv = 'Restricted parity question'",
    ).first<{ choice_id: string | null }>();
    expect(restrictedVote?.choice_id).toBeNull();

    const publicVote = await testEnv.DB.prepare(
      "SELECT COUNT(*) AS count FROM poll_votes JOIN poll_questions ON poll_questions.id = poll_votes.question_id WHERE poll_questions.question_sv = 'Public parity question'",
    ).first<{ count: number }>();
    expect(publicVote?.count).toBe(0);

    const permissionGrant = await testEnv.DB.prepare(
      "SELECT COUNT(*) AS count FROM staff_group_permissions JOIN staff_groups ON staff_groups.id = staff_group_permissions.group_id WHERE staff_groups.name = 'styrelse'",
    ).first<{ count: number }>();
    expect(permissionGrant?.count).toBeGreaterThanOrEqual(1);

    const instructions = await testEnv.DB.prepare(
      "SELECT code_instructions FROM booking_settings WHERE id = 'association-settings'",
    ).first<{ code_instructions: string }>();
    expect(instructions?.code_instructions).toBe("Ask the board for the local test code.");

    const publicRoom = await getBookableRoomById(testEnv, "legacy_room_1", new Date("2026-02-01"));
    expect(publicRoom?.codeInstructions).toBe("Ask the board for the local test code.");
  });

  it("can sign in with a synthetic Django password after import", async () => {
    const email = "migrated-login@example.test";
    const password = "synthetic-rehearsal-password";
    const legacyHash = await hashDjangoPbkdf2Sha256(password, "rehearsal-salt");
    const report = mapDjangoDumpToD1Sql(
      [
        {
          model: "members.member",
          pk: 9701,
          fields: { email, username: "migrated-login", password: legacyHash, is_active: true },
        },
      ],
      "date",
    );
    await testEnv.DB.batch(report.statements.map(({ sql }) => testEnv.DB.prepare(sql)));
    const auth = createAuth(testEnv);
    const result = await auth.api.signInEmail({ body: { email, password } });
    expect(result.user.id).toBe("legacy_user_9701");

    const upgraded = await testEnv.DB.prepare(
      "SELECT password FROM account WHERE user_id = 'legacy_user_9701'",
    ).first<{ password: string }>();
    expect(upgraded?.password.startsWith("pbkdf2_sha256$")).toBe(false);

    const secondSignIn = await auth.api.signInEmail({ body: { email, password } });
    expect(secondSignIn.user.id).toBe("legacy_user_9701");
  });

  it("preserves legacy names, file keys and ads while repairing a prior archive import", async () => {
    await testEnv.DB.batch([
      testEnv.DB.prepare(`INSERT INTO archive_collections
        (id, legacy_id, slug, title_sv, collection_type, published_at, created_at)
        VALUES ('legacy_archcol_9402', 9402, 'collection-9402', 'Public', 'public_files', 0, 0)`),
      testEnv.DB.prepare(`INSERT INTO archive_documents
        (id, legacy_id, collection_id, title, storage_key, is_public_file, created_at)
        VALUES ('legacy_archdoc_9401', 9401, 'legacy_archcol_9402', 'Public PDF', '', 1, 0)`),
    ]);
    const report = mapDjangoDumpToD1Sql(
      [
        { model: "events.event", pk: 9401, fields: { slug: "source-rehearsal" } },
        {
          model: "events.eventattendees",
          pk: 9401,
          fields: { event: 9401, user: "Jean van der Example", email: "attendee@example.test" },
        },
        { model: "archive.collection", pk: 9401, fields: { title: "Private", type: "Documents" } },
        { model: "archive.collection", pk: 9402, fields: { title: "Public", type: "PublicFiles" } },
        {
          model: "archive.document",
          pk: 9401,
          fields: { collection: 9401, document: "documents/private.pdf" },
        },
        {
          model: "archive.publicfile",
          pk: 9401,
          fields: { collection: 9402, some_file: "archive/public.pdf" },
        },
        { model: "exambank.examarchive", pk: 9401, fields: { title: "Sample exam" } },
        {
          model: "exambank.examfile",
          pk: 9401,
          fields: { archive: 9401, document: "exams/example.pdf" },
        },
        {
          model: "ads.adurl",
          pk: 9401,
          fields: {
            ad_url: "https://example.test/partner.png",
            company_url: "https://example.test/",
          },
        },
      ],
      "date",
      1_760_000_000_000,
    );
    const apply = () =>
      testEnv.DB.batch(report.statements.map(({ sql }) => testEnv.DB.prepare(sql)));
    await apply();
    await apply();
    expect(report.counts.archiveDocuments).toBe(2);
    expect(report.counts.adBanners).toBe(1);

    const files = await testEnv.DB.prepare(`
      SELECT d.id, d.storage_key, c.collection_type FROM archive_documents d
      JOIN archive_collections c ON c.id = d.collection_id
      WHERE d.legacy_id = 9401 ORDER BY d.is_public_file
    `).all();
    expect(files.results).toEqual([
      {
        id: "legacy_archdocument_9401",
        storage_key: "documents/private.pdf",
        collection_type: "documents",
      },
      {
        id: "legacy_archdoc_9401",
        storage_key: "archive/public.pdf",
        collection_type: "public_files",
      },
    ]);
    expect(
      await testEnv.DB.prepare("SELECT storage_key FROM exam_files WHERE legacy_id = 9401").first(),
    ).toEqual({ storage_key: "exams/example.pdf" });
    expect(
      await testEnv.DB.prepare(
        "SELECT first_name, last_name FROM event_attendees WHERE legacy_id = 9401",
      ).first(),
    ).toEqual({ first_name: "Jean van der Example", last_name: "" });
    expect(
      await testEnv.DB.prepare(
        "SELECT image_url, target_url FROM ad_banners WHERE legacy_id = 9401",
      ).first(),
    ).toEqual({
      image_url: "https://example.test/partner.png",
      target_url: "https://example.test/",
    });
  });

  it("migrates Django TOTP 2FA, static backup codes, and WebAuthn passkeys and verifies them in Better Auth", async () => {
    const email = "migrated-2fa@example.test";
    const password = "migrated-2fa-password";
    const legacyHash = await hashDjangoPbkdf2Sha256(password, "mfa-rehearsal-salt");
    // 20-byte RFC 6238 hex key
    const djangoTotpHexKey = "3132333435363738393031323334353637383930";
    const betterAuthSecret = testEnv.BETTER_AUTH_SECRET ?? "test-worker-secret-32-bytes-minimum!";
    const runtimeEnv: PlatformEnv = { ...testEnv, BETTER_AUTH_SECRET: betterAuthSecret };

    const mfaDump: DjangoDumpObject[] = [
      {
        model: "members.member",
        pk: 9801,
        fields: {
          email,
          username: "migrated-2fa",
          first_name: "Ada",
          last_name: "Lovelace",
          password: legacyHash,
          is_active: true,
        },
      },
      {
        model: "otp_totp.totpdevice",
        pk: 801,
        fields: {
          user: 9801,
          name: "default",
          confirmed: true,
          key: djangoTotpHexKey,
          step: 30,
          digits: 6,
          t0: 0,
        },
      },
      {
        model: "otp_static.staticdevice",
        pk: 802,
        fields: { user: 9801, name: "backup", confirmed: true },
      },
      {
        model: "otp_static.statictoken",
        pk: 803,
        fields: { device: 802, token: "alpha-1111" },
      },
      {
        model: "otp_static.statictoken",
        pk: 804,
        fields: { device: 802, token: "bravo-2222" },
      },
      {
        model: "django_otp_webauthn.webauthncredential",
        pk: 805,
        fields: {
          user: 9801,
          name: "YubiKey 5",
          last_used_at: "2026-03-01T10:00:00Z",
          confirmed: true,
          credential_id: "AQIDBAUGBwg=",
          public_key: "pQECAyYgASFYIA==",
          sign_count: 12,
          backup_eligible: false,
          backup_state: false,
          transports: ["usb", "nfc"],
          aaguid: "cb69481e-8ff7-4039-93ec-0a2729a154a8",
          created_at: "2026-02-01T12:00:00Z",
        },
      },
      {
        model: "django_otp_webauthn.webauthncredential",
        pk: 806,
        fields: {
          user: 9801,
          name: "iCloud Passkey",
          confirmed: true,
          credential_id: "\\x090a0b0c",
          public_key: "\\xa5010203",
          sign_count: 3,
          backup_eligible: true,
          backup_state: true,
          transports: ["internal", "hybrid"],
          aaguid: "fbfc3007-154e-4ecc-8c0b-6e020557d7bd",
          created_at: "2026-02-02T12:00:00Z",
        },
      },
    ];

    const report = await mapDjangoDumpToD1SqlAsync(mfaDump, "date", {
      nowMs: 1_760_000_000_000,
      betterAuthSecret,
    });
    expect(report.counts.twoFactorDevices).toBe(1);
    expect(report.counts.backupCodes).toBe(2);
    expect(report.counts.passkeys).toBe(2);

    const apply = () =>
      testEnv.DB.batch(report.statements.map(({ sql }) => testEnv.DB.prepare(sql)));
    await apply();
    await apply(); // idempotent 2-pass replay

    const auth = createAuth(runtimeEnv);
    const origin = (runtimeEnv.BETTER_AUTH_URL ?? "https://datateknologerna.org").replace(
      /\/+$/,
      "",
    );

    function extractCookieHeader(response: Response): string {
      const headersWithGetSetCookie = response.headers as Headers & {
        getSetCookie?: () => string[];
      };
      const rawCookies =
        typeof headersWithGetSetCookie.getSetCookie === "function"
          ? headersWithGetSetCookie.getSetCookie()
          : [response.headers.get("set-cookie") ?? ""];
      return rawCookies
        .filter(Boolean)
        .map((c) => c.split(";")[0] ?? "")
        .filter(Boolean)
        .join("; ");
    }

    // 1. Password sign-in triggers Better Auth 2FA challenge
    const signInRes = await auth.handler(
      new Request(`${origin}/api/auth/sign-in/email`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: origin,
        },
        body: JSON.stringify({ email, password }),
      }),
    );
    expect(signInRes.status).toBe(200);
    const signInBody = (await signInRes.json()) as { twoFactorRedirect?: boolean };
    expect(signInBody.twoFactorRedirect).toBe(true);
    const twoFactorCookie = extractCookieHeader(signInRes);
    expect(twoFactorCookie.length).toBeGreaterThan(0);

    // 2. Compute RFC 6238 TOTP directly from Django's raw hex bytes and verify via Better Auth
    const rawKeyBytes = hexToBytes(djangoTotpHexKey);
    expect(rawKeyBytes).not.toBeNull();
    if (!rawKeyBytes) return;
    const counter = Math.floor(Date.now() / 30_000);
    const counterBuf = new ArrayBuffer(8);
    new DataView(counterBuf).setBigUint64(0, BigInt(counter), false);
    const hmacKey = await crypto.subtle.importKey(
      "raw",
      rawKeyBytes,
      { name: "HMAC", hash: "SHA-1" },
      false,
      ["sign"],
    );
    const digest = new Uint8Array(await crypto.subtle.sign("HMAC", hmacKey, counterBuf));
    const offset = (digest[digest.length - 1] ?? 0) & 0x0f;
    const binary =
      (((digest[offset] ?? 0) & 0x7f) << 24) |
      (((digest[offset + 1] ?? 0) & 0xff) << 16) |
      (((digest[offset + 2] ?? 0) & 0xff) << 8) |
      ((digest[offset + 3] ?? 0) & 0xff);
    const totpCode = String(binary % 1_000_000).padStart(6, "0");

    const verifyTotpRes = await auth.handler(
      new Request(`${origin}/api/auth/two-factor/verify-totp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: origin,
          Cookie: twoFactorCookie,
        },
        body: JSON.stringify({ code: totpCode }),
      }),
    );
    expect(verifyTotpRes.status).toBe(200);
    const sessionCookie = extractCookieHeader(verifyTotpRes);
    expect(sessionCookie.length).toBeGreaterThan(0);

    // 3. Authenticated Better Auth session lists both migrated passkeys with exact encodings
    const passkeys = await auth.api.listPasskeys({
      headers: new Headers({ Cookie: sessionCookie }),
    });
    expect(passkeys.length).toBe(2);
    const yubikey = passkeys.find((p) => p.name === "YubiKey 5");
    expect(yubikey?.credentialID).toBe("AQIDBAUGBwg");
    expect(yubikey?.publicKey).toBe("pQECAyYgASFYIA==");
    expect(yubikey?.counter).toBe(12);
    expect(yubikey?.deviceType).toBe("singleDevice");
    expect(yubikey?.backedUp).toBe(false);
    expect(yubikey?.transports).toBe("usb,nfc");

    const icloud = passkeys.find((p) => p.name === "iCloud Passkey");
    expect(icloud?.credentialID).toBe("CQoLDA");
    expect(icloud?.deviceType).toBe("multiDevice");
    expect(icloud?.backedUp).toBe(true);
    expect(icloud?.transports).toBe("internal,hybrid");

    // 4. Admin summary reports the TOTP device, 2 migrated backup codes, and 2 passkeys
    const summaryBefore = await getMemberTwoFactorSummaryAdmin(runtimeEnv, "legacy_user_9801");
    expect(summaryBefore.totpDevices.length).toBe(1);
    expect(summaryBefore.activeBackupCodeCount).toBe(2);
    expect(summaryBefore.passkeys.length).toBe(2);
    expect(summaryBefore.passkeys.find((key) => key.name === "YubiKey 5")?.lastUsedAt).toEqual(
      new Date("2026-03-01T10:00:00Z"),
    );
    expect(
      summaryBefore.passkeys.find((key) => key.name === "iCloud Passkey")?.lastUsedAt,
    ).toBeNull();
    const newer = Date.parse("2026-04-01T10:00:00Z");
    await testEnv.DB.prepare("UPDATE passkey SET last_used_at=? WHERE id=?")
      .bind(newer, yubikey?.id)
      .run();
    await testEnv.DB.prepare(
      report.statements.find((row) => row.table === "passkey" && row.sql.includes("YubiKey 5"))
        ?.sql ?? "",
    ).run();
    expect(
      await testEnv.DB.prepare("SELECT last_used_at FROM passkey WHERE id=?")
        .bind(yubikey?.id)
        .first("last_used_at"),
    ).toBe(newer);

    // 5. Migrated Django static backup code verifies and is consumed once
    const signInRes2 = await auth.handler(
      new Request(`${origin}/api/auth/sign-in/email`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: origin,
        },
        body: JSON.stringify({ email, password }),
      }),
    );
    const twoFactorCookie2 = extractCookieHeader(signInRes2);
    const verifyBackupRes = await auth.handler(
      new Request(`${origin}/api/auth/two-factor/verify-backup-code`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: origin,
          Cookie: twoFactorCookie2,
        },
        body: JSON.stringify({ code: "alpha-1111" }),
      }),
    );
    expect(verifyBackupRes.status).toBe(200);

    const summaryAfter = await getMemberTwoFactorSummaryAdmin(runtimeEnv, "legacy_user_9801");
    expect(summaryAfter.activeBackupCodeCount).toBe(1);
  });
});
