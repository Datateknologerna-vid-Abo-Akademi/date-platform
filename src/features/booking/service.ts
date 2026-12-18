import { and, asc, count, desc, eq, gt, gte, isNull, lt, ne, or, sql } from "drizzle-orm";
import {
  clearD1RateLimit,
  consumeD1RateLimit,
  extendD1RateLimitWindow,
  readD1RateLimit,
} from "@/platform/auth/rate-limit";
import { PUBLIC_CACHE_TAGS, purgePublicCache } from "@/platform/cache";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { enqueueJob } from "@/platform/jobs/producer";
import { constantTimeEqual } from "@/platform/security/encoding";
import { bookableRooms, bookingSettings, roomBookings, roomClosures } from "./schema";
import {
  BOOKING_ATTEMPT_LIMIT,
  BOOKING_LOCKOUT_SECONDS,
  BOOKING_PAST_GRACE_MS,
  checkRoomBookingCode,
  deriveBookingCancelCode,
  deriveBookingSessionToken,
  deriveRoomBookingCode,
  generateBookingIcs,
  hashBookingCancelCode,
  validateBookingWindow,
  validateRoomBookableHours,
} from "./validation";

function getBookingSecret(env: PlatformEnv): string {
  const secret = env.SIGNING_SECRET ?? env.BETTER_AUTH_SECRET ?? "";
  if (!secret) {
    throw new Error("SIGNING_SECRET or BETTER_AUTH_SECRET must be configured for room bookings.");
  }
  return secret;
}

async function deriveCurrentRoomCodeOrNull(
  env: PlatformEnv,
  room: { id: string; codeGeneration: number },
): Promise<string | null> {
  const secret = env.SIGNING_SECRET ?? env.BETTER_AUTH_SECRET ?? "";
  if (!secret) return null;
  return deriveRoomBookingCode(secret, room.id, room.codeGeneration);
}

function buildBookingCancelUrl(
  env: PlatformEnv,
  cancelCode: string | undefined,
): string | undefined {
  if (!cancelCode) return undefined;
  const baseUrl = env.PUBLIC_SITE_URL || getAssociationConfig(env).siteUrl;
  try {
    return new URL(`/booking/cancel?code=${encodeURIComponent(cancelCode)}`, baseUrl).href;
  } catch {
    return undefined;
  }
}

function getBookingHost(env: PlatformEnv): string {
  try {
    return new URL(env.PUBLIC_SITE_URL || "https://date-platform.local").host;
  } catch {
    return "date-platform.local";
  }
}

function lockoutKey(roomId: string, sessionKey: string): string {
  return `booking:lockout:${roomId}:${sessionKey}`;
}

export async function checkBookingCodeLockout(
  env: PlatformEnv,
  roomId: string,
  sessionKey: string,
  now = new Date(),
): Promise<{ locked: boolean; remainingSeconds: number }> {
  const state = await readD1RateLimit(env, lockoutKey(roomId, sessionKey));
  if (!state) return { locked: false, remainingSeconds: 0 };
  const nowMs = now.getTime();
  const resetAtMs = state.resetAtMs;
  if (!Number.isFinite(resetAtMs) || resetAtMs <= nowMs) {
    return { locked: false, remainingSeconds: 0 };
  }
  if (state.count >= BOOKING_ATTEMPT_LIMIT) {
    return {
      locked: true,
      remainingSeconds: Math.max(1, Math.ceil((resetAtMs - nowMs) / 1000)),
    };
  }
  return { locked: false, remainingSeconds: 0 };
}

export async function recordFailedBookingCodeAttempt(
  env: PlatformEnv,
  roomId: string,
  sessionKey: string,
  now = new Date(),
): Promise<{ locked: boolean; attempts: number; remainingSeconds: number }> {
  const key = lockoutKey(roomId, sessionKey);
  const nowMs = now.getTime();
  const result = await consumeD1RateLimit(env, {
    key,
    limit: BOOKING_ATTEMPT_LIMIT,
    windowSeconds: BOOKING_LOCKOUT_SECONDS,
    now: nowMs,
  });
  const locked = result.count >= BOOKING_ATTEMPT_LIMIT;
  if (!locked) {
    return {
      locked: false,
      attempts: result.count,
      remainingSeconds: 0,
    };
  }
  const lockoutUntilMs = nowMs + BOOKING_LOCKOUT_SECONDS * 1000;
  if (result.resetAtMs < lockoutUntilMs) {
    await extendD1RateLimitWindow(env, key, lockoutUntilMs);
  }
  return {
    locked: true,
    attempts: result.count,
    remainingSeconds: Math.max(
      1,
      Math.ceil((Math.max(lockoutUntilMs, result.resetAtMs) - nowMs) / 1000),
    ),
  };
}

export async function clearBookingCodeAttempts(
  env: PlatformEnv,
  roomId: string,
  sessionKey: string,
): Promise<void> {
  await clearD1RateLimit(env, lockoutKey(roomId, sessionKey));
}

const ROOM_PUBLIC_COLUMNS = {
  id: bookableRooms.id,
  legacyId: bookableRooms.legacyId,
  slug: bookableRooms.slug,
  nameSv: bookableRooms.nameSv,
  nameEn: bookableRooms.nameEn,
  nameFi: bookableRooms.nameFi,
  descriptionSv: bookableRooms.descriptionSv,
  descriptionEn: bookableRooms.descriptionEn,
  descriptionFi: bookableRooms.descriptionFi,
  bookableFromMinutes: bookableRooms.bookableFromMinutes,
  bookableUntilMinutes: bookableRooms.bookableUntilMinutes,
  isActive: bookableRooms.isActive,
  createdAt: bookableRooms.createdAt,
};

export async function listBookableRooms(env: PlatformEnv) {
  const association = getAssociationConfig(env);
  if (!association.features.booking) {
    return [];
  }
  const db = createDb(env.DB);
  return db
    .select(ROOM_PUBLIC_COLUMNS)
    .from(bookableRooms)
    .where(eq(bookableRooms.isActive, true))
    .orderBy(asc(bookableRooms.nameSv));
}

export async function countActiveBookableRooms(env: PlatformEnv): Promise<number> {
  const association = getAssociationConfig(env);
  if (!association.features.booking) {
    return 0;
  }
  const db = createDb(env.DB);
  const [row] = await db
    .select({ total: count() })
    .from(bookableRooms)
    .where(eq(bookableRooms.isActive, true));
  return Number(row?.total ?? 0);
}

