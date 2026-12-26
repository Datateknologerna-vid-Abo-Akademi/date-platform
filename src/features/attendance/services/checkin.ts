import { and, asc, desc, eq, gt, gte, isNotNull, isNull, or } from "drizzle-orm";
import { user as authUsers } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { attendanceChanges, attendanceEvents, attendanceNonMembers } from "../schema";
import { ATTENDANCE_ATTEMPT_LIMIT, attendeeKey, verifyAttendanceTotp } from "../validation";
import {
  loadDirectCheckinContext,
  type PrefetchedAttendanceCheckinContext,
} from "./checkin-preload";
import {
  ATTENDANCE_ENTER,
  ATTENDANCE_LEAVE,
  attendanceListingWindow,
  attendanceLockoutKey,
  clearAttendanceLockout,
  consumeAttendanceCodeAttempt,
  lockAttendanceCodeIfThresholdReached,
  notifyAttendanceRoomChange,
  notifyAttendanceRoomInvalidate,
  type PublicAttendanceEvent,
  projectPublicAttendanceEvent,
} from "./shared";

const attendanceTimelineSelect = {
  id: attendanceChanges.id,
  changeType: attendanceChanges.changeType,
  timestamp: attendanceChanges.timestamp,
  userId: attendanceChanges.userId,
  userName: authUsers.name,
  nonMemberId: attendanceChanges.nonMemberId,
  nonMemberName: attendanceNonMembers.name,
};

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
    prefetchedContext?: PrefetchedAttendanceCheckinContext;
    waitUntil?: ((promise: Promise<unknown>) => void) | null;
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

  const now = input.now ?? new Date();
  const nowMs = now.getTime();
  const cleanName = input.nonMemberName?.trim() ?? "";
  const effectiveSessionKey = input.userId
    ? !input.sessionKey || input.sessionKey.startsWith("ip:")
      ? `user:${input.userId}`
      : input.sessionKey
    : input.sessionKey;

  const ctx =
    input.prefetchedContext ??
    (await loadDirectCheckinContext(env, {
      eventSlug: input.eventSlug,
      userId: input.userId,
      cleanName,
      effectiveSessionKey,
    }));

  const event = ctx.event;
  if (!event) {
    return { ok: false, status: 404, code: "event_not_found" };
  }
  if (!input.userId && !event.allowNonMembers) {
    return { ok: false, status: 403, code: "members_only" };
  }
  if (!input.userId && !cleanName) {
    return { ok: false, status: 403, code: "name_required" };
  }
  if (event.endAt !== null && nowMs > event.endAt.getTime()) {
    return { ok: false, status: 403, code: "event_ended" };
  }

  // Reject already-locked callers in Batch 1 with zero D1 writes BEFORE verifying TOTP.
  if (
    effectiveSessionKey &&
    ctx.lockoutBucket &&
    ctx.lockoutBucket.count >= ATTENDANCE_ATTEMPT_LIMIT &&
    ctx.lockoutBucket.resetAtMs > nowMs
  ) {
    return {
      ok: false,
      status: 429,
      code: "rate_limited",
      remainingSeconds: Math.max(1, Math.ceil((ctx.lockoutBucket.resetAtMs - nowMs) / 1000)),
    };
  }

  const validCode = await verifyAttendanceTotp(
    event.codeSecret,
    input.code,
    event.codeValiditySeconds,
    nowMs,
  );
  if (!validCode) {
    if (effectiveSessionKey) {
      // Atomically consume an attempt in D1 so concurrent wrong codes cannot bypass lockout.
      const attempt = await consumeAttendanceCodeAttempt(env, event.id, effectiveSessionKey, now);
      if (attempt.alreadyLocked) {
        return {
          ok: false,
          status: 429,
          code: "rate_limited",
          remainingSeconds: attempt.remainingSeconds,
        };
      }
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

  const needsLockoutClear = Boolean(
    effectiveSessionKey && (!ctx.lockoutChecked || ctx.lockoutBucket !== null),
  );
  const lockoutKey =
    needsLockoutClear && effectiveSessionKey
      ? attendanceLockoutKey(event.id, effectiveSessionKey)
      : null;

  const changeId = crypto.randomUUID();
  const nextChangeType = input.type === "ENTER" ? ATTENDANCE_ENTER : ATTENDANCE_LEAVE;
  let existingGuest = ctx.existingNonMember;
  if (!input.userId && !ctx.nonMemberChecked) {
    const db = createDb(env.DB);
    existingGuest =
      (await db.query.attendanceNonMembers.findFirst({
        where: eq(attendanceNonMembers.normalizedName, cleanName.toLowerCase()),
        columns: { id: true, name: true },
      })) ?? null;
  }

  if (!input.userId && !existingGuest && input.type === "LEAVE") {
    if (needsLockoutClear && effectiveSessionKey) {
      await clearAttendanceLockout(env, event.id, effectiveSessionKey);
    }
    return { ok: false, status: 409, code: "not_present" };
  }

  const batchStmts: D1PreparedStatement[] = [];
  if (lockoutKey) {
    batchStmts.push(env.DB.prepare("DELETE FROM auth_rate_limits WHERE key = ?").bind(lockoutKey));
  }

  let resolvedNonMemberId: string | null = existingGuest?.id ?? null;
  const displayName = input.userId
    ? (ctx.actorName ?? input.userId)
    : (existingGuest?.name ?? cleanName);
  let insertIdx = batchStmts.length;

  // Tolerance window for cross-isolate clock skew and Batch-1 preload jitter when
  // serializing concurrent attendance transitions against the latest committed row.
  const skewCutoffMs = nowMs + 5_000;

  if (!input.userId && !existingGuest) {
    // New non-member ENTER: upsert guest and conditionally insert attendance change atomically in Batch 2.
    const candidateId = crypto.randomUUID();
    const normalized = cleanName.toLowerCase();
    batchStmts.push(
      env.DB.prepare(
        `INSERT INTO attendance_non_members (id, name, normalized_name)
         VALUES (?, ?, ?)
         ON CONFLICT(normalized_name) DO NOTHING`,
      ).bind(candidateId, cleanName, normalized),
    );
    insertIdx = batchStmts.length;
    batchStmts.push(
      env.DB.prepare(
        `INSERT INTO attendance_changes (id, event_id, user_id, non_member_id, change_type, timestamp)
         SELECT ?, ?, NULL, nm.id, ?,
                MAX(?, COALESCE((
                  SELECT MAX(timestamp) + 1
                  FROM attendance_changes
                  WHERE event_id = ? AND non_member_id = nm.id AND timestamp <= ?
                ), ?))
         FROM attendance_non_members AS nm
         WHERE nm.normalized_name = ?
           AND COALESCE((
             SELECT change_type
             FROM attendance_changes
             WHERE event_id = ?
               AND non_member_id = nm.id
               AND timestamp <= ?
             ORDER BY timestamp DESC, id DESC
             LIMIT 1
           ), -1) != ?
         RETURNING non_member_id`,
      ).bind(
        changeId,
        event.id,
        nextChangeType,
        nowMs,
        event.id,
        skewCutoffMs,
        nowMs,
        normalized,
        event.id,
        skewCutoffMs,
        ATTENDANCE_ENTER,
      ),
    );
  } else {
    const identityPredicate = input.userId ? "user_id = ?" : "non_member_id = ?";
    const identityValue = input.userId ?? resolvedNonMemberId ?? "";
    // Look ahead by ATTENDANCE_CLOCK_SKEW_WINDOW_MS so slight clock skew or
    // differing Batch 1 durations across Worker isolates cannot blind a
    // concurrent duplicate check-in to an already-committed row, while still
    // preserving historical "as-of" timestamps when far-future rows exist.
    const guardCondition =
      input.type === "ENTER"
        ? `COALESCE((SELECT change_type FROM attendance_changes WHERE event_id = ? AND ${identityPredicate} AND timestamp <= ? ORDER BY timestamp DESC, id DESC LIMIT 1), -1) != ?`
        : `(SELECT change_type FROM attendance_changes WHERE event_id = ? AND ${identityPredicate} AND timestamp <= ? ORDER BY timestamp DESC, id DESC LIMIT 1) = ?`;
    insertIdx = batchStmts.length;
    batchStmts.push(
      env.DB.prepare(
        `INSERT INTO attendance_changes (id, event_id, user_id, non_member_id, change_type, timestamp)
         SELECT ?, ?, ?, ?, ?,
                MAX(?, COALESCE((
                  SELECT MAX(timestamp) + 1
                  FROM attendance_changes
                  WHERE event_id = ? AND ${identityPredicate} AND timestamp <= ?
                ), ?))
         WHERE ${guardCondition}`,
      ).bind(
        changeId,
        event.id,
        input.userId ?? null,
        resolvedNonMemberId,
        nextChangeType,
        nowMs,
        event.id,
        identityValue,
        skewCutoffMs,
        nowMs,
        event.id,
        identityValue,
        skewCutoffMs,
        ATTENDANCE_ENTER,
      ),
    );
  }

  const batchResults = await env.DB.batch(batchStmts);
  const insertResult = batchResults[insertIdx];
  const returnedRow = (insertResult?.results?.[0] ?? null) as { non_member_id?: string } | null;
  if (returnedRow?.non_member_id) {
    resolvedNonMemberId = returnedRow.non_member_id;
  }

  const inserted = Boolean(returnedRow || insertResult?.meta?.changes);
  if (!inserted) {
    return {
      ok: false,
      status: 409,
      code: input.type === "ENTER" ? "already_present" : "not_present",
    };
  }

  const broadcastPromise = notifyAttendanceRoomChange(env, event.slug, {
    key: input.userId
      ? attendeeKey({ kind: "user", id: input.userId })
      : attendeeKey({ kind: "non-member", id: resolvedNonMemberId ?? "" }),
    name: displayName,
    type: input.type,
    present: input.type === "ENTER",
    timestamp: now.toISOString(),
    changeId,
  });

  if (input.waitUntil) {
    input.waitUntil(broadcastPromise);
  } else {
    await broadcastPromise;
  }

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
