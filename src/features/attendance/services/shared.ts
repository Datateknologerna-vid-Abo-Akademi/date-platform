import { and, desc, eq, lte } from "drizzle-orm";
import {
  clearD1RateLimit,
  consumeD1RateLimit,
  extendD1RateLimitWindow,
  readD1RateLimit,
} from "@/platform/auth/rate-limit";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { attendanceChanges, attendanceEvents } from "../schema";
import {
  ATTENDANCE_ATTEMPT_LIMIT,
  ATTENDANCE_LOCKOUT_SECONDS,
  ATTENDANCE_NO_END_LISTING_HOURS,
  attendeeKey,
} from "../validation";

export const ATTENDANCE_ENTER = 0;
export const ATTENDANCE_LEAVE = 1;

export interface PublicAttendanceEvent {
  id: string;
  slug: string;
  title: string;
  description: string;
  startAt: Date;
  endAt: Date | null;
  allowNonMembers: boolean;
  codeValiditySeconds: number;
  createdAt: Date;
}

export function projectPublicAttendanceEvent(
  row: typeof attendanceEvents.$inferSelect,
): PublicAttendanceEvent {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    startAt: row.startAt,
    endAt: row.endAt,
    allowNonMembers: row.allowNonMembers,
    codeValiditySeconds: row.codeValiditySeconds,
    createdAt: row.createdAt,
  };
}

export interface AttendanceSnapshotEntry {
  key: string;
  name: string;
  type: "ENTER" | "LEAVE";
  present: boolean;
  timestamp: string;
  changeId: string;
}

function attendanceLockoutKey(eventId: string, sessionKey: string): string {
  return `attendance:lockout:${eventId}:${sessionKey}`;
}

export async function checkAttendanceLockout(
  env: PlatformEnv,
  eventId: string,
  sessionKey: string,
  now = new Date(),
): Promise<{ locked: boolean; remainingSeconds: number }> {
  const state = await readD1RateLimit(env, attendanceLockoutKey(eventId, sessionKey));
  if (!state || state.count < ATTENDANCE_ATTEMPT_LIMIT) {
    return { locked: false, remainingSeconds: 0 };
  }
  if (state.resetAtMs <= now.getTime()) {
    return { locked: false, remainingSeconds: 0 };
  }
  return {
    locked: true,
    remainingSeconds: Math.max(1, Math.ceil((state.resetAtMs - now.getTime()) / 1000)),
  };
}

export async function consumeAttendanceCodeAttempt(
  env: PlatformEnv,
  eventId: string,
  sessionKey: string,
  now = new Date(),
): Promise<{ alreadyLocked: boolean; count: number; resetAtMs: number; remainingSeconds: number }> {
  const key = attendanceLockoutKey(eventId, sessionKey);
  const nowMs = now.getTime();
  const result = await consumeD1RateLimit(env, {
    key,
    limit: ATTENDANCE_ATTEMPT_LIMIT,
    windowSeconds: ATTENDANCE_LOCKOUT_SECONDS,
    now: nowMs,
  });
  return {
    alreadyLocked: !result.allowed,
    count: result.count,
    resetAtMs: result.resetAtMs,
    remainingSeconds: Math.max(1, result.retryAfterSeconds),
  };
}

export async function lockAttendanceCodeIfThresholdReached(
  env: PlatformEnv,
  eventId: string,
  sessionKey: string,
  attempt: { count: number; resetAtMs: number },
  now = new Date(),
): Promise<{ locked: boolean; remainingSeconds: number }> {
  if (attempt.count < ATTENDANCE_ATTEMPT_LIMIT) {
    return { locked: false, remainingSeconds: 0 };
  }
  const key = attendanceLockoutKey(eventId, sessionKey);
  const nowMs = now.getTime();
  const lockoutUntilMs = nowMs + ATTENDANCE_LOCKOUT_SECONDS * 1000;
  if (attempt.resetAtMs < lockoutUntilMs) {
    await extendD1RateLimitWindow(env, key, lockoutUntilMs);
  }
  return {
    locked: true,
    remainingSeconds: Math.max(
      1,
      Math.ceil((Math.max(lockoutUntilMs, attempt.resetAtMs) - nowMs) / 1000),
    ),
  };
}

