import { and, asc, count, eq, gte, isNull, lte, ne, or, sql } from "drizzle-orm";
import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { constantTimeEqual } from "@/platform/security/encoding";
import {
  HOMEPAGE_BOOKINGS_LIMIT,
  HOMEPAGE_BOOKINGS_WINDOW_DAYS,
  type PublicBookingSummary,
  selectHomepagePublicBookings,
} from "../homepage-bookings";
import { bookableRooms, bookingSettings, roomBookings, roomClosures } from "../schema";
import { deriveBookingCancelCode, hashBookingCancelCode } from "../validation";
import { getBookingSecret, ROOM_PUBLIC_COLUMNS } from "./shared";

export {
  HOMEPAGE_BOOKINGS_LIMIT,
  HOMEPAGE_BOOKINGS_WINDOW_DAYS,
  type PublicBookingSummary,
  selectHomepagePublicBookings,
};

const PUBLIC_BOOKING_COLUMNS = {
  id: roomBookings.id,
  title: roomBookings.title,
  startsAt: roomBookings.startsAt,
  endsAt: roomBookings.endsAt,
  roomId: bookableRooms.id,
  roomSlug: bookableRooms.slug,
  roomNameSv: bookableRooms.nameSv,
  roomNameEn: bookableRooms.nameEn,
  roomNameFi: bookableRooms.nameFi,
} as const;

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

