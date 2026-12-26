import { hashPassword, makeSignature } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  bookableRooms,
  bookingSettings,
  roomBookings,
  roomClosures,
} from "@/features/booking/schema";
import {
  AUTHENTICATED_BOOKING_RATE_LIMIT,
  authenticatedBookingRateLimitKey,
  createRoomBooking,
  findBookingByCancelCode,
  getBookableRoomById,
  getBookingByCancelCodePublic,
  getRoomBookingPageForRequest,
  listBookableRoomsAdminPage,
  listRoomBookingsAdminPage,
  preloadCreateRoomBookingContext,
  resolvePreloadedBookingRateLimit,
  roomUnlockCookieName,
  rotateRoomCode,
  unlockRoom,
} from "@/features/booking/service";
import { deriveBookingCancelCode, hashBookingCancelCode } from "@/features/booking/validation";
import { ctfEvents, ctfFlags, ctfPostMortems } from "@/features/ctf/schema";
import {
  CTF_GUESS_RATE_LIMIT,
  ctfGuessRateLimitKey,
  getPublishedCtfBySlug,
  getPublishedCtfBySlugForRequest,
  getPublishedCtfFlag,
  getPublishedCtfFlagForRequest,
  listCtfGuessesAdminPage,
  preloadCtfGuessContext,
  resolvePreloadedCtfGuessRateLimit,
  submitCtfFlagGuess,
} from "@/features/ctf/service";
import { createAuth } from "@/platform/auth";
import { readD1RateLimit } from "@/platform/auth/rate-limit";
import { account, session, user } from "@/platform/auth/schema";
import {
  getCurrentActor,
  resolveBetterAuthSessionCookieName,
  UnauthorizedError,
} from "@/platform/auth/session";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { testEnv } from "./setup";

const SECRET = "booking-ctf-fast-path-secret-32-bytes";

function makeEnv(overrides: Partial<PlatformEnv> = {}): PlatformEnv {
  return {
    ...(testEnv as unknown as PlatformEnv),
    BETTER_AUTH_SECRET: SECRET,
    BETTER_AUTH_URL: "https://date.example.org",
    PUBLIC_SITE_URL: "https://date.example.org",
    SIGNING_SECRET: "booking-ctf-fast-path-signing-secret",
    ...overrides,
  };
}

async function buildSignedCookieHeader(
  env: PlatformEnv,
  token: string,
  extraCookies: string[] = [],
): Promise<Headers> {
  const cookieName = resolveBetterAuthSessionCookieName(env);
  const sig = await makeSignature(token, SECRET);
  const parts = [`${cookieName}=${encodeURIComponent(`${token}.${sig}`)}`, ...extraCookies];
  return new Headers({ cookie: parts.join("; ") });
}

