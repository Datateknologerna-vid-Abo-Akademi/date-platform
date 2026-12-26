import { and, asc, eq, gt, gte, lt, ne, or, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { D1RateLimitConsumeOptions } from "@/platform/auth/rate-limit";
import { authRateLimit, session, user } from "@/platform/auth/schema";
import {
  buildActiveSessionUserIdSubquery,
  verifyBetterAuthSessionCookieToken,
} from "@/platform/auth/session";
import { PUBLIC_CACHE_TAGS, purgePublicCache } from "@/platform/cache";
import { createDb } from "@/platform/database";
import { getDisplayEmail } from "@/platform/email/placeholder";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { helsinkiDateKey } from "@/platform/i18n/helsinki-time";
import { dispatchOutboxEntriesFastPath, type PreparedOutboxEntry } from "@/platform/jobs/outbox";
import { readCookieValue } from "@/platform/security/cookies";
import { bookableRooms, bookingSettings, roomBookings, roomClosures } from "../schema";
import { hasRoomAccess } from "./access";
import { ROOM_PUBLIC_COLUMNS } from "./shared";

export const AUTHENTICATED_BOOKING_RATE_LIMIT = 20;
export const AUTHENTICATED_BOOKING_RATE_WINDOW_SECONDS = 10 * 60;

export function authenticatedBookingRateLimitKey(userId: string): string {
  return `booking:create:user:${userId}`;
}

export function roomUnlockCookieName(roomId: string): string {
  return `booking_unlock_${encodeURIComponent(roomId)}`;
}

export interface BookingSessionActor {
  id: string;
  name: string;
  email: string;
}

export interface PrefetchedRoomBookingContext {
  room: typeof bookableRooms.$inferSelect | null;
  closures: Array<{ startsAt: Date; endsAt: Date }>;
  overlapping: Array<{ startsAt: Date; endsAt: Date }>;
}

export interface PreloadedRoomBookingRequest {
  actor: BookingSessionActor | null;
  prefetched: PrefetchedRoomBookingContext;
  rateLimitBucket: { count: number; resetAtMs: number } | null;
  evaluatedAtMs: number;
}

export interface ResolvedBookingRateLimit {
  rule: D1RateLimitConsumeOptions | null;
  alreadyRateLimited: { remainingSeconds: number } | null;
}

function buildBookingSessionUserQuery(
  db: ReturnType<typeof createDb>,
  sessionToken: string,
  now: Date,
) {
  return db
    .select({
      userId: sql<string>`${user.id}`.as("booking_actor_id"),
      name: sql<string>`${user.name}`.as("booking_actor_name"),
      email: sql<string>`${user.email}`.as("booking_actor_email"),
    })
    .from(session)
    .innerJoin(user, eq(user.id, session.userId))
    .where(
      and(eq(session.token, sessionToken), gte(session.expiresAt, now), eq(user.isActive, true)),
    )
    .limit(1);
}

/**
 * Resolves the authenticated booking creation rate-limit rule and checks whether
 * Batch 1 already observed an active exhausted bucket so rate-limited callers
 * can be rejected with zero D1 writes.
 */
export function resolvePreloadedBookingRateLimit(
  preloaded: PreloadedRoomBookingRequest,
): ResolvedBookingRateLimit {
  if (!preloaded.actor) {
    return { rule: null, alreadyRateLimited: null };
  }
  const rule: D1RateLimitConsumeOptions = {
    key: authenticatedBookingRateLimitKey(preloaded.actor.id),
    limit: AUTHENTICATED_BOOKING_RATE_LIMIT,
    windowSeconds: AUTHENTICATED_BOOKING_RATE_WINDOW_SECONDS,
    now: preloaded.evaluatedAtMs,
  };
  const bucket = preloaded.rateLimitBucket;
  if (bucket && bucket.resetAtMs > preloaded.evaluatedAtMs && bucket.count >= rule.limit) {
    return {
      rule,
      alreadyRateLimited: {
        remainingSeconds: Math.max(
          1,
          Math.ceil((bucket.resetAtMs - preloaded.evaluatedAtMs) / 1000),
        ),
      },
    };
  }
  return { rule, alreadyRateLimited: null };
}

/**
 * Preloads the room, overlapping closures and bookings, optional active session
 * user, and optional authenticated rate-limit bucket in one D1 `db.batch([...])`
 * round trip after locally verifying the Better Auth cookie signature via Web Crypto.
 */
export async function preloadCreateRoomBookingContext(
  env: PlatformEnv,
  headers: Headers,
  input: { roomId: string; startsAt: Date; endsAt: Date },
  options?: { now?: Date; sessionToken?: string | null },
): Promise<PreloadedRoomBookingRequest> {
  const now = options?.now ?? new Date();
  const nowMs = now.getTime();
  if (!getAssociationConfig(env).features.booking) {
    return {
      actor: null,
      prefetched: { room: null, closures: [], overlapping: [] },
      rateLimitBucket: null,
      evaluatedAtMs: nowMs,
    };
  }

  const sessionToken =
    options?.sessionToken !== undefined
      ? options.sessionToken
      : await verifyBetterAuthSessionCookieToken(env, headers);
  const db = createDb(env.DB);

  const roomQuery = db
    .select()
    .from(bookableRooms)
    .where(eq(bookableRooms.id, input.roomId))
    .limit(1);

  const closuresQuery = db
    .select({ startsAt: roomClosures.startsAt, endsAt: roomClosures.endsAt })
    .from(roomClosures)
    .where(
      and(
        eq(roomClosures.roomId, input.roomId),
        lt(roomClosures.startsAt, input.endsAt),
        gt(roomClosures.endsAt, input.startsAt),
      ),
    )
    .limit(200);

  const overlappingQuery = db
    .select({ startsAt: roomBookings.startsAt, endsAt: roomBookings.endsAt })
    .from(roomBookings)
    .where(
      and(
        eq(roomBookings.roomId, input.roomId),
        ne(roomBookings.status, "cancelled"),
        lt(roomBookings.startsAt, input.endsAt),
        gt(roomBookings.endsAt, input.startsAt),
      ),
    );

  const batchItems: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
    roomQuery,
    closuresQuery,
    overlappingQuery,
  ];

  let actorIdx: number | null = null;
  let rateLimitIdx: number | null = null;
  if (sessionToken) {
    actorIdx = batchItems.length;
    batchItems.push(buildBookingSessionUserQuery(db, sessionToken, now));
    rateLimitIdx = batchItems.length;
    const activeUserSubquery = buildActiveSessionUserIdSubquery(sessionToken, now);
    batchItems.push(
      db
        .select({
          count: authRateLimit.count,
          resetAt: authRateLimit.resetAt,
        })
        .from(authRateLimit)
        .where(eq(authRateLimit.key, sql`${"booking:create:user:"} || ${activeUserSubquery}`))
        .limit(1),
    );
  }

  const batchResults = await db.batch(batchItems);
  const room = (batchResults[0] as Array<typeof bookableRooms.$inferSelect>)[0] ?? null;
  const closures = batchResults[1] as Array<{ startsAt: Date; endsAt: Date }>;
  const overlapping = batchResults[2] as Array<{ startsAt: Date; endsAt: Date }>;

  let actor: BookingSessionActor | null = null;
  if (actorIdx !== null) {
    const row = (
      batchResults[actorIdx] as Array<{ userId: string; name: string; email: string }>
    )[0];
    if (row?.userId) {
      actor = { id: row.userId, name: row.name, email: row.email };
    }
  }

  let rateLimitBucket: { count: number; resetAtMs: number } | null = null;
  if (rateLimitIdx !== null) {
    const rlRow = (batchResults[rateLimitIdx] as Array<{ count: number; resetAt: number }>)[0];
    if (rlRow) {
      rateLimitBucket = { count: Number(rlRow.count), resetAtMs: Number(rlRow.resetAt) };
    }
  }

  return {
    actor,
    prefetched: { room, closures, overlapping },
    rateLimitBucket,
    evaluatedAtMs: nowMs,
  };
}