export async function clearAttendanceLockout(
  env: PlatformEnv,
  eventId: string,
  sessionKey: string,
): Promise<void> {
  await clearD1RateLimit(env, attendanceLockoutKey(eventId, sessionKey));
}

export function attendanceListingWindow(now = new Date()): { cutoff: Date } {
  return {
    cutoff: new Date(now.getTime() - ATTENDANCE_NO_END_LISTING_HOURS * 60 * 60 * 1_000),
  };
}

/**
 * Checks whether a member is currently present at an attendance meeting,
 * respecting `(timestamp DESC, id DESC)` and ignoring future-dated rows > `asOf`.
 */
export async function isMemberPresentAtMeeting(
  env: PlatformEnv,
  eventId: string,
  userId: string,
  asOf = new Date(),
): Promise<boolean> {
  const db = createDb(env.DB);
  const latest = await db
    .select({ changeType: attendanceChanges.changeType })
    .from(attendanceChanges)
    .where(
      and(
        eq(attendanceChanges.eventId, eventId),
        eq(attendanceChanges.userId, userId),
        lte(attendanceChanges.timestamp, asOf),
      ),
    )
    .orderBy(desc(attendanceChanges.timestamp), desc(attendanceChanges.id))
    .limit(1);

  return latest[0]?.changeType === ATTENDANCE_ENTER;
}

/**
 * Returns whether an attendee ever entered the event (`AttendanceEvent.was_attendee_present`).
 */
export async function wasAttendeePresent(
  env: PlatformEnv,
  eventId: string,
  identity: { kind: "user"; id: string } | { kind: "non-member"; id: string },
): Promise<boolean> {
  const db = createDb(env.DB);
  const row = await db
    .select({ id: attendanceChanges.id })
    .from(attendanceChanges)
    .where(
      and(
        eq(attendanceChanges.eventId, eventId),
        eq(attendanceChanges.changeType, ATTENDANCE_ENTER),
        identity.kind === "user"
          ? eq(attendanceChanges.userId, identity.id)
          : eq(attendanceChanges.nonMemberId, identity.id),
      ),
    )
    .limit(1);
  return row.length > 0;
}

export interface AttendanceTimelineRow {
  id: string;
  changeType: number;
  timestamp: Date;
  userId: string | null;
  userName: string | null;
  nonMemberId: string | null;
  nonMemberName: string | null;
}

interface RawAttendanceSnapshotRow {
  id: string;
  change_type: number;
  timestamp: number;
  user_id: string | null;
  user_name: string | null;
  non_member_id: string | null;
  non_member_name: string | null;
}

function mapRawSnapshotRow(row: RawAttendanceSnapshotRow): AttendanceSnapshotEntry {
  const isEnter = Number(row.change_type) === ATTENDANCE_ENTER;
  const key = row.user_id
    ? attendeeKey({ kind: "user", id: row.user_id })
    : attendeeKey({ kind: "non-member", id: row.non_member_id ?? "" });
  const name = row.user_id ? (row.user_name ?? row.user_id) : (row.non_member_name ?? "Guest");
  return {
    key,
    name,
    type: isEnter ? "ENTER" : "LEAVE",
    present: isEnter,
    timestamp: new Date(Number(row.timestamp)).toISOString(),
    changeId: row.id,
  };
}

