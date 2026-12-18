import { constantTimeEqual } from "@/platform/security/encoding";

export const ATTENDANCE_NO_END_LISTING_HOURS = 24;
export const ATTENDANCE_ATTEMPT_LIMIT = 5;
export const ATTENDANCE_LOCKOUT_SECONDS = 60;

/**
 * Web Crypto RFC 6238 6-digit SHA-1 TOTP generator & verifier for meeting attendance
 * (parity with `attendance/models.py::AttendanceEvent.totp` + `drift=-1`).
 */
export async function generateAttendanceTotp(
  secret: string,
  stepSeconds = 30,
  timestampMs = Date.now(),
  stepOffset = 0,
): Promise<string> {
  const safeStep = Math.max(1, stepSeconds);
  const counter = BigInt(Math.floor(timestampMs / 1_000 / safeStep) + stepOffset);

  const counterBytes = new Uint8Array(8);
  let remaining = counter;
  for (let i = 7; i >= 0; i--) {
    counterBytes[i] = Number(remaining & 0xffn);
    remaining >>= 8n;
  }

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );

  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, counterBytes));
  const offset = (digest[digest.length - 1] ?? 0) & 0x0f;
  const binary =
    (((digest[offset] ?? 0) & 0x7f) << 24) |
    (((digest[offset + 1] ?? 0) & 0xff) << 16) |
    (((digest[offset + 2] ?? 0) & 0xff) << 8) |
    ((digest[offset + 3] ?? 0) & 0xff);

  return String(binary % 1_000_000).padStart(6, "0");
}

/**
 * Parity with Django `AttendanceEvent.is_code_valid`:
 * accepts current step or immediately preceding step (`drift = -1`),
 * and deliberately rejects future steps or steps older than `drift = -1`.
 */
export async function verifyAttendanceTotp(
  secret: string,
  submittedCode: string,
  stepSeconds = 30,
  timestampMs = Date.now(),
): Promise<boolean> {
  const clean = submittedCode.trim();
  if (!/^\d{6}$/.test(clean)) {
    return false;
  }
  const [current, previous] = await Promise.all([
    generateAttendanceTotp(secret, stepSeconds, timestampMs, 0),
    generateAttendanceTotp(secret, stepSeconds, timestampMs, -1),
  ]);
  const matchesCurrent = constantTimeEqual(clean, current);
  const matchesPrevious = constantTimeEqual(clean, previous);
  return matchesCurrent || matchesPrevious;
}

/**
 * Seconds remaining until the next TOTP rotation (`step - (nowSec % step)`).
 */
export function timeUntilNextAttendanceCode(stepSeconds = 30, timestampMs = Date.now()): number {
  const safeStep = Math.max(1, stepSeconds);
  const nowSec = Math.floor(timestampMs / 1_000);
  return safeStep - (nowSec % safeStep);
}

export type AttendanceIdentity =
  | { kind: "user"; id: string; displayName: string }
  | { kind: "non-member"; id: string; name: string };

/**
 * Namespaced attendee key matching `attendance/models.py::attendee_key`:
 * `user-<id>` for members and `non-member-<id>` for guests.
 */
export function attendeeKey(identity: Pick<AttendanceIdentity, "kind" | "id">): string {
  return identity.kind === "user" ? `user-${identity.id}` : `non-member-${identity.id}`;
}

/**
 * Deliberately untranslated attendee label for feeds, reports, and WebSocket payloads.
 */
export function attendeeLabel(identity: AttendanceIdentity): string {
  return identity.kind === "user" ? identity.displayName.trim() : identity.name.trim();
}

export function buildAttendanceChangeToken(
  timestamp: Date,
  changeId: string,
): {
  timestamp: string;
  changeId: string;
} {
  return {
    timestamp: timestamp.toISOString(),
    changeId,
  };
}

/**
 * Parity with `AttendanceEvent.clean()`: `endAt` (when set) must be strictly later than `startAt`,
 * and `codeValiditySeconds` must be >= 1.
 */
export function validateAttendanceEventTimes(
  startAt: Date,
  endAt: Date | null,
  codeValiditySeconds = 30,
): { ok: true } | { ok: false; code: "end_not_after_start" | "invalid_code_validity" } {
  if (codeValiditySeconds < 1) {
    return { ok: false, code: "invalid_code_validity" };
  }
  if (endAt !== null && endAt.getTime() <= startAt.getTime()) {
    return { ok: false, code: "end_not_after_start" };
  }
  return { ok: true };
}

export function getAttendanceEventStatus(
  event: { startAt: Date; endAt: Date | null },
  now = new Date(),
): "not_started" | "ongoing" | "ended" {
  if (event.endAt !== null && event.endAt.getTime() < now.getTime()) {
    return "ended";
  }
  if (event.startAt.getTime() <= now.getTime()) {
    return "ongoing";
  }
  return "not_started";
}

/**
 * Public `/attendance/` listing filter matching `attendance/views.py`:
 * - Events with `endAt` stay listed while `endAt >= now`.
 * - Events with no `endAt` stay listed while `startAt > now - 24h`.
 */
export function isAttendanceEventListed(
  event: { startAt: Date; endAt: Date | null },
  now = new Date(),
): boolean {
  if (event.endAt !== null) {
    return event.endAt.getTime() >= now.getTime();
  }
  const cutoff = now.getTime() - ATTENDANCE_NO_END_LISTING_HOURS * 60 * 60 * 1_000;
  return event.startAt.getTime() > cutoff;
}

/**
 * Open-redirect guard matching `attendance/views.py::_safe_next()`:
 * only accepts relative single-slash paths or same-origin URLs, rejecting `//evil.example`
 * and cross-origin URLs.
 */
export function isSafeAttendanceNextUrl(
  next: string | null | undefined,
  requestOrigin: string,
): string | null {
  if (!next) return null;
  const trimmed = next.trim();
  if (!trimmed || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return null;
  }
  try {
    const allowed = new URL(requestOrigin);
    const resolved = new URL(trimmed, allowed);
    if (resolved.origin !== allowed.origin) {
      return null;
    }
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
      return null;
    }
    return `${resolved.pathname}${resolved.search}${resolved.hash}`;
  } catch {
    return null;
  }
}

export function safeAttendanceReturn(value: unknown) {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    Array.from(value).some((char) => char.charCodeAt(0) < 32)
  )
    return undefined;
  const url = new URL(value, "https://attendance.invalid");
  if (url.pathname.startsWith("//")) return undefined;
  return url.pathname + url.search + url.hash;
}

export function attendanceCode(value: unknown) {
  if (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 999999)
    return String(value).padStart(6, "0");
  return typeof value === "string" && /^\d{6}$/.test(value) ? value : undefined;
}

export function scannedAttendanceCode(value: string, origin: string, slug: string) {
  if (/^\d{6}$/.test(value)) return value;
  try {
    const url = new URL(value);
    if (
      url.origin !== origin ||
      url.pathname.replace(/\/$/, "") !== `/attendance/${encodeURIComponent(slug)}`
    )
      return undefined;
    return attendanceCode(url.searchParams.get("code"));
  } catch {
    return undefined;
  }
}