/**
 * Loads the room booking page, upcoming closures and bookings, booking settings,
 * and optional active session user in ONE single D1 `db.batch([...])` round trip,
 * then verifies the room unlock cookie locally via pure Web Crypto.
 */
export async function getRoomBookingPageForRequest(
  env: PlatformEnv,
  headers: Headers,
  roomId: string,
  options?: { now?: Date },
) {
  const now = options?.now ?? new Date();
  const today = helsinkiDateKey(now);
  const turnstileSiteKey = env.TURNSTILE_SITE_KEY ?? null;

  if (!getAssociationConfig(env).features.booking) {
    return {
      room: null,
      closures: [],
      bookings: [],
      codeInstructions: "",
      today,
      unlocked: false,
      authenticated: false,
      currentEmail: "",
      turnstileSiteKey,
    };
  }

  const sessionToken = await verifyBetterAuthSessionCookieToken(env, headers);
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
  const matchedRoomIdSubquery =
    numericLegacyId !== null
      ? sql`(SELECT ${bookableRooms.id} FROM ${bookableRooms} WHERE (${bookableRooms.id} = ${trimmed} OR ${bookableRooms.slug} = ${trimmed} OR ${bookableRooms.legacyId} = ${numericLegacyId}) AND ${bookableRooms.isActive} = 1 LIMIT 1)`
      : sql`(SELECT ${bookableRooms.id} FROM ${bookableRooms} WHERE (${bookableRooms.id} = ${trimmed} OR ${bookableRooms.slug} = ${trimmed}) AND ${bookableRooms.isActive} = 1 LIMIT 1)`;

  const roomQuery = db
    .select({
      ...ROOM_PUBLIC_COLUMNS,
      codeGeneration: bookableRooms.codeGeneration,
      rotatedAt: bookableRooms.rotatedAt,
    })
    .from(bookableRooms)
    .where(and(matcher, eq(bookableRooms.isActive, true)))
    .limit(1);

  const closuresQuery = db
    .select()
    .from(roomClosures)
    .where(
      and(sql`${roomClosures.roomId} = ${matchedRoomIdSubquery}`, gte(roomClosures.endsAt, now)),
    )
    .orderBy(asc(roomClosures.startsAt))
    .limit(200);

  const bookingsQuery = db
    .select({
      id: roomBookings.id,
      title: roomBookings.title,
      startsAt: roomBookings.startsAt,
      endsAt: roomBookings.endsAt,
    })
    .from(roomBookings)
    .where(
      and(
        sql`${roomBookings.roomId} = ${matchedRoomIdSubquery}`,
        ne(roomBookings.status, "cancelled"),
        gte(roomBookings.endsAt, now),
      ),
    )
    .orderBy(asc(roomBookings.startsAt))
    .limit(50);

  const settingsQuery = db
    .select({ codeInstructions: bookingSettings.codeInstructions })
    .from(bookingSettings)
    .limit(1);

  const batchItems: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
    roomQuery,
    closuresQuery,
    bookingsQuery,
    settingsQuery,
  ];
  let actorIdx: number | null = null;
  if (sessionToken) {
    actorIdx = batchItems.length;
    batchItems.push(buildBookingSessionUserQuery(db, sessionToken, now));
  }

  const batchResults = await db.batch(batchItems);
  const rawRoom = (batchResults[0] as Awaited<typeof roomQuery>)[0] ?? null;
  const closures = batchResults[1] as Awaited<typeof closuresQuery>;
  const bookings = batchResults[2] as Awaited<typeof bookingsQuery>;
  const settings = batchResults[3] as Awaited<typeof settingsQuery>;

  let actor: BookingSessionActor | null = null;
  if (actorIdx !== null) {
    const row = (
      batchResults[actorIdx] as Array<{ userId: string; name: string; email: string }>
    )[0];
    if (row?.userId) {
      actor = { id: row.userId, name: row.name, email: row.email };
    }
  }

  if (!rawRoom) {
    return {
      room: null,
      closures: [],
      bookings: [],
      codeInstructions: "",
      today,
      unlocked: Boolean(actor),
      authenticated: Boolean(actor),
      currentEmail: actor ? getDisplayEmail(actor.email) : "",
      turnstileSiteKey,
    };
  }

  const { codeGeneration, rotatedAt, ...publicRoom } = rawRoom;
  const unlockToken = readCookieValue(headers.get("cookie"), roomUnlockCookieName(publicRoom.id));
  const unlocked =
    Boolean(actor) ||
    Boolean(
      unlockToken &&
        (await hasRoomAccess(env, { id: publicRoom.id, codeGeneration, rotatedAt }, unlockToken)),
    );

  return {
    room: publicRoom,
    closures,
    bookings,
    codeInstructions: settings[0]?.codeInstructions ?? "",
    today,
    unlocked,
    authenticated: Boolean(actor),
    currentEmail: actor ? getDisplayEmail(actor.email) : "",
    turnstileSiteKey,
  };
}