export async function listUpcomingPublicBookings(env: PlatformEnv, limit = 20, now = new Date()) {
  const association = getAssociationConfig(env);
  if (!association.features.booking) {
    return [];
  }
  const db = createDb(env.DB);
  return db
    .select({
      id: roomBookings.id,
      title: roomBookings.title,
      startsAt: roomBookings.startsAt,
      endsAt: roomBookings.endsAt,
      roomId: bookableRooms.id,
      roomSlug: bookableRooms.slug,
      roomNameSv: bookableRooms.nameSv,
      roomNameEn: bookableRooms.nameEn,
      roomNameFi: bookableRooms.nameFi,
    })
    .from(roomBookings)
    .innerJoin(bookableRooms, eq(bookableRooms.id, roomBookings.roomId))
    .where(
      and(
        eq(bookableRooms.isActive, true),
        ne(roomBookings.status, "cancelled"),
        gte(roomBookings.endsAt, now),
      ),
    )
    .orderBy(asc(roomBookings.startsAt))
    .limit(limit);
}

export async function rotateRoomCode(env: PlatformEnv, roomId: string, now = new Date()) {
  const db = createDb(env.DB);
  const updatedRows = await db
    .update(bookableRooms)
    .set({
      codeGeneration: sql`${bookableRooms.codeGeneration} + 1`,
      rotatedAt: now,
    })
    .where(eq(bookableRooms.id, roomId))
    .returning({
      id: bookableRooms.id,
      codeGeneration: bookableRooms.codeGeneration,
      rotatedAt: bookableRooms.rotatedAt,
    });
  const updated = updatedRows[0];
  if (!updated) return null;

  const secret = getBookingSecret(env);
  return {
    codeGeneration: updated.codeGeneration,
    rotatedAt: updated.rotatedAt,
    code: await deriveRoomBookingCode(secret, updated.id, updated.codeGeneration),
  };
}

type RoomAccessState = Pick<
  typeof bookableRooms.$inferSelect,
  "id" | "rotatedAt" | "codeGeneration"
>;

export async function hasRoomAccess(env: PlatformEnv, room: RoomAccessState, token: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) return false;
  const expected = await deriveBookingSessionToken(
    getBookingSecret(env),
    room.id,
    room.codeGeneration,
  );
  return constantTimeEqual(expected, token);
}

export async function hasRoomAccessById(env: PlatformEnv, roomId: string, token: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) return false;
  const db = createDb(env.DB);
  const rows = await db
    .select({
      id: bookableRooms.id,
      codeGeneration: bookableRooms.codeGeneration,
      rotatedAt: bookableRooms.rotatedAt,
    })
    .from(bookableRooms)
    .where(and(eq(bookableRooms.id, roomId), eq(bookableRooms.isActive, true)))
    .limit(1);
  const room = rows[0];
  if (!room) return false;
  return hasRoomAccess(env, room, token);
}

async function verifyRoomCode(
  env: PlatformEnv,
  room: RoomAccessState,
  code: string,
  sessionKey: string | undefined,
  now: Date,
) {
  const secret = getBookingSecret(env);
  const nowMs = now.getTime();
  let attempt: { count: number; resetAtMs: number; remainingSeconds: number } | null = null;

  // Atomically consume an attempt BEFORE verifying the 6-digit room code so
  // concurrent requests cannot bypass the 5-attempt lockout.
  if (sessionKey) {
    const key = lockoutKey(room.id, sessionKey);
    const result = await consumeD1RateLimit(env, {
      key,
      limit: BOOKING_ATTEMPT_LIMIT,
      windowSeconds: BOOKING_LOCKOUT_SECONDS,
      now: nowMs,
    });
    if (!result.allowed) {
      return {
        ok: false as const,
        code: "rate_limited" as const,
        remainingSeconds: Math.max(1, result.retryAfterSeconds),
      };
    }
    attempt = {
      count: result.count,
      resetAtMs: result.resetAtMs,
      remainingSeconds: Math.max(1, result.retryAfterSeconds),
    };
  }

  const valid = await checkRoomBookingCode(secret, room, code, now);
  if (!valid) {
    if (sessionKey && attempt && attempt.count >= BOOKING_ATTEMPT_LIMIT) {
      const key = lockoutKey(room.id, sessionKey);
      const lockoutUntilMs = nowMs + BOOKING_LOCKOUT_SECONDS * 1000;
      if (attempt.resetAtMs < lockoutUntilMs) {
        await extendD1RateLimitWindow(env, key, lockoutUntilMs);
      }
      return {
        ok: false as const,
        code: "rate_limited" as const,
        remainingSeconds: Math.max(
          1,
          Math.ceil((Math.max(lockoutUntilMs, attempt.resetAtMs) - nowMs) / 1000),
        ),
      };
    }
    return { ok: false as const, code: "invalid_booking_code" as const };
  }
  if (sessionKey) {
    await clearBookingCodeAttempts(env, room.id, sessionKey);
  }

  return { ok: true as const };
}

export async function unlockRoom(
  env: PlatformEnv,
  roomId: string,
  code: string,
  sessionKey: string,
  now = new Date(),
) {
  if (!getAssociationConfig(env).features.booking)
    return { ok: false as const, code: "booking_disabled" as const };
  const room = await createDb(env.DB).query.bookableRooms.findFirst({
    where: eq(bookableRooms.id, roomId),
  });
  if (!room?.isActive) return { ok: false as const, code: "room_not_found" as const };
  const result = await verifyRoomCode(env, room, code, sessionKey, now);
  if (!result.ok) return result;
  return {
    ok: true as const,
    token: await deriveBookingSessionToken(getBookingSecret(env), room.id, room.codeGeneration),
  };
}

