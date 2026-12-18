import { helsinkiDateAndMinutes } from "@/platform/i18n/helsinki-time";
import { escapeIcsText, foldIcsLine, formatIcsUtc } from "@/platform/ics";
import { constantTimeEqual, hmacSha256, sha256Hex, toHex } from "@/platform/security/encoding";

export const BOOKING_PAST_GRACE_MS = 10 * 60 * 1_000;
export const BOOKING_MAX_DURATION_MS = 7 * 24 * 60 * 60 * 1_000;
export const BOOKING_CODE_GRACE_MS = 15 * 60 * 1_000;
export const BOOKING_ATTEMPT_LIMIT = 5;
export const BOOKING_LOCKOUT_SECONDS = 15 * 60;

/**
 * Exact Django parity (`docs/dev/booking.md`):
 * `digest = HMAC-SHA256(secret, "booking-code:<roomId>:<generation>")`
 * `number = uint64_be(digest[0..8]) % 1_000_000`
 * `code = String(number).padStart(6, "0")`
 */
export async function deriveRoomBookingCode(
  secret: string,
  roomId: string,
  codeGeneration: number,
): Promise<string> {
  const signature = await hmacSha256(secret, `booking-code:${roomId}:${codeGeneration}`);

  let value = 0n;
  for (let i = 0; i < 8; i++) {
    value = (value << 8n) | BigInt(signature[i] ?? 0);
  }
  const codeNumber = Number(value % 1_000_000n);
  return String(codeNumber).padStart(6, "0");
}

/**
 * Session unlock token (`booking/access.py::session_token`):
 * `HMAC-SHA256(secret, "booking-session:<roomId>:<generation>").hex()`
 * Invalidates immediately on room rotation even while the old 6-digit code
 * remains in its 15-minute grace window.
 */
export async function deriveBookingSessionToken(
  secret: string,
  roomId: string,
  codeGeneration: number,
): Promise<string> {
  const signature = await hmacSha256(secret, `booking-session:${roomId}:${codeGeneration}`);
  return toHex(signature);
}

/**
 * Anonymous cancel/edit code (`booking/access.py::cancel_code`):
 * 12 hex characters of `HMAC-SHA256(secret, "booking-cancel:<bookingId>")`.
 */
export async function deriveBookingCancelCode(secret: string, bookingId: string): Promise<string> {
  const signature = await hmacSha256(secret, `booking-cancel:${bookingId}`);
  return toHex(signature).slice(0, 12);
}

/** SHA-256 hex digest stored in `room_bookings.cancel_code_hash` for indexed lookup. */
export async function hashBookingCancelCode(cancelCode: string): Promise<string> {
  const normalized = cancelCode.trim().toLowerCase();
  return sha256Hex(normalized);
}

export interface RoomCodeState {
  id: string;
  codeGeneration: number;
  rotatedAt: Date | null;
}

/**
 * Returns accepted 6-digit codes for a room: always the current generation's code,
 * plus the previous generation's code when `codeGeneration > 1`, `rotatedAt` is set,
 * and `0 <= now - rotatedAt < 15 minutes` (future `rotatedAt` does not revive old codes).
 */
export async function acceptedRoomBookingCodes(
  secret: string,
  room: RoomCodeState,
  now = new Date(),
): Promise<string[]> {
  const current = await deriveRoomBookingCode(secret, room.id, room.codeGeneration);
  if (room.codeGeneration <= 1 || !room.rotatedAt) {
    return [current];
  }
  const elapsedMs = now.getTime() - room.rotatedAt.getTime();
  if (elapsedMs >= 0 && elapsedMs < BOOKING_CODE_GRACE_MS) {
    const previous = await deriveRoomBookingCode(secret, room.id, room.codeGeneration - 1);
    return [current, previous];
  }
  return [current];
}

/**
 * Strips whitespace and compares in constant time against every accepted code
 * without short-circuiting early.
 */
export async function checkRoomBookingCode(
  secret: string,
  room: RoomCodeState,
  submittedCode: string,
  now = new Date(),
): Promise<boolean> {
  const cleaned = submittedCode.trim();
  if (!cleaned) return false;
  const accepted = await acceptedRoomBookingCodes(secret, room, now);
  let matched = false;
  for (const code of accepted) {
    if (constantTimeEqual(cleaned, code)) {
      matched = true;
    }
  }
  return matched;
}

export interface TimeInterval {
  startsAt: Date;
  endsAt: Date;
}

export function intervalsOverlap(a: TimeInterval, b: TimeInterval): boolean {
  return a.startsAt.getTime() < b.endsAt.getTime() && a.endsAt.getTime() > b.startsAt.getTime();
}

export function validateRoomBookableHours(
  bookableFromMinutes: number | null,
  bookableUntilMinutes: number | null,
): { ok: true } | { ok: false; code: "incomplete_bookable_hours" | "invalid_bookable_hours" } {
  const hasFrom = bookableFromMinutes !== null;
  const hasUntil = bookableUntilMinutes !== null;
  if (hasFrom !== hasUntil) {
    return { ok: false, code: "incomplete_bookable_hours" };
  }
  if (hasFrom && hasUntil) {
    if (
      !Number.isInteger(bookableFromMinutes) ||
      !Number.isInteger(bookableUntilMinutes) ||
      bookableFromMinutes < 0 ||
      bookableFromMinutes > 24 * 60 ||
      bookableUntilMinutes < 0 ||
      bookableUntilMinutes > 24 * 60 ||
      bookableUntilMinutes <= bookableFromMinutes
    ) {
      return { ok: false, code: "invalid_bookable_hours" };
    }
  }
  return { ok: true };
}