async function queryLatestAttendanceSnapshot(
  env: PlatformEnv,
  eventId: string,
  options: { asOf?: Date; presentOnly?: boolean } = {},
): Promise<AttendanceSnapshotEntry[]> {
  const cutoffMs = options.asOf ? options.asOf.getTime() : null;
  const timeFilter = cutoffMs !== null ? "AND ac.timestamp <= ?" : "";
  const presentFilter = options.presentOnly ? "AND r.change_type = ?" : "";
  const bindings: Array<string | number> = [eventId];
  if (cutoffMs !== null) {
    bindings.push(cutoffMs);
  }
  if (options.presentOnly) {
    bindings.push(ATTENDANCE_ENTER);
  }

  const result = await env.DB.prepare(
    `WITH ranked AS (
       SELECT
         ac.id,
         ac.change_type,
         ac.timestamp,
         ac.user_id,
         ac.non_member_id,
         ROW_NUMBER() OVER (
           PARTITION BY CASE
             WHEN ac.user_id IS NOT NULL THEN 'u:' || ac.user_id
             ELSE 'g:' || COALESCE(ac.non_member_id, '')
           END
           ORDER BY ac.timestamp DESC, ac.id DESC
         ) AS rn
       FROM attendance_changes AS ac
       WHERE ac.event_id = ? ${timeFilter}
     )
     SELECT
       r.id,
       r.change_type,
       r.timestamp,
       r.user_id,
       u.name AS user_name,
       r.non_member_id,
       nm.name AS non_member_name
     FROM ranked AS r
     LEFT JOIN user AS u ON r.user_id = u.id
     LEFT JOIN attendance_non_members AS nm ON r.non_member_id = nm.id
     WHERE r.rn = 1 ${presentFilter}
     ORDER BY r.timestamp DESC, r.id DESC`,
  )
    .bind(...bindings)
    .all<RawAttendanceSnapshotRow>();

  return (result.results ?? []).map(mapRawSnapshotRow);
}

export async function getPresentCountAndActorState(
  env: PlatformEnv,
  eventId: string,
  actorUserId: string | null,
  asOf = new Date(),
): Promise<{ presentCount: number; isPresent: boolean | null }> {
  const asOfMs = asOf.getTime();
  if (!actorUserId) {
    const row = await env.DB.prepare(
      `WITH ranked AS (
         SELECT
           change_type,
           ROW_NUMBER() OVER (
             PARTITION BY CASE
               WHEN user_id IS NOT NULL THEN 'u:' || user_id
               ELSE 'g:' || COALESCE(non_member_id, '')
             END
             ORDER BY timestamp DESC, id DESC
           ) AS rn
         FROM attendance_changes
         WHERE event_id = ? AND timestamp <= ?
       )
       SELECT COUNT(*) AS present_count
       FROM ranked
       WHERE rn = 1 AND change_type = ?`,
    )
      .bind(eventId, asOfMs, ATTENDANCE_ENTER)
      .first<{ present_count: number }>();
    return {
      presentCount: Number(row?.present_count ?? 0),
      isPresent: null,
    };
  }

  const row = await env.DB.prepare(
    `WITH ranked AS (
       SELECT
         user_id,
         change_type,
         ROW_NUMBER() OVER (
           PARTITION BY CASE
             WHEN user_id IS NOT NULL THEN 'u:' || user_id
             ELSE 'g:' || COALESCE(non_member_id, '')
           END
           ORDER BY timestamp DESC, id DESC
         ) AS rn
       FROM attendance_changes
       WHERE event_id = ? AND timestamp <= ?
     )
     SELECT
       COALESCE(SUM(CASE WHEN change_type = ? THEN 1 ELSE 0 END), 0) AS present_count,
       COALESCE(MAX(CASE WHEN user_id = ? AND change_type = ? THEN 1 ELSE 0 END), 0) AS actor_present
     FROM ranked
     WHERE rn = 1`,
  )
    .bind(eventId, asOfMs, ATTENDANCE_ENTER, actorUserId, ATTENDANCE_ENTER)
    .first<{ present_count: number; actor_present: number }>();

  return {
    presentCount: Number(row?.present_count ?? 0),
    isPresent: Number(row?.actor_present ?? 0) === 1,
  };
}

/**
 * Derives one latest state per attendee from rows ordered by
 * `(timestamp DESC, id DESC)`, ignoring rows later than `asOf` when supplied.
 */
