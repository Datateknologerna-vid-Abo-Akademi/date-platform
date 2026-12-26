import { hashPassword, makeSignature } from "better-auth/crypto";
import { describe, expect, it } from "vitest";
import {
  attendanceChanges,
  attendanceEvents,
  attendanceNonMembers,
  attendancePolls,
} from "@/features/attendance/schema";
import {
  generateAttendancePollsReportCsv,
  getAttendanceDetailForRequest,
  getAttendanceDetailForVisitor,
  getAttendanceMeetingReportAdmin,
  listAttendancePollLinksAdminPage,
  preloadAttendanceCheckinContext,
  recordAttendanceChange,
} from "@/features/attendance/service";
import {
  ATTENDANCE_LOCKOUT_SECONDS,
  generateAttendanceTotp,
} from "@/features/attendance/validation";
import { pollChoices, pollQuestions } from "@/features/polls/schema";
import { createAuth } from "@/platform/auth";
import { readD1RateLimit } from "@/platform/auth/rate-limit";
import { account, session, user } from "@/platform/auth/schema";
import { getCurrentActor, resolveBetterAuthSessionCookieName } from "@/platform/auth/session";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { memberPermissions, permissions } from "@/platform/permissions/schema";
import { testEnv } from "./setup";

const SECRET = "attendance-fast-path-better-auth-secret-32b";

function makeEnv(overrides: Partial<PlatformEnv> = {}): PlatformEnv {
  return {
    ...(testEnv as unknown as PlatformEnv),
    BETTER_AUTH_SECRET: SECRET,
    BETTER_AUTH_URL: "https://date.example.org",
    PUBLIC_SITE_URL: "https://date.example.org",
    SIGNING_SECRET: "attendance-fast-path-signing-secret",
    ...overrides,
  };
}

async function buildSignedCookieHeader(env: PlatformEnv, token: string): Promise<Headers> {
  const cookieName = resolveBetterAuthSessionCookieName(env);
  const sig = await makeSignature(token, SECRET);
  return new Headers({ cookie: `${cookieName}=${encodeURIComponent(`${token}.${sig}`)}` });
}