export async function listUpcomingPublicBookings(
  env: PlatformEnv,
  limit = 20,
  now = new Date(),
): Promise<PublicBookingSummary[]> {
  const association = getAssociationConfig(env);
  if (!association.features.booking) {
    return [];
  }
  const db = createDb(env.DB);
  return db
    .select(PUBLIC_BOOKING_COLUMNS)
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

/**
 * Public bookings widget query matching legacy `date/views.py` (`_homepage_context`):
 * up to 5 non-cancelled bookings on active rooms starting within the next 7 days,
 * ordered by `startsAt ASC`, returning only public non-PII fields.
 */
export async function listHomepageUpcomingBookings(
  env: PlatformEnv,
  options?: { limit?: number; windowDays?: number; now?: Date },
): Promise<PublicBookingSummary[]> {
  const association = getAssociationConfig(env);
  if (!association.features.booking) {
    return [];
  }
  const now = options?.now ?? new Date();
  const limit = options?.limit ?? HOMEPAGE_BOOKINGS_LIMIT;
  const windowDays = options?.windowDays ?? HOMEPAGE_BOOKINGS_WINDOW_DAYS;
  const windowEnd = new Date(now.getTime() + windowDays * 24 * 60 * 60 * 1000);
  const db = createDb(env.DB);
  return db
    .select(PUBLIC_BOOKING_COLUMNS)
    .from(roomBookings)
    .innerJoin(bookableRooms, eq(bookableRooms.id, roomBookings.roomId))
    .where(
      and(
        eq(bookableRooms.isActive, true),
        ne(roomBookings.status, "cancelled"),
        gte(roomBookings.startsAt, now),
        lte(roomBookings.startsAt, windowEnd),
      ),
    )
    .orderBy(asc(roomBookings.startsAt))
    .limit(limit);
}

/**
 * Resolves an upcoming booking by its 12-hex-char anonymous cancel/edit code.
 * Only upcoming bookings (`endsAt >= now`) are searchable, matching `booking/access.py`.
 * Combines the indexed `cancel_code_hash` lookup with a lightweight legacy NULL-hash
 * existence check in one D1 batch so misses cost 1 RT when no legacy rows exist.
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
  const [hashedRows, legacyProbe] = await db.batch([
    db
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
      .limit(1),
    db
      .select({ hasLegacy: sql<number>`1`.as("booking_has_legacy_cancel") })
      .from(roomBookings)
      .where(
        and(
          isNull(roomBookings.authorId),
          ne(roomBookings.status, "cancelled"),
          gte(roomBookings.endsAt, now),
          isNull(roomBookings.cancelCodeHash),
        ),
      )
      .limit(1),
  ]);
  const hashedMatch = hashedRows[0];
  if (
    hashedMatch?.cancelCodeHash &&
    constantTimeEqual(hashedMatch.cancelCodeHash, cancelCodeHash)
  ) {
    return hashedMatch;
  }

  if (legacyProbe.length === 0) {
    return null;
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

const CANCEL_CODE_PUBLIC_COLUMNS = {
  id: roomBookings.id,
  roomId: roomBookings.roomId,
  title: roomBookings.title,
  purpose: roomBookings.purpose,
  startsAt: roomBookings.startsAt,
  endsAt: roomBookings.endsAt,
  cancelCodeHash: roomBookings.cancelCodeHash,
  roomNameSv: sql<string | null>`${bookableRooms.nameSv}`.as("cancel_room_name_sv"),
  bookableFromMinutes: sql<number | null>`${bookableRooms.bookableFromMinutes}`.as(
    "cancel_room_bookable_from",
  ),
  bookableUntilMinutes: sql<number | null>`${bookableRooms.bookableUntilMinutes}`.as(
    "cancel_room_bookable_until",
  ),
};

export async function getBookingByCancelCodePublic(
  env: PlatformEnv,
  cancelCode: string,
  now = new Date(),
) {
  const association = getAssociationConfig(env);
  if (!association.features.booking) return null;
  const cleaned = cancelCode.trim().toLowerCase();
  if (!cleaned) return null;

  const db = createDb(env.DB);
  const cancelCodeHash = await hashBookingCancelCode(cleaned);
  const [hashedRows, legacyProbe] = await db.batch([
    db
      .select(CANCEL_CODE_PUBLIC_COLUMNS)
      .from(roomBookings)
      .leftJoin(bookableRooms, eq(bookableRooms.id, roomBookings.roomId))
      .where(
        and(
          isNull(roomBookings.authorId),
          ne(roomBookings.status, "cancelled"),
          gte(roomBookings.endsAt, now),
          eq(roomBookings.cancelCodeHash, cancelCodeHash),
        ),
      )
      .limit(1),
    db
      .select({ hasLegacy: sql<number>`1`.as("booking_has_legacy_cancel") })
      .from(roomBookings)
      .where(
        and(
          isNull(roomBookings.authorId),
          ne(roomBookings.status, "cancelled"),
          gte(roomBookings.endsAt, now),
          isNull(roomBookings.cancelCodeHash),
        ),
      )
      .limit(1),
  ]);

  let matched =
    hashedRows[0]?.cancelCodeHash && constantTimeEqual(hashedRows[0].cancelCodeHash, cancelCodeHash)
      ? hashedRows[0]
      : null;

  if (!matched) {
    if (legacyProbe.length === 0) return null;
    const secret = getBookingSecret(env);
    const legacyRows = await db
      .select(CANCEL_CODE_PUBLIC_COLUMNS)
      .from(roomBookings)
      .leftJoin(bookableRooms, eq(bookableRooms.id, roomBookings.roomId))
      .where(
        and(
          isNull(roomBookings.authorId),
          ne(roomBookings.status, "cancelled"),
          gte(roomBookings.endsAt, now),
          isNull(roomBookings.cancelCodeHash),
        ),
      );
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
  }

  if (!matched) return null;
  return {
    id: matched.id,
    roomId: matched.roomId,
    roomName: matched.roomNameSv ?? matched.roomId,
    bookableFromMinutes: matched.bookableFromMinutes ?? null,
    bookableUntilMinutes: matched.bookableUntilMinutes ?? null,
    title: matched.title,
    purpose: matched.purpose,
    startsAt: matched.startsAt,
    endsAt: matched.endsAt,
    started: matched.startsAt.getTime() <= now.getTime(),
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
  const matchedRoomIdSubquery =
    numericLegacyId !== null
      ? sql`(SELECT ${bookableRooms.id} FROM ${bookableRooms} WHERE (${bookableRooms.id} = ${trimmed} OR ${bookableRooms.slug} = ${trimmed} OR ${bookableRooms.legacyId} = ${numericLegacyId}) AND ${bookableRooms.isActive} = 1 LIMIT 1)`
      : sql`(SELECT ${bookableRooms.id} FROM ${bookableRooms} WHERE (${bookableRooms.id} = ${trimmed} OR ${bookableRooms.slug} = ${trimmed}) AND ${bookableRooms.isActive} = 1 LIMIT 1)`;

  const [roomRows, closures, bookings, settings] = await db.batch([
    db
      .select(ROOM_PUBLIC_COLUMNS)
      .from(bookableRooms)
      .where(and(matcher, eq(bookableRooms.isActive, true)))
      .limit(1),
    db
      .select()
      .from(roomClosures)
      .where(
        and(sql`${roomClosures.roomId} = ${matchedRoomIdSubquery}`, gte(roomClosures.endsAt, now)),
      )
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
          sql`${roomBookings.roomId} = ${matchedRoomIdSubquery}`,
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
  const room = roomRows[0];
  if (!room) return null;

  return { room, closures, bookings, codeInstructions: settings[0]?.codeInstructions ?? "" };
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