/**
 * Runs post-commit booking side effects (transactional outbox fast-path dispatch
 * and public booking room cache purge) off the critical response path when
 * `waitUntil` is available, falling back to awaited execution otherwise.
 */
export async function runBookingPostCommit(
  env: PlatformEnv,
  options: {
    action: "create" | "edit" | "cancel";
    bookingId: string;
    now: Date;
    outboxEntry?: PreparedOutboxEntry | null;
    waitUntil?: ((promise: Promise<unknown>) => void) | null;
  },
): Promise<void> {
  const outboxWork = async () => {
    if (!options.outboxEntry) return;
    try {
      const result = await dispatchOutboxEntriesFastPath(env, [options.outboxEntry], {
        now: options.now,
      });
      if (result.failed > 0 && options.waitUntil) {
        console.warn(
          JSON.stringify({
            level: "warn",
            event: `booking.${options.action}_outbox_dispatch_partial_failure`,
            bookingId: options.bookingId,
            dispatched: result.dispatched,
            failed: result.failed,
          }),
        );
      }
    } catch (error) {
      console.warn(
        JSON.stringify({
          level: "warn",
          event: `booking.${options.action}_outbox_dispatch_failed`,
          bookingId: options.bookingId,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  };

  const purgeCacheWork = async () => {
    try {
      await purgePublicCache([PUBLIC_CACHE_TAGS.bookingRooms]);
    } catch (error) {
      console.warn(
        JSON.stringify({
          level: "warn",
          event: `booking.${options.action}_cache_purge_failed`,
          bookingId: options.bookingId,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  };

  if (options.waitUntil) {
    options.waitUntil(Promise.all([outboxWork(), purgeCacheWork()]));
    return;
  }

  await outboxWork();
  await purgeCacheWork();
}