export async function createRoomBooking(
  env: PlatformEnv,
  input: {
    roomId: string;
    title: string;
    bookerName: string;
    bookerEmail: string;
    purpose?: string;
    startsAt: Date;
    endsAt: Date;
    authorId?: string | null;
    bookingCode?: string;
    sessionToken?: string;
    sessionKey?: string;
    now?: Date;
  },
) {
  const association = getAssociationConfig(env);
  if (!association.features.booking) {
    return { ok: false as const, code: "booking_disabled" as const };
  }

  const now = input.now ?? new Date();
  const db = createDb(env.DB);
  const room = await db.query.bookableRooms.findFirst({
    where: eq(bookableRooms.id, input.roomId),
  });
  if (!room?.isActive) {
    return { ok: false as const, code: "room_not_found" as const };
  }

  const secret = getBookingSecret(env);

  if (!input.authorId) {
    if (input.sessionToken !== undefined) {
      if (!(await hasRoomAccess(env, room, input.sessionToken))) {
        return { ok: false as const, code: "unlock_required" as const };
      }
    } else {
      const result = await verifyRoomCode(
        env,
        room,
        input.bookingCode ?? "",
        input.sessionKey,
        now,
      );
      if (!result.ok) return result;
    }
  }

  const [closures, overlapping] = await Promise.all([
    db
      .select({ startsAt: roomClosures.startsAt, endsAt: roomClosures.endsAt })
      .from(roomClosures)
      .where(
        and(
          eq(roomClosures.roomId, room.id),
          lt(roomClosures.startsAt, input.endsAt),
          gt(roomClosures.endsAt, input.startsAt),
        ),
      )
      .limit(200),
    db
      .select({ startsAt: roomBookings.startsAt, endsAt: roomBookings.endsAt })
      .from(roomBookings)
      .where(
        and(
          eq(roomBookings.roomId, room.id),
          ne(roomBookings.status, "cancelled"),
          lt(roomBookings.startsAt, input.endsAt),
          gt(roomBookings.endsAt, input.startsAt),
        ),
      ),
  ]);

  const check = validateBookingWindow({
    isNew: true,
    title: input.title,
    bookerName: input.bookerName,
    hasAuthor: Boolean(input.authorId),
    startsAt: input.startsAt,
    endsAt: input.endsAt,
    bookableFromMinutes: room.bookableFromMinutes,
    bookableUntilMinutes: room.bookableUntilMinutes,
    closures,
    existingBookings: overlapping,
    now,
  });

  if (!check.ok) {
    return check;
  }

  const id = crypto.randomUUID();
  const cleanTitle = input.title.trim();
  const cleanEmail = input.bookerEmail.trim().toLowerCase();
  const cleanPurpose = input.purpose?.trim() ?? "";
  const cancelCode = !input.authorId ? await deriveBookingCancelCode(secret, id) : undefined;
  const cancelCodeHash = cancelCode ? await hashBookingCancelCode(cancelCode) : null;

  const startMs = input.startsAt.getTime();
  const endMs = input.endsAt.getTime();
  const nowMs = now.getTime();
  const insertResult = await env.DB.prepare(
    `INSERT INTO room_bookings (
       id, room_id, author_id, title, booker_name, booker_email, purpose, starts_at, ends_at, status, created_at, cancel_code_hash
     )
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?, ?
     WHERE EXISTS (
       SELECT 1 FROM bookable_rooms
       WHERE id = ? AND is_active = 1
     )
     AND NOT EXISTS (
       SELECT 1 FROM room_bookings
       WHERE room_id = ? AND status != 'cancelled' AND starts_at < ? AND ends_at > ?
     )
     AND NOT EXISTS (
       SELECT 1 FROM room_closures
       WHERE room_id = ? AND starts_at < ? AND ends_at > ?
     )`,
  )
    .bind(
      id,
      room.id,
      input.authorId ?? null,
      cleanTitle,
      input.bookerName.trim(),
      cleanEmail,
      cleanPurpose,
      startMs,
      endMs,
      nowMs,
      cancelCodeHash,
      room.id,
      room.id,
      endMs,
      startMs,
      room.id,
      endMs,
      startMs,
    )
    .run();

  if (!insertResult.meta?.changes) {
    const [currentRoom, concurrentClosures] = await Promise.all([
      db
        .select({ isActive: bookableRooms.isActive })
        .from(bookableRooms)
        .where(eq(bookableRooms.id, room.id))
        .limit(1),
      db
        .select({ id: roomClosures.id })
        .from(roomClosures)
        .where(
          and(
            eq(roomClosures.roomId, room.id),
            lt(roomClosures.startsAt, input.endsAt),
            gt(roomClosures.endsAt, input.startsAt),
          ),
        )
        .limit(1),
    ]);
    if (!currentRoom[0]?.isActive) {
      return { ok: false as const, code: "room_not_found" as const };
    }
    if (concurrentClosures.length > 0) {
      return { ok: false as const, code: "room_closed" as const };
    }
    return { ok: false as const, code: "overlaps_existing" as const };
  }

  if (cleanEmail) {
    const icsContent = generateBookingIcs({
      bookingId: id,
      roomName: room.nameSv,
      title: cleanTitle,
      description: cleanPurpose,
      cancelUrl: buildBookingCancelUrl(env, cancelCode),
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      host: getBookingHost(env),
      dtstamp: now,
    });
    await enqueueJob(env, {
      type: "booking.confirmation",
      bookingId: id,
      roomName: room.nameSv,
      bookerEmail: cleanEmail,
      title: cleanTitle,
      purpose: cleanPurpose || undefined,
      startsAtIso: input.startsAt.toISOString(),
      endsAtIso: input.endsAt.toISOString(),
      cancelCode,
      isMemberBooking: Boolean(input.authorId),
      locale: association.defaultLocale,
      icsContent,
    }).catch(() => undefined);
  }

  return { ok: true as const, id, cancelCode };
}

/**
 * Resolves an upcoming booking by its 12-hex-char anonymous cancel/edit code.
 * Only upcoming bookings (`endsAt >= now`) are searchable, matching `booking/access.py`.
 */
export async function findBookingByCancelCode(
  env: PlatformEnv,
  cancelCode: string,
  now = new Date(),
) {
  const cleaned = cancelCode.trim().toLowerCase();
  if (!cleaned) return null;

  const db = createDb(env.DB);
  const cancelCodeHash = await hashBookingCancelCode(cleaned);
  const hashedRows = await db
    .select()
    .from(roomBookings)
    .where(
      and(
        isNull(roomBookings.authorId),
        ne(roomBookings.status, "cancelled"),
        gte(roomBookings.endsAt, now),
        eq(roomBookings.cancelCodeHash, cancelCodeHash),
      ),
    )
    .limit(1);
  const hashedMatch = hashedRows[0];
  if (
    hashedMatch?.cancelCodeHash &&
    constantTimeEqual(hashedMatch.cancelCodeHash, cancelCodeHash)
  ) {
    return hashedMatch;
  }

  // Backward compatibility for anonymous bookings created before cancel_code_hash
  // existed: only scan legacy rows with a NULL hash and lazily backfill a match.
  const secret = getBookingSecret(env);
  const legacyRows = await db
    .select()
    .from(roomBookings)
    .where(
      and(
        isNull(roomBookings.authorId),
        ne(roomBookings.status, "cancelled"),
        gte(roomBookings.endsAt, now),
        isNull(roomBookings.cancelCodeHash),
      ),
    );

  let matched: (typeof legacyRows)[number] | null = null;
  for (const row of legacyRows) {
    const expected = await deriveBookingCancelCode(secret, row.id);
    if (constantTimeEqual(cleaned, expected)) {
      matched = row;
    }
  }
  if (matched) {
    await db
      .update(roomBookings)
      .set({ cancelCodeHash })
      .where(and(eq(roomBookings.id, matched.id), isNull(roomBookings.cancelCodeHash)));
  }
  return matched;
}

/**
 * Edits an existing upcoming booking via either member ownership (`authorId`)
 * or anonymous `cancelCode`. Enforces Django parity rules:
 * - Started bookings freeze `startsAt`/`endsAt` while still allowing title/purpose edits.
 * - Legacy blank-title bookings stay editable without a title; non-blank titles cannot be cleared.
 * - Re-checks room hours, closures, and overlaps (excluding self).
 * - Enqueues a fresh confirmation email ONLY when title, start, or end changed.
 */
