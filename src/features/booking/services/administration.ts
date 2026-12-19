import { and, asc, count, desc, eq, gt, lt, ne, sql } from "drizzle-orm";
import { PUBLIC_CACHE_TAGS, purgePublicCache } from "@/platform/cache";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import type { PlatformEnv } from "@/platform/env";
import { bookableRooms, bookingSettings, roomBookings, roomClosures } from "../schema";
import { validateRoomBookableHours } from "../validation";
import { rotateRoomCode } from "./access";
import { deriveCurrentRoomCodeOrNull } from "./shared";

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
