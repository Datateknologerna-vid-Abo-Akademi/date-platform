import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import { pollChoices, pollQuestions, pollVotes } from "@/features/polls/schema";
import {
  clearD1RateLimit,
  consumeD1RateLimit,
  extendD1RateLimitWindow,
  readD1RateLimit,
} from "@/platform/auth/rate-limit";
import { user as authUsers } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { helsinkiParts } from "@/platform/i18n/helsinki-time";
import { type AuthActor, canAccessAdmin, hasPermission } from "@/platform/permissions";
import {
  attendanceChanges,
  attendanceEvents,
  attendanceNonMembers,
  attendancePolls,
} from "./schema";
import {
  ATTENDANCE_ATTEMPT_LIMIT,
  ATTENDANCE_LOCKOUT_SECONDS,
  ATTENDANCE_NO_END_LISTING_HOURS,
  attendeeKey,
  generateAttendanceTotp,
  timeUntilNextAttendanceCode,
  validateAttendanceEventTimes,
  verifyAttendanceTotp,
} from "./validation";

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

function projectPublicAttendanceEvent(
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

async function consumeAttendanceCodeAttempt(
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

async function lockAttendanceCodeIfThresholdReached(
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

async function clearAttendanceLockout(
  env: PlatformEnv,
  eventId: string,
  sessionKey: string,
): Promise<void> {
  await clearD1RateLimit(env, attendanceLockoutKey(eventId, sessionKey));
}

export async function listListedAttendanceEvents(
  env: PlatformEnv,
  now = new Date(),
): Promise<PublicAttendanceEvent[]> {
  const association = getAssociationConfig(env);
  if (!association.features.attendance) {
    return [];
  }
  const db = createDb(env.DB);
  const { cutoff } = attendanceListingWindow(now);
  // Push the listing predicate into SQL so ended meetings and stale un-ended
  // meetings are never fetched. Every currently listed event is still returned;
  // a row cap would silently drop future meetings, while the predicate itself
  // bounds the result to the active listing window.
  const rows = await db
    .select()
    .from(attendanceEvents)
    .where(
      or(
        and(isNotNull(attendanceEvents.endAt), gte(attendanceEvents.endAt, now)),
        and(isNull(attendanceEvents.endAt), gt(attendanceEvents.startAt, cutoff)),
      ),
    )
    .orderBy(asc(attendanceEvents.startAt));
  return rows.map(projectPublicAttendanceEvent);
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

const attendanceTimelineSelect = {
  id: attendanceChanges.id,
  changeType: attendanceChanges.changeType,
  timestamp: attendanceChanges.timestamp,
  userId: attendanceChanges.userId,
  userName: authUsers.name,
  nonMemberId: attendanceChanges.nonMemberId,
  nonMemberName: attendanceNonMembers.name,
};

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

async function getPresentCountAndActorState(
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

async function notifyAttendanceRoomChange(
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

async function notifyAttendanceRoomInvalidate(env: PlatformEnv, eventSlug: string): Promise<void> {
  if (!env.EVENT_ROOM) return;
  try {
    const stub = env.EVENT_ROOM.getByName(`attendance:${eventSlug}`);
    await stub.broadcastAttendanceInvalidate();
  } catch (error) {
    console.warn("attendance.invalidate_failed", error instanceof Error ? error.message : error);
  }
}

export async function recordAttendanceChange(
  env: PlatformEnv,
  input: {
    eventSlug: string;
    code: string;
    type: "ENTER" | "LEAVE";
    userId?: string | null;
    nonMemberName?: string;
    sessionKey?: string;
    now?: Date;
  },
): Promise<
  | { ok: true; changeId: string }
  | {
      ok: false;
      status: 403 | 404 | 409 | 429;
      code:
        | "attendance_disabled"
        | "event_not_found"
        | "event_ended"
        | "members_only"
        | "name_required"
        | "invalid_code"
        | "rate_limited"
        | "already_present"
        | "not_present";
      remainingSeconds?: number;
    }
> {
  const association = getAssociationConfig(env);
  if (!association.features.attendance) {
    return { ok: false, status: 404, code: "attendance_disabled" };
  }

  const db = createDb(env.DB);
  const event = await db.query.attendanceEvents.findFirst({
    where: eq(attendanceEvents.slug, input.eventSlug),
  });
  if (!event) {
    return { ok: false, status: 404, code: "event_not_found" };
  }

  if (!input.userId && !event.allowNonMembers) {
    return { ok: false, status: 403, code: "members_only" };
  }

  const cleanName = input.nonMemberName?.trim() ?? "";
  if (!input.userId && !cleanName) {
    return { ok: false, status: 403, code: "name_required" };
  }

  const now = input.now ?? new Date();
  if (event.endAt !== null && now.getTime() > event.endAt.getTime()) {
    return { ok: false, status: 403, code: "event_ended" };
  }

  const effectiveSessionKey = input.userId
    ? !input.sessionKey || input.sessionKey.startsWith("ip:")
      ? `user:${input.userId}`
      : input.sessionKey
    : input.sessionKey;

  // Atomically consume an attempt BEFORE validating the TOTP code so concurrent
  // requests cannot race past the 5-attempt lockout.
  let attempt: {
    alreadyLocked: boolean;
    count: number;
    resetAtMs: number;
    remainingSeconds: number;
  } | null = null;
  if (effectiveSessionKey) {
    attempt = await consumeAttendanceCodeAttempt(env, event.id, effectiveSessionKey, now);
    if (attempt.alreadyLocked) {
      return {
        ok: false,
        status: 429,
        code: "rate_limited",
        remainingSeconds: attempt.remainingSeconds,
      };
    }
  }

  const validCode = await verifyAttendanceTotp(
    event.codeSecret,
    input.code,
    event.codeValiditySeconds,
    now.getTime(),
  );
  if (!validCode) {
    if (effectiveSessionKey && attempt) {
      const failed = await lockAttendanceCodeIfThresholdReached(
        env,
        event.id,
        effectiveSessionKey,
        attempt,
        now,
      );
      if (failed.locked) {
        return {
          ok: false,
          status: 429,
          code: "rate_limited",
          remainingSeconds: failed.remainingSeconds,
        };
      }
    }
    return { ok: false, status: 403, code: "invalid_code" };
  }

  if (effectiveSessionKey) {
    await clearAttendanceLockout(env, event.id, effectiveSessionKey);
  }

  let nonMemberId: string | null = null;
  let displayName = cleanName;
  if (!input.userId) {
    const normalized = cleanName.toLowerCase();
    const existingGuest = await db.query.attendanceNonMembers.findFirst({
      where: eq(attendanceNonMembers.normalizedName, normalized),
    });
    if (existingGuest) {
      nonMemberId = existingGuest.id;
      displayName = existingGuest.name;
    } else {
      if (input.type === "LEAVE") return { ok: false, status: 409, code: "not_present" };
      const candidateId = crypto.randomUUID();
      await db
        .insert(attendanceNonMembers)
        .values({
          id: candidateId,
          name: cleanName,
          normalizedName: normalized,
        })
        .onConflictDoNothing({ target: attendanceNonMembers.normalizedName });
      const resolvedGuest = await db.query.attendanceNonMembers.findFirst({
        where: eq(attendanceNonMembers.normalizedName, normalized),
      });
      nonMemberId = resolvedGuest?.id ?? candidateId;
      displayName = resolvedGuest?.name ?? cleanName;
    }
  } else {
    const memberRow = await db
      .select({ name: authUsers.name })
      .from(authUsers)
      .where(eq(authUsers.id, input.userId))
      .limit(1);
    displayName = memberRow[0]?.name ?? input.userId;
  }

  const latest = await db
    .select({ changeType: attendanceChanges.changeType })
    .from(attendanceChanges)
    .where(
      input.userId
        ? and(
            eq(attendanceChanges.eventId, event.id),
            eq(attendanceChanges.userId, input.userId),
            lte(attendanceChanges.timestamp, now),
          )
        : and(
            eq(attendanceChanges.eventId, event.id),
            eq(attendanceChanges.nonMemberId, nonMemberId ?? ""),
            lte(attendanceChanges.timestamp, now),
          ),
    )
    .orderBy(desc(attendanceChanges.timestamp), desc(attendanceChanges.id))
    .limit(1);

  const isCurrentlyPresent = latest[0]?.changeType === ATTENDANCE_ENTER;
  if (input.type === "ENTER" && isCurrentlyPresent) {
    return { ok: false, status: 409, code: "already_present" };
  }
  if (input.type === "LEAVE" && !isCurrentlyPresent) {
    return { ok: false, status: 409, code: "not_present" };
  }

  const changeId = crypto.randomUUID();
  const nextChangeType = input.type === "ENTER" ? ATTENDANCE_ENTER : ATTENDANCE_LEAVE;
  const identityPredicate = input.userId ? "user_id = ?" : "non_member_id = ?";
  const identityValue = input.userId ?? nonMemberId ?? "";
  const guardCondition =
    input.type === "ENTER"
      ? `COALESCE((SELECT change_type FROM attendance_changes WHERE event_id = ? AND ${identityPredicate} AND timestamp <= ? ORDER BY timestamp DESC, id DESC LIMIT 1), '') != ?`
      : `(SELECT change_type FROM attendance_changes WHERE event_id = ? AND ${identityPredicate} AND timestamp <= ? ORDER BY timestamp DESC, id DESC LIMIT 1) = ?`;
  const guardResult = await env.DB.prepare(
    `INSERT INTO attendance_changes (id, event_id, user_id, non_member_id, change_type, timestamp)
     SELECT ?, ?, ?, ?, ?, ?
     WHERE ${guardCondition}`,
  )
    .bind(
      changeId,
      event.id,
      input.userId ?? null,
      nonMemberId,
      nextChangeType,
      now.getTime(),
      event.id,
      identityValue,
      now.getTime(),
      ATTENDANCE_ENTER,
    )
    .run();

  if (!guardResult.meta?.changes) {
    return {
      ok: false,
      status: 409,
      code: input.type === "ENTER" ? "already_present" : "not_present",
    };
  }

  await notifyAttendanceRoomChange(env, event.slug, {
    key: input.userId
      ? attendeeKey({ kind: "user", id: input.userId })
      : attendeeKey({ kind: "non-member", id: nonMemberId ?? "" }),
    name: displayName,
    type: input.type,
    present: input.type === "ENTER",
    timestamp: now.toISOString(),
    changeId,
  });

  return { ok: true, changeId };
}

/**
 * Admin correction helper: updates an attendance change and broadcasts `attendance_invalidate`.
 */
export async function correctAttendanceChange(
  env: PlatformEnv,
  changeId: string,
  patch: { changeType?: 0 | 1; timestamp?: Date },
): Promise<{ ok: boolean }> {
  const db = createDb(env.DB);
  const existing = await db.query.attendanceChanges.findFirst({
    where: eq(attendanceChanges.id, changeId),
  });
  if (!existing) return { ok: false };

  await db
    .update(attendanceChanges)
    .set({
      ...(patch.changeType !== undefined ? { changeType: patch.changeType } : {}),
      ...(patch.timestamp !== undefined ? { timestamp: patch.timestamp } : {}),
    })
    .where(eq(attendanceChanges.id, changeId));

  const event = await db.query.attendanceEvents.findFirst({
    where: eq(attendanceEvents.id, existing.eventId),
  });
  if (event) {
    await notifyAttendanceRoomInvalidate(env, event.slug);
  }
  return { ok: true };
}

/**
 * Admin deletion helper: removes an attendance change and broadcasts `attendance_invalidate`.
 */
export async function deleteAttendanceChange(
  env: PlatformEnv,
  changeId: string,
): Promise<{ ok: boolean }> {
  const db = createDb(env.DB);
  const existing = await db.query.attendanceChanges.findFirst({
    where: eq(attendanceChanges.id, changeId),
  });
  if (!existing) return { ok: false };

  await db.delete(attendanceChanges).where(eq(attendanceChanges.id, changeId));

  const event = await db.query.attendanceEvents.findFirst({
    where: eq(attendanceEvents.id, existing.eventId),
  });
  if (event) {
    await notifyAttendanceRoomInvalidate(env, event.slug);
  }
  return { ok: true };
}

const ATTENDANCE_CSV_BOM = "\ufeff";
const ATTENDANCE_CSV_DELIMITER = ";";
const ATTENDANCE_REPORT_TIMELINE_LIMIT = 1000;

function formatHelsinkiCsvTimestamp(value: Date): string {
  const parts = helsinkiParts(value);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)} ${pad(parts.hour)}:${pad(parts.minute)}`;
}

function escapeSemicolonCsvCell(value: string): string {
  const trimmedLeading = value.replace(/^[ \t\r\n]+/, "");
  const safe = /^[=+\-@\t\r]/.test(value) || /^[=+\-@]/.test(trimmedLeading) ? `'${value}` : value;
  if (/[";\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export interface AttendanceMeetingReportTimelineEntry {
  id: string;
  timestamp: string;
  attendee: string;
  kind: "member" | "non-member";
  action: "ENTER" | "LEAVE";
  changeType: 0 | 1;
}

export interface AttendanceMeetingReportPollChoice {
  id: string;
  label: string;
  votes: number;
  percentage: number;
}

export interface AttendanceMeetingReportPoll {
  questionId: string;
  question: string;
  ended: boolean;
  ballots: number;
  voters: number;
  presentAtEnd: number;
  choices: AttendanceMeetingReportPollChoice[];
}

export interface AttendanceMeetingReport {
  event: PublicAttendanceEvent;
  hasEndAt: boolean;
  presentAtEnd: number;
  peakPresent: number;
  everPresent: number;
  changeCount: number;
  timelineTotal: number;
  timelineTruncated: boolean;
  timeline: AttendanceMeetingReportTimelineEntry[];
  polls: AttendanceMeetingReportPoll[];
  hiddenPolls: boolean;
}

/**
 * Staff manual attendance entry helper: records an ENTER or LEAVE change for a
 * member (by userId, username, or email) or guest name, with optional custom
 * timestamp, and broadcasts a live update to the meeting room.
 */
export async function addManualAttendanceChangeAdmin(
  env: PlatformEnv,
  input: {
    eventId: string;
    type: "ENTER" | "LEAVE";
    userId?: string | null;
    memberIdentifier?: string | null;
    nonMemberName?: string | null;
    timestamp?: Date;
    allowEmailLookup?: boolean;
  },
): Promise<
  | { ok: true; changeId: string }
  | { ok: false; code: "event_not_found" | "member_not_found" | "attendee_required" }
> {
  const db = createDb(env.DB);
  const event = await db.query.attendanceEvents.findFirst({
    where: eq(attendanceEvents.id, input.eventId),
  });
  if (!event) {
    return { ok: false, code: "event_not_found" };
  }

  let resolvedUserId: string | null = null;
  let resolvedNonMemberId: string | null = null;
  let displayName = "";

  const rawUserId = input.userId?.trim() ?? "";
  const rawMemberIdentifier = input.memberIdentifier?.trim() ?? "";
  const rawGuestName = input.nonMemberName?.trim() ?? "";

  if (rawUserId) {
    const member = await db
      .select({ id: authUsers.id, name: authUsers.name })
      .from(authUsers)
      .where(eq(authUsers.id, rawUserId))
      .limit(1);
    if (!member[0]) {
      return { ok: false, code: "member_not_found" };
    }
    resolvedUserId = member[0].id;
    displayName = member[0].name;
  } else if (rawMemberIdentifier) {
    const lowerIdentifier = rawMemberIdentifier.toLowerCase();
    const allowEmailLookup = input.allowEmailLookup ?? false;
    const member = await db
      .select({ id: authUsers.id, name: authUsers.name })
      .from(authUsers)
      .where(
        allowEmailLookup
          ? or(
              eq(authUsers.id, rawMemberIdentifier),
              eq(authUsers.username, rawMemberIdentifier),
              eq(authUsers.email, rawMemberIdentifier),
              eq(authUsers.email, lowerIdentifier),
            )
          : or(eq(authUsers.id, rawMemberIdentifier), eq(authUsers.username, rawMemberIdentifier)),
      )
      .limit(1);
    if (!member[0]) {
      return { ok: false, code: "member_not_found" };
    }
    resolvedUserId = member[0].id;
    displayName = member[0].name;
  } else if (rawGuestName) {
    const normalized = rawGuestName.toLowerCase();
    const existingGuest = await db.query.attendanceNonMembers.findFirst({
      where: eq(attendanceNonMembers.normalizedName, normalized),
    });
    if (existingGuest) {
      resolvedNonMemberId = existingGuest.id;
      displayName = existingGuest.name;
    } else {
      const candidateId = crypto.randomUUID();
      await db
        .insert(attendanceNonMembers)
        .values({
          id: candidateId,
          name: rawGuestName,
          normalizedName: normalized,
        })
        .onConflictDoNothing({ target: attendanceNonMembers.normalizedName });
      const resolvedGuest = await db.query.attendanceNonMembers.findFirst({
        where: eq(attendanceNonMembers.normalizedName, normalized),
      });
      resolvedNonMemberId = resolvedGuest?.id ?? candidateId;
      displayName = resolvedGuest?.name ?? rawGuestName;
    }
  } else {
    return { ok: false, code: "attendee_required" };
  }

  const timestamp = input.timestamp ?? new Date();
  const changeId = crypto.randomUUID();
  const changeType = input.type === "ENTER" ? ATTENDANCE_ENTER : ATTENDANCE_LEAVE;

  await db.insert(attendanceChanges).values({
    id: changeId,
    eventId: event.id,
    userId: resolvedUserId,
    nonMemberId: resolvedNonMemberId,
    changeType,
    timestamp,
  });

  await notifyAttendanceRoomChange(env, event.slug, {
    key: resolvedUserId
      ? attendeeKey({ kind: "user", id: resolvedUserId })
      : attendeeKey({ kind: "non-member", id: resolvedNonMemberId ?? "" }),
    name: displayName,
    type: input.type,
    present: input.type === "ENTER",
    timestamp: timestamp.toISOString(),
    changeId,
  });

  return { ok: true, changeId };
}

/**
 * Computes the printable HTML meeting report matching `attendance/admin.py::report`.
 */
export async function getAttendanceMeetingReportAdmin(
  env: PlatformEnv,
  eventId: string,
  options?: { includePolls?: boolean },
): Promise<AttendanceMeetingReport | null> {
  const db = createDb(env.DB);
  const event = await db.query.attendanceEvents.findFirst({
    where: eq(attendanceEvents.id, eventId),
  });
  if (!event) return null;

  const includePolls = options?.includePolls ?? true;

  const [changeRows, linkedPollRows] = await Promise.all([
    db
      .select({
        id: attendanceChanges.id,
        timestamp: attendanceChanges.timestamp,
        changeType: attendanceChanges.changeType,
        userId: attendanceChanges.userId,
        userName: authUsers.name,
        nonMemberId: attendanceChanges.nonMemberId,
        nonMemberName: attendanceNonMembers.name,
      })
      .from(attendanceChanges)
      .leftJoin(authUsers, eq(attendanceChanges.userId, authUsers.id))
      .leftJoin(attendanceNonMembers, eq(attendanceChanges.nonMemberId, attendanceNonMembers.id))
      .where(eq(attendanceChanges.eventId, eventId))
      .orderBy(asc(attendanceChanges.timestamp), asc(attendanceChanges.id)),
    includePolls
      ? db
          .select({
            questionId: pollQuestions.id,
            questionSv: pollQuestions.questionSv,
            questionEn: pollQuestions.questionEn,
            ended: pollQuestions.ended,
          })
          .from(attendancePolls)
          .innerJoin(pollQuestions, eq(attendancePolls.questionId, pollQuestions.id))
          .where(eq(attendancePolls.eventId, eventId))
          .orderBy(asc(pollQuestions.createdAt), asc(pollQuestions.id))
      : db
          .select({
            questionId: attendancePolls.questionId,
          })
          .from(attendancePolls)
          .where(eq(attendancePolls.eventId, eventId))
          .limit(1),
  ]);

  const endCutoffMs = event.endAt ? event.endAt.getTime() : null;
  const presentSet = new Set<string>();
  const everPresentSet = new Set<string>();
  let peakPresent = 0;

  for (const row of changeRows) {
    const key = row.userId
      ? attendeeKey({ kind: "user", id: row.userId })
      : attendeeKey({ kind: "non-member", id: row.nonMemberId ?? "" });
    if (row.changeType === ATTENDANCE_ENTER) {
      everPresentSet.add(key);
    }
    if (endCutoffMs !== null && row.timestamp.getTime() > endCutoffMs) {
      continue;
    }
    if (row.changeType === ATTENDANCE_ENTER) {
      presentSet.add(key);
    } else {
      presentSet.delete(key);
    }
    if (presentSet.size > peakPresent) {
      peakPresent = presentSet.size;
    }
  }

  const presentAtEnd = presentSet.size;
  const timeline: AttendanceMeetingReportTimelineEntry[] = changeRows
    .slice(0, ATTENDANCE_REPORT_TIMELINE_LIMIT)
    .map((row) => ({
      id: row.id,
      timestamp: row.timestamp.toISOString(),
      attendee: row.userId ? (row.userName ?? row.userId) : (row.nonMemberName ?? "Guest"),
      kind: row.userId ? "member" : "non-member",
      action: row.changeType === ATTENDANCE_ENTER ? "ENTER" : "LEAVE",
      changeType: row.changeType === ATTENDANCE_ENTER ? ATTENDANCE_ENTER : ATTENDANCE_LEAVE,
    }));

  const polls: AttendanceMeetingReportPoll[] = [];
  let hiddenPolls = false;

  if (!includePolls) {
    hiddenPolls = linkedPollRows.length > 0;
  } else {
    const fullLinkedPolls = linkedPollRows as Array<{
      questionId: string;
      questionSv: string;
      questionEn: string | null;
      ended: boolean;
    }>;
    const questionIds = fullLinkedPolls.map((row) => row.questionId);
    const choicesByQuestion = new Map<
      string,
      Array<{ id: string; label: string; votes: number }>
    >();
    const votersByQuestion = new Map<string, number>();

    for (let i = 0; i < questionIds.length; i += 50) {
      const chunk = questionIds.slice(i, i + 50);
      const [choiceRows, voterRows] = await db.batch([
        db
          .select({
            id: pollChoices.id,
            questionId: pollChoices.questionId,
            labelSv: pollChoices.labelSv,
            labelEn: pollChoices.labelEn,
            votes: pollChoices.votes,
          })
          .from(pollChoices)
          .where(inArray(pollChoices.questionId, chunk))
          .orderBy(asc(pollChoices.sortOrder), asc(pollChoices.id)),
        db
          .select({
            questionId: pollVotes.questionId,
            voters: count(),
          })
          .from(pollVotes)
          .where(inArray(pollVotes.questionId, chunk))
          .groupBy(pollVotes.questionId),
      ]);
      for (const c of choiceRows) {
        const list = choicesByQuestion.get(c.questionId) ?? [];
        list.push({ id: c.id, label: c.labelSv || c.labelEn || "", votes: c.votes });
        choicesByQuestion.set(c.questionId, list);
      }
      for (const v of voterRows) {
        votersByQuestion.set(v.questionId, Number(v.voters ?? 0));
      }
    }

    for (const poll of fullLinkedPolls) {
      const rawChoices = choicesByQuestion.get(poll.questionId) ?? [];
      const ballots = rawChoices.reduce((sum, entry) => sum + entry.votes, 0);
      const voters = votersByQuestion.get(poll.questionId) ?? 0;
      polls.push({
        questionId: poll.questionId,
        question: poll.questionSv || poll.questionEn || poll.questionId,
        ended: poll.ended,
        ballots,
        voters,
        presentAtEnd,
        choices: rawChoices.map((choice) => ({
          id: choice.id,
          label: choice.label,
          votes: choice.votes,
          percentage: ballots > 0 ? Number(((choice.votes / ballots) * 100).toFixed(1)) : 0,
        })),
      });
    }
  }

  return {
    event: projectPublicAttendanceEvent(event),
    hasEndAt: event.endAt !== null,
    presentAtEnd,
    peakPresent,
    everPresent: everPresentSet.size,
    changeCount: changeRows.length,
    timelineTotal: changeRows.length,
    timelineTruncated: changeRows.length > ATTENDANCE_REPORT_TIMELINE_LIMIT,
    timeline,
    polls,
    hiddenPolls,
  };
}

/**
 * Generates an Excel-safe attendance timeline CSV report matching `attendance/admin.py::report_timeline_csv`.
 */
export async function generateAttendanceReportCsv(
  env: PlatformEnv,
  eventId: string,
): Promise<string | null> {
  const db = createDb(env.DB);
  const event = await db.query.attendanceEvents.findFirst({
    where: eq(attendanceEvents.id, eventId),
  });
  if (!event) return null;

  const rows = await db
    .select({
      timestamp: attendanceChanges.timestamp,
      changeType: attendanceChanges.changeType,
      userId: attendanceChanges.userId,
      userName: authUsers.name,
      nonMemberName: attendanceNonMembers.name,
    })
    .from(attendanceChanges)
    .leftJoin(authUsers, eq(attendanceChanges.userId, authUsers.id))
    .leftJoin(attendanceNonMembers, eq(attendanceChanges.nonMemberId, attendanceNonMembers.id))
    .where(eq(attendanceChanges.eventId, eventId))
    .orderBy(asc(attendanceChanges.timestamp), asc(attendanceChanges.id));

  const lines = ["Tid;Deltagare;Ändring;Typ"];
  for (const row of rows) {
    const attendee = row.userId ? (row.userName ?? row.userId) : (row.nonMemberName ?? "Gäst");
    const action = row.changeType === ATTENDANCE_ENTER ? "Anlände" : "Lämnade";
    const kind = row.userId ? "Medlem" : "Icke-medlem";
    lines.push(
      [formatHelsinkiCsvTimestamp(row.timestamp), attendee, action, kind]
        .map(escapeSemicolonCsvCell)
        .join(ATTENDANCE_CSV_DELIMITER),
    );
  }
  return `${ATTENDANCE_CSV_BOM}${lines.join("\n")}\n`;
}

/**
 * Generates an Excel-safe linked-polls attendance CSV report matching `attendance/admin.py::report_polls_csv`:
 * one row per poll per choice carrying votes, percentage, ballots, distinct voters, and headcount.
 */
export async function generateAttendancePollsReportCsv(
  env: PlatformEnv,
  eventId: string,
): Promise<string | null> {
  const db = createDb(env.DB);
  const event = await db.query.attendanceEvents.findFirst({
    where: eq(attendanceEvents.id, eventId),
  });
  if (!event) return null;

  const [linkedPolls, presentAtEnd] = await Promise.all([
    db
      .select({
        questionId: pollQuestions.id,
        questionSv: pollQuestions.questionSv,
        questionEn: pollQuestions.questionEn,
      })
      .from(attendancePolls)
      .innerJoin(pollQuestions, eq(attendancePolls.questionId, pollQuestions.id))
      .where(eq(attendancePolls.eventId, eventId))
      .orderBy(asc(pollQuestions.createdAt), asc(pollQuestions.id)),
    getPresentAtEnd(env, eventId),
  ]);

  const headcount = presentAtEnd.length;
  const questionIds = linkedPolls.map((row) => row.questionId);
  const choicesByQuestion = new Map<string, Array<{ label: string; votes: number }>>();
  const votersByQuestion = new Map<string, number>();

  for (let i = 0; i < questionIds.length; i += 50) {
    const chunk = questionIds.slice(i, i + 50);
    const [choiceRows, voterRows] = await db.batch([
      db
        .select({
          questionId: pollChoices.questionId,
          labelSv: pollChoices.labelSv,
          labelEn: pollChoices.labelEn,
          votes: pollChoices.votes,
        })
        .from(pollChoices)
        .where(inArray(pollChoices.questionId, chunk))
        .orderBy(asc(pollChoices.sortOrder), asc(pollChoices.id)),
      db
        .select({
          questionId: pollVotes.questionId,
          voters: count(),
        })
        .from(pollVotes)
        .where(inArray(pollVotes.questionId, chunk))
        .groupBy(pollVotes.questionId),
    ]);
    for (const c of choiceRows) {
      const list = choicesByQuestion.get(c.questionId) ?? [];
      list.push({ label: c.labelSv || c.labelEn || "", votes: c.votes });
      choicesByQuestion.set(c.questionId, list);
    }
    for (const v of voterRows) {
      votersByQuestion.set(v.questionId, Number(v.voters ?? 0));
    }
  }

  const lines = ["Fråga;Val;Röster;Andel (%);Röstsedlar;Röstande;Närvarande vid slutet"];
  for (const poll of linkedPolls) {
    const questionLabel = poll.questionSv || poll.questionEn || poll.questionId;
    const choices = choicesByQuestion.get(poll.questionId) ?? [];
    const ballots = choices.reduce((sum, entry) => sum + entry.votes, 0);
    const voters = votersByQuestion.get(poll.questionId) ?? 0;
    for (const choice of choices) {
      const percentage = ballots > 0 ? ((choice.votes / ballots) * 100).toFixed(1) : "0.0";
      lines.push(
        [
          questionLabel,
          choice.label,
          String(choice.votes),
          percentage,
          String(ballots),
          String(voters),
          String(headcount),
        ]
          .map(escapeSemicolonCsvCell)
          .join(ATTENDANCE_CSV_DELIMITER),
      );
    }
  }
  return `${ATTENDANCE_CSV_BOM}${lines.join("\n")}\n`;
}

export async function getAttendanceEventBySlug(env: PlatformEnv, slug: string) {
  const association = getAssociationConfig(env);
  if (!association.features.attendance) return null;
  const db = createDb(env.DB);
  return (
    (await db.query.attendanceEvents.findFirst({ where: eq(attendanceEvents.slug, slug) })) ?? null
  );
}

export async function listAttendanceChangesForEvent(
  env: PlatformEnv,
  eventId: string,
  limit = 100,
) {
  const safeLimit = Math.min(Math.max(Math.trunc(limit), 1), 2000);
  const db = createDb(env.DB);
  return db
    .select(attendanceTimelineSelect)
    .from(attendanceChanges)
    .leftJoin(authUsers, eq(attendanceChanges.userId, authUsers.id))
    .leftJoin(attendanceNonMembers, eq(attendanceChanges.nonMemberId, attendanceNonMembers.id))
    .where(eq(attendanceChanges.eventId, eventId))
    .orderBy(desc(attendanceChanges.timestamp), desc(attendanceChanges.id))
    .limit(safeLimit);
}

function generateBase32Secret(length = 32): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let secret = "";
  for (let i = 0; i < length; i++) {
    secret += alphabet[(bytes[i] ?? 0) % alphabet.length];
  }
  return secret;
}

export async function getAttendanceDetailForVisitor(
  env: PlatformEnv,
  slug: string,
  actor: AuthActor | null,
  asOf = new Date(),
) {
  const raw = await getAttendanceEventBySlug(env, slug);
  if (!raw) return null;

  const event = projectPublicAttendanceEvent(raw);
  const authenticated = Boolean(actor?.isActive);
  const canSeeOverview = Boolean(
    actor?.isActive && canAccessAdmin(actor) && hasPermission(actor, "attendance.event.view"),
  );

  // Members-only meeting: do not disclose count or roster to anonymous visitors.
  if (!raw.allowNonMembers && !authenticated) {
    return {
      event,
      authenticated: false,
      isPresent: null,
      canSeeOverview: false,
      changes: null,
      presentCount: null,
      present: null,
    };
  }

  if (canSeeOverview) {
    const [presentList, changes] = await Promise.all([
      getPresentAttendees(env, raw.id, asOf),
      listAttendanceChangesForEvent(env, raw.id, 100),
    ]);
    const actorKey = actor?.isActive ? attendeeKey({ kind: "user", id: actor.id }) : null;
    const isPresent = actorKey ? presentList.some((entry) => entry.key === actorKey) : null;
    return {
      event,
      authenticated,
      isPresent,
      canSeeOverview,
      changes,
      presentCount: presentList.length,
      present: presentList,
    };
  }

  // Parity with Django: non-operators receive only the attendance count, never the named roster.
  const { presentCount, isPresent } = await getPresentCountAndActorState(
    env,
    raw.id,
    actor?.isActive ? actor.id : null,
    asOf,
  );
  return {
    event,
    authenticated,
    isPresent,
    canSeeOverview,
    changes: null,
    presentCount,
    present: null,
  };
}

export async function getAttendanceCurrentCodeForStaff(
  env: PlatformEnv,
  slug: string,
  now = new Date(),
): Promise<{ code: string; secondsRemaining: number; codeValiditySeconds: number } | null> {
  const raw = await getAttendanceEventBySlug(env, slug);
  if (!raw) return null;
  const code = await generateAttendanceTotp(raw.codeSecret, raw.codeValiditySeconds, now.getTime());
  return {
    code,
    secondsRemaining: timeUntilNextAttendanceCode(raw.codeValiditySeconds, now.getTime()),
    codeValiditySeconds: raw.codeValiditySeconds,
  };
}

export async function getAttendanceOverviewForStaff(
  env: PlatformEnv,
  slug: string,
  now = new Date(),
) {
  const raw = await getAttendanceEventBySlug(env, slug);
  if (!raw) return null;
  const presentAsOf = new Date();
  const [present, changes, currentCode] = await Promise.all([
    getPresentAttendees(env, raw.id, presentAsOf),
    listAttendanceChangesForEvent(env, raw.id, 100),
    generateAttendanceTotp(raw.codeSecret, raw.codeValiditySeconds, now.getTime()),
  ]);
  return {
    event: projectPublicAttendanceEvent(raw),
    currentCode,
    secondsRemaining: timeUntilNextAttendanceCode(raw.codeValiditySeconds, now.getTime()),
    present,
    changes,
  };
}

export type AttendanceEventAdminListParams = {
  query?: string;
  guests?: "all" | "allowed" | "members_only";
  page?: number;
  pageSize?: number;
};

export async function listAttendanceEventsAdminPage(
  env: PlatformEnv,
  params: AttendanceEventAdminListParams = {},
) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${attendanceEvents.title}) LIKE ${pattern} OR LOWER(${attendanceEvents.slug}) LIKE ${pattern} OR LOWER(${attendanceEvents.description}) LIKE ${pattern})`,
    );
  }
  if (params.guests === "allowed") {
    conditions.push(eq(attendanceEvents.allowNonMembers, true));
  } else if (params.guests === "members_only") {
    conditions.push(eq(attendanceEvents.allowNonMembers, false));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const [countRow] = await db.select({ total: count() }).from(attendanceEvents).where(whereClause);
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;
  const rows = await db
    .select()
    .from(attendanceEvents)
    .where(whereClause)
    .orderBy(desc(attendanceEvents.startAt), asc(attendanceEvents.id))
    .limit(pageSize)
    .offset(offset);

  const participantCounts = new Map<string, number>();
  const eventIds = rows.map((row) => row.id);
  for (let i = 0; i < eventIds.length; i += 50) {
    const chunk = eventIds.slice(i, i + 50);
    const counts = await db
      .select({
        eventId: attendanceChanges.eventId,
        total: sql<number>`COUNT(DISTINCT COALESCE('u:' || ${attendanceChanges.userId}, 'n:' || ${attendanceChanges.nonMemberId}))`,
      })
      .from(attendanceChanges)
      .where(inArray(attendanceChanges.eventId, chunk))
      .groupBy(attendanceChanges.eventId);
    for (const row of counts) {
      participantCounts.set(row.eventId, Number(row.total ?? 0));
    }
  }

  return {
    items: rows.map((row) => ({
      ...projectPublicAttendanceEvent(row),
      participantCount: participantCounts.get(row.id) ?? 0,
    })),
    totalCount,
    page,
    pageSize,
    totalPages,
  };
}

export async function getAttendanceEventAdmin(env: PlatformEnv, id: string) {
  const db = createDb(env.DB);
  const row = await db.query.attendanceEvents.findFirst({
    where: eq(attendanceEvents.id, id),
  });
  return row ? projectPublicAttendanceEvent(row) : null;
}

export type AttendanceNonMemberAdminListParams = {
  query?: string;
  page?: number;
  pageSize?: number;
};

export async function listAttendanceNonMembersAdminPage(
  env: PlatformEnv,
  params: AttendanceNonMemberAdminListParams = {},
) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${attendanceNonMembers.name}) LIKE ${pattern} OR LOWER(${attendanceNonMembers.normalizedName}) LIKE ${pattern})`,
    );
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const [countRow] = await db
    .select({ total: count() })
    .from(attendanceNonMembers)
    .where(whereClause);
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;
  const items = await db
    .select()
    .from(attendanceNonMembers)
    .where(whereClause)
    .orderBy(asc(attendanceNonMembers.name), asc(attendanceNonMembers.id))
    .limit(pageSize)
    .offset(offset);
  return { items, totalCount, page, pageSize, totalPages };
}

export async function listAttendanceEventsAdmin(
  env: PlatformEnv,
): Promise<PublicAttendanceEvent[]> {
  const db = createDb(env.DB);
  const rows = await db
    .select()
    .from(attendanceEvents)
    .orderBy(desc(attendanceEvents.startAt))
    .limit(200);
  return rows.map(projectPublicAttendanceEvent);
}

export type CreateAttendanceEventAdminResult =
  | { ok: true; id: string; slug: string }
  | {
      ok: false;
      code: "duplicate_slug" | "end_not_after_start" | "invalid_code_validity";
      id: "";
      slug: "";
    };

export async function createAttendanceEventAdmin(
  env: PlatformEnv,
  input: {
    slug: string;
    title: string;
    description?: string;
    startAt: Date;
    endAt?: Date | null;
    allowNonMembers: boolean;
    codeValiditySeconds?: number;
  },
): Promise<CreateAttendanceEventAdminResult> {
  const codeValiditySeconds = input.codeValiditySeconds ?? 30;
  const timeCheck = validateAttendanceEventTimes(
    input.startAt,
    input.endAt ?? null,
    codeValiditySeconds,
  );
  if (!timeCheck.ok) {
    return { ok: false, code: timeCheck.code, id: "", slug: "" };
  }
  const db = createDb(env.DB);
  const id = crypto.randomUUID();
  const slug = input.slug.trim();
  try {
    await db.insert(attendanceEvents).values({
      id,
      slug,
      title: input.title.trim(),
      description: (input.description ?? "").trim(),
      startAt: input.startAt,
      endAt: input.endAt ?? null,
      allowNonMembers: input.allowNonMembers,
      codeSecret: generateBase32Secret(32),
      codeValiditySeconds,
      createdAt: new Date(),
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "duplicate_slug", id: "", slug: "" };
    }
    throw error;
  }
  return { ok: true, id, slug };
}

export async function updateAttendanceEventAdmin(
  env: PlatformEnv,
  id: string,
  patch: {
    title?: string;
    description?: string;
    startAt?: Date;
    allowNonMembers?: boolean;
    endAt?: Date | null;
    codeValiditySeconds?: number;
  },
): Promise<
  { ok: true } | { ok: false; code: "not_found" | "end_not_after_start" | "invalid_code_validity" }
> {
  const db = createDb(env.DB);
  const existing = await db.query.attendanceEvents.findFirst({
    where: eq(attendanceEvents.id, id),
    columns: {
      id: true,
      startAt: true,
      endAt: true,
      codeValiditySeconds: true,
    },
  });
  if (!existing) {
    return { ok: false, code: "not_found" };
  }
  const nextStartAt = patch.startAt ?? existing.startAt;
  const nextEndAt = patch.endAt !== undefined ? patch.endAt : existing.endAt;
  const nextCodeValiditySeconds = patch.codeValiditySeconds ?? existing.codeValiditySeconds;
  const timeCheck = validateAttendanceEventTimes(nextStartAt, nextEndAt, nextCodeValiditySeconds);
  if (!timeCheck.ok) {
    return { ok: false, code: timeCheck.code };
  }
  const updated = await db
    .update(attendanceEvents)
    .set({
      ...(patch.title !== undefined ? { title: patch.title.trim() } : {}),
      ...(patch.description !== undefined ? { description: patch.description.trim() } : {}),
      ...(patch.startAt !== undefined ? { startAt: patch.startAt } : {}),
      ...(patch.allowNonMembers !== undefined ? { allowNonMembers: patch.allowNonMembers } : {}),
      ...(patch.endAt !== undefined ? { endAt: patch.endAt } : {}),
      ...(patch.codeValiditySeconds !== undefined
        ? { codeValiditySeconds: patch.codeValiditySeconds }
        : {}),
    })
    .where(eq(attendanceEvents.id, id))
    .returning({ id: attendanceEvents.id });
  return updated.length > 0 ? { ok: true } : { ok: false, code: "not_found" };
}

export async function rotateAttendanceCodeSecretAdmin(
  env: PlatformEnv,
  id: string,
): Promise<{ ok: true } | { ok: false; code: "not_found" }> {
  const db = createDb(env.DB);
  const updated = await db
    .update(attendanceEvents)
    .set({ codeSecret: generateBase32Secret(32) })
    .where(eq(attendanceEvents.id, id))
    .returning({ id: attendanceEvents.id, slug: attendanceEvents.slug });
  if (!updated[0]) {
    return { ok: false, code: "not_found" };
  }
  await notifyAttendanceRoomInvalidate(env, updated[0].slug);
  return { ok: true };
}

export async function deleteAttendanceEventAdmin(
  env: PlatformEnv,
  id: string,
): Promise<{ ok: true } | { ok: false; code: "has_linked_polls" | "not_found" }> {
  const db = createDb(env.DB);
  const linkedPoll = await db
    .select({ id: attendancePolls.id })
    .from(attendancePolls)
    .where(eq(attendancePolls.eventId, id))
    .limit(1);
  if (linkedPoll.length > 0) {
    return { ok: false, code: "has_linked_polls" };
  }
  try {
    const deleted = await db.delete(attendanceEvents).where(eq(attendanceEvents.id, id)).returning({
      id: attendanceEvents.id,
    });
    return deleted.length > 0 ? { ok: true } : { ok: false, code: "not_found" };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.toLowerCase().includes("foreign key")) {
      return { ok: false, code: "has_linked_polls" };
    }
    throw error;
  }
}

