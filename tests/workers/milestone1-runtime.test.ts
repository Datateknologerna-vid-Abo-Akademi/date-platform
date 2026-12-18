import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { attendanceEvents, attendancePolls } from "@/features/attendance/schema";
import {
  correctAttendanceChange,
  deleteAttendanceChange,
  generateAttendanceReportCsv,
  getLatestAttendanceSnapshot,
  getPresentAtEnd,
  getPresentCount,
  recordAttendanceChange,
  wasAttendeePresent,
} from "@/features/attendance/service";
import { generateAttendanceTotp } from "@/features/attendance/validation";
import { bookableRooms, roomBookings } from "@/features/booking/schema";
import {
  cancelRoomBooking,
  createRoomBooking,
  editRoomBooking,
  findBookingByCancelCode,
  hasRoomAccess,
  listUpcomingBookingsForAuthor,
  rotateRoomCode,
  unlockRoom,
} from "@/features/booking/service";
import { deriveRoomBookingCode } from "@/features/booking/validation";
import { pollChoices, pollQuestions } from "@/features/polls/schema";
import { castPollVote, getPollAttendanceRequirement } from "@/features/polls/service";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import type { AuthActor } from "@/platform/permissions";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
}

const testEnv = env as unknown as TestEnv;

describe("Milestone 1 Workers runtime parity (booking races/grace/edit/cancel, attendance WS/lockout/reports, polls presence)", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
    const nowMs = Date.now();
    await testEnv.DB.batch([
      testEnv.DB.prepare(
        `INSERT OR IGNORE INTO user (id, name, email, email_verified, is_active, is_superuser, created_at, updated_at)
         VALUES ('m1_member1', 'M1 Member One', 'm1-one@abo.fi', 1, 1, 0, ?, ?)`,
      ).bind(nowMs, nowMs),
      testEnv.DB.prepare(
        `INSERT OR IGNORE INTO user (id, name, email, email_verified, is_active, is_superuser, created_at, updated_at)
         VALUES ('m1_member2', 'M1 Member Two', 'm1-two@abo.fi', 1, 1, 0, ?, ?)`,
      ).bind(nowMs, nowMs),
    ]);
  });

  it("booking: supports 15m grace window, per-room 5-attempt lockout, edit time-freeze after start, and cancel code deletion", async () => {
    const db = createDb(testEnv.DB);
    const baseNow = new Date("2027-03-10T10:00:00Z");
    const roomId = "m1_room_sauna";
    await db.insert(bookableRooms).values({
      id: roomId,
      slug: "m1-sauna",
      nameSv: "Bastun",
      codeGeneration: 1,
      bookingCodeHash: "",
      bookableFromMinutes: 8 * 60,
      bookableUntilMinutes: 22 * 60,
      isActive: true,
      createdAt: baseNow,
    });

    const secret = testEnv.SIGNING_SECRET ?? testEnv.BETTER_AUTH_SECRET ?? "";
    const gen1 = await deriveRoomBookingCode(secret, roomId, 1);
    const rotated = await rotateRoomCode(testEnv, roomId, baseNow);
    expect(rotated?.codeGeneration).toBe(2);

    const grant = await unlockRoom(testEnv, roomId, gen1, "session", baseNow);
    expect(grant.ok).toBe(true);
    if (!grant.ok) return;
    const state = { id: roomId, codeGeneration: 2, rotatedAt: baseNow };
    expect(await hasRoomAccess(testEnv, state, grant.token)).toBe(true);
    expect(await hasRoomAccess(testEnv, { ...state, id: "another-room" }, grant.token)).toBe(false);
    expect(await hasRoomAccess(testEnv, { ...state, codeGeneration: 3 }, grant.token)).toBe(false);

    // 1. Within 15-minute grace window (5m after rotate), gen1 still works!
    const graceNow = new Date(baseNow.getTime() + 5 * 60_000);
    const startsAt = new Date("2027-03-10T14:00:00Z"); // 16:00 Helsinki
    const endsAt = new Date("2027-03-10T16:00:00Z"); // 18:00 Helsinki
    const details = {
      roomId,
      title: "Bastukväll",
      bookerName: "Gäst",
      bookerEmail: "guest@abo.fi",
      purpose: "Original purpose",
      startsAt,
      endsAt,
      now: graceNow,
    };
    expect(await createRoomBooking(testEnv, { ...details, sessionToken: "" })).toEqual({
      ok: false,
      code: "unlock_required",
    });
    const created = await createRoomBooking(testEnv, { ...details, sessionToken: grant.token });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.cancelCode).toMatch(/^[0-9a-f]{12}$/);

    // 2. Per-room 5-attempt lockout rejects even a valid code once locked
    for (let i = 0; i < 4; i++) {
      const fail = await createRoomBooking(testEnv, {
        roomId,
        title: "Guess",
        bookerName: "Bot",
        bookerEmail: "bot@abo.fi",
        startsAt: new Date("2027-03-11T14:00:00Z"),
        endsAt: new Date("2027-03-11T15:00:00Z"),
        bookingCode: "000000",
        sessionKey: "sess-brute",
        now: graceNow,
      });
      expect(fail.ok).toBe(false);
      if (!fail.ok) expect(fail.code).toBe("invalid_booking_code");
    }
    const fifth = await createRoomBooking(testEnv, {
      roomId,
      title: "Guess 5",
      bookerName: "Bot",
      bookerEmail: "bot@abo.fi",
      startsAt: new Date("2027-03-11T14:00:00Z"),
      endsAt: new Date("2027-03-11T15:00:00Z"),
      bookingCode: "000000",
      sessionKey: "sess-brute",
      now: graceNow,
    });
    expect(fifth.ok).toBe(false);
    if (!fifth.ok) expect(fifth.code).toBe("rate_limited");

    // Even the valid code is blocked while locked out
    const blockedValid = await createRoomBooking(testEnv, {
      roomId,
      title: "Valid while locked",
      bookerName: "Bot",
      bookerEmail: "bot@abo.fi",
      startsAt: new Date("2027-03-11T14:00:00Z"),
      endsAt: new Date("2027-03-11T15:00:00Z"),
      bookingCode: rotated?.code,
      sessionKey: "sess-brute",
      now: graceNow,
    });
    expect(blockedValid.ok).toBe(false);
    if (!blockedValid.ok) expect(blockedValid.code).toBe("rate_limited");

    // 3. Purpose-only edit does NOT notify; title/time edit DOES notify
    const purposeEdit = await editRoomBooking(testEnv, {
      cancelCode: created.cancelCode,
      title: "Bastukväll",
      purpose: "Updated private note",
      startsAt,
      endsAt,
      now: graceNow,
    });
    expect(purposeEdit).toEqual({ ok: true, id: created.id, notified: false });

    expect(
      await editRoomBooking(testEnv, {
        cancelCode: created.cancelCode,
        title: "Bastukväll",
        purpose: "",
        startsAt,
        endsAt,
        now: graceNow,
      }),
    ).toEqual({ ok: true, id: created.id, notified: false });
    expect(
      await findBookingByCancelCode(testEnv, created.cancelCode ?? "", graceNow),
    ).toMatchObject({ purpose: "" });

    // Clearing a non-blank title is forbidden
    const clearTitle = await editRoomBooking(testEnv, {
      cancelCode: created.cancelCode,
      title: "   ",
      startsAt,
      endsAt,
      now: graceNow,
    });
    expect(clearTitle).toEqual({ ok: false, code: "title_required" });

    // Once booking has started, times are frozen but title/purpose can still be updated
    const duringBookingNow = new Date("2027-03-10T14:30:00Z");
    const moveStarted = await editRoomBooking(testEnv, {
      cancelCode: created.cancelCode,
      title: "Bastukväll",
      startsAt: new Date("2027-03-10T15:00:00Z"),
      endsAt: new Date("2027-03-10T17:00:00Z"),
      now: duringBookingNow,
    });
    expect(moveStarted).toEqual({ ok: false, code: "started_booking_times_frozen" });

    const renameStarted = await editRoomBooking(testEnv, {
      cancelCode: created.cancelCode,
      title: "Bastukväll (uppdaterad)",
      startsAt,
      endsAt,
      now: duringBookingNow,
    });
    expect(renameStarted).toEqual({ ok: true, id: created.id, notified: true });

    // Cancel code resolves upcoming booking and deletes it cleanly
    expect(
      await findBookingByCancelCode(testEnv, created.cancelCode ?? "", duringBookingNow),
    ).not.toBeNull();
    const cancelled = await cancelRoomBooking(testEnv, {
      cancelCode: created.cancelCode,
      now: duringBookingNow,
    });
    expect(cancelled).toEqual({ ok: true, id: created.id });
    expect(
      await findBookingByCancelCode(testEnv, created.cancelCode ?? "", duringBookingNow),
    ).toBeNull();
  });

  it("lists active member bookings and excludes staff-cancelled rows", async () => {
    const db = createDb(testEnv.DB);
    const now = new Date("2027-03-10T10:00:00Z");
    const roomId = "m1-member-room";
    await db
      .insert(bookableRooms)
      .values({ id: roomId, slug: roomId, nameSv: "Sal", bookingCodeHash: "", createdAt: now });
    const authorId = "m1_member1";
    await db.insert(roomBookings).values(
      ["confirmed", "cancelled"].map((status) => ({
        id: crypto.randomUUID(),
        roomId,
        authorId,
        bookerName: "Member",
        bookerEmail: "",
        status,
        createdAt: now,
        startsAt: now,
        endsAt: new Date(now.getTime() + 3600000),
      })),
    );
    expect(await listUpcomingBookingsForAuthor(testEnv, authorId, now)).toMatchObject([
      { status: "confirmed" },
    ]);
  });

  it("attendance + polls: enforces 429 lockout, non-member case-folding, present_at_end, CSV report, admin corrections, and room-gated poll voting", async () => {
    const db = createDb(testEnv.DB);
    const startAt = new Date("2027-04-01T15:00:00Z");
    const endAt = new Date("2027-04-01T17:00:00Z");
    const eventId = "m1_att_meeting";
    const slug = "m1-spring-meeting";
    const secret = "m1-totp-secret";

    await db.insert(attendanceEvents).values({
      id: eventId,
      slug,
      title: "Vårmöte 2027",
      description: "Stadgeenligt vårmöte",
      startAt,
      endAt,
      allowNonMembers: true,
      codeSecret: secret,
      codeValiditySeconds: 30,
      createdAt: startAt,
    });

    const t1 = new Date("2027-04-01T15:10:00Z");
    const code1 = await generateAttendanceTotp(secret, 30, t1.getTime());

    // 1. Attendance 5-attempt lockout returns 429 and refuses even valid code
    for (let i = 0; i < 4; i++) {
      const bad = await recordAttendanceChange(testEnv, {
        eventSlug: slug,
        code: "999999",
        type: "ENTER",
        userId: "m1_member1",
        sessionKey: "att-lock-sess",
        now: t1,
      });
      expect(bad.ok).toBe(false);
      if (!bad.ok) expect(bad.status).toBe(403);
    }
    const lockHit = await recordAttendanceChange(testEnv, {
      eventSlug: slug,
      code: "999999",
      type: "ENTER",
      userId: "m1_member1",
      sessionKey: "att-lock-sess",
      now: t1,
    });
    expect(lockHit.ok).toBe(false);
    if (!lockHit.ok) expect(lockHit.status).toBe(429);

    const lockedValid = await recordAttendanceChange(testEnv, {
      eventSlug: slug,
      code: code1,
      type: "ENTER",
      userId: "m1_member1",
      sessionKey: "att-lock-sess",
      now: t1,
    });
    expect(lockedValid.ok).toBe(false);
    if (!lockedValid.ok) expect(lockedValid.status).toBe(429);

    expect(
      await recordAttendanceChange(testEnv, {
        eventSlug: slug,
        code: code1,
        type: "LEAVE",
        nonMemberName: "Unknown guest",
        now: t1,
      }),
    ).toMatchObject({ ok: false, status: 409, code: "not_present" });
    expect(
      await testEnv.DB.prepare("SELECT id FROM attendance_non_members WHERE normalized_name=?")
        .bind("unknown guest")
        .first(),
    ).toBeNull();

    // 2. Member1 and case-folded guest check in
    const m1Enter = await recordAttendanceChange(testEnv, {
      eventSlug: slug,
      code: code1,
      type: "ENTER",
      userId: "m1_member1",
      now: t1,
    });
    expect(m1Enter.ok).toBe(true);

    const guestEnter = await recordAttendanceChange(testEnv, {
      eventSlug: slug,
      code: code1,
      type: "ENTER",
      nonMemberName: "Gäst Åbo",
      now: t1,
    });
    expect(guestEnter.ok).toBe(true);

    // Same guest with different casing gets 409 already_present
    const guestDup = await recordAttendanceChange(testEnv, {
      eventSlug: slug,
      code: code1,
      type: "ENTER",
      nonMemberName: "gäst åbo",
      now: new Date(t1.getTime() + 10_000),
    });
    expect(guestDup.ok).toBe(false);
    if (!guestDup.ok) expect(guestDup.status).toBe(409);

    expect(await getPresentCount(testEnv, eventId, new Date(t1.getTime() + 60_000))).toBe(2);

    // 3. Linked attendance poll: Member1 (in room) can vote; Member2 (not in room) gets not_present
    const pollId = "m1_room_poll";
    await db.insert(pollQuestions).values({
      id: pollId,
      questionSv: "Godkänns bokslutet?",
      restriction: "ordinary_members",
      allowMultiple: false,
      ended: false,
      publishedAt: new Date("2026-01-01T00:00:00Z"),
      createdAt: t1,
    });
    await db.insert(pollChoices).values([
      { id: "m1_c_yes", questionId: pollId, labelSv: "Ja", votes: 0, sortOrder: 1 },
      { id: "m1_c_no", questionId: pollId, labelSv: "Nej", votes: 0, sortOrder: 2 },
    ]);
    await db.insert(attendancePolls).values({
      id: "m1_ap_1",
      questionId: pollId,
      eventId,
    });

    const req = await getPollAttendanceRequirement(testEnv, pollId);
    expect(req).toEqual({
      required: true,
      eventId,
      eventSlug: slug,
      eventTitle: "Vårmöte 2027",
    });

    const actor1: AuthActor = {
      id: "m1_member1",
      isActive: true,
      isSuperuser: false,
      staffGroups: ["styrelse"],
      permissionProfile: "ordinary",
      hasActiveSubscription: true,
      archiveAccessEligible: true,
      twoFactorVerified: false,
    };
    const actor2: AuthActor = { ...actor1, id: "m1_member2", staffGroups: [] };

    // Because t1 is in 2027 (> Date.now()), check-in for live poll at Date.now() uses current time
    const liveNow = new Date();
    const liveCode = await generateAttendanceTotp(secret, 30, liveNow.getTime());
    await recordAttendanceChange(testEnv, {
      eventSlug: slug,
      code: liveCode,
      type: "LEAVE",
      userId: "m1_member1",
      now: new Date(liveNow.getTime() - 2_000),
    });
    // Actually Member1 has not entered at liveNow yet (t1 is in 2027); enter at liveNow
    const enterLive = await recordAttendanceChange(testEnv, {
      eventSlug: slug,
      code: liveCode,
      type: "ENTER",
      userId: "m1_member1",
      now: liveNow,
    });
    expect(enterLive.ok).toBe(true);

    // Member2 not present -> not_present
    expect(await castPollVote(testEnv, pollId, ["m1_c_yes"], actor2)).toEqual({
      ok: false,
      code: "not_present",
    });
    // Member1 present -> succeeds, second vote -> already_voted, choice_id stays NULL (secret ballot)
    expect(await castPollVote(testEnv, pollId, ["m1_c_yes"], actor1)).toEqual({ ok: true });
    expect(await castPollVote(testEnv, pollId, ["m1_c_no"], actor1)).toEqual({
      ok: false,
      code: "already_voted",
    });
    const secretBallotRow = await testEnv.DB.prepare(
      "SELECT choice_id FROM poll_votes WHERE question_id = ? AND user_id = ?",
    )
      .bind(pollId, actor1.id)
      .first<{ choice_id: string | null }>();
    expect(secretBallotRow).toEqual({ choice_id: null });

    // 4. Guest leaves BEFORE endAt -> present_at_end excludes guest, keeps Member1
    const t2 = new Date("2027-04-01T16:30:00Z");
    const code2 = await generateAttendanceTotp(secret, 30, t2.getTime());
    const guestLeave = await recordAttendanceChange(testEnv, {
      eventSlug: slug,
      code: code2,
      type: "LEAVE",
      nonMemberName: "Gäst Åbo",
      now: t2,
    });
    expect(guestLeave.ok).toBe(true);

    const atEnd = await getPresentAtEnd(testEnv, eventId);
    expect(atEnd.map((a) => a.key)).toEqual(["user-m1_member1"]);
    expect(await wasAttendeePresent(testEnv, eventId, { kind: "user", id: "m1_member1" })).toBe(
      true,
    );

    // Snapshot includes LEAVE tombstones
    const snap = await getLatestAttendanceSnapshot(testEnv, eventId);
    expect(snap.some((s) => s.type === "LEAVE" && !s.present)).toBe(true);

    // CSV report contains UTF-8 BOM, semicolon delimiter, Swedish headers, and actions
    const csv = await generateAttendanceReportCsv(testEnv, eventId);
    expect(csv?.startsWith("\ufeff")).toBe(true);
    expect(csv).toContain("Tid;Deltagare;Ändring;Typ");
    expect(csv).toContain(";M1 Member One;Anlände;Medlem");
    expect(csv).toContain(";Gäst Åbo;Lämnade;Icke-medlem");

    // Admin correction & deletion work cleanly
    if (guestLeave.ok) {
      expect(
        await correctAttendanceChange(testEnv, guestLeave.changeId, { changeType: 0 }),
      ).toEqual({
        ok: true,
      });
      expect(await deleteAttendanceChange(testEnv, guestLeave.changeId)).toEqual({ ok: true });
    }
  });
});