export async function editRoomBooking(
  env: PlatformEnv,
  input: {
    bookingId?: string;
    authorId?: string | null;
    cancelCode?: string;
    title: string;
    purpose?: string;
    startsAt: Date;
    endsAt: Date;
    now?: Date;
  },
) {
  const association = getAssociationConfig(env);
  if (!association.features.booking) {
    return { ok: false as const, code: "booking_disabled" as const };
  }

  const now = input.now ?? new Date();
  const db = createDb(env.DB);
  const secret = getBookingSecret(env);

  let existing = null;
  if (input.cancelCode) {
    existing = await findBookingByCancelCode(env, input.cancelCode, now);
  } else if (input.bookingId && input.authorId) {
    const row = await db.query.roomBookings.findFirst({
      where: and(
        eq(roomBookings.id, input.bookingId),
        eq(roomBookings.authorId, input.authorId),
        ne(roomBookings.status, "cancelled"),
        gte(roomBookings.endsAt, now),
      ),
    });
    existing = row ?? null;
  }

  if (!existing) {
    return { ok: false as const, code: "booking_not_found" as const };
  }

  const room = await db.query.bookableRooms.findFirst({
    where: eq(bookableRooms.id, existing.roomId),
  });
  if (!room?.isActive) {
    return { ok: false as const, code: "room_not_found" as const };
  }

  const cleanTitle = input.title.trim();
  // Once a booking has a title, editing cannot clear it; legacy blank titles remain allowed.
  if (existing.title.trim().length > 0 && cleanTitle.length === 0) {
    return { ok: false as const, code: "title_required" as const };
  }

  const timesChanged =
    input.startsAt.getTime() !== existing.startsAt.getTime() ||
    input.endsAt.getTime() !== existing.endsAt.getTime();
  const hasStarted = existing.startsAt.getTime() <= now.getTime();

  if (hasStarted && timesChanged) {
    return { ok: false as const, code: "started_booking_times_frozen" as const };
  }

  if (
    !hasStarted &&
    timesChanged &&
    input.startsAt.getTime() < now.getTime() - BOOKING_PAST_GRACE_MS
  ) {
    return { ok: false as const, code: "start_in_past" as const };
  }

  const [closures, overlapping] = await Promise.all([
    db
      .select({ startsAt: roomClosures.startsAt, endsAt: roomClosures.endsAt })
      .from(roomClosures)
      .where(
        and(
          eq(roomClosures.roomId, room.id),
          lt(roomClosures.startsAt, input.endsAt),
          gt(roomClosures.endsAt, input.startsAt),
        ),
      )
      .limit(200),
    db
      .select({ startsAt: roomBookings.startsAt, endsAt: roomBookings.endsAt })
      .from(roomBookings)
      .where(
        and(
          eq(roomBookings.roomId, room.id),
          ne(roomBookings.id, existing.id),
          ne(roomBookings.status, "cancelled"),
          lt(roomBookings.startsAt, input.endsAt),
          gt(roomBookings.endsAt, input.startsAt),
        ),
      ),
  ]);

  const check = validateBookingWindow({
    isNew: false,
    title: cleanTitle,
    bookerName: existing.bookerName,
    hasAuthor: Boolean(existing.authorId),
    startsAt: input.startsAt,
    endsAt: input.endsAt,
    bookableFromMinutes: room.bookableFromMinutes,
    bookableUntilMinutes: room.bookableUntilMinutes,
    closures,
    existingBookings: overlapping,
    now,
  });

  if (!check.ok) {
    return check;
  }

  const nextPurpose = input.purpose !== undefined ? input.purpose.trim() : existing.purpose;

  // Guard against concurrent reassignment / cancellation and concurrent overlaps/closures atomically.
  const noOverlapGuard = sql`NOT EXISTS (
    SELECT 1 FROM room_bookings AS rb_conflict
    WHERE rb_conflict.room_id = ${existing.roomId}
      AND rb_conflict.id != ${existing.id}
      AND rb_conflict.status != 'cancelled'
      AND rb_conflict.starts_at < ${input.endsAt.getTime()}
      AND rb_conflict.ends_at > ${input.startsAt.getTime()}
  ) AND NOT EXISTS (
    SELECT 1 FROM room_closures AS rc_conflict
    WHERE rc_conflict.room_id = ${existing.roomId}
      AND rc_conflict.starts_at < ${input.endsAt.getTime()}
      AND rc_conflict.ends_at > ${input.startsAt.getTime()}
  )`;

  const whereClause = input.authorId
    ? and(
        eq(roomBookings.id, existing.id),
        eq(roomBookings.roomId, existing.roomId),
        eq(roomBookings.authorId, input.authorId),
        ne(roomBookings.status, "cancelled"),
        noOverlapGuard,
      )
    : and(
        eq(roomBookings.id, existing.id),
        eq(roomBookings.roomId, existing.roomId),
        ne(roomBookings.status, "cancelled"),
        noOverlapGuard,
      );

  const updated = await db
    .update(roomBookings)
    .set({
      title: cleanTitle,
      purpose: nextPurpose,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
    })
    .where(whereClause)
    .returning({ id: roomBookings.id });

  if (updated.length === 0) {
    return { ok: false as const, code: "booking_conflict" as const };
  }

  const titleChanged = cleanTitle !== existing.title;
  const shouldNotify = (titleChanged || timesChanged) && Boolean(existing.bookerEmail);

  if (shouldNotify) {
    const cancelCode = !existing.authorId
      ? await deriveBookingCancelCode(secret, existing.id)
      : undefined;
    const icsContent = generateBookingIcs({
      bookingId: existing.id,
      roomName: room.nameSv,
      title: cleanTitle,
      description: nextPurpose,
      cancelUrl: buildBookingCancelUrl(env, cancelCode),
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      host: getBookingHost(env),
      dtstamp: now,
    });
    await enqueueJob(env, {
      type: "booking.confirmation",
      bookingId: existing.id,
      roomName: room.nameSv,
      bookerEmail: existing.bookerEmail,
      title: cleanTitle,
      purpose: nextPurpose || undefined,
      startsAtIso: input.startsAt.toISOString(),
      endsAtIso: input.endsAt.toISOString(),
      cancelCode,
      isMemberBooking: Boolean(existing.authorId),
      locale: association.defaultLocale,
      icsContent,
    }).catch(() => undefined);
  }

  return { ok: true as const, id: existing.id, notified: shouldNotify };
}

/**
 * Cancels (deletes) an upcoming booking via member ownership or anonymous cancel code.
 * Sends no email on cancellation (exact Django parity).
 */
