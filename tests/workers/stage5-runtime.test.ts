import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import {
  createAlumniUpdateToken,
  submitAlumniForm,
  submitAlumniUpdate,
  verifyAlumniUpdateToken,
} from "@/features/alumni/service";
import {
  getAttendanceDetailForVisitor,
  getAttendanceEventBySlug,
  getAttendanceOverviewForStaff,
  isMemberPresentAtMeeting,
  listAttendanceChangesForEvent,
  listListedAttendanceEvents,
  recordAttendanceChange,
} from "@/features/attendance/service";
import { generateAttendanceTotp } from "@/features/attendance/validation";
import { bookableRooms, roomClosures } from "@/features/booking/schema";
import { createRoomBooking, listBookableRooms, rotateRoomCode } from "@/features/booking/service";
import { deriveRoomBookingCode } from "@/features/booking/validation";
import { ctfEvents, ctfFlags, ctfPostMortems } from "@/features/ctf/schema";
import { getVisiblePostMortem, submitCtfFlagGuess } from "@/features/ctf/service";
import { expenseSignatures } from "@/features/expenses/schema";
import {
  decideExpenseClaim,
  listExpenseClaimsForMemberPage,
  signExpenseClaim,
  submitExpenseClaim,
} from "@/features/expenses/service";
import { createKlotterPost, listKlotterPosts } from "@/features/klotterplanket/service";
import { luciaCandidates } from "@/features/lucia/schema";
import {
  getPublishedLuciaCandidateBySlug,
  listPublishedLuciaCandidates,
} from "@/features/lucia/service";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { mapDjangoDumpToD1Sql } from "../../scripts/migrate-from-django/mappers";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

const TINY_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