export type BookingValidationResult =
  | { ok: true }
  | {
      ok: false;
      code:
        | "end_before_start"
        | "start_in_past"
        | "title_required"
        | "booker_name_required"
        | "exceeds_max_duration"
        | "outside_bookable_hours"
        | "room_closed"
        | "overlaps_existing";
    };

/**
 * Parity with Django `booking/models.py::Booking.clean()`:
 * checks end > start, 10-minute past grace on creation, title, booker name,
 * 7-day max duration, room bookable hours, room closures BEFORE overlapping bookings,
 * and permits touching intervals (`end === newStart`).
 */
export function validateBookingWindow(params: {
  isNew: boolean;
  title: string;
  bookerName: string;
  hasAuthor: boolean;
  startsAt: Date;
  endsAt: Date;
  bookableFromMinutes?: number | null;
  bookableUntilMinutes?: number | null;
  closures: TimeInterval[];
  existingBookings: TimeInterval[];
  now?: Date;
}): BookingValidationResult {
  const now = params.now ?? new Date();

  if (params.endsAt.getTime() <= params.startsAt.getTime()) {
    return { ok: false, code: "end_before_start" };
  }
  if (params.isNew && params.startsAt.getTime() < now.getTime() - BOOKING_PAST_GRACE_MS) {
    return { ok: false, code: "start_in_past" };
  }
  if (params.isNew && params.title.trim().length === 0) {
    return { ok: false, code: "title_required" };
  }
  if (!params.hasAuthor && params.bookerName.trim().length === 0) {
    return { ok: false, code: "booker_name_required" };
  }
  if (params.endsAt.getTime() - params.startsAt.getTime() > BOOKING_MAX_DURATION_MS) {
    return { ok: false, code: "exceeds_max_duration" };
  }

  const fromMin = params.bookableFromMinutes ?? null;
  const untilMin = params.bookableUntilMinutes ?? null;
  if (fromMin !== null && untilMin !== null) {
    const startLocal = helsinkiDateAndMinutes(params.startsAt);
    const endLocal = helsinkiDateAndMinutes(params.endsAt);
    const endSubMinuteMs = ((params.endsAt.getTime() % 60_000) + 60_000) % 60_000;
    const isMidnightEnd =
      endLocal.minutes === 0 &&
      endSubMinuteMs === 0 &&
      untilMin === 1440 &&
      helsinkiDateAndMinutes(new Date(params.endsAt.getTime() - 1)).dayKey === startLocal.dayKey;
    const sameDay = startLocal.dayKey === endLocal.dayKey || isMidnightEnd;
    const effectiveEndMinutes = isMidnightEnd ? 1440 : endLocal.minutes;
    const withinEnd =
      effectiveEndMinutes < untilMin || (effectiveEndMinutes === untilMin && endSubMinuteMs === 0);
    const withinRange = startLocal.minutes >= fromMin && withinEnd;
    if (!sameDay || !withinRange) {
      return { ok: false, code: "outside_bookable_hours" };
    }
  }

  const candidate = { startsAt: params.startsAt, endsAt: params.endsAt };
  if (params.closures.some((closure) => intervalsOverlap(candidate, closure))) {
    return { ok: false, code: "room_closed" };
  }
  if (params.existingBookings.some((booking) => intervalsOverlap(candidate, booking))) {
    return { ok: false, code: "overlaps_existing" };
  }

  return { ok: true };
}

/**
 * Generates an RFC 5545 `METHOD:PUBLISH` calendar invite matching `booking/ics.py`:
 * stable UID, UTC timestamps, escaped text, 75-octet folding, STATUS:CONFIRMED,
 * optional cancellation URL, and no ATTENDEE/ORGANIZER/VALARM.
 */
export function generateBookingIcs(params: {
  bookingId: string;
  roomName: string;
  title: string;
  description?: string;
  cancelUrl?: string;
  startsAt: Date;
  endsAt: Date;
  host?: string;
  dtstamp?: Date;
}): string {
  const host = params.host || "date-platform.local";
  const summary = params.title.trim() || params.roomName;
  const cancelUrl = (params.cancelUrl ?? "").replace(/[\r\n]+/g, "").trim();
  const descriptionParts: string[] = [];
  if (params.description?.trim()) {
    descriptionParts.push(params.description.trim());
  }
  if (cancelUrl) {
    descriptionParts.push(`Bokningen kan avbokas på ${cancelUrl}.`);
  }
  const fullDescription = descriptionParts.join("\n");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//DaTe Platform//Booking//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:booking-${params.bookingId}@${host}`,
    `DTSTAMP:${formatIcsUtc(params.dtstamp ?? new Date())}`,
    `DTSTART:${formatIcsUtc(params.startsAt)}`,
    `DTEND:${formatIcsUtc(params.endsAt)}`,
    `SUMMARY:${escapeIcsText(summary)}`,
    `LOCATION:${escapeIcsText(params.roomName)}`,
  ];
  if (fullDescription) {
    lines.push(`DESCRIPTION:${escapeIcsText(fullDescription)}`);
  }
  lines.push("STATUS:CONFIRMED");
  if (cancelUrl) {
    lines.push(`URL:${cancelUrl}`);
  }
  lines.push("END:VEVENT", "END:VCALENDAR");
  return `${lines.map(foldIcsLine).join("\r\n")}\r\n`;
}