export async function cancelRoomBooking(
  env: PlatformEnv,
  input: {
    bookingId?: string;
    authorId?: string | null;
    cancelCode?: string;
    now?: Date;
  },
) {
  const association = getAssociationConfig(env);
  if (!association.features.booking) {
    return { ok: false as const, code: "booking_disabled" as const };
  }

  const now = input.now ?? new Date();
  const db = createDb(env.DB);

  let deleted: Array<{ id: string }> = [];
  if (input.cancelCode) {
    const found = await findBookingByCancelCode(env, input.cancelCode, now);
    if (!found) {
      return { ok: false as const, code: "booking_not_found" as const };
    }
    deleted = await db
      .delete(roomBookings)
      .where(
        and(
          eq(roomBookings.id, found.id),
          isNull(roomBookings.authorId),
          ne(roomBookings.status, "cancelled"),
          gte(roomBookings.endsAt, now),
        ),
      )
      .returning({ id: roomBookings.id });
  } else if (input.bookingId && input.authorId) {
    deleted = await db
      .delete(roomBookings)
      .where(
        and(
          eq(roomBookings.id, input.bookingId),
          eq(roomBookings.authorId, input.authorId),
          ne(roomBookings.status, "cancelled"),
          gte(roomBookings.endsAt, now),
        ),
      )
      .returning({ id: roomBookings.id });
  }

  const deletedRow = deleted[0];
  if (!deletedRow) {
    return { ok: false as const, code: "booking_not_found" as const };
  }

  return { ok: true as const, id: deletedRow.id };
}

export async function getBookingByCancelCodePublic(
  env: PlatformEnv,
  cancelCode: string,
  now = new Date(),
) {
  const association = getAssociationConfig(env);
  if (!association.features.booking) return null;
  const booking = await findBookingByCancelCode(env, cancelCode, now);
  if (!booking) return null;
  const db = createDb(env.DB);
  const room = await db.query.bookableRooms.findFirst({
    where: eq(bookableRooms.id, booking.roomId),
  });
  return {
    id: booking.id,
    roomId: booking.roomId,
    roomName: room?.nameSv ?? booking.roomId,
    bookableFromMinutes: room?.bookableFromMinutes ?? null,
    bookableUntilMinutes: room?.bookableUntilMinutes ?? null,
    title: booking.title,
    purpose: booking.purpose,
    startsAt: booking.startsAt,
    endsAt: booking.endsAt,
    started: booking.startsAt.getTime() <= now.getTime(),
  };
}

export async function getBookableRoomById(env: PlatformEnv, roomId: string, now = new Date()) {
  const association = getAssociationConfig(env);
  if (!association.features.booking) return null;
  const db = createDb(env.DB);
  const trimmed = roomId.trim();
  const numericLegacyId = /^\d+$/.test(trimmed) ? Number.parseInt(trimmed, 10) : null;
  const matcher =
    numericLegacyId !== null
      ? or(
          eq(bookableRooms.id, trimmed),
          eq(bookableRooms.slug, trimmed),
          eq(bookableRooms.legacyId, numericLegacyId),
        )
      : or(eq(bookableRooms.id, trimmed), eq(bookableRooms.slug, trimmed));
  const roomRows = await db
    .select(ROOM_PUBLIC_COLUMNS)
    .from(bookableRooms)
    .where(and(matcher, eq(bookableRooms.isActive, true)))
    .limit(1);
  const room = roomRows[0];
  if (!room) return null;

  const [closures, bookings, settings] = await Promise.all([
    db
      .select()
      .from(roomClosures)
      .where(and(eq(roomClosures.roomId, room.id), gte(roomClosures.endsAt, now)))
      .orderBy(asc(roomClosures.startsAt))
      .limit(200),
    db
      .select({
        id: roomBookings.id,
        title: roomBookings.title,
        startsAt: roomBookings.startsAt,
        endsAt: roomBookings.endsAt,
      })
      .from(roomBookings)
      .where(
        and(
          eq(roomBookings.roomId, room.id),
          ne(roomBookings.status, "cancelled"),
          gte(roomBookings.endsAt, now),
        ),
      )
      .orderBy(asc(roomBookings.startsAt))
      .limit(50),
    db
      .select({ codeInstructions: bookingSettings.codeInstructions })
      .from(bookingSettings)
      .limit(1),
  ]);

  return { room, closures, bookings, codeInstructions: settings[0]?.codeInstructions ?? "" };
}

export async function getBookingSettingsAdmin(env: PlatformEnv) {
  const db = createDb(env.DB);
  const settings = await db
    .select({ codeInstructions: bookingSettings.codeInstructions })
    .from(bookingSettings)
    .limit(1);
  return settings[0]?.codeInstructions ?? "";
}

export async function updateBookingSettingsAdmin(env: PlatformEnv, codeInstructions: string) {
  const db = createDb(env.DB);
  await db
    .insert(bookingSettings)
    .values({
      id: "association-settings",
      legacyId: null,
      codeInstructions: codeInstructions.trim(),
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: bookingSettings.id,
      set: { codeInstructions: codeInstructions.trim(), updatedAt: new Date() },
    });
}

export async function listUpcomingBookingsForAuthor(
  env: PlatformEnv,
  authorId: string,
  now = new Date(),
) {
  const association = getAssociationConfig(env);
  if (!association.features.booking) return [];
  const db = createDb(env.DB);
  return db
    .select({
      id: roomBookings.id,
      roomId: roomBookings.roomId,
      roomName: bookableRooms.nameSv,
      bookableFromMinutes: bookableRooms.bookableFromMinutes,
      bookableUntilMinutes: bookableRooms.bookableUntilMinutes,
      title: roomBookings.title,
      purpose: roomBookings.purpose,
      startsAt: roomBookings.startsAt,
      endsAt: roomBookings.endsAt,
      status: roomBookings.status,
    })
    .from(roomBookings)
    .innerJoin(bookableRooms, eq(bookableRooms.id, roomBookings.roomId))
    .where(
      and(
        eq(roomBookings.authorId, authorId),
        ne(roomBookings.status, "cancelled"),
        gte(roomBookings.endsAt, now),
      ),
    )
    .orderBy(asc(roomBookings.startsAt))
    .limit(200);
}

export async function listBookableRoomsAdmin(
  env: PlatformEnv,
  options: { includeClosures?: boolean } = {},
) {
  const includeClosures = options.includeClosures ?? true;
  const db = createDb(env.DB);
  const [rooms, closures] = await Promise.all([
    db
      .select({
        id: bookableRooms.id,
        legacyId: bookableRooms.legacyId,
        slug: bookableRooms.slug,
        nameSv: bookableRooms.nameSv,
        nameEn: bookableRooms.nameEn,
        nameFi: bookableRooms.nameFi,
        descriptionSv: bookableRooms.descriptionSv,
        descriptionEn: bookableRooms.descriptionEn,
        descriptionFi: bookableRooms.descriptionFi,
        codeGeneration: bookableRooms.codeGeneration,
        rotatedAt: bookableRooms.rotatedAt,
        bookableFromMinutes: bookableRooms.bookableFromMinutes,
        bookableUntilMinutes: bookableRooms.bookableUntilMinutes,
        isActive: bookableRooms.isActive,
        createdAt: bookableRooms.createdAt,
      })
      .from(bookableRooms)
      .orderBy(asc(bookableRooms.nameSv)),
    includeClosures
      ? db.select().from(roomClosures).orderBy(asc(roomClosures.startsAt)).limit(200)
      : Promise.resolve([]),
  ]);
  const byRoom = new Map<string, typeof closures>();
  for (const closure of closures) {
    const list = byRoom.get(closure.roomId) ?? [];
    list.push(closure);
    byRoom.set(closure.roomId, list);
  }
  return rooms.map((room) => ({ room, closures: byRoom.get(room.id) ?? [] }));
}