describe("Attendance two-round-trip check-in and single-batch detail fast path", () => {
  it("matches getCurrentActor on a real Better Auth Set-Cookie, runs valid ENTER/LEAVE with waitUntil, and avoids auth_rate_limits writes on happy path", async () => {
    const env = makeEnv();
    const db = createDb(env.DB);
    const now = new Date();
    const runId = crypto.randomUUID().slice(0, 8);
    const email = `att-signin-${runId}@example.org`;
    const password = "AttendanceSignInPassword123!";
    const passwordHash = await hashPassword(password);
    const userId = `afp_live_${runId}`;
    const eventId = `afp_evt_${runId}`;
    const eventSlug = `afp-live-${runId}`;
    const secret = "AFPLIVESECRET2345672345672345672";

    await db.batch([
      db.insert(user).values({
        id: userId,
        name: "Live Attendance Member",
        email,
        emailVerified: true,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(account).values({
        id: `afp_acc_${runId}`,
        accountId: userId,
        providerId: "credential",
        userId,
        password: passwordHash,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(attendanceEvents).values({
        id: eventId,
        slug: eventSlug,
        title: "Live Cookie Meeting",
        description: "",
        startAt: new Date(now.getTime() - 60_000),
        endAt: new Date(now.getTime() + 3_600_000),
        allowNonMembers: false,
        codeSecret: secret,
        codeValiditySeconds: 30,
        createdAt: now,
      }),
    ]);

    const auth = createAuth(env);
    const signInResponse = await auth.api.signInEmail({
      body: { email, password },
      asResponse: true,
    });
    expect(signInResponse.ok).toBe(true);
    const cookiePair = signInResponse.headers.get("set-cookie")?.split(";")[0] ?? "";
    expect(cookiePair).toBeTruthy();
    const reqHeaders = new Headers({ cookie: cookiePair });

    const fullCurrent = await getCurrentActor(env, reqHeaders);
    const preloaded = await preloadAttendanceCheckinContext(env, reqHeaders, eventSlug, {
      clientIp: "198.51.100.10",
      now,
    });
    expect(fullCurrent?.actor.id).toBe(userId);
    expect(preloaded.actor).toEqual({ id: userId, name: "Live Attendance Member" });
    expect(preloaded.prefetched.lockoutBucket).toBeNull();
    expect(preloaded.prefetched.lockoutChecked).toBe(true);

    const code = await generateAttendanceTotp(secret, 30, now.getTime());
    const backgroundTasks: Promise<unknown>[] = [];
    const enterRes = await recordAttendanceChange(env, {
      eventSlug,
      code,
      type: "ENTER",
      userId: preloaded.actor?.id ?? null,
      sessionKey: `user:${userId}`,
      now: new Date(preloaded.evaluatedAtMs),
      prefetchedContext: preloaded.prefetched,
      waitUntil: (promise) => {
        backgroundTasks.push(promise);
      },
    });
    expect(enterRes.ok).toBe(true);
    expect(backgroundTasks).toHaveLength(1);
    await Promise.all(backgroundTasks);

    // Happy path with valid code and no prior failure leaves zero auth_rate_limits row.
    expect(await readD1RateLimit(env, `attendance:lockout:${eventId}:user:${userId}`)).toBeNull();

    // Detail reflects presence in one batch.
    const detailAfterEnter = await getAttendanceDetailForRequest(env, reqHeaders, eventSlug, {
      now,
      asOf: now,
    });
    expect(detailAfterEnter).toMatchObject({
      authenticated: true,
      isPresent: true,
      presentCount: 1,
      canSeeOverview: false,
      present: null,
      changes: null,
    });

    // Valid LEAVE succeeds and clears presence.
    const leaveTime = new Date(now.getTime() + 1_000);
    const leavePreload = await preloadAttendanceCheckinContext(env, reqHeaders, eventSlug, {
      clientIp: "198.51.100.10",
      now: leaveTime,
    });
    const leaveCode = await generateAttendanceTotp(secret, 30, leaveTime.getTime());
    const leaveRes = await recordAttendanceChange(env, {
      eventSlug,
      code: leaveCode,
      type: "LEAVE",
      userId: leavePreload.actor?.id ?? null,
      sessionKey: `user:${userId}`,
      now: new Date(leavePreload.evaluatedAtMs),
      prefetchedContext: leavePreload.prefetched,
    });
    expect(leaveRes.ok).toBe(true);

    const detailAfterLeave = await getAttendanceDetailForRequest(env, reqHeaders, eventSlug, {
      now: leaveTime,
      asOf: leaveTime,
    });
    expect(detailAfterLeave).toMatchObject({
      authenticated: true,
      isPresent: false,
      presentCount: 0,
    });
  });

  it("handles concurrent duplicate ENTER races with exact 1 accepted and 9 already_present", async () => {
    const env = makeEnv();
    const db = createDb(env.DB);
    const now = new Date();
    const runId = crypto.randomUUID().slice(0, 8);
    const userId = `afp_race_u_${runId}`;
    const token = `afp_race_t_${runId}`;
    const eventId = `afp_race_e_${runId}`;
    const eventSlug = `afp-race-${runId}`;
    const secret = "AFPRACESECRET2345672345672345672";

    await db.batch([
      db.insert(user).values({
        id: userId,
        name: "Race Member",
        email: `${userId}@example.org`,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(session).values({
        id: `s_${userId}`,
        token,
        userId,
        expiresAt: new Date(now.getTime() + 60_000),
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(attendanceEvents).values({
        id: eventId,
        slug: eventSlug,
        title: "Race Meeting",
        description: "",
        startAt: new Date(now.getTime() - 60_000),
        endAt: new Date(now.getTime() + 3_600_000),
        allowNonMembers: false,
        codeSecret: secret,
        codeValiditySeconds: 30,
        createdAt: now,
      }),
    ]);

    const headers = await buildSignedCookieHeader(env, token);
    const code = await generateAttendanceTotp(secret, 30, now.getTime());

    const results = await Promise.all(
      Array.from({ length: 10 }, async () => {
        const preloaded = await preloadAttendanceCheckinContext(env, headers, eventSlug, {
          clientIp: "198.51.100.20",
          now,
        });
        return recordAttendanceChange(env, {
          eventSlug,
          code,
          type: "ENTER",
          userId: preloaded.actor?.id ?? null,
          sessionKey: `user:${userId}`,
          now: new Date(preloaded.evaluatedAtMs),
          prefetchedContext: preloaded.prefetched,
        });
      }),
    );

    const accepted = results.filter((r) => r.ok);
    const rejected = results.filter((r) => !r.ok);
    expect(accepted).toHaveLength(1);
    expect(rejected).toHaveLength(9);
    expect(rejected.every((r) => !r.ok && r.status === 409 && r.code === "already_present")).toBe(
      true,
    );

    const changeRows = await env.DB.prepare(
      "SELECT id, change_type FROM attendance_changes WHERE event_id = ? AND user_id = ?",
    )
      .bind(eventId, userId)
      .all<{ id: string; change_type: number }>();
    expect(changeRows.results).toHaveLength(1);
    expect(changeRows.results[0]?.change_type).toBe(0);
  });

  it("enforces 5-attempt TOTP lockout, pre-rejects locked callers with zero D1 writes, and clears lockout on valid code after expiry", async () => {
    const env = makeEnv();
    const db = createDb(env.DB);
    const t0 = new Date("2027-08-01T12:00:00Z");
    const runId = crypto.randomUUID().slice(0, 8);
    const userId = `afp_lock_u_${runId}`;
    const token = `afp_lock_t_${runId}`;
    const eventId = `afp_lock_e_${runId}`;
    const eventSlug = `afp-lock-${runId}`;
    const secret = "AFPLOCKSECRET2345672345672345672";

    await db.batch([
      db.insert(user).values({
        id: userId,
        name: "Lockout Member",
        email: `${userId}@example.org`,
        isActive: true,
        createdAt: t0,
        updatedAt: t0,
      }),
      db.insert(session).values({
        id: `s_${userId}`,
        token,
        userId,
        expiresAt: new Date(t0.getTime() + 3_600_000),
        createdAt: t0,
        updatedAt: t0,
      }),
      db.insert(attendanceEvents).values({
        id: eventId,
        slug: eventSlug,
        title: "Lockout Meeting",
        description: "",
        startAt: new Date(t0.getTime() - 60_000),
        endAt: new Date(t0.getTime() + 3_600_000),
        allowNonMembers: false,
        codeSecret: secret,
        codeValiditySeconds: 30,
        createdAt: t0,
      }),
    ]);

    const headers = await buildSignedCookieHeader(env, token);
    const validAtT0 = await generateAttendanceTotp(secret, 30, t0.getTime());
    const wrongCode = validAtT0 === "000000" ? "999999" : "000000";

    const submit = async (code: string, now: Date) => {
      const preloaded = await preloadAttendanceCheckinContext(env, headers, eventSlug, {
        clientIp: "198.51.100.30",
        now,
      });
      return recordAttendanceChange(env, {
        eventSlug,
        code,
        type: "ENTER",
        userId: preloaded.actor?.id ?? null,
        sessionKey: `user:${userId}`,
        now: new Date(preloaded.evaluatedAtMs),
        prefetchedContext: preloaded.prefetched,
      });
    };

    for (let i = 0; i < 4; i++) {
      expect(await submit(wrongCode, t0)).toEqual({
        ok: false,
        status: 403,
        code: "invalid_code",
      });
    }
    const fifth = await submit(wrongCode, t0);
    expect(fifth).toMatchObject({ ok: false, status: 429, code: "rate_limited" });

    const lockoutKey = `attendance:lockout:${eventId}:user:${userId}`;
    const bucketBefore = await readD1RateLimit(env, lockoutKey);
    expect(bucketBefore?.count).toBe(5);

    // 6th attempt with VALID code is pre-rejected in Batch 1 with zero D1 writes (count stays 5).
    const preloadedLocked = await preloadAttendanceCheckinContext(env, headers, eventSlug, {
      clientIp: "198.51.100.30",
      now: t0,
    });
    expect(preloadedLocked.prefetched.lockoutBucket?.count).toBe(5);
    const blockedValid = await recordAttendanceChange(env, {
      eventSlug,
      code: validAtT0,
      type: "ENTER",
      userId: preloadedLocked.actor?.id ?? null,
      sessionKey: `user:${userId}`,
      now: new Date(preloadedLocked.evaluatedAtMs),
      prefetchedContext: preloadedLocked.prefetched,
    });
    expect(blockedValid).toMatchObject({ ok: false, status: 429, code: "rate_limited" });

    const bucketAfter = await readD1RateLimit(env, lockoutKey);
    expect(bucketAfter?.count).toBe(5);

    // After lockout expires, valid code succeeds and clears the auth_rate_limits row in Batch 2.
    const t1 = new Date(t0.getTime() + (ATTENDANCE_LOCKOUT_SECONDS + 5) * 1000);
    const validAtT1 = await generateAttendanceTotp(secret, 30, t1.getTime());
    const recovered = await submit(validAtT1, t1);
    expect(recovered.ok).toBe(true);
    expect(await readD1RateLimit(env, lockoutKey)).toBeNull();
  });

  it("handles atomic guest check-in, concurrent new-guest races, unknown guest LEAVE, and single-batch detail visibility", async () => {
    const env = makeEnv();
    const db = createDb(env.DB);
    const now = new Date();
    const runId = crypto.randomUUID().slice(0, 8);
    const openEventId = `afp_open_e_${runId}`;
    const openSlug = `afp-open-${runId}`;
    const membersEventId = `afp_mem_e_${runId}`;
    const membersSlug = `afp-mem-${runId}`;
    const staffUserId = `afp_staff_${runId}`;
    const staffToken = `afp_staff_t_${runId}`;
    const expiredUserId = `afp_exp_${runId}`;
    const expiredToken = `afp_exp_t_${runId}`;
    const secret = "AFPGUESTSECRET234567234567234567";

    await db.batch([
      db
        .insert(permissions)
        .values({
          key: "attendance.event.view",
          area: "attendance",
          resource: "event",
          action: "view",
          label: "View attendance events",
          description: "",
          kind: "action",
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing(),
      db.insert(user).values([
        {
          id: staffUserId,
          name: "Staff Viewer",
          email: `${staffUserId}@example.org`,
          isActive: true,
          twoFactorEnabled: true,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: expiredUserId,
          name: "Expired Session Member",
          email: `${expiredUserId}@example.org`,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
      ]),
      db.insert(memberPermissions).values({
        userId: staffUserId,
        permissionKey: "attendance.event.view",
        grantedAt: now,
      }),
      db.insert(session).values([
        {
          id: `s_${staffUserId}`,
          token: staffToken,
          userId: staffUserId,
          expiresAt: new Date(now.getTime() + 60_000),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: `s_${expiredUserId}`,
          token: expiredToken,
          userId: expiredUserId,
          expiresAt: new Date(now.getTime() - 10_000),
          createdAt: now,
          updatedAt: now,
        },
      ]),
      db.insert(attendanceEvents).values([
        {
          id: openEventId,
          slug: openSlug,
          title: "Open Guest Meeting",
          description: "",
          startAt: new Date(now.getTime() - 60_000),
          endAt: new Date(now.getTime() + 3_600_000),
          allowNonMembers: true,
          codeSecret: secret,
          codeValiditySeconds: 30,
          createdAt: now,
        },
        {
          id: membersEventId,
          slug: membersSlug,
          title: "Members Only Meeting",
          description: "",
          startAt: new Date(now.getTime() - 60_000),
          endAt: new Date(now.getTime() + 3_600_000),
          allowNonMembers: false,
          codeSecret: secret,
          codeValiditySeconds: 30,
          createdAt: now,
        },
      ]),
    ]);

    const code = await generateAttendanceTotp(secret, 30, now.getTime());

    // Unknown guest LEAVE must fail with 409 not_present and create no guest row.
    const leavePreload = await preloadAttendanceCheckinContext(env, new Headers(), openSlug, {
      clientIp: "198.51.100.40",
      nonMemberName: `Ghost Guest ${runId}`,
      now,
    });
    expect(
      await recordAttendanceChange(env, {
        eventSlug: openSlug,
        code,
        type: "LEAVE",
        userId: null,
        nonMemberName: `Ghost Guest ${runId}`,
        sessionKey: "ip:198.51.100.40",
        now: new Date(leavePreload.evaluatedAtMs),
        prefetchedContext: leavePreload.prefetched,
      }),
    ).toEqual({ ok: false, status: 409, code: "not_present" });

    // Concurrent new guest ENTER race: exact 1 accepted, 5 already_present.
    const guestName = `Gäst FastPath ${runId}`;
    const guestRace = await Promise.all(
      Array.from({ length: 6 }, async (_, idx) => {
        const preloaded = await preloadAttendanceCheckinContext(env, new Headers(), openSlug, {
          clientIp: `198.51.100.${50 + idx}`,
          nonMemberName: idx % 2 === 0 ? guestName : guestName.toLowerCase(),
          now,
        });
        return recordAttendanceChange(env, {
          eventSlug: openSlug,
          code,
          type: "ENTER",
          userId: null,
          nonMemberName: idx % 2 === 0 ? guestName : guestName.toLowerCase(),
          sessionKey: `ip:198.51.100.${50 + idx}`,
          now: new Date(preloaded.evaluatedAtMs),
          prefetchedContext: preloaded.prefetched,
        });
      }),
    );
    expect(guestRace.filter((r) => r.ok)).toHaveLength(1);
    expect(guestRace.filter((r) => !r.ok && r.code === "already_present")).toHaveLength(5);

    // Anonymous detail on open event exposes count only (never named roster).
    const anonOpenDetail = await getAttendanceDetailForRequest(env, new Headers(), openSlug, {
      now,
      asOf: now,
    });
    expect(anonOpenDetail).toMatchObject({
      authenticated: false,
      isPresent: null,
      presentCount: 1,
      canSeeOverview: false,
      present: null,
      changes: null,
    });

    // Expired session on members-only event gets hidden count/roster.
    const expiredHeaders = await buildSignedCookieHeader(env, expiredToken);
    const expiredMembersDetail = await getAttendanceDetailForRequest(
      env,
      expiredHeaders,
      membersSlug,
      { now, asOf: now },
    );
    expect(expiredMembersDetail).toMatchObject({
      authenticated: false,
      isPresent: null,
      presentCount: null,
      canSeeOverview: false,
      present: null,
      changes: null,
    });

    // Staff with attendance.event.view gets full overview (present roster + changes).
    const staffHeaders = await buildSignedCookieHeader(env, staffToken);
    const staffDetail = await getAttendanceDetailForRequest(env, staffHeaders, openSlug, {
      now,
      asOf: now,
    });
    expect(staffDetail?.canSeeOverview).toBe(true);
    expect(staffDetail?.presentCount).toBe(1);
    expect(staffDetail?.present).toHaveLength(1);
    expect(staffDetail?.changes).toHaveLength(1);

    // Direct getAttendanceDetailForVisitor also returns single-batch overview for staff.
    const visitorOverview = await getAttendanceDetailForVisitor(
      env,
      openSlug,
      {
        id: staffUserId,
        isActive: true,
        isSuperuser: false,
        staffGroups: [],
        permissions: new Set(["attendance.event.view"]),
        hasActiveSubscription: true,
        archiveAccessEligible: false,
        twoFactorEnabled: true,
        twoFactorVerified: true,
        staffMfaSatisfied: true,
      },
      now,
    );
    expect(visitorOverview?.canSeeOverview).toBe(true);
    expect(visitorOverview?.presentCount).toBe(1);
  });

  it("batches >50 linked polls in reports and paginates poll links via runBatchedPaginatedQuery", async () => {
    const env = makeEnv();
    const db = createDb(env.DB);
    const now = new Date();
    const runId = crypto.randomUUID().slice(0, 8);
    const eventId = `afp_many_e_${runId}`;
    const pollCount = 55;

    await db.insert(attendanceEvents).values({
      id: eventId,
      slug: `afp-many-${runId}`,
      title: "Many Polls Meeting",
      description: "",
      startAt: now,
      allowNonMembers: true,
      codeSecret: "AFPMANYSECRET2345672345672345672",
      codeValiditySeconds: 30,
      createdAt: now,
    });

    for (let offset = 0; offset < pollCount; offset += 10) {
      const end = Math.min(pollCount, offset + 10);
      const qRows = [];
      const cRows = [];
      const lRows = [];
      for (let i = offset; i < end; i++) {
        const qId = `afp_mp_${runId}_${i}`;
        qRows.push({
          id: qId,
          questionSv: `Many Poll ${i}`,
          restriction: "voting_members" as const,
          allowMultiple: false,
          showResults: true,
          ended: true,
          createdAt: new Date(now.getTime() + i * 1000),
        });
        cRows.push({
          id: `${qId}_c1`,
          questionId: qId,
          labelSv: "Ja",
          votes: i + 1,
          sortOrder: 0,
        });
        lRows.push({
          id: `afp_ml_${runId}_${i}`,
          eventId,
          questionId: qId,
        });
      }
      await db.batch([
        db.insert(pollQuestions).values(qRows),
        db.insert(pollChoices).values(cRows),
        db.insert(attendancePolls).values(lRows),
      ]);
    }

    const report = await getAttendanceMeetingReportAdmin(env, eventId, { includePolls: true });
    expect(report?.polls).toHaveLength(pollCount);
    expect(report?.polls[54]?.ballots).toBe(55);

    const csv = await generateAttendancePollsReportCsv(env, eventId);
    expect(csv?.trim().split("\n")).toHaveLength(pollCount + 1);

    const linksPage = await listAttendancePollLinksAdminPage(env, {
      query: `afp-many-${runId}`,
      page: 1,
      pageSize: 20,
    });
    expect(linksPage.totalCount).toBe(pollCount);
    expect(linksPage.items).toHaveLength(20);
    expect(linksPage.totalPages).toBe(3);

    // Out-of-bounds page clamps cleanly to last page.
    const clampedPage = await listAttendancePollLinksAdminPage(env, {
      query: `afp-many-${runId}`,
      page: 99,
      pageSize: 20,
    });
    expect(clampedPage.page).toBe(3);
    expect(clampedPage.items).toHaveLength(15);

    // Ensure no leftover stray attendance changes for this event.
    const countRow = await env.DB.prepare(
      "SELECT COUNT(*) AS total FROM attendance_changes WHERE event_id = ?",
    )
      .bind(eventId)
      .first<{ total: number }>();
    expect(Number(countRow?.total ?? 0)).toBe(0);
    expect(attendanceChanges.eventId.name).toBe("event_id");
  });

  it("rejects duplicate ENTER and keeps timeline monotonic when concurrent isolates have clock skew", async () => {
    const db = createDb(testEnv.DB);
    const runId = crypto.randomUUID().slice(0, 8);
    const eventId = `afp_skew_${runId}`;
    const slug = `afp-skew-${runId}`;
    const secret = "AFPSKEWSECRET2345672345672345672";
    const baseMs = Date.now();
    const userId = `afp_skew_user_${runId}`;

    await db.batch([
      db.insert(user).values({
        id: userId,
        name: "Clock Skew Member",
        email: `skew-${runId}@example.org`,
        username: `skew_${runId}`,
        emailVerified: true,
        isActive: true,
        isSuperuser: false,
        createdAt: new Date(baseMs),
        updatedAt: new Date(baseMs),
      }),
      db.insert(attendanceEvents).values({
        id: eventId,
        slug,
        title: "Clock Skew Meeting",
        description: "",
        startAt: new Date(baseMs - 60_000),
        allowNonMembers: false,
        codeSecret: secret,
        codeValiditySeconds: 30,
        createdAt: new Date(baseMs),
      }),
    ]);

    const code = await generateAttendanceTotp(secret, 30, baseMs);
    const tLater = new Date(baseMs + 50);
    const tEarlier = new Date(baseMs);

    // Isolate B commits ENTER at t+50ms first.
    const first = await recordAttendanceChange(testEnv, {
      eventSlug: slug,
      code,
      type: "ENTER",
      userId,
      now: tLater,
    });
    expect(first.ok).toBe(true);

    // Isolate A arrives with an earlier clock (t+0ms) for the same ENTER: must be rejected.
    const dupSkewed = await recordAttendanceChange(testEnv, {
      eventSlug: slug,
      code,
      type: "ENTER",
      userId,
      now: tEarlier,
    });
    expect(dupSkewed).toEqual({ ok: false, status: 409, code: "already_present" });

    // Isolate C arrives to LEAVE with an earlier clock (t+10ms): must succeed with monotonic timestamp > t+50ms
    // AND broadcast the exact committed monotonic timestamp over WebSocket.
    const broadcastedPayloads: Array<{ timestamp?: string; type?: string }> = [];
    const broadcastCaptureEnv = {
      ...testEnv,
      EVENT_ROOM: {
        getByName: () => ({
          broadcastAttendanceChange: async (payload: { timestamp?: string; type?: string }) => {
            broadcastedPayloads.push(payload);
          },
        }),
      },
    } as unknown as PlatformEnv;

    const leaveSkewed = await recordAttendanceChange(broadcastCaptureEnv, {
      eventSlug: slug,
      code,
      type: "LEAVE",
      userId,
      now: new Date(baseMs + 10),
    });
    expect(leaveSkewed.ok).toBe(true);

    const rows = await testEnv.DB.prepare(
      "SELECT change_type, timestamp FROM attendance_changes WHERE event_id = ? AND user_id = ? ORDER BY timestamp ASC, id ASC",
    )
      .bind(eventId, userId)
      .all<{ change_type: number; timestamp: number }>();
    expect(rows.results).toHaveLength(2);
    expect(rows.results?.[0]?.change_type).toBe(0);
    expect(rows.results?.[1]?.change_type).toBe(1);
    expect(Number(rows.results?.[1]?.timestamp)).toBeGreaterThan(
      Number(rows.results?.[0]?.timestamp),
    );
    expect(broadcastedPayloads).toHaveLength(1);
    expect(broadcastedPayloads[0]?.timestamp).toBe(
      new Date(Number(rows.results?.[1]?.timestamp)).toISOString(),
    );
  });

  it("prevents member/guest identity corruption and enforces concurrent lockouts atomically in Batch 2", async () => {
    const env = makeEnv();
    const db = createDb(env.DB);
    const runId = crypto.randomUUID().slice(0, 8);
    const now = new Date();
    const eventId = `afp_guard_${runId}`;
    const slug = `afp-guard-${runId}`;
    const secret = "AFPGUARDSECRET234567234567234567";
    const memberId = `afp_guard_member_${runId}`;
    const guestId = `afp_guard_guest_${runId}`;
    const guestName = `Existing Guest ${runId}`;
    const sessionToken = `afp_guard_tok_${runId}`;

    await db.batch([
      db.insert(user).values({
        id: memberId,
        name: "Authenticated Member",
        email: `afp-guard-${runId}@example.org`,
        username: `afp_guard_${runId}`,
        emailVerified: true,
        isActive: true,
        isSuperuser: false,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(session).values({
        id: `afp_guard_sess_${runId}`,
        token: sessionToken,
        userId: memberId,
        expiresAt: new Date(now.getTime() + 86_400_000),
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(attendanceEvents).values({
        id: eventId,
        slug,
        title: "Guard Regression Meeting",
        description: "",
        startAt: new Date(now.getTime() - 60_000),
        allowNonMembers: true,
        codeSecret: secret,
        codeValiditySeconds: 30,
        createdAt: now,
      }),
      db.insert(attendanceNonMembers).values({
        id: guestId,
        name: guestName,
        normalizedName: guestName.toLowerCase(),
      }),
    ]);

    const cookieName = resolveBetterAuthSessionCookieName(env);
    const sig = await makeSignature(sessionToken, SECRET);
    const headers = new Headers({
      cookie: `${cookieName}=${encodeURIComponent(`${sessionToken}.${sig}`)}`,
    });
    const validCode = await generateAttendanceTotp(secret, 30, now.getTime());

    // 1. Authenticated member submits a request that also carries an existing guest's name.
    const preloadedWithGuest = await preloadAttendanceCheckinContext(env, headers, slug, {
      nonMemberName: guestName,
      now,
    });
    expect(preloadedWithGuest.actor?.id).toBe(memberId);
    expect(preloadedWithGuest.prefetched.existingNonMember).toBeNull();

    const memberRes = await recordAttendanceChange(env, {
      eventSlug: slug,
      code: validCode,
      type: "ENTER",
      userId: memberId,
      nonMemberName: guestName,
      prefetchedContext: preloadedWithGuest.prefetched,
      now,
    });
    expect(memberRes.ok).toBe(true);

    const memberChangeRow = await env.DB.prepare(
      "SELECT user_id, non_member_id FROM attendance_changes WHERE event_id = ? AND user_id = ?",
    )
      .bind(eventId, memberId)
      .first<{ user_id: string | null; non_member_id: string | null }>();
    expect(memberChangeRow).toEqual({ user_id: memberId, non_member_id: null });

    // Guest can still check in independently, and deleting the guest must not cascade-delete the member's check-in.
    const guestRes = await recordAttendanceChange(env, {
      eventSlug: slug,
      code: validCode,
      type: "ENTER",
      nonMemberName: guestName,
      now,
    });
    expect(guestRes.ok).toBe(true);

    await env.DB.prepare("DELETE FROM attendance_non_members WHERE id = ?").bind(guestId).run();
    const memberAfterGuestDelete = await env.DB.prepare(
      "SELECT id FROM attendance_changes WHERE event_id = ? AND user_id = ?",
    )
      .bind(eventId, memberId)
      .first<{ id: string }>();
    expect(memberAfterGuestDelete?.id).toBeTruthy();

    // 2. Concurrent lockout established between Batch 1 preload and Batch 2 write:
    //    stale preloaded context with a valid TOTP must be rejected with 429 and MUST NOT clear the lockout.
    const stalePreload = await preloadAttendanceCheckinContext(env, headers, slug, { now });
    expect(stalePreload.prefetched.lockoutBucket).toBeNull();

    const wrongCode = validCode === "000000" ? "999999" : "000000";
    for (let i = 0; i < 5; i++) {
      await recordAttendanceChange(env, {
        eventSlug: slug,
        code: wrongCode,
        type: "LEAVE",
        userId: memberId,
        now,
      });
    }

    const racedValidLeave = await recordAttendanceChange(env, {
      eventSlug: slug,
      code: validCode,
      type: "LEAVE",
      userId: memberId,
      prefetchedContext: stalePreload.prefetched,
      now,
    });
    expect(racedValidLeave.ok).toBe(false);
    if (!racedValidLeave.ok) {
      expect(racedValidLeave.status).toBe(429);
      expect(racedValidLeave.code).toBe("rate_limited");
    }

    // Lockout row must still be intact in auth_rate_limits and member must still only have 1 ENTER row.
    const lockoutRow = await env.DB.prepare(
      "SELECT count, reset_at FROM auth_rate_limits WHERE key = ?",
    )
      .bind(`attendance:lockout:${eventId}:user:${memberId}`)
      .first<{ count: number; reset_at: number }>();
    expect(Number(lockoutRow?.count ?? 0)).toBeGreaterThanOrEqual(5);
    expect(Number(lockoutRow?.reset_at ?? 0)).toBeGreaterThan(now.getTime());

    const memberChangesCount = await env.DB.prepare(
      "SELECT COUNT(*) AS total FROM attendance_changes WHERE event_id = ? AND user_id = ?",
    )
      .bind(eventId, memberId)
      .first<{ total: number }>();
    expect(Number(memberChangesCount?.total ?? 0)).toBe(1);

    // 3. New guest ENTER under concurrent IP lockout must return 429 and leave
    //    ZERO orphan rows in attendance_non_members.
    const guestIp = `198.51.100.${Math.floor(Math.random() * 200) + 10}`;
    const orphanGuestName = `Locked New Guest ${runId}`;
    const staleGuestPreload = await preloadAttendanceCheckinContext(env, new Headers(), slug, {
      clientIp: guestIp,
      nonMemberName: orphanGuestName,
      now,
    });
    expect(staleGuestPreload.prefetched.lockoutBucket).toBeNull();

    // Establish concurrent IP lockout via 5 invalid codes.
    for (let i = 0; i < 5; i++) {
      await recordAttendanceChange(env, {
        eventSlug: slug,
        code: wrongCode,
        type: "ENTER",
        nonMemberName: orphanGuestName,
        sessionKey: `ip:${guestIp}`,
        now,
      });
    }

    const racedNewGuestEnter = await recordAttendanceChange(env, {
      eventSlug: slug,
      code: validCode,
      type: "ENTER",
      nonMemberName: orphanGuestName,
      sessionKey: `ip:${guestIp}`,
      prefetchedContext: staleGuestPreload.prefetched,
      now,
    });
    expect(racedNewGuestEnter.ok).toBe(false);
    if (!racedNewGuestEnter.ok) {
      expect(racedNewGuestEnter.status).toBe(429);
      expect(racedNewGuestEnter.code).toBe("rate_limited");
    }
    const orphanGuestRow = await env.DB.prepare(
      "SELECT id FROM attendance_non_members WHERE normalized_name = ?",
    )
      .bind(orphanGuestName.toLowerCase())
      .first<{ id: string }>();
    expect(orphanGuestRow).toBeNull();

    // 4. Unknown guest LEAVE with a stale non-locked counter while a concurrent
    //    lockout is active must return 429 and MUST NOT clear the lockout row.
    const staleNonLockedContext = {
      ...staleGuestPreload.prefetched,
      lockoutBucket: {
        key: `attendance:lockout:${eventId}:ip:${guestIp}`,
        count: 2,
        resetAtMs: now.getTime() + 60_000,
      },
      lockoutChecked: true,
    };
    const racedUnknownGuestLeave = await recordAttendanceChange(env, {
      eventSlug: slug,
      code: validCode,
      type: "LEAVE",
      nonMemberName: `Unknown Guest ${runId}`,
      sessionKey: `ip:${guestIp}`,
      prefetchedContext: staleNonLockedContext,
      now,
    });
    expect(racedUnknownGuestLeave.ok).toBe(false);
    if (!racedUnknownGuestLeave.ok) {
      expect(racedUnknownGuestLeave.status).toBe(429);
      expect(racedUnknownGuestLeave.code).toBe("rate_limited");
    }
    const ipLockoutRow = await env.DB.prepare(
      "SELECT count, reset_at FROM auth_rate_limits WHERE key = ?",
    )
      .bind(`attendance:lockout:${eventId}:ip:${guestIp}`)
      .first<{ count: number; reset_at: number }>();
    expect(Number(ipLockoutRow?.count ?? 0)).toBeGreaterThanOrEqual(5);
    expect(Number(ipLockoutRow?.reset_at ?? 0)).toBeGreaterThan(now.getTime());
  });
});
