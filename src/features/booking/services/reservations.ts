import { and, eq, gt, gte, isNull, lt, ne } from "drizzle-orm";
import { PUBLIC_CACHE_TAGS, purgePublicCache } from "@/platform/cache";
import { createDb } from "@/platform/database";
import { isPlaceholderEmail } from "@/platform/email";
import { buildBookingConfirmationEmail } from "@/platform/email/templates";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import {
  buildConditionalRawOutboxInsert,
  dispatchOutboxEntriesFastPath,
  prepareOutboxEntry,
} from "@/platform/jobs/outbox";
import { bookableRooms, roomBookings, roomClosures } from "../schema";
import {
  BOOKING_PAST_GRACE_MS,
  deriveBookingCancelCode,
  generateBookingIcs,
  hashBookingCancelCode,
  validateBookingWindow,
} from "../validation";
import { hasRoomAccess, verifyRoomCode } from "./access";
import { findBookingByCancelCode } from "./queries";
import { buildBookingCancelUrl, getBookingHost, getBookingSecret } from "./shared";

function prepareBookingConfirmationOutboxEntry(
  env: PlatformEnv,
  association: ReturnType<typeof getAssociationConfig>,
  params: {
    bookingId: string;
    roomName: string;
    bookerEmail: string;
    title: string;
    purpose?: string;
    startsAt: Date;
    endsAt: Date;
    cancelCode?: string;
    isMemberBooking: boolean;
    now: Date;
  },
) {
  const normalizedEmail = params.bookerEmail.trim().toLowerCase();
  if (!normalizedEmail || isPlaceholderEmail(normalizedEmail)) {
    return null;
  }
  const icsContent = generateBookingIcs({
    bookingId: params.bookingId,
    roomName: params.roomName,
    title: params.title,
    description: params.purpose ?? "",
    cancelUrl: buildBookingCancelUrl(env, params.cancelCode),
    startsAt: params.startsAt,
    endsAt: params.endsAt,
    host: getBookingHost(env),
    dtstamp: params.now,
  });
  const confirmationEmail = buildBookingConfirmationEmail({
    association,
    locale: association.defaultLocale,
    roomName: params.roomName,
    title: params.title,
    purpose: params.purpose || undefined,
    startsAt: params.startsAt,
    endsAt: params.endsAt,
    cancelCode: params.cancelCode,
    isMemberBooking: params.isMemberBooking,
  });
  return prepareOutboxEntry(
    {
      type: "email.send",
      to: normalizedEmail,
      calendar: { bookingId: params.bookingId, content: icsContent },
      subject: confirmationEmail.subject,
      textBody: confirmationEmail.textBody,
      htmlBody: confirmationEmail.htmlBody,
      locale: confirmationEmail.locale,
    },
    { now: params.now },
  );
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
  const confirmationOutboxEntry = prepareBookingConfirmationOutboxEntry(env, association, {
    bookingId: id,
    roomName: room.nameSv,
    bookerEmail: cleanEmail,
    title: cleanTitle,
    purpose: cleanPurpose || undefined,
    startsAt: input.startsAt,
    endsAt: input.endsAt,
    cancelCode,
    isMemberBooking: Boolean(input.authorId),
    now,
  });

  const insertBookingStmt = env.DB.prepare(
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
  ).bind(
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
  );

  const [insertResult] = await env.DB.batch(
    confirmationOutboxEntry
      ? [
          insertBookingStmt,
          buildConditionalRawOutboxInsert(
            env,
            confirmationOutboxEntry,
            "SELECT 1 FROM room_bookings WHERE id = ?",
            [id],
          ),
        ]
      : [insertBookingStmt],
  );

  if (!insertResult?.meta?.changes) {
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

  if (confirmationOutboxEntry) {
    await dispatchOutboxEntriesFastPath(env, [confirmationOutboxEntry], { now });
  }
  await purgePublicCache([PUBLIC_CACHE_TAGS.bookingRooms]);

  return { ok: true as const, id, cancelCode };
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

  const titleChanged = cleanTitle !== existing.title;
  const shouldNotify =
    (titleChanged || timesChanged) &&
    Boolean(existing.bookerEmail) &&
    !isPlaceholderEmail(existing.bookerEmail);
  let editOutboxEntry: ReturnType<typeof prepareOutboxEntry> | null = null;
  if (shouldNotify) {
    const cancelCode = !existing.authorId
      ? await deriveBookingCancelCode(secret, existing.id)
      : undefined;
    editOutboxEntry = prepareBookingConfirmationOutboxEntry(env, association, {
      bookingId: existing.id,
      roomName: room.nameSv,
      bookerEmail: existing.bookerEmail,
      title: cleanTitle,
      purpose: nextPurpose || undefined,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      cancelCode,
      isMemberBooking: Boolean(existing.authorId),
      now,
    });
  }

  const startMs = input.startsAt.getTime();
  const endMs = input.endsAt.getTime();
  const requiredAuthorId = input.authorId ?? null;
  const updateStmt = env.DB.prepare(
    `UPDATE room_bookings
     SET title = ?, purpose = ?, starts_at = ?, ends_at = ?
     WHERE id = ? AND room_id = ? AND (? IS NULL OR author_id = ?) AND status != 'cancelled'
       AND NOT EXISTS (
         SELECT 1 FROM room_bookings AS rb_conflict
         WHERE rb_conflict.room_id = ?
           AND rb_conflict.id != ?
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
  ).bind(
    cleanTitle,
    nextPurpose,
    startMs,
    endMs,
    existing.id,
    existing.roomId,
    requiredAuthorId,
    requiredAuthorId,
    existing.roomId,
    existing.id,
    endMs,
    startMs,
    existing.roomId,
    endMs,
    startMs,
  );
  const [updateResult] = await env.DB.batch(
    editOutboxEntry
      ? [
          updateStmt,
          buildConditionalRawOutboxInsert(
            env,
            editOutboxEntry,
            "SELECT 1 FROM room_bookings WHERE id = ? AND title = ? AND purpose = ? AND starts_at = ? AND ends_at = ? AND status != 'cancelled'",
            [existing.id, cleanTitle, nextPurpose, startMs, endMs],
          ),
        ]
      : [updateStmt],
  );

  if (!updateResult?.meta?.changes) {
    return { ok: false as const, code: "booking_conflict" as const };
  }

  if (editOutboxEntry) {
    await dispatchOutboxEntriesFastPath(env, [editOutboxEntry], { now });
  }
  await purgePublicCache([PUBLIC_CACHE_TAGS.bookingRooms]);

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
  await purgePublicCache([PUBLIC_CACHE_TAGS.bookingRooms]);

  return { ok: true as const, id: deletedRow.id };
}