export type BookableRoomAdminListParams = {
  query?: string;
  active?: "all" | "active" | "inactive";
  page?: number;
  pageSize?: number;
};

const ROOM_ADMIN_COLUMNS = {
  id: bookableRooms.id,
  legacyId: bookableRooms.legacyId,
  slug: bookableRooms.slug,
  nameSv: bookableRooms.nameSv,
  nameEn: bookableRooms.nameEn,
  nameFi: bookableRooms.nameFi,
  descriptionSv: bookableRooms.descriptionSv,
  descriptionEn: bookableRooms.descriptionEn,
  descriptionFi: bookableRooms.descriptionFi,
  codeGeneration: bookableRooms.codeGeneration,
  rotatedAt: bookableRooms.rotatedAt,
  bookableFromMinutes: bookableRooms.bookableFromMinutes,
  bookableUntilMinutes: bookableRooms.bookableUntilMinutes,
  isActive: bookableRooms.isActive,
  createdAt: bookableRooms.createdAt,
};

export async function listBookableRoomsAdminPage(
  env: PlatformEnv,
  params: BookableRoomAdminListParams = {},
) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${bookableRooms.nameSv}) LIKE ${pattern} OR LOWER(COALESCE(${bookableRooms.nameEn}, '')) LIKE ${pattern} OR LOWER(COALESCE(${bookableRooms.nameFi}, '')) LIKE ${pattern} OR LOWER(${bookableRooms.slug}) LIKE ${pattern})`,
    );
  }
  if (params.active === "active") {
    conditions.push(eq(bookableRooms.isActive, true));
  } else if (params.active === "inactive") {
    conditions.push(eq(bookableRooms.isActive, false));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const [countRow] = await db.select({ total: count() }).from(bookableRooms).where(whereClause);
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;
  const rows = await db
    .select({ ...ROOM_ADMIN_COLUMNS, closureCount: count(roomClosures.id) })
    .from(bookableRooms)
    .leftJoin(roomClosures, eq(roomClosures.roomId, bookableRooms.id))
    .where(whereClause)
    .groupBy(bookableRooms.id)
    .orderBy(asc(bookableRooms.nameSv), asc(bookableRooms.slug))
    .limit(pageSize)
    .offset(offset);
  const items = await Promise.all(
    rows.map(async (row) => ({
      ...row,
      closureCount: Number(row.closureCount),
      currentCode: await deriveCurrentRoomCodeOrNull(env, row),
      lastRotatedAt: row.rotatedAt,
    })),
  );
  return {
    items,
    totalCount,
    page,
    pageSize,
    totalPages,
  };
}

export async function getBookableRoomAdmin(
  env: PlatformEnv,
  roomId: string,
  options: { includeClosures?: boolean } = {},
) {
  const db = createDb(env.DB);
  const rooms = await db
    .select(ROOM_ADMIN_COLUMNS)
    .from(bookableRooms)
    .where(eq(bookableRooms.id, roomId))
    .limit(1);
  const room = rooms[0];
  if (!room) return null;
  const [currentCode, closures] = await Promise.all([
    deriveCurrentRoomCodeOrNull(env, room),
    (options.includeClosures ?? true)
      ? db
          .select()
          .from(roomClosures)
          .where(eq(roomClosures.roomId, roomId))
          .orderBy(asc(roomClosures.startsAt))
          .limit(200)
      : Promise.resolve([]),
  ]);
  return {
    room: {
      ...room,
      currentCode,
      lastRotatedAt: room.rotatedAt,
    },
    closures,
  };
}

export async function listBookingRoomOptionsAdmin(env: PlatformEnv) {
  const db = createDb(env.DB);
  return db
    .select({ id: bookableRooms.id, nameSv: bookableRooms.nameSv })
    .from(bookableRooms)
    .orderBy(asc(bookableRooms.nameSv));
}

export type RoomBookingAdminListParams = {
  query?: string;
  status?: "all" | "confirmed" | "cancelled";
  roomId?: string;
  page?: number;
  pageSize?: number;
};

const BOOKING_ADMIN_COLUMNS = {
  id: roomBookings.id,
  roomId: roomBookings.roomId,
  roomName: bookableRooms.nameSv,
  title: roomBookings.title,
  bookerName: roomBookings.bookerName,
  bookerEmail: roomBookings.bookerEmail,
  purpose: roomBookings.purpose,
  startsAt: roomBookings.startsAt,
  endsAt: roomBookings.endsAt,
  status: roomBookings.status,
  createdAt: roomBookings.createdAt,
};

export async function listRoomBookingsAdminPage(
  env: PlatformEnv,
  params: RoomBookingAdminListParams = {},
) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${roomBookings.title}) LIKE ${pattern} OR LOWER(${roomBookings.bookerName}) LIKE ${pattern} OR LOWER(${roomBookings.bookerEmail}) LIKE ${pattern} OR LOWER(${bookableRooms.nameSv}) LIKE ${pattern})`,
    );
  }
  if (params.status && params.status !== "all") {
    conditions.push(eq(roomBookings.status, params.status));
  }
  if (params.roomId) {
    conditions.push(eq(roomBookings.roomId, params.roomId));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const join = eq(bookableRooms.id, roomBookings.roomId);
  const [countRow] = await db
    .select({ total: count() })
    .from(roomBookings)
    .innerJoin(bookableRooms, join)
    .where(whereClause);
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;
  const items = await db
    .select(BOOKING_ADMIN_COLUMNS)
    .from(roomBookings)
    .innerJoin(bookableRooms, join)
    .where(whereClause)
    .orderBy(desc(roomBookings.startsAt), desc(roomBookings.createdAt))
    .limit(pageSize)
    .offset(offset);
  return { items, totalCount, page, pageSize, totalPages };
}

export async function getRoomBookingAdmin(env: PlatformEnv, bookingId: string) {
  const db = createDb(env.DB);
  const bookings = await db
    .select(BOOKING_ADMIN_COLUMNS)
    .from(roomBookings)
    .innerJoin(bookableRooms, eq(bookableRooms.id, roomBookings.roomId))
    .where(eq(roomBookings.id, bookingId))
    .limit(1);
  const booking = bookings[0];
  if (!booking) return null;
  const rooms = await listBookingRoomOptionsAdmin(env);
  return { booking, rooms };
}