function wrapDbCounter(env: PlatformEnv) {
  let batchCalls = 0;
  let prepareCalls = 0;
  const wrappedDb = new Proxy(env.DB, {
    get(target, prop, receiver) {
      if (prop === "batch") {
        return (...args: Parameters<D1Database["batch"]>) => {
          batchCalls += 1;
          return target.batch(...args);
        };
      }
      if (prop === "prepare") {
        return (...args: Parameters<D1Database["prepare"]>) => {
          prepareCalls += 1;
          return target.prepare(...args);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return {
    env: { ...env, DB: wrappedDb },
    counts: () => ({ batchCalls, prepareCalls }),
    reset: () => {
      batchCalls = 0;
      prepareCalls = 0;
    },
  };
}

describe("Booking fast-path runtime (2-RT create, 1-RT page, fast cancel-code miss)", () => {
  it("creates authenticated bookings in 2 D1 batches with folded rate-limit, 0-write 21st rejection, and waitUntil", async () => {
    const baseEnv = makeEnv();
    const db = createDb(baseEnv.DB);
    const now = new Date();
    const runId = crypto.randomUUID().slice(0, 8);
    const userId = `bfp_user_${runId}`;
    const email = `bfp-${runId}@example.org`;
    const password = "BookingFastPathPassword123!";
    const passwordHash = await hashPassword(password);
    const roomId = `bfp_room_${runId}`;

    await db.batch([
      db.insert(user).values({
        id: userId,
        name: "Booking Fast User",
        email,
        emailVerified: true,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(account).values({
        id: `bfp_acc_${runId}`,
        accountId: userId,
        providerId: "credential",
        userId,
        password: passwordHash,
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(bookableRooms).values({
        id: roomId,
        slug: `bfp-room-${runId}`,
        nameSv: "Fast Path Room",
        isActive: true,
        createdAt: now,
      }),
    ]);

    // Real Better Auth signInEmail Set-Cookie must match preloadCreateRoomBookingContext.
    const auth = createAuth(baseEnv);
    const signInRes = await auth.api.signInEmail({
      body: { email, password },
      asResponse: true,
    });
    expect(signInRes.ok).toBe(true);
    const cookiePair = (signInRes.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const headers = new Headers({ cookie: cookiePair });
    const fullActor = await getCurrentActor(baseEnv, headers);
    expect(fullActor?.actor.id).toBe(userId);

    const counted = wrapDbCounter(baseEnv);
    const pendingWaitUntil: Promise<unknown>[] = [];
    const waitUntil = (promise: Promise<unknown>) => {
      pendingWaitUntil.push(promise);
    };

    // First 20 non-overlapping authenticated bookings succeed; each takes 2 D1 batches.
    for (let i = 0; i < AUTHENTICATED_BOOKING_RATE_LIMIT; i++) {
      const startsAt = new Date(now.getTime() + (i + 2) * 3_600_000);
      const endsAt = new Date(startsAt.getTime() + 1_800_000);
      counted.reset();
      const preloaded = await preloadCreateRoomBookingContext(
        counted.env,
        headers,
        { roomId, startsAt, endsAt },
        { now },
      );
      expect(preloaded.actor?.id).toBe(userId);
      const { rule, alreadyRateLimited } = resolvePreloadedBookingRateLimit(preloaded);
      expect(alreadyRateLimited).toBeNull();

      const res = await createRoomBooking(counted.env, {
        roomId,
        title: `Slot ${i}`,
        bookerName: preloaded.actor?.name ?? "",
        bookerEmail: preloaded.actor?.email ?? "",
        startsAt,
        endsAt,
        authorId: preloaded.actor?.id ?? null,
        now: new Date(preloaded.evaluatedAtMs),
        prefetchedContext: preloaded.prefetched,
        atomicRateLimitRule: rule,
        alreadyRateLimited,
        waitUntil,
      });
      expect(res.ok).toBe(true);
      expect(counted.counts().batchCalls).toBe(2);
    }

    await Promise.all(pendingWaitUntil);

    const bucketKey = authenticatedBookingRateLimitKey(userId);
    const bucketBefore = await readD1RateLimit(baseEnv, bucketKey);
    expect(bucketBefore?.count).toBe(AUTHENTICATED_BOOKING_RATE_LIMIT);

    // 21st attempt is pre-rejected after Batch 1 with 0 D1 writes (1 batch total, count unchanged).
    counted.reset();
    const startsAt21 = new Date(now.getTime() + 40 * 3_600_000);
    const endsAt21 = new Date(startsAt21.getTime() + 1_800_000);
    const preloaded21 = await preloadCreateRoomBookingContext(
      counted.env,
      headers,
      { roomId, startsAt: startsAt21, endsAt: endsAt21 },
      { now },
    );
    const resolved21 = resolvePreloadedBookingRateLimit(preloaded21);
    expect(resolved21.alreadyRateLimited).not.toBeNull();

    const res21 = await createRoomBooking(counted.env, {
      roomId,
      title: "Slot 21",
      bookerName: preloaded21.actor?.name ?? "",
      bookerEmail: preloaded21.actor?.email ?? "",
      startsAt: startsAt21,
      endsAt: endsAt21,
      authorId: preloaded21.actor?.id ?? null,
      now: new Date(preloaded21.evaluatedAtMs),
      prefetchedContext: preloaded21.prefetched,
      atomicRateLimitRule: resolved21.rule,
      alreadyRateLimited: resolved21.alreadyRateLimited,
      waitUntil,
    });
    expect(res21.ok).toBe(false);
    if (!res21.ok) {
      expect(res21.code).toBe("rate_limited");
    }
    expect(counted.counts().batchCalls).toBe(1);

    const bucketAfter = await readD1RateLimit(baseEnv, bucketKey);
    expect(bucketAfter?.count).toBe(AUTHENTICATED_BOOKING_RATE_LIMIT);
  });

  it("handles concurrent overlapping booking races so exact 1 succeeds and others get overlaps_existing", async () => {
    const env = makeEnv();
    const db = createDb(env.DB);
    const now = new Date("2028-04-11T09:00:00Z");
    const runId = crypto.randomUUID().slice(0, 8);
    const roomId = `bfp_race_room_${runId}`;
    const userA = `bfp_race_a_${runId}`;
    const userB = `bfp_race_b_${runId}`;
    const tokA = `bfp_race_ta_${runId}`;
    const tokB = `bfp_race_tb_${runId}`;

    await db.batch([
      db.insert(bookableRooms).values({
        id: roomId,
        slug: `bfp-race-${runId}`,
        nameSv: "Race Room",
        isActive: true,
        createdAt: now,
      }),
      db.insert(user).values([
        {
          id: userA,
          name: "Racer A",
          email: `${userA}@example.org`,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: userB,
          name: "Racer B",
          email: `${userB}@example.org`,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
      ]),
      db.insert(session).values([
        {
          id: `s_${userA}`,
          token: tokA,
          userId: userA,
          expiresAt: new Date(now.getTime() + 60_000),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: `s_${userB}`,
          token: tokB,
          userId: userB,
          expiresAt: new Date(now.getTime() + 60_000),
          createdAt: now,
          updatedAt: now,
        },
      ]),
    ]);

    const startsAt = new Date("2028-04-11T12:00:00Z");
    const endsAt = new Date("2028-04-11T14:00:00Z");
    const [headersA, headersB] = await Promise.all([
      buildSignedCookieHeader(env, tokA),
      buildSignedCookieHeader(env, tokB),
    ]);

    const [preA, preB] = await Promise.all([
      preloadCreateRoomBookingContext(env, headersA, { roomId, startsAt, endsAt }, { now }),
      preloadCreateRoomBookingContext(env, headersB, { roomId, startsAt, endsAt }, { now }),
    ]);

    const rlA = resolvePreloadedBookingRateLimit(preA);
    const rlB = resolvePreloadedBookingRateLimit(preB);

    const results = await Promise.all([
      createRoomBooking(env, {
        roomId,
        title: "Race A",
        bookerName: "Racer A",
        bookerEmail: `${userA}@example.org`,
        startsAt,
        endsAt,
        authorId: preA.actor?.id ?? null,
        now,
        prefetchedContext: preA.prefetched,
        atomicRateLimitRule: rlA.rule,
      }),
      createRoomBooking(env, {
        roomId,
        title: "Race B",
        bookerName: "Racer B",
        bookerEmail: `${userB}@example.org`,
        startsAt,
        endsAt,
        authorId: preB.actor?.id ?? null,
        now,
        prefetchedContext: preB.prefetched,
        atomicRateLimitRule: rlB.rule,
      }),
    ]);

    const succeeded = results.filter((r) => r.ok);
    const failed = results.filter((r) => !r.ok);
    expect(succeeded).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(failed[0] && !failed[0].ok ? failed[0].code : null).toBe("overlaps_existing");

    const rows = await db.select().from(roomBookings).where(eq(roomBookings.roomId, roomId));
    expect(rows).toHaveLength(1);
  });

  it("loads the room booking page in a single D1 batch for both authenticated and cookie-unlocked visitors", async () => {
    const baseEnv = makeEnv();
    const db = createDb(baseEnv.DB);
    const now = new Date("2028-04-12T09:00:00Z");
    const runId = crypto.randomUUID().slice(0, 8);
    const roomId = `bfp_page_room_${runId}`;
    const roomSlug = `bfp-page-${runId}`;
    const legacyId = 800_000 + Math.floor(Math.random() * 100_000);
    const userId = `bfp_page_u_${runId}`;
    const token = `bfp_page_t_${runId}`;

    await db.batch([
      db.insert(bookableRooms).values({
        id: roomId,
        legacyId,
        slug: roomSlug,
        nameSv: "Single Batch Room",
        isActive: true,
        codeGeneration: 1,
        createdAt: now,
      }),
      db.insert(roomClosures).values({
        id: `bfp_cl_${runId}`,
        roomId,
        startsAt: new Date("2028-04-13T10:00:00Z"),
        endsAt: new Date("2028-04-13T12:00:00Z"),
        description: "Maintenance",
      }),
      db.insert(roomBookings).values({
        id: `bfp_bk_${runId}`,
        roomId,
        title: "Existing Meeting",
        bookerName: "Member",
        bookerEmail: "m@example.org",
        startsAt: new Date("2028-04-12T12:00:00Z"),
        endsAt: new Date("2028-04-12T13:00:00Z"),
        status: "confirmed",
        createdAt: now,
      }),
      db
        .insert(bookingSettings)
        .values({
          id: "association-settings",
          codeInstructions: "Ask the board",
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: bookingSettings.id,
          set: { codeInstructions: "Ask the board", updatedAt: now },
        }),
      db.insert(user).values({
        id: userId,
        name: "Page User",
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
    ]);

    const counted = wrapDbCounter(baseEnv);

    // 1. Authenticated visitor by slug: 1 D1 batch, unlocked + email populated, no codeGeneration leaked.
    const authHeaders = await buildSignedCookieHeader(baseEnv, token);
    counted.reset();
    const authPage = await getRoomBookingPageForRequest(counted.env, authHeaders, roomSlug, {
      now,
    });
    expect(counted.counts().batchCalls).toBe(1);
    expect(authPage.room?.id).toBe(roomId);
    expect("codeGeneration" in (authPage.room ?? {})).toBe(false);
    expect(authPage.authenticated).toBe(true);
    expect(authPage.unlocked).toBe(true);
    expect(authPage.currentEmail).toBe(`${userId}@example.org`);
    expect(authPage.closures).toHaveLength(1);
    expect(authPage.bookings).toHaveLength(1);
    expect(authPage.codeInstructions).toBe("Ask the board");

    // 2. Anonymous visitor with valid room unlock cookie (looked up by legacyId): 1 D1 batch!
    const rotated = await rotateRoomCode(baseEnv, roomId, now);
    expect(rotated).not.toBeNull();
    const unlock = await unlockRoom(baseEnv, roomId, rotated?.code ?? "", "guest-ip", now);
    expect(unlock.ok).toBe(true);
    if (!unlock.ok) return;

    const unlockedHeaders = new Headers({
      cookie: `${roomUnlockCookieName(roomId)}=${unlock.token}`,
    });
    counted.reset();
    const guestUnlocked = await getRoomBookingPageForRequest(
      counted.env,
      unlockedHeaders,
      String(legacyId),
      { now },
    );
    expect(counted.counts().batchCalls).toBe(1);
    expect(guestUnlocked.authenticated).toBe(false);
    expect(guestUnlocked.unlocked).toBe(true);
    expect(guestUnlocked.room?.id).toBe(roomId);

    // 3. Anonymous visitor without unlock cookie: unlocked is false, 1 D1 batch.
    counted.reset();
    const guestLocked = await getRoomBookingPageForRequest(counted.env, new Headers(), roomId, {
      now,
    });
    expect(counted.counts().batchCalls).toBe(1);
    expect(guestLocked.unlocked).toBe(false);

    // 4. Direct getBookableRoomById also executes in 1 D1 batch.
    counted.reset();
    const directRoom = await getBookableRoomById(counted.env, roomSlug, now);
    expect(counted.counts().batchCalls).toBe(1);
    expect(directRoom?.room.id).toBe(roomId);
    expect(directRoom?.closures).toHaveLength(1);
    expect(directRoom?.bookings).toHaveLength(1);
  });

  it("performs 1-RT cancel-code fast misses, 1-RT joined public lookups, and lazy legacy NULL-hash backfill", async () => {
    const baseEnv = makeEnv();
    const db = createDb(baseEnv.DB);
    const now = new Date("2028-04-14T09:00:00Z");
    const runId = crypto.randomUUID().slice(0, 8);
    const roomId = `bfp_cancel_room_${runId}`;
    const hashedBookingId = `bfp_hashed_${runId}`;
    const legacyBookingId = `bfp_legacy_${runId}`;
    const secret = baseEnv.SIGNING_SECRET ?? "";
    const hashedCode = await deriveBookingCancelCode(secret, hashedBookingId);
    const hashedDigest = await hashBookingCancelCode(hashedCode);
    const legacyCode = await deriveBookingCancelCode(secret, legacyBookingId);

    // Clear any leftover NULL-hash upcoming anonymous bookings from earlier tests so the fast miss runs cleanly.
    await baseEnv.DB.prepare(
      "UPDATE room_bookings SET cancel_code_hash = 'test-backfilled-' || id WHERE author_id IS NULL AND cancel_code_hash IS NULL AND ends_at >= ?",
    )
      .bind(now.getTime())
      .run();

    await db.batch([
      db.insert(bookableRooms).values({
        id: roomId,
        slug: `bfp-cancel-${runId}`,
        nameSv: "Cancel Code Room",
        bookableFromMinutes: 480,
        bookableUntilMinutes: 1320,
        isActive: true,
        createdAt: now,
      }),
      db.insert(roomBookings).values({
        id: hashedBookingId,
        roomId,
        authorId: null,
        title: "Hashed Booking",
        bookerName: "Guest",
        bookerEmail: "guest@example.org",
        purpose: "Study",
        startsAt: new Date("2028-04-14T12:00:00Z"),
        endsAt: new Date("2028-04-14T14:00:00Z"),
        status: "confirmed",
        cancelCodeHash: hashedDigest,
        createdAt: now,
      }),
    ]);

    const counted = wrapDbCounter(baseEnv);

    // 1. Fast miss when 0 legacy NULL-hash rows exist: exact 1 D1 batch!
    counted.reset();
    expect(await findBookingByCancelCode(counted.env, "deadbeef0000", now)).toBeNull();
    expect(counted.counts().batchCalls).toBe(1);

    counted.reset();
    expect(await getBookingByCancelCodePublic(counted.env, "deadbeef0000", now)).toBeNull();
    expect(counted.counts().batchCalls).toBe(1);

    // 2. Indexed hit via getBookingByCancelCodePublic: exact 1 D1 batch with joined room details!
    counted.reset();
    const publicHit = await getBookingByCancelCodePublic(counted.env, hashedCode, now);
    expect(counted.counts().batchCalls).toBe(1);
    expect(publicHit).toMatchObject({
      id: hashedBookingId,
      roomId,
      roomName: "Cancel Code Room",
      bookableFromMinutes: 480,
      bookableUntilMinutes: 1320,
      title: "Hashed Booking",
      started: false,
    });

    // 3. Insert a legacy NULL-hash anonymous booking and verify lookup resolves + backfills hash.
    await db.insert(roomBookings).values({
      id: legacyBookingId,
      roomId,
      authorId: null,
      title: "Legacy Booking",
      bookerName: "Old Guest",
      bookerEmail: "old@example.org",
      purpose: "",
      startsAt: new Date("2028-04-14T15:00:00Z"),
      endsAt: new Date("2028-04-14T16:00:00Z"),
      status: "confirmed",
      cancelCodeHash: null,
      createdAt: now,
    });

    const legacyPublic = await getBookingByCancelCodePublic(baseEnv, legacyCode, now);
    expect(legacyPublic?.id).toBe(legacyBookingId);
    expect(legacyPublic?.roomName).toBe("Cancel Code Room");

    const backfilledRow = await db
      .select({ cancelCodeHash: roomBookings.cancelCodeHash })
      .from(roomBookings)
      .where(eq(roomBookings.id, legacyBookingId))
      .limit(1);
    expect(backfilledRow[0]?.cancelCodeHash).toBe(await hashBookingCancelCode(legacyCode));

    // Subsequent lookup hits indexed path in 1 D1 batch!
    counted.reset();
    const afterBackfill = await getBookingByCancelCodePublic(counted.env, legacyCode, now);
    expect(afterBackfill?.id).toBe(legacyBookingId);
    expect(counted.counts().batchCalls).toBe(1);

    // Verify admin list pagination uses 1-RT db.batch as well.
    counted.reset();
    const roomsPage = await listBookableRoomsAdminPage(counted.env, {
      query: `bfp-cancel-${runId}`,
    });
    expect(counted.counts().batchCalls).toBe(1);
    expect(roomsPage.items[0]?.id).toBe(roomId);

    counted.reset();
    const bookingsPage = await listRoomBookingsAdminPage(counted.env, { roomId });
    expect(counted.counts().batchCalls).toBe(1);
    expect(bookingsPage.totalCount).toBe(2);
    expect(bookingsPage.items[0]?.roomName).toBe("Cancel Code Room");
  });
});

describe("CTF fast-path runtime (2-RT guess, first-blood race, single-batch detail)", () => {
  it("enforces 2-RT guess with folded rate-limit, 0-write 21st rejection, and unauthenticated rejection", async () => {
    const baseEnv = makeEnv();
    const db = createDb(baseEnv.DB);
    const now = new Date("2028-05-01T12:00:00Z");
    const runId = crypto.randomUUID().slice(0, 8);
    const userId = `cfp_rl_u_${runId}`;
    const token = `cfp_rl_t_${runId}`;
    const ctfId = `cfp_rl_ctf_${runId}`;
    const ctfSlug = `cfp-rl-${runId}`;
    const flagId = `cfp_rl_flag_${runId}`;

    await db.batch([
      db.insert(user).values({
        id: userId,
        name: "CTF Guesser",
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
      db.insert(ctfEvents).values({
        id: ctfId,
        slug: ctfSlug,
        titleSv: "Rate Limit CTF",
        contentSv: "<p>Go</p>",
        startDate: new Date(now.getTime() - 3_600_000),
        endDate: new Date(now.getTime() + 3_600_000),
        publishedAt: new Date(now.getTime() - 7_200_000),
        createdAt: now,
      }),
      db.insert(ctfFlags).values({
        id: flagId,
        ctfId,
        slug: "warmup",
        title: "Warmup",
        flagValue: "DATE{correct_flag}",
        clues: "",
        solution: "",
      }),
    ]);

    const counted = wrapDbCounter(baseEnv);

    // Unauthenticated request throws UnauthorizedError with 0 D1 calls.
    counted.reset();
    await expect(
      preloadCtfGuessContext(counted.env, new Headers(), { ctfSlug, flagSlug: "warmup" }, { now }),
    ).rejects.toBeInstanceOf(UnauthorizedError);
    expect(counted.counts().batchCalls).toBe(0);

    const headers = await buildSignedCookieHeader(baseEnv, token);

    // 20 guesses allowed, each using exact 2 D1 batches (preload + atomic write).
    for (let i = 0; i < CTF_GUESS_RATE_LIMIT; i++) {
      counted.reset();
      const preloaded = await preloadCtfGuessContext(
        counted.env,
        headers,
        { ctfSlug, flagSlug: "warmup" },
        { now },
      );
      expect(preloaded.disabled).toBe(false);
      if (preloaded.disabled) return;
      const { rule, alreadyRateLimited } = resolvePreloadedCtfGuessRateLimit(preloaded, ctfSlug);
      expect(alreadyRateLimited).toBe(false);

      const res = await submitCtfFlagGuess(
        counted.env,
        {
          ctfSlug,
          flagSlug: "warmup",
          userId: preloaded.userId,
          guess: `DATE{wrong_${i}}`,
          now: new Date(preloaded.evaluatedAtMs),
        },
        {
          prefetchedContext: preloaded.prefetched,
          atomicRateLimitRule: rule,
          alreadyRateLimited,
        },
      );
      expect(res).toEqual({ ok: true, correct: false, awardedFirstBlood: false });
      expect(counted.counts().batchCalls).toBe(2);
    }

    const bucketKey = ctfGuessRateLimitKey(userId, ctfSlug);
    const bucketBefore = await readD1RateLimit(baseEnv, bucketKey);
    expect(bucketBefore?.count).toBe(CTF_GUESS_RATE_LIMIT);

    // 21st guess is pre-rejected after Batch 1 with 0 D1 writes (count stays 20, guesses stay 20).
    counted.reset();
    const preloaded21 = await preloadCtfGuessContext(
      counted.env,
      headers,
      { ctfSlug, flagSlug: "warmup" },
      { now },
    );
    expect(preloaded21.disabled).toBe(false);
    if (preloaded21.disabled) return;
    const resolved21 = resolvePreloadedCtfGuessRateLimit(preloaded21, ctfSlug);
    expect(resolved21.alreadyRateLimited).toBe(true);

    const res21 = await submitCtfFlagGuess(
      counted.env,
      {
        ctfSlug,
        flagSlug: "warmup",
        userId: preloaded21.userId,
        guess: "DATE{correct_flag}",
        now: new Date(preloaded21.evaluatedAtMs),
      },
      {
        prefetchedContext: preloaded21.prefetched,
        atomicRateLimitRule: resolved21.rule,
        alreadyRateLimited: resolved21.alreadyRateLimited,
      },
    );
    expect(res21).toEqual({ ok: false, code: "rate_limited" });
    expect(counted.counts().batchCalls).toBe(1);

    const bucketAfter = await readD1RateLimit(baseEnv, bucketKey);
    expect(bucketAfter?.count).toBe(CTF_GUESS_RATE_LIMIT);

    // Verify listCtfGuessesAdminPage uses 1-RT db.batch and preserves joined aliases.
    counted.reset();
    const guessesPage = await listCtfGuessesAdminPage(counted.env, ctfId, { pageSize: 25 });
    expect(counted.counts().batchCalls).toBe(1);
    expect(guessesPage.totalCount).toBe(CTF_GUESS_RATE_LIMIT);
    expect(guessesPage.items[0]?.flagTitle).toBe("Warmup");
    expect(guessesPage.items[0]?.userName).toBe("CTF Guesser");
  });

  it("handles concurrent first-blood races across two users and enforces single-user multi-flag restriction", async () => {
    const env = makeEnv();
    const db = createDb(env.DB);
    const now = new Date("2028-05-02T12:00:00Z");
    const runId = crypto.randomUUID().slice(0, 8);
    const u1 = `cfp_fb_u1_${runId}`;
    const u2 = `cfp_fb_u2_${runId}`;
    const t1 = `cfp_fb_t1_${runId}`;
    const t2 = `cfp_fb_t2_${runId}`;
    const ctfId = `cfp_fb_ctf_${runId}`;
    const ctfSlug = `cfp-fb-${runId}`;
    const flag1Id = `cfp_fb_f1_${runId}`;
    const flag2Id = `cfp_fb_f2_${runId}`;

    await db.batch([
      db.insert(user).values([
        {
          id: u1,
          name: "Solver One",
          username: `solver1_${runId}`,
          email: `${u1}@example.org`,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
        {
          id: u2,
          name: "Solver Two",
          username: `solver2_${runId}`,
          email: `${u2}@example.org`,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
      ]),
      db.insert(session).values([
        {
          id: `s_${u1}`,
          token: t1,
          userId: u1,
          expiresAt: new Date(now.getTime() + 60_000),
          createdAt: now,
          updatedAt: now,
        },
        {
          id: `s_${u2}`,
          token: t2,
          userId: u2,
          expiresAt: new Date(now.getTime() + 60_000),
          createdAt: now,
          updatedAt: now,
        },
      ]),
      db.insert(ctfEvents).values({
        id: ctfId,
        slug: ctfSlug,
        titleSv: "First Blood CTF",
        contentSv: "<p>Race</p>",
        startDate: new Date(now.getTime() - 3_600_000),
        endDate: new Date(now.getTime() + 3_600_000),
        publishedAt: new Date(now.getTime() - 7_200_000),
        createdAt: now,
      }),
      db.insert(ctfFlags).values([
        {
          id: flag1Id,
          ctfId,
          slug: "flag-one",
          title: "Flag One",
          flagValue: "DATE{alpha}",
          clues: "",
          solution: "",
        },
        {
          id: flag2Id,
          ctfId,
          slug: "flag-two",
          title: "Flag Two",
          flagValue: "DATE{beta}",
          clues: "",
          solution: "",
        },
      ]),
    ]);

    const [h1, h2] = await Promise.all([
      buildSignedCookieHeader(env, t1),
      buildSignedCookieHeader(env, t2),
    ]);

    const [pre1, pre2] = await Promise.all([
      preloadCtfGuessContext(env, h1, { ctfSlug, flagSlug: "flag-one" }, { now }),
      preloadCtfGuessContext(env, h2, { ctfSlug, flagSlug: "flag-one" }, { now }),
    ]);
    expect(pre1.disabled).toBe(false);
    expect(pre2.disabled).toBe(false);
    if (pre1.disabled || pre2.disabled) return;

    const rl1 = resolvePreloadedCtfGuessRateLimit(pre1, ctfSlug);
    const rl2 = resolvePreloadedCtfGuessRateLimit(pre2, ctfSlug);

    // Concurrent race on flag-one between u1 and u2: exact 1 wins first blood.
    const [res1, res2] = await Promise.all([
      submitCtfFlagGuess(
        env,
        { ctfSlug, flagSlug: "flag-one", userId: pre1.userId, guess: "DATE{alpha}", now },
        { prefetchedContext: pre1.prefetched, atomicRateLimitRule: rl1.rule },
      ),
      submitCtfFlagGuess(
        env,
        { ctfSlug, flagSlug: "flag-one", userId: pre2.userId, guess: "DATE{alpha}", now },
        { prefetchedContext: pre2.prefetched, atomicRateLimitRule: rl2.rule },
      ),
    ]);

    expect(res1.ok && res1.correct).toBe(true);
    expect(res2.ok && res2.correct).toBe(true);
    const winners = [
      res1.ok && res1.awardedFirstBlood ? u1 : null,
      res2.ok && res2.awardedFirstBlood ? u2 : null,
    ].filter((id): id is string => id !== null);
    expect(winners).toHaveLength(1);
    const winnerId = winners[0] as string;
    const winnerHeaders = winnerId === u1 ? h1 : h2;

    // The winner of flag-one CANNOT claim first-blood on flag-two in the same CTF.
    const preFlag2 = await preloadCtfGuessContext(
      env,
      winnerHeaders,
      { ctfSlug, flagSlug: "flag-two" },
      { now },
    );
    expect(preFlag2.disabled).toBe(false);
    if (preFlag2.disabled) return;
    const rlFlag2 = resolvePreloadedCtfGuessRateLimit(preFlag2, ctfSlug);
    const secondFlagRes = await submitCtfFlagGuess(
      env,
      { ctfSlug, flagSlug: "flag-two", userId: preFlag2.userId, guess: "DATE{beta}", now },
      { prefetchedContext: preFlag2.prefetched, atomicRateLimitRule: rlFlag2.rule },
    );
    expect(secondFlagRes).toEqual({ ok: true, correct: true, awardedFirstBlood: false });

    const flag2Row = await db.select().from(ctfFlags).where(eq(ctfFlags.id, flag2Id)).limit(1);
    expect(flag2Row[0]?.solverId).toBeNull();
  });

  it("loads published CTF detail and flag detail in a single D1 batch", async () => {
    const baseEnv = makeEnv();
    const db = createDb(baseEnv.DB);
    const now = new Date("2028-05-03T18:00:00Z");
    const runId = crypto.randomUUID().slice(0, 8);
    const userId = `cfp_det_u_${runId}`;
    const token = `cfp_det_t_${runId}`;
    const ctfId = `cfp_det_ctf_${runId}`;
    const ctfSlug = `cfp-det-${runId}`;
    const flagId = `cfp_det_f_${runId}`;

    await db.batch([
      db.insert(user).values({
        id: userId,
        name: "Detail Solver",
        username: `detsolver_${runId}`,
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
      db.insert(ctfEvents).values({
        id: ctfId,
        slug: ctfSlug,
        titleSv: "Ended CTF With Writeup",
        contentSv: "<p>Done</p>",
        startDate: new Date(now.getTime() - 7_200_000),
        endDate: new Date(now.getTime() - 3_600_000),
        publishedAt: new Date(now.getTime() - 10_800_000),
        createdAt: now,
      }),
      db.insert(ctfFlags).values({
        id: flagId,
        ctfId,
        slug: "boss",
        title: "Boss Flag",
        flagValue: "DATE{boss}",
        clues: "<p>Clue</p>",
        solution: "<p>Sol</p>",
        solverId: userId,
        solvedAt: new Date(now.getTime() - 5_000_000),
      }),
      db.insert(ctfPostMortems).values({
        id: `cfp_pm_${runId}`,
        ctfId,
        overview: "<p>Post-mortem overview</p>",
        publishedAt: new Date(now.getTime() - 1_800_000),
      }),
    ]);

    const counted = wrapDbCounter(baseEnv);
    const headers = await buildSignedCookieHeader(baseEnv, token);

    // 1. Direct getPublishedCtfBySlug: 1 D1 batch.
    counted.reset();
    const directDetail = await getPublishedCtfBySlug(counted.env, ctfSlug, now);
    expect(counted.counts().batchCalls).toBe(1);
    expect(directDetail?.ctf.id).toBe(ctfId);
    expect(directDetail?.flags).toHaveLength(1);
    expect(directDetail?.isOpen).toBe(true);
    expect(directDetail?.isEnded).toBe(true);
    expect(directDetail?.hasVisiblePostMortem).toBe(true);

    // 2. Request-scoped getPublishedCtfBySlugForRequest: 0 batches when anon, 1 batch when authed.
    counted.reset();
    expect(await getPublishedCtfBySlugForRequest(counted.env, new Headers(), ctfSlug, now)).toEqual(
      {
        status: "login_required",
      },
    );
    expect(counted.counts().batchCalls).toBe(0);

    counted.reset();
    const reqDetail = await getPublishedCtfBySlugForRequest(counted.env, headers, ctfSlug, now);
    expect(counted.counts().batchCalls).toBe(1);
    expect(reqDetail.status).toBe("ok");
    if (reqDetail.status === "ok") {
      expect(reqDetail.flags).toHaveLength(1);
      expect(reqDetail.hasVisiblePostMortem).toBe(true);
    }

    // 3. Direct getPublishedCtfFlag & request-scoped getPublishedCtfFlagForRequest: 1 D1 batch with solver username.
    counted.reset();
    const directFlag = await getPublishedCtfFlag(counted.env, ctfSlug, "boss", now);
    expect(counted.counts().batchCalls).toBe(1);
    expect(directFlag?.flag?.solverName).toBe(`detsolver_${runId}`);
    expect(directFlag?.flag?.solvedAt).toBeInstanceOf(Date);

    counted.reset();
    const reqFlag = await getPublishedCtfFlagForRequest(counted.env, headers, ctfSlug, "boss", now);
    expect(counted.counts().batchCalls).toBe(1);
    expect(reqFlag.status).toBe("ok");
    if (reqFlag.status === "ok") {
      expect(reqFlag.flag?.solverName).toBe(`detsolver_${runId}`);
      expect(reqFlag.flag?.solvedAt).toBeInstanceOf(Date);
    }
  });
});
