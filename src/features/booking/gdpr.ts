import { eq, inArray, or, sql } from "drizzle-orm";
import {
  chunkGdprValues,
  type GdprErasureContext,
  type GdprExportContext,
} from "@/platform/gdpr/types";
import { roomBookings } from "./schema";

export interface GdprRoomBookingRow {
  id: string;
  roomId: string;
  title: string;
  bookerName: string;
  bookerEmail: string;
  startsAt: Date;
  endsAt: Date;
}

export async function exportBookingGdprData(ctx: GdprExportContext): Promise<GdprRoomBookingRow[]> {
  const { db, subject } = ctx;
  const { normalizedEmail, userIds } = subject;
  const userIdChunks = chunkGdprValues(userIds, 50);

  const selectFields = {
    id: roomBookings.id,
    roomId: roomBookings.roomId,
    title: roomBookings.title,
    bookerName: roomBookings.bookerName,
    bookerEmail: roomBookings.bookerEmail,
    startsAt: roomBookings.startsAt,
    endsAt: roomBookings.endsAt,
  };

  const [bookingsByEmail, ...bookingsByAuthorChunks] = await Promise.all([
    db
      .select(selectFields)
      .from(roomBookings)
      .where(sql`LOWER(${roomBookings.bookerEmail}) = ${normalizedEmail}`),
    ...userIdChunks.map((chunk) =>
      db.select(selectFields).from(roomBookings).where(inArray(roomBookings.authorId, chunk)),
    ),
  ]);

  const bookingMap = new Map<string, GdprRoomBookingRow>();
  for (const booking of [...bookingsByEmail, ...bookingsByAuthorChunks.flat()]) {
    bookingMap.set(booking.id, booking);
  }
  return Array.from(bookingMap.values());
}

export async function anonymizeBookingGdprData(
  ctx: GdprErasureContext,
): Promise<{ affectedCount: number }> {
  const { db, normalizedEmail, userIds, dryRun, anonymizedEmail } = ctx;
  const userIdChunks = chunkGdprValues(userIds, 50);

  let bookings: Array<{ id: string }>;
  if (userIdChunks.length === 0) {
    bookings = await db
      .select({ id: roomBookings.id })
      .from(roomBookings)
      .where(sql`LOWER(${roomBookings.bookerEmail}) = ${normalizedEmail}`);
  } else if (userIdChunks.length === 1 && userIdChunks[0]) {
    bookings = await db
      .select({ id: roomBookings.id })
      .from(roomBookings)
      .where(
        or(
          inArray(roomBookings.authorId, userIdChunks[0]),
          sql`LOWER(${roomBookings.bookerEmail}) = ${normalizedEmail}`,
        ),
      );
  } else {
    const [byEmail, ...byAuthorChunks] = await Promise.all([
      db
        .select({ id: roomBookings.id })
        .from(roomBookings)
        .where(sql`LOWER(${roomBookings.bookerEmail}) = ${normalizedEmail}`),
      ...userIdChunks.map((chunk) =>
        db
          .select({ id: roomBookings.id })
          .from(roomBookings)
          .where(inArray(roomBookings.authorId, chunk)),
      ),
    ]);
    const merged = new Map<string, { id: string }>();
    for (const row of [...byEmail, ...byAuthorChunks.flat()]) {
      merged.set(row.id, row);
    }
    bookings = Array.from(merged.values());
  }

  if (dryRun) {
    return { affectedCount: bookings.length };
  }

  for (let i = 0; i < bookings.length; i += 25) {
    const chunk = bookings.slice(i, i + 25);
    const stmts = chunk.map((booking) =>
      db
        .update(roomBookings)
        .set({
          authorId: null,
          title: "Deleted booking",
          purpose: "",
          cancelCodeHash: null,
          bookerName: "Deleted User",
          bookerEmail: anonymizedEmail(booking.id),
        })
        .where(eq(roomBookings.id, booking.id)),
    );
    if (stmts[0]) {
      await db.batch([stmts[0], ...stmts.slice(1)]);
    }
  }

  return { affectedCount: bookings.length };
}