export type BookableRoomCreateResult =
  | { ok: true; id: string; slug: string }
  | {
      ok: false;
      code: "incomplete_bookable_hours" | "invalid_bookable_hours" | "duplicate_slug";
      id: "";
      slug: "";
    };

export async function createBookableRoom(
  env: PlatformEnv,
  input: {
    slug: string;
    nameSv: string;
    nameEn?: string;
    nameFi?: string;
    descriptionSv?: string;
    descriptionEn?: string;
    descriptionFi?: string;
    bookableFromMinutes?: number | null;
    bookableUntilMinutes?: number | null;
  },
): Promise<BookableRoomCreateResult> {
  const bookableFromMinutes = input.bookableFromMinutes ?? null;
  const bookableUntilMinutes = input.bookableUntilMinutes ?? null;
  const validity = validateRoomBookableHours(bookableFromMinutes, bookableUntilMinutes);
  if (!validity.ok) {
    return { ok: false, code: validity.code, id: "", slug: "" };
  }
  const db = createDb(env.DB);
  const id = crypto.randomUUID();
  const slug = input.slug.trim();
  try {
    await db.insert(bookableRooms).values({
      id,
      slug,
      nameSv: input.nameSv,
      nameEn: input.nameEn?.trim() || null,
      nameFi: input.nameFi?.trim() || null,
      descriptionSv: input.descriptionSv || "",
      descriptionEn: input.descriptionEn?.trim() || null,
      descriptionFi: input.descriptionFi?.trim() || null,
      bookableFromMinutes,
      bookableUntilMinutes,
      isActive: true,
      createdAt: new Date(),
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "duplicate_slug", id: "", slug: "" };
    }
    throw error;
  }
  await purgePublicCache([PUBLIC_CACHE_TAGS.bookingRooms]);
  return { ok: true as const, id, slug };
}

export type BookableRoomUpdateResult =
  | { ok: true }
  | { ok: false; code: "not_found" | "incomplete_bookable_hours" | "invalid_bookable_hours" };

export async function updateBookableRoomChecked(
  env: PlatformEnv,
  roomId: string,
  patch: {
    isActive?: boolean;
    nameSv?: string;
    nameEn?: string;
    nameFi?: string;
    descriptionSv?: string;
    descriptionEn?: string;
    descriptionFi?: string;
    bookableFromMinutes?: number | null;
    bookableUntilMinutes?: number | null;
  },
): Promise<BookableRoomUpdateResult> {
  const db = createDb(env.DB);
  const existing = await db.query.bookableRooms.findFirst({
    where: eq(bookableRooms.id, roomId),
  });
  if (!existing) {
    return { ok: false, code: "not_found" };
  }
  const hoursPatched =
    patch.bookableFromMinutes !== undefined || patch.bookableUntilMinutes !== undefined;
  const mergedFrom =
    patch.bookableFromMinutes !== undefined
      ? patch.bookableFromMinutes
      : existing.bookableFromMinutes;
  const mergedUntil =
    patch.bookableUntilMinutes !== undefined
      ? patch.bookableUntilMinutes
      : existing.bookableUntilMinutes;
  if (hoursPatched) {
    const validity = validateRoomBookableHours(mergedFrom ?? null, mergedUntil ?? null);
    if (!validity.ok) {
      return validity;
    }
  }
  const updated = await db
    .update(bookableRooms)
    .set({
      ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}),
      ...(patch.nameSv !== undefined ? { nameSv: patch.nameSv.trim() } : {}),
      ...(patch.nameEn !== undefined ? { nameEn: patch.nameEn.trim() || null } : {}),
      ...(patch.nameFi !== undefined ? { nameFi: patch.nameFi.trim() || null } : {}),
      ...(patch.descriptionSv !== undefined ? { descriptionSv: patch.descriptionSv.trim() } : {}),
      ...(patch.descriptionEn !== undefined
        ? { descriptionEn: patch.descriptionEn.trim() || null }
        : {}),
      ...(patch.descriptionFi !== undefined
        ? { descriptionFi: patch.descriptionFi.trim() || null }
        : {}),
      ...(hoursPatched
        ? {
            bookableFromMinutes: mergedFrom ?? null,
            bookableUntilMinutes: mergedUntil ?? null,
          }
        : {}),
    })
    .where(eq(bookableRooms.id, roomId))
    .returning({ id: bookableRooms.id });
  if (updated.length > 0) {
    await purgePublicCache([PUBLIC_CACHE_TAGS.bookingRooms]);
  }
  return updated.length > 0 ? { ok: true } : { ok: false, code: "not_found" };
}

export async function updateBookableRoom(
  env: PlatformEnv,
  roomId: string,
  patch: {
    isActive?: boolean;
    nameSv?: string;
    nameEn?: string;
    nameFi?: string;
    descriptionSv?: string;
    descriptionEn?: string;
    descriptionFi?: string;
    bookableFromMinutes?: number | null;
    bookableUntilMinutes?: number | null;
  },
): Promise<boolean> {
  return (await updateBookableRoomChecked(env, roomId, patch)).ok;
}

export type RoomClosureCreateResult =
  { ok: true } | { ok: false; code: "room_not_found" | "invalid_window" };

export async function createRoomClosure(
  env: PlatformEnv,
  input: { roomId: string; startsAt: Date; endsAt: Date; description?: string },
): Promise<RoomClosureCreateResult> {
  const startsAtMs = input.startsAt.getTime();
  const endsAtMs = input.endsAt.getTime();
  if (!Number.isFinite(startsAtMs) || !Number.isFinite(endsAtMs) || endsAtMs <= startsAtMs) {
    return { ok: false, code: "invalid_window" };
  }
  const insertResult = await env.DB.prepare(
    `INSERT INTO room_closures (id, room_id, starts_at, ends_at, description)
     SELECT ?, ?, ?, ?, ?
     WHERE EXISTS (SELECT 1 FROM bookable_rooms WHERE id = ?)`,
  )
    .bind(
      crypto.randomUUID(),
      input.roomId,
      startsAtMs,
      endsAtMs,
      input.description?.trim() || "",
      input.roomId,
    )
    .run();
  if (!insertResult.meta?.changes) {
    return { ok: false, code: "room_not_found" };
  }
  return { ok: true as const };
}

export async function deleteRoomClosure(env: PlatformEnv, closureId: string) {
  const db = createDb(env.DB);
  const deleted = await db
    .delete(roomClosures)
    .where(eq(roomClosures.id, closureId))
    .returning({ id: roomClosures.id });
  return deleted.length > 0;
}