export async function listAttendanceNonMembersAdmin(env: PlatformEnv) {
  const db = createDb(env.DB);
  return db.select().from(attendanceNonMembers).orderBy(asc(attendanceNonMembers.name)).limit(300);
}

export async function deleteAttendanceNonMemberAdmin(env: PlatformEnv, id: string) {
  const db = createDb(env.DB);
  const affectedEvents = await db
    .selectDistinct({ slug: attendanceEvents.slug })
    .from(attendanceChanges)
    .innerJoin(attendanceEvents, eq(attendanceChanges.eventId, attendanceEvents.id))
    .where(eq(attendanceChanges.nonMemberId, id));
  const deleted = await db
    .delete(attendanceNonMembers)
    .where(eq(attendanceNonMembers.id, id))
    .returning({ id: attendanceNonMembers.id });
  if (deleted.length === 0) {
    return { ok: false as const };
  }
  await Promise.all(affectedEvents.map((row) => notifyAttendanceRoomInvalidate(env, row.slug)));
  return { ok: true as const };
}

export type AttendancePollLinksAdminListParams = {
  query?: string;
  page?: number;
  pageSize?: number;
};

export async function listAttendancePollLinksAdminPage(
  env: PlatformEnv,
  params: AttendancePollLinksAdminListParams = {},
) {
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [];
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${pollQuestions.questionSv}) LIKE ${pattern} OR LOWER(${attendanceEvents.title}) LIKE ${pattern} OR LOWER(${attendanceEvents.slug}) LIKE ${pattern})`,
    );
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const eventJoin = eq(attendancePolls.eventId, attendanceEvents.id);
  const pollJoin = eq(attendancePolls.questionId, pollQuestions.id);
  const [countRow] = await db
    .select({ total: count() })
    .from(attendancePolls)
    .innerJoin(attendanceEvents, eventJoin)
    .innerJoin(pollQuestions, pollJoin)
    .where(whereClause);
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const items = await db
    .select({
      id: attendancePolls.id,
      eventId: attendancePolls.eventId,
      eventTitle: attendanceEvents.title,
      eventSlug: attendanceEvents.slug,
      questionId: attendancePolls.questionId,
      questionText: pollQuestions.questionSv,
      publishedAt: pollQuestions.publishedAt,
      closedAt: pollQuestions.closesAt,
    })
    .from(attendancePolls)
    .innerJoin(attendanceEvents, eventJoin)
    .innerJoin(pollQuestions, pollJoin)
    .where(whereClause)
    .orderBy(desc(attendanceEvents.startAt), desc(pollQuestions.createdAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return { items, totalCount, page, pageSize, totalPages };
}

export async function listAvailableAttendancePollsAdmin(env: PlatformEnv, limit = 200) {
  const db = createDb(env.DB);
  const linked = db.select({ questionId: attendancePolls.questionId }).from(attendancePolls);
  return db
    .select({
      id: pollQuestions.id,
      questionText: pollQuestions.questionSv,
      publishedAt: pollQuestions.publishedAt,
      closedAt: pollQuestions.closesAt,
    })
    .from(pollQuestions)
    .where(notInArray(pollQuestions.id, linked))
    .orderBy(desc(pollQuestions.createdAt))
    .limit(Math.min(Math.max(limit, 1), 200));
}

export async function listAttendancePollsAdmin(env: PlatformEnv) {
  const db = createDb(env.DB);
  const [links, polls] = await Promise.all([
    db
      .select({
        id: attendancePolls.id,
        eventId: attendancePolls.eventId,
        eventTitle: attendanceEvents.title,
        eventSlug: attendanceEvents.slug,
        questionId: attendancePolls.questionId,
        questionText: pollQuestions.questionSv,
        publishedAt: pollQuestions.publishedAt,
        closedAt: pollQuestions.closesAt,
      })
      .from(attendancePolls)
      .innerJoin(attendanceEvents, eq(attendancePolls.eventId, attendanceEvents.id))
      .innerJoin(pollQuestions, eq(attendancePolls.questionId, pollQuestions.id))
      .orderBy(desc(attendanceEvents.startAt), desc(pollQuestions.createdAt)),
    db
      .select({
        id: pollQuestions.id,
        questionText: pollQuestions.questionSv,
        publishedAt: pollQuestions.publishedAt,
        closedAt: pollQuestions.closesAt,
      })
      .from(pollQuestions)
      .orderBy(desc(pollQuestions.createdAt))
      .limit(200),
  ]);
  const linkedQuestionIds = new Set(links.map((link) => link.questionId));
  return {
    links,
    availablePolls: polls.filter((poll) => !linkedQuestionIds.has(poll.id)),
  };
}

export async function hasAttendancePollLink(
  env: PlatformEnv,
  questionId: string,
): Promise<boolean> {
  const db = createDb(env.DB);
  const existing = await db
    .select({ id: attendancePolls.id })
    .from(attendancePolls)
    .where(eq(attendancePolls.questionId, questionId))
    .limit(1);
  return existing.length > 0;
}

export async function linkAttendancePollAdmin(
  env: PlatformEnv,
  input: { eventId: string; questionId: string },
  options?: { mode?: "create" | "update" | "upsert" },
): Promise<
  | { ok: true; id: string }
  | {
      ok: false;
      code: "event_not_found" | "poll_not_found" | "already_linked" | "link_not_found";
    }
> {
  const db = createDb(env.DB);
  const mode = options?.mode ?? "upsert";
  const [eventRow, pollRow] = await Promise.all([
    db
      .select({ id: attendanceEvents.id })
      .from(attendanceEvents)
      .where(eq(attendanceEvents.id, input.eventId))
      .limit(1),
    db
      .select({ id: pollQuestions.id })
      .from(pollQuestions)
      .where(eq(pollQuestions.id, input.questionId))
      .limit(1),
  ]);
  if (!eventRow[0]) return { ok: false, code: "event_not_found" };
  if (!pollRow[0]) return { ok: false, code: "poll_not_found" };

  if (mode === "update") {
    const updated = await db
      .update(attendancePolls)
      .set({ eventId: input.eventId })
      .where(eq(attendancePolls.questionId, input.questionId))
      .returning({ id: attendancePolls.id });
    if (!updated[0]) return { ok: false, code: "link_not_found" };
    return { ok: true, id: updated[0].id };
  }

  if (mode === "create") {
    const id = crypto.randomUUID();
    try {
      await db.insert(attendancePolls).values({
        id,
        eventId: input.eventId,
        questionId: input.questionId,
      });
      return { ok: true, id };
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        return { ok: false, code: "already_linked" };
      }
      throw error;
    }
  }

  const existing = await db
    .select({ id: attendancePolls.id })
    .from(attendancePolls)
    .where(eq(attendancePolls.questionId, input.questionId))
    .limit(1);
  if (existing[0]) {
    await db
      .update(attendancePolls)
      .set({ eventId: input.eventId })
      .where(eq(attendancePolls.id, existing[0].id));
    return { ok: true, id: existing[0].id };
  }
  const id = crypto.randomUUID();
  try {
    await db.insert(attendancePolls).values({
      id,
      eventId: input.eventId,
      questionId: input.questionId,
    });
    return { ok: true, id };
  } catch (error) {
    if (!isUniqueConstraintError(error)) {
      throw error;
    }
    const updated = await db
      .update(attendancePolls)
      .set({ eventId: input.eventId })
      .where(eq(attendancePolls.questionId, input.questionId))
      .returning({ id: attendancePolls.id });
    if (!updated[0]) {
      return { ok: false, code: "already_linked" };
    }
    return { ok: true, id: updated[0].id };
  }
}

export async function unlinkAttendancePollAdmin(env: PlatformEnv, id: string) {
  const db = createDb(env.DB);
  const deleted = await db
    .delete(attendancePolls)
    .where(eq(attendancePolls.id, id))
    .returning({ id: attendancePolls.id });
  return deleted.length > 0 ? { ok: true as const } : { ok: false as const };
}
