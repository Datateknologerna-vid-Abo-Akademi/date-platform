import { and, eq, sql } from "drizzle-orm";
import {
  clearD1RateLimit,
  consumeD1RateLimit,
  extendD1RateLimitWindow,
  readD1RateLimit,
} from "@/platform/auth/rate-limit";
import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { constantTimeEqual } from "@/platform/security/encoding";
import { bookableRooms } from "../schema";
import {
  BOOKING_ATTEMPT_LIMIT,
  BOOKING_LOCKOUT_SECONDS,
  checkRoomBookingCode,
  deriveBookingSessionToken,
  deriveRoomBookingCode,
} from "../validation";
import { getBookingSecret, lockoutKey, type RoomAccessState } from "./shared";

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

export async function verifyRoomCode(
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