export async function listRoomBookingsAdmin(env: PlatformEnv, limit = 150) {
  const db = createDb(env.DB);
  return db
    .select({
      id: roomBookings.id,
      roomId: roomBookings.roomId,
      roomName: bookableRooms.nameSv,
      title: roomBookings.title,
      bookerName: roomBookings.bookerName,
      bookerEmail: roomBookings.bookerEmail,
      purpose: roomBookings.purpose,
      startsAt: roomBookings.startsAt,
      endsAt: roomBookings.endsAt,
      status: roomBookings.status,
      createdAt: roomBookings.createdAt,
    })
    .from(roomBookings)
    .innerJoin(bookableRooms, eq(bookableRooms.id, roomBookings.roomId))
    .orderBy(desc(roomBookings.startsAt))
    .limit(limit);
}

export async function adminSetBookingStatus(
  env: PlatformEnv,
  bookingId: string,
  status: "confirmed" | "cancelled",
): Promise<{ ok: true } | { ok: false; code: "not_found" | "overlap_conflict" | "room_closed" }> {
  const db = createDb(env.DB);
  const existing = await db.query.roomBookings.findFirst({
    where: eq(roomBookings.id, bookingId),
  });
  if (!existing) {
    return { ok: false, code: "not_found" };
  }

  const statusWhere =
    status === "confirmed"
      ? and(
          eq(roomBookings.id, bookingId),
          sql`NOT EXISTS (
            SELECT 1 FROM room_bookings AS rb_conflict
            WHERE rb_conflict.room_id = room_bookings.room_id
              AND rb_conflict.id != room_bookings.id
              AND rb_conflict.status != 'cancelled'
              AND rb_conflict.starts_at < room_bookings.ends_at
              AND rb_conflict.ends_at > room_bookings.starts_at
          ) AND NOT EXISTS (
            SELECT 1 FROM room_closures AS rc_conflict
            WHERE rc_conflict.room_id = room_bookings.room_id
              AND rc_conflict.starts_at < room_bookings.ends_at
              AND rc_conflict.ends_at > room_bookings.starts_at
          )`,
        )
      : eq(roomBookings.id, bookingId);

  const updated = await db
    .update(roomBookings)
    .set({ status })
    .where(statusWhere)
    .returning({ id: roomBookings.id });
  if (updated.length > 0) {
    return { ok: true };
  }

  if (status !== "confirmed") {
    return { ok: false, code: "not_found" };
  }

  const current = await db.query.roomBookings.findFirst({
    where: eq(roomBookings.id, bookingId),
  });
  if (!current) {
    return { ok: false, code: "not_found" };
  }

  const overlappingClosures = await db
    .select({ id: roomClosures.id })
    .from(roomClosures)
    .where(
      and(
        eq(roomClosures.roomId, current.roomId),
        lt(roomClosures.startsAt, current.endsAt),
        gt(roomClosures.endsAt, current.startsAt),
      ),
    )
    .limit(1);

  if (overlappingClosures.length > 0) {
    return { ok: false, code: "room_closed" };
  }

  return { ok: false, code: "overlap_conflict" };
}

export async function adminUpdateRoomBooking(
  env: PlatformEnv,
  input: {
    bookingId: string;
    roomId: string;
    title: string;
    bookerName: string;
    bookerEmail: string;
    purpose?: string;
    startsAt: Date;
    endsAt: Date;
    status: "confirmed" | "cancelled";
  },
): Promise<
  | { ok: true }
  | {
      ok: false;
      code: "not_found" | "room_not_found" | "invalid_window" | "overlap_conflict" | "room_closed";
    }
> {
  if (input.endsAt.getTime() <= input.startsAt.getTime()) {
    return { ok: false, code: "invalid_window" };
  }
  const db = createDb(env.DB);
  const [existing, targetRoom] = await Promise.all([
    db.query.roomBookings.findFirst({ where: eq(roomBookings.id, input.bookingId) }),
    db.query.bookableRooms.findFirst({ where: eq(bookableRooms.id, input.roomId) }),
  ]);
  if (!existing) {
    return { ok: false, code: "not_found" };
  }
  if (!targetRoom) {
    return { ok: false, code: "room_not_found" };
  }

  if (input.status !== "cancelled") {
    const [overlappingClosures, overlappingBookings] = await Promise.all([
      db
        .select({ id: roomClosures.id })
        .from(roomClosures)
        .where(
          and(
            eq(roomClosures.roomId, input.roomId),
            lt(roomClosures.startsAt, input.endsAt),
            gt(roomClosures.endsAt, input.startsAt),
          ),
        )
        .limit(1),
      db
        .select({ id: roomBookings.id })
        .from(roomBookings)
        .where(
          and(
            eq(roomBookings.roomId, input.roomId),
            ne(roomBookings.status, "cancelled"),
            ne(roomBookings.id, input.bookingId),
            lt(roomBookings.startsAt, input.endsAt),
            gt(roomBookings.endsAt, input.startsAt),
          ),
        )
        .limit(1),
    ]);
    if (overlappingClosures.length > 0) {
      return { ok: false, code: "room_closed" };
    }
    if (overlappingBookings.length > 0) {
      return { ok: false, code: "overlap_conflict" };
    }
  }

  const adminUpdateWhere =
    input.status !== "cancelled"
      ? and(
          eq(roomBookings.id, input.bookingId),
          sql`NOT EXISTS (
            SELECT 1 FROM room_bookings AS rb_conflict
            WHERE rb_conflict.room_id = ${input.roomId}
              AND rb_conflict.id != ${input.bookingId}
              AND rb_conflict.status != 'cancelled'
              AND rb_conflict.starts_at < ${input.endsAt.getTime()}
              AND rb_conflict.ends_at > ${input.startsAt.getTime()}
          ) AND NOT EXISTS (
            SELECT 1 FROM room_closures AS rc_conflict
            WHERE rc_conflict.room_id = ${input.roomId}
              AND rc_conflict.starts_at < ${input.endsAt.getTime()}
              AND rc_conflict.ends_at > ${input.startsAt.getTime()}
          )`,
        )
      : eq(roomBookings.id, input.bookingId);

  const updated = await db
    .update(roomBookings)
    .set({
      roomId: input.roomId,
      title: input.title.trim(),
      bookerName: input.bookerName.trim(),
      bookerEmail: input.bookerEmail.trim().toLowerCase(),
      purpose: input.purpose?.trim() ?? "",
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      status: input.status,
    })
    .where(adminUpdateWhere)
    .returning({ id: roomBookings.id });
  return updated.length > 0
    ? { ok: true }
    : { ok: false, code: input.status !== "cancelled" ? "overlap_conflict" : "not_found" };
}

export async function rotateRoomBookingCodeAdmin(env: PlatformEnv, roomId: string) {
  const rotated = await rotateRoomCode(env, roomId);
  if (!rotated) return { ok: false as const };
  return {
    ok: true as const,
    codeGeneration: rotated.codeGeneration,
    newCode: rotated.code,
  };
}