export function deriveAttendanceSnapshotFromChanges(
  rows: readonly AttendanceTimelineRow[],
  asOf?: Date,
): AttendanceSnapshotEntry[] {
  const cutoffMs = asOf?.getTime();
  const seen = new Set<string>();
  const latest: AttendanceSnapshotEntry[] = [];
  for (const row of rows) {
    if (cutoffMs !== undefined && row.timestamp.getTime() > cutoffMs) continue;
    const key = row.userId
      ? attendeeKey({ kind: "user", id: row.userId })
      : attendeeKey({ kind: "non-member", id: row.nonMemberId ?? "" });
    if (seen.has(key)) continue;
    seen.add(key);

    const isEnter = row.changeType === ATTENDANCE_ENTER;
    const name = row.userId ? (row.userName ?? row.userId) : (row.nonMemberName ?? "Guest");
    latest.push({
      key,
      name,
      type: isEnter ? "ENTER" : "LEAVE",
      present: isEnter,
      timestamp: row.timestamp.toISOString(),
      changeId: row.id,
    });
  }
  return latest;
}

/**
 * Selects the bounded recent-changes list from rows already ordered by
 * `(timestamp DESC, id DESC)`, matching `listAttendanceChangesForEvent`.
 */
export function selectRecentAttendanceChanges<T extends AttendanceTimelineRow>(
  rows: readonly T[],
  limit = 100,
): T[] {
  return rows.slice(0, Math.max(0, Math.trunc(limit)));
}

/**
 * Returns one latest state per attendee (including `LEAVE` tombstones) ordered by
 * `(timestamp DESC, id DESC)`, ignoring rows later than `asOf` when supplied.
 */
export async function getLatestAttendanceSnapshot(
  env: PlatformEnv,
  eventId: string,
  asOf?: Date,
): Promise<AttendanceSnapshotEntry[]> {
  return queryLatestAttendanceSnapshot(env, eventId, { asOf });
}

export async function getPresentAttendees(
  env: PlatformEnv,
  eventId: string,
  asOf = new Date(),
): Promise<AttendanceSnapshotEntry[]> {
  return queryLatestAttendanceSnapshot(env, eventId, { asOf, presentOnly: true });
}

export async function getPresentCount(
  env: PlatformEnv,
  eventId: string,
  asOf = new Date(),
): Promise<number> {
  const { presentCount } = await getPresentCountAndActorState(env, eventId, null, asOf);
  return presentCount;
}

/**
 * Parity with `AttendanceEvent.present_at_end`:
 * evaluates presence at `event.endAt` if set, otherwise at `now`.
 */
export async function getPresentAtEnd(
  env: PlatformEnv,
  eventId: string,
  now = new Date(),
): Promise<AttendanceSnapshotEntry[]> {
  const db = createDb(env.DB);
  const event = await db.query.attendanceEvents.findFirst({
    where: eq(attendanceEvents.id, eventId),
  });
  if (!event) return [];
  const cutoff = event.endAt ?? now;
  return getPresentAttendees(env, event.id, cutoff);
}

export async function notifyAttendanceRoomChange(
  env: PlatformEnv,
  eventSlug: string,
  entry: AttendanceSnapshotEntry,
): Promise<void> {
  if (!env.EVENT_ROOM) return;
  try {
    const stub = env.EVENT_ROOM.getByName(`attendance:${eventSlug}`);
    await stub.broadcastAttendanceChange(entry);
  } catch (error) {
    // Parity rule (`docs/dev/attendance.md`): broadcast failure must NEVER fail a saved check-in.
    console.warn("attendance.broadcast_failed", error instanceof Error ? error.message : error);
  }
}

export async function notifyAttendanceRoomInvalidate(
  env: PlatformEnv,
  eventSlug: string,
): Promise<void> {
  if (!env.EVENT_ROOM) return;
  try {
    const stub = env.EVENT_ROOM.getByName(`attendance:${eventSlug}`);
    await stub.broadcastAttendanceInvalidate();
  } catch (error) {
    console.warn("attendance.invalidate_failed", error instanceof Error ? error.message : error);
  }
}