async function withB2UploadStub<T>(run: () => Promise<T>): Promise<T> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request =
      input instanceof Request
        ? input
        : new Request(input instanceof URL ? input.toString() : String(input), init);
    if (new URL(request.url).hostname === "s3.eu-central-003.backblazeb2.com") {
      if (request.method === "GET" && request.url.endsWith(".png")) {
        return new Response(TINY_PNG.slice(), {
          status: 200,
          headers: { "content-type": "image/png" },
        });
      }
      return new Response(null, { status: 200, headers: { etag: '"test-etag"' } });
    }
    return originalFetch(input, init);
  }) as typeof fetch;
  try {
    return await run();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

describe("Stage 5 Workers runtime tests (booking, expenses, alumni, attendance, CTF, klotterplanket, lucia)", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);

    // Seed two base users for FK-linked Stage 5 workflows.
    const nowMs = Date.now();
    await testEnv.DB.batch([
      testEnv.DB.prepare(
        `INSERT OR IGNORE INTO user (id, name, email, email_verified, is_active, is_superuser, created_at, updated_at)
         VALUES ('stage5_u1', 'Stage5 User1', 'stage5-u1@abo.fi', 1, 1, 0, ?, ?)`,
      ).bind(nowMs, nowMs),
      testEnv.DB.prepare(
        `INSERT OR IGNORE INTO user (id, name, email, email_verified, is_active, is_superuser, created_at, updated_at)
         VALUES ('stage5_u2', 'Stage5 User2', 'stage5-u2@abo.fi', 1, 1, 0, ?, ?)`,
      ).bind(nowMs, nowMs),
    ]);
  });

  it("enforces booking code rotation, overlap detection, and closure priority in D1", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date();
    const roomId = "room_axelia_test";

    await db.insert(bookableRooms).values({
      id: roomId,
      slug: "axelia-test",
      nameSv: "Axelia Test",
      codeGeneration: 1,
      bookingCodeHash: "",
      isActive: true,
      createdAt: now,
    });

    const rooms = await listBookableRooms(testEnv);
    expect(rooms.some((r) => r.id === roomId)).toBe(true);

    const secret = testEnv.SIGNING_SECRET ?? testEnv.BETTER_AUTH_SECRET ?? "";
    const gen1Code = await deriveRoomBookingCode(secret, roomId, 1);

    const rotated = await rotateRoomCode(testEnv, roomId);
    expect(rotated).not.toBeNull();
    expect(rotated?.codeGeneration).toBe(2);
    expect(rotated?.code).not.toBe(gen1Code);

    const startsAt = new Date(now.getTime() + 2 * 60 * 60_000);
    const endsAt = new Date(startsAt.getTime() + 2 * 60 * 60_000);

    // Old generation code is rejected once the 15-minute rotation grace window expires.
    const rejectedOld = await createRoomBooking(testEnv, {
      roomId,
      title: "Study group",
      bookerName: "Alice",
      bookerEmail: "alice@abo.fi",
      startsAt,
      endsAt,
      bookingCode: gen1Code,
      now: new Date(now.getTime() + 20 * 60_000),
    });
    expect(rejectedOld).toEqual({ ok: false, code: "invalid_booking_code" });

    // Current rotated code succeeds.
    const created = await createRoomBooking(testEnv, {
      roomId,
      title: "Study group",
      bookerName: "Alice",
      bookerEmail: "alice@abo.fi",
      startsAt,
      endsAt,
      bookingCode: rotated?.code,
    });
    expect(created.ok).toBe(true);

    // Overlapping booking is rejected.
    const overlap = await createRoomBooking(testEnv, {
      roomId,
      title: "Conflicting booking",
      bookerName: "Bob",
      bookerEmail: "bob@abo.fi",
      startsAt: new Date(startsAt.getTime() + 30 * 60_000),
      endsAt: new Date(endsAt.getTime() + 30 * 60_000),
      bookingCode: rotated?.code,
    });
    expect(overlap).toEqual({ ok: false, code: "overlaps_existing" });

    // Adding a closure over a future slot blocks bookings with room_closed.
    const closureStart = new Date(now.getTime() + 24 * 60 * 60_000);
    const closureEnd = new Date(closureStart.getTime() + 4 * 60 * 60_000);
    await db.insert(roomClosures).values({
      id: "closure_maint_1",
      roomId,
      startsAt: closureStart,
      endsAt: closureEnd,
      description: "Maintenance",
    });

    const closed = await createRoomBooking(testEnv, {
      roomId,
      title: "During closure",
      bookerName: "Bob",
      bookerEmail: "bob@abo.fi",
      startsAt: new Date(closureStart.getTime() + 30 * 60_000),
      endsAt: new Date(closureStart.getTime() + 90 * 60_000),
      bookingCode: rotated?.code,
    });
    expect(closed).toEqual({ ok: false, code: "room_closed" });
  });

  it("submits expense claims with receipts, signs as treasurer, and locks status against rejection", async () => {
    const submitted = await submitExpenseClaim(
      testEnv,
      "stage5_u1",
      {
        recipientName: "Stage5 User1",
        description: "Sitz decorations",
        amountCents: 4590,
        paymentMethod: "bank",
        bankAccount: "FI21 1234 5600 0007 85",
      },
      [{ storageKey: "expenses/receipts/2026/opaque-id.pdf", sizeBytes: 54321 }],
    );
    expect(submitted.ok).toBe(true);
    if (!submitted.ok) return;

    const myClaims = (await listExpenseClaimsForMemberPage(testEnv, "stage5_u1", 1, 100)).claims;
    expect(myClaims.some((c) => c.id === submitted.claimId && c.status === "pending")).toBe(true);
    const firstPage = await listExpenseClaimsForMemberPage(testEnv, "stage5_u1", 1, 1);
    expect(firstPage.claims).toHaveLength(1);
    expect(firstPage.totalCount).toBeGreaterThanOrEqual(1);
    expect(firstPage.pageSize).toBe(1);

    const decisionDate = new Date().toISOString().slice(0, 10);
    const selfApproval = await decideExpenseClaim(testEnv, submitted.claimId, "stage5_u1", {
      decision: "approved",
      decisionDate,
      decisionNote: "",
    });
    expect(selfApproval).toEqual({ ok: false, code: "self_approval_forbidden" });

    const approved = await decideExpenseClaim(testEnv, submitted.claimId, "stage5_u2", {
      decision: "approved",
      decisionDate,
      decisionNote: "",
    });
    expect(approved).toEqual({ ok: true });

    const selfSign = await signExpenseClaim(testEnv, submitted.claimId, "stage5_u1");
    expect(selfSign).toEqual({ ok: false, code: "self_sign_forbidden" });

    const b2Env: PlatformEnv = {
      ...testEnv,
      B2_ACCESS_KEY_ID: "test-key-id",
      B2_SECRET_ACCESS_KEY: "test-secret-key",
    };
    const db = createDb(testEnv.DB);
    const sigNow = new Date();
    await db
      .insert(expenseSignatures)
      .values({
        id: "stage5_active_sig",
        name: "Stage 5 Active Signature",
        storageKey: "expenses/signatures/2026/stage5-sig.png",
        scale: 100,
        isActive: true,
        createdById: "stage5_u2",
        createdAt: sigNow,
        updatedAt: sigNow,
      })
      .onConflictDoNothing();
    const signed = await withB2UploadStub(() =>
      signExpenseClaim(b2Env, submitted.claimId, "stage5_u2"),
    );
    expect(signed.ok).toBe(true);

    // Once signed by treasurer, status cannot transition off approved.
    const locked = await decideExpenseClaim(testEnv, submitted.claimId, "stage5_u2", {
      decision: "rejected",
      decisionDate,
      decisionNote: "Cannot reject signed",
    });
    expect(locked).toEqual({ ok: false, code: "signed_claim_locked" });
  });

  it("submits alumni forms and issues verifiable 24h update tokens", async () => {
    const sub = await submitAlumniForm(testEnv, {
      email: "alumn@example.com",
      fullName: "Ada Alumn",
      graduationYear: 2022,
      operation: "CREATE",
      payload: { employer: "Cloudflare" },
    });
    expect(sub.ok).toBe(true);

    const issued = await createAlumniUpdateToken(testEnv, "Alumn@Example.com");
    expect(issued).not.toBeNull();
    if (!issued) return;

    const verified = await verifyAlumniUpdateToken(testEnv, issued.token);
    expect(verified?.email).toBe("alumn@example.com");

    // Expired token is rejected.
    const expired = await verifyAlumniUpdateToken(
      testEnv,
      issued.token,
      new Date(issued.expiresAt.getTime() + 1_000),
    );
    expect(expired).toBeNull();

    const updateToken = await createAlumniUpdateToken(testEnv, "alumn@example.com");
    expect(updateToken).not.toBeNull();
    if (!updateToken) return;

    const updates = await Promise.all(
      [1, 2].map(() =>
        submitAlumniUpdate(testEnv, updateToken.token, {
          fullName: "Ada Alumn",
          graduationYear: 2022,
          payload: { employer: "Cloudflare" },
        }),
      ),
    );
    expect(updates.filter((result) => result.ok)).toHaveLength(1);
    expect(await verifyAlumniUpdateToken(testEnv, updateToken.token)).toBeNull();
  });

  it("enforces meeting attendance TOTP check-in/out transitions with 409 state guards", async () => {
    const now = new Date();
    const secret = "meeting-totp-secret-1";
    await testEnv.DB.prepare(
      `INSERT INTO attendance_events (id, slug, title, description, start_at, allow_non_members, code_secret, code_validity_seconds, created_at)
       VALUES ('att_evt_1', 'varmote-2026', 'Vårmöte 2026', '', ?, 0, ?, 30, ?)`,
    )
      .bind(now.getTime(), secret, now.getTime())
      .run();

    const validCode = await generateAttendanceTotp(secret, 30, now.getTime(), 0);

    // Invalid code rejected with 403.
    const badCode = await recordAttendanceChange(testEnv, {
      eventSlug: "varmote-2026",
      code: "000000",
      type: "ENTER",
      userId: "stage5_u1",
      now,
    });
    expect(badCode.ok).toBe(false);
    if (!badCode.ok) {
      expect(badCode.status).toBe(403);
      expect(badCode.code).toBe("invalid_code");
    }

    // Valid ENTER succeeds and marks member present.
    const enterOk = await recordAttendanceChange(testEnv, {
      eventSlug: "varmote-2026",
      code: validCode,
      type: "ENTER",
      userId: "stage5_u1",
      now,
    });
    expect(enterOk.ok).toBe(true);
    expect(await isMemberPresentAtMeeting(testEnv, "att_evt_1", "stage5_u1")).toBe(true);

    // Duplicate ENTER returns 409 already_present.
    const dupEnter = await recordAttendanceChange(testEnv, {
      eventSlug: "varmote-2026",
      code: validCode,
      type: "ENTER",
      userId: "stage5_u1",
      now: new Date(now.getTime() + 1_000),
    });
    expect(dupEnter).toEqual({ ok: false, status: 409, code: "already_present" });

    // Valid LEAVE succeeds and clears presence.
    const leaveTime = new Date(now.getTime() + 2_000);
    const leaveCode = await generateAttendanceTotp(secret, 30, leaveTime.getTime(), 0);
    const leaveOk = await recordAttendanceChange(testEnv, {
      eventSlug: "varmote-2026",
      code: leaveCode,
      type: "LEAVE",
      userId: "stage5_u1",
      now: leaveTime,
    });
    expect(leaveOk.ok).toBe(true);
    expect(await isMemberPresentAtMeeting(testEnv, "att_evt_1", "stage5_u1", leaveTime)).toBe(
      false,
    );

    // Duplicate LEAVE returns 409 not_present.
    const dupLeave = await recordAttendanceChange(testEnv, {
      eventSlug: "varmote-2026",
      code: leaveCode,
      type: "LEAVE",
      userId: "stage5_u1",
      now: new Date(leaveTime.getTime() + 1_000),
    });
    expect(dupLeave).toEqual({ ok: false, status: 409, code: "not_present" });

    const listedEvent = await getAttendanceEventBySlug(testEnv, "varmote-2026");
    expect(listedEvent?.title).toBe("Vårmöte 2026");
    const changes = await listAttendanceChangesForEvent(testEnv, "att_evt_1");
    expect(changes.map((row) => row.changeType)).toEqual([1, 0]);

    // Privacy gate: public list and visitor detail NEVER leak codeSecret; non-operators do not receive the named roster.
    const publicList = await listListedAttendanceEvents(testEnv, now);
    for (const item of publicList) {
      expect("codeSecret" in item).toBe(false);
    }

    const memberDetail = await getAttendanceDetailForVisitor(
      testEnv,
      "varmote-2026",
      {
        id: "stage5_u1",
        isActive: true,
        isSuperuser: false,
        staffGroups: [],
        permissionProfile: "ordinary",
        hasActiveSubscription: true,
        archiveAccessEligible: false,
        twoFactorVerified: false,
        permissions: new Set(),
      },
      leaveTime,
    );
    expect(memberDetail).not.toBeNull();
    expect("codeSecret" in (memberDetail?.event ?? {})).toBe(false);
    expect(memberDetail?.present).toBeNull();
    expect(memberDetail?.presentCount).toBe(0);

    // Anonymous visitor to members-only meeting does not even receive count or roster.
    const anonDetail = await getAttendanceDetailForVisitor(testEnv, "varmote-2026", null);
    expect(anonDetail?.present).toBeNull();
    expect(anonDetail?.presentCount).toBeNull();

    // Operator overview returns computed 6-digit current code without leaking codeSecret.
    const staffOverview = await getAttendanceOverviewForStaff(testEnv, "varmote-2026", now);
    expect(staffOverview).not.toBeNull();
    expect("codeSecret" in (staffOverview?.event ?? {})).toBe(false);
    expect(staffOverview?.currentCode).toMatch(/^\d{6}$/);
    expect(staffOverview?.currentCode).toBe(
      await generateAttendanceTotp(secret, 30, now.getTime(), 0),
    );
  });

  it("awards CTF first-blood once without overwriting and enforces post-mortem visibility gate", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date();
    const pastStart = new Date(now.getTime() - 2 * 60 * 60_000);
    const futureEnd = new Date(now.getTime() + 2 * 60 * 60_000);

    await db.insert(ctfEvents).values({
      id: "ctf_live_1",
      slug: "live-ctf",
      titleSv: "Live CTF",
      startDate: pastStart,
      endDate: futureEnd,
      publishedAt: pastStart,
      createdAt: pastStart,
    });
    await db.insert(ctfFlags).values({
      id: "ctf_flag_1",
      ctfId: "ctf_live_1",
      slug: "flag-1",
      title: "Flag 1",
      flagValue: "DATE{first_blood}",
      clues: "Look closely",
      solution: "Inspect header",
    });
    await db.insert(ctfPostMortems).values({
      id: "ctf_pm_1",
      ctfId: "ctf_live_1",
      overview: "Full writeup",
      publishedAt: pastStart,
    });

    // Wrong guess.
    const wrong = await submitCtfFlagGuess(testEnv, {
      ctfSlug: "live-ctf",
      flagSlug: "flag-1",
      userId: "stage5_u1",
      guess: "DATE{nope}",
      now,
    });
    expect(wrong).toEqual({ ok: true, correct: false, awardedFirstBlood: false });

    // First correct guess gets first-blood.
    const first = await submitCtfFlagGuess(testEnv, {
      ctfSlug: "live-ctf",
      flagSlug: "flag-1",
      userId: "stage5_u1",
      guess: "DATE{first_blood}",
      now,
    });
    expect(first).toEqual({ ok: true, correct: true, awardedFirstBlood: true });

    // Second solver guesses correctly but does NOT overwrite first-blood.
    const second = await submitCtfFlagGuess(testEnv, {
      ctfSlug: "live-ctf",
      flagSlug: "flag-1",
      userId: "stage5_u2",
      guess: "DATE{first_blood}",
      now,
    });
    expect(second).toEqual({ ok: true, correct: true, awardedFirstBlood: false });

    // Post-mortem is hidden while CTF is still running.
    expect(await getVisiblePostMortem(testEnv, "live-ctf", true)).toBeNull();

    // After CTF ends, post-mortem is visible to authenticated users only.
    const endedTime = new Date(now.getTime() - 1_000);
    await testEnv.DB.prepare("UPDATE ctf_events SET end_date = ? WHERE id = 'ctf_live_1'")
      .bind(endedTime.getTime())
      .run();

    expect(await getVisiblePostMortem(testEnv, "live-ctf", false)).toBeNull();
    const pm = await getVisiblePostMortem(testEnv, "live-ctf", true);
    expect(pm?.postMortem.overview).toBe("Full writeup");
    expect(pm?.flags[0]?.solverId).toBe("stage5_u1");
  });

  it("gates klotterplanket to SF and lucia to KK, and executes Stage 5 Django migration SQL into D1", async () => {
    // On default DaTe env, both klotterplanket and lucia are disabled.
    expect(await listKlotterPosts(testEnv)).toBeNull();
    expect(await listPublishedLuciaCandidates(testEnv)).toBeNull();

    // On SF env, klotterplanket works.
    const sfEnv: TestEnv = { ...testEnv, ASSOCIATION_ID: "sf" };
    const createdPost = await createKlotterPost(sfEnv, {
      pseudonym: "SF-Medlem",
      content: "Hej från Klotterplanket!",
    });
    expect(createdPost.ok).toBe(true);
    const posts = await listKlotterPosts(sfEnv);
    expect(posts?.some((p) => p.pseudonym === "SF-Medlem")).toBe(true);

    // On KK env, lucia returns published candidates only.
    const kkEnv: TestEnv = { ...testEnv, ASSOCIATION_ID: "kk" };
    const db = createDb(testEnv.DB);
    const past = new Date(Date.now() - 60_000);
    const future = new Date(Date.now() + 86_400_000);
    await db.insert(luciaCandidates).values([
      {
        id: "lucia_pub",
        slug: "lucia-2026-1",
        title: "Kandidat 1",
        content: "Bio 1",
        publishedAt: past,
        createdAt: past,
      },
      {
        id: "lucia_draft",
        slug: "lucia-2026-2",
        title: "Kandidat 2 (future)",
        content: "Bio 2",
        publishedAt: future,
        createdAt: past,
      },
    ]);
    const candidates = await listPublishedLuciaCandidates(kkEnv);
    expect(candidates?.map((c) => c.slug)).toEqual(["lucia-2026-1"]);
    expect(await getPublishedLuciaCandidateBySlug(kkEnv, "lucia-2026-1")).not.toBeNull();
    expect(await getPublishedLuciaCandidateBySlug(kkEnv, "lucia-2026-2")).toBeNull();

    // End-to-end Stage 5 Django dump SQL execution directly against D1.
    const report = mapDjangoDumpToD1Sql(
      [
        {
          model: "members.member",
          pk: 801,
          fields: {
            username: "miguser",
            email: "miguser@abo.fi",
            first_name: "Mig",
            last_name: "User",
            is_active: true,
          },
        },
        {
          model: "booking.room",
          pk: 802,
          fields: { slug: "mig-room", name_sv: "Mig Room", code_generation: 2, is_active: true },
        },
        {
          model: "expenses.expenseclaim",
          pk: 803,
          fields: {
            submitted_by: 801,
            recipient_name: "Mig User",
            description: "Migrated claim",
            amount: "19.95",
            payment_method: "cash",
            status: "pending",
          },
        },
        {
          model: "attendance.attendanceevent",
          pk: 804,
          fields: {
            slug: "mig-meeting",
            title: "Migrated Meeting",
            start_time: "2026-11-20T17:00:00Z",
            code_secret: "mig-secret",
          },
        },
        {
          model: "ctf.ctf",
          pk: 805,
          fields: {
            slug: "mig-ctf",
            title_sv: "Migrated CTF",
            start_date: "2026-10-01T10:00:00Z",
            end_date: "2026-10-02T10:00:00Z",
          },
        },
        {
          model: "klotterplanket.post",
          pk: 806,
          fields: { pseudonym: "MigAnon", content: "Migrated note" },
        },
        {
          model: "lucia.candidate",
          pk: 807,
          fields: {
            slug: "mig-lucia",
            title: "Migrated Candidate",
            content: "Bio",
            published_time: "2025-12-01T10:00:00Z",
          },
        },
      ],
      "date",
    );

    await testEnv.DB.batch(report.statements.map((stmt) => testEnv.DB.prepare(stmt.sql)));

    const roomRow = await testEnv.DB.prepare(
      "SELECT slug, code_generation FROM bookable_rooms WHERE legacy_id = 802",
    ).first<{ slug: string; code_generation: number }>();
    expect(roomRow).toEqual({ slug: "mig-room", code_generation: 2 });

    const expenseRow = await testEnv.DB.prepare(
      "SELECT amount_cents, payment_method FROM expense_claims WHERE legacy_id = 803",
    ).first<{ amount_cents: number; payment_method: string }>();
    expect(expenseRow).toEqual({ amount_cents: 1995, payment_method: "cash" });
  });
});
