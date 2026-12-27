import { and, asc, count, desc, eq, gt, lt, lte, sql } from "drizzle-orm";
import { PUBLIC_CACHE_TAGS, purgePublicCache } from "@/platform/cache";
import { createDb } from "@/platform/database";
import { runBatchedDbPage } from "@/platform/database/pagination";
import type { PlatformEnv } from "@/platform/env";
import { bookableRooms, roomBookings, roomClosures } from "../schema";

export type AdminCreateRoomBookingResult =
  | { ok: true; id: string }
  | {
      ok: false;
      code: "room_not_found" | "invalid_window" | "overlap_conflict" | "room_closed";
    };

export async function adminCreateRoomBooking(
  env: PlatformEnv,
  input: {
    roomId: string;
    title: string;
    bookerName: string;
    bookerEmail: string;
    purpose?: string;
    startsAt: Date;
    endsAt: Date;
    status: "confirmed" | "cancelled";
    authorId?: string | null;
  },
): Promise<AdminCreateRoomBookingResult> {
  const startsAtMs = input.startsAt.getTime();
  const endsAtMs = input.endsAt.getTime();
  if (!Number.isFinite(startsAtMs) || !Number.isFinite(endsAtMs) || endsAtMs <= startsAtMs) {
    return { ok: false, code: "invalid_window" };
  }

  const db = createDb(env.DB);
  const targetRoom = await db.query.bookableRooms.findFirst({
    where: eq(bookableRooms.id, input.roomId),
  });
  if (!targetRoom) {
    return { ok: false, code: "room_not_found" };
  }

  const id = crypto.randomUUID();
  const nowMs = Date.now();
  const cleanTitle = input.title.trim();
  const cleanName = input.bookerName.trim();
  const cleanEmail = input.bookerEmail.trim().toLowerCase();
  const cleanPurpose = input.purpose?.trim() ?? "";
  const authorId = input.authorId ?? null;

  if (input.status === "cancelled") {
    const insertResult = await env.DB.prepare(
      `INSERT INTO room_bookings (
         id, room_id, author_id, title, booker_name, booker_email, purpose,
         starts_at, ends_at, status, cancel_code_hash, created_at
       )
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 'cancelled', NULL, ?
       WHERE EXISTS (SELECT 1 FROM bookable_rooms WHERE id = ?)`,
    )
      .bind(
        id,
        input.roomId,
        authorId,
        cleanTitle,
        cleanName,
        cleanEmail,
        cleanPurpose,
        startsAtMs,
        endsAtMs,
        nowMs,
        input.roomId,
      )
      .run();
    if (!insertResult.meta?.changes) {
      return { ok: false, code: "room_not_found" };
    }
    return { ok: true, id };
  }

  const insertResult = await env.DB.prepare(
    `INSERT INTO room_bookings (
       id, room_id, author_id, title, booker_name, booker_email, purpose,
       starts_at, ends_at, status, cancel_code_hash, created_at
     )
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', NULL, ?
     WHERE EXISTS (SELECT 1 FROM bookable_rooms WHERE id = ?)
       AND NOT EXISTS (
         SELECT 1 FROM room_bookings AS rb_conflict
         WHERE rb_conflict.room_id = ?
           AND rb_conflict.status != 'cancelled'
           AND rb_conflict.starts_at < ?
           AND rb_conflict.ends_at > ?
       )
       AND NOT EXISTS (
         SELECT 1 FROM room_closures AS rc_conflict
         WHERE rc_conflict.room_id = ?
           AND rc_conflict.starts_at < ?
           AND rc_conflict.ends_at > ?
       )`,
  )
    .bind(
      id,
      input.roomId,
      authorId,
      cleanTitle,
      cleanName,
      cleanEmail,
      cleanPurpose,
      startsAtMs,
      endsAtMs,
      nowMs,
      input.roomId,
      input.roomId,
      endsAtMs,
      startsAtMs,
      input.roomId,
      endsAtMs,
      startsAtMs,
    )
    .run();

  if (insertResult.meta?.changes) {
    await purgePublicCache([PUBLIC_CACHE_TAGS.bookingRooms]);
    return { ok: true, id };
  }

  const [roomCheck, overlappingClosures] = await Promise.all([
    db.query.bookableRooms.findFirst({ where: eq(bookableRooms.id, input.roomId) }),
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
  ]);
  if (!roomCheck) {
    return { ok: false, code: "room_not_found" };
  }
  if (overlappingClosures.length > 0) {
    return { ok: false, code: "room_closed" };
  }
  return { ok: false, code: "overlap_conflict" };
}

export async function adminDeleteRoomBooking(
  env: PlatformEnv,
  bookingId: string,
): Promise<{ ok: true } | { ok: false; code: "not_found" }> {
  const db = createDb(env.DB);
  const deleted = await db
    .delete(roomBookings)
    .where(eq(roomBookings.id, bookingId))
    .returning({ id: roomBookings.id });
  if (deleted.length === 0) {
    return { ok: false, code: "not_found" };
  }
  await purgePublicCache([PUBLIC_CACHE_TAGS.bookingRooms]);
  return { ok: true };
}

export type RoomClosureAdminListParams = {
  query?: string;
  roomId?: string;
  scope?: "all" | "upcoming" | "past";
  page?: number;
  pageSize?: number;
  now?: Date;
};

const CLOSURE_ADMIN_COLUMNS = {
  id: roomClosures.id,
  roomId: roomClosures.roomId,
  roomName: sql<string>`${bookableRooms.nameSv}`.as("closure_room_name"),
  startsAt: roomClosures.startsAt,
  endsAt: roomClosures.endsAt,
  description: roomClosures.description,
};

export async function listRoomClosuresAdminPage(
  env: PlatformEnv,
  params: RoomClosureAdminListParams = {},
) {
  const db = createDb(env.DB);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${roomClosures.description}) LIKE ${pattern} OR LOWER(${bookableRooms.nameSv}) LIKE ${pattern} OR LOWER(COALESCE(${bookableRooms.nameEn}, '')) LIKE ${pattern} OR LOWER(COALESCE(${bookableRooms.nameFi}, '')) LIKE ${pattern})`,
    );
  }
  if (params.roomId) {
    conditions.push(eq(roomClosures.roomId, params.roomId));
  }
  const now = params.now ?? new Date();
  if (params.scope === "upcoming") {
    conditions.push(gt(roomClosures.endsAt, now));
  } else if (params.scope === "past") {
    conditions.push(lte(roomClosures.endsAt, now));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const join = eq(bookableRooms.id, roomClosures.roomId);
  const orderBy =
    params.scope === "upcoming"
      ? [asc(roomClosures.startsAt), asc(roomClosures.endsAt)]
      : [desc(roomClosures.startsAt), desc(roomClosures.endsAt)];

  return runBatchedDbPage(db, {
    ...params,
    countQuery: db
      .select({ total: count() })
      .from(roomClosures)
      .innerJoin(bookableRooms, join)
      .where(whereClause),
    buildRowsQuery: ({ limit, offset }) =>
      db
        .select(CLOSURE_ADMIN_COLUMNS)
        .from(roomClosures)
        .innerJoin(bookableRooms, join)
        .where(whereClause)
        .orderBy(...orderBy)
        .limit(limit)
        .offset(offset),
  });
}
