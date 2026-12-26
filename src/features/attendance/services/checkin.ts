import { eq } from "drizzle-orm";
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
  attendanceLockoutKey,
  consumeAttendanceCodeAttempt,
  lockAttendanceCodeIfThresholdReached,
  notifyAttendanceRoomChange,
  notifyAttendanceRoomInvalidate,
} from "./shared";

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

  const effectiveLockoutKey = effectiveSessionKey
    ? attendanceLockoutKey(event.id, effectiveSessionKey)
    : null;
  const needsLockoutClear = Boolean(
    effectiveLockoutKey && (!ctx.lockoutChecked || ctx.lockoutBucket !== null),
  );

  const changeId = crypto.randomUUID();
  const nextChangeType = input.type === "ENTER" ? ATTENDANCE_ENTER : ATTENDANCE_LEAVE;
  // Never bind a guest identity onto an authenticated member check-in even if
  // `nonMemberName` was also sent on the request.
  let existingGuest = input.userId ? null : ctx.existingNonMember;
  if (!input.userId && !ctx.nonMemberChecked) {
    const db = createDb(env.DB);
    existingGuest =
      (await db.query.attendanceNonMembers.findFirst({
        where: eq(attendanceNonMembers.normalizedName, cleanName.toLowerCase()),
        columns: { id: true, name: true },
      })) ?? null;
  }

  if (!input.userId && !existingGuest && input.type === "LEAVE") {
    if (effectiveLockoutKey) {
      // Atomically clear only a non-locked counter and read the live lockout
      // row in one batch so a concurrent lockout cannot be erased.
      const stmts: D1PreparedStatement[] = [];
      if (needsLockoutClear) {
        stmts.push(
          env.DB.prepare(
            "DELETE FROM auth_rate_limits WHERE key = ? AND (count < ? OR reset_at <= ?)",
          ).bind(effectiveLockoutKey, ATTENDANCE_ATTEMPT_LIMIT, nowMs),
        );
      }
      const selectIdx = stmts.length;
      stmts.push(
        env.DB.prepare("SELECT count, reset_at FROM auth_rate_limits WHERE key = ? LIMIT 1").bind(
          effectiveLockoutKey,
        ),
      );
      const results =
        stmts.length === 1 && stmts[0]
          ? [await stmts[0].all<{ count: number; reset_at: number }>()]
          : await env.DB.batch(stmts);
      const liveBucket = (results[selectIdx]?.results?.[0] ?? null) as {
        count: number;
        reset_at: number;
      } | null;
      if (
        liveBucket &&
        Number(liveBucket.count) >= ATTENDANCE_ATTEMPT_LIMIT &&
        Number(liveBucket.reset_at) > nowMs
      ) {
        return {
          ok: false,
          status: 429,
          code: "rate_limited",
          remainingSeconds: Math.max(1, Math.ceil((Number(liveBucket.reset_at) - nowMs) / 1000)),
        };
      }
    }
    return { ok: false, status: 409, code: "not_present" };
  }

  const batchStmts: D1PreparedStatement[] = [];
  let resolvedNonMemberId: string | null = input.userId ? null : (existingGuest?.id ?? null);
  const displayName = input.userId
    ? (ctx.actorName ?? input.userId)
    : (existingGuest?.name ?? cleanName);
  let insertIdx = 0;

  // Tolerance window for cross-isolate clock skew and Batch-1 preload jitter when
  // serializing concurrent attendance transitions against the latest committed row.
  const skewCutoffMs = nowMs + 5_000;

  // Atomically enforce any lockout established between Batch 1 and Batch 2.
  const lockoutGuardSql = effectiveLockoutKey
    ? " AND NOT EXISTS (SELECT 1 FROM auth_rate_limits WHERE key = ? AND count >= ? AND reset_at > ?)"
    : "";
  const lockoutGuardBindings: Array<string | number> = effectiveLockoutKey
    ? [effectiveLockoutKey, ATTENDANCE_ATTEMPT_LIMIT, nowMs]
    : [];

  if (!input.userId && !existingGuest) {
    // New non-member ENTER: gate guest creation with the same atomic lockout
    // predicate so a rejected HTTP 429 never leaves an orphan guest record.
    const candidateId = crypto.randomUUID();
    const normalized = cleanName.toLowerCase();
    batchStmts.push(
      env.DB.prepare(
        `INSERT INTO attendance_non_members (id, name, normalized_name)
         SELECT ?, ?, ?
         WHERE 1 = 1${lockoutGuardSql}
         ON CONFLICT(normalized_name) DO NOTHING`,
      ).bind(candidateId, cleanName, normalized, ...lockoutGuardBindings),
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
           ), -1) != ?${lockoutGuardSql}
         RETURNING id, non_member_id, timestamp`,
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
        ...lockoutGuardBindings,
      ),
    );
  } else {
    const identityPredicate = input.userId ? "user_id = ?" : "non_member_id = ?";
    const identityValue = input.userId ?? resolvedNonMemberId ?? "";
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
         WHERE ${guardCondition}${lockoutGuardSql}
         RETURNING id, non_member_id, timestamp`,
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
        ...lockoutGuardBindings,
      ),
    );
  }

  // Only clear a prior non-locked failure counter AFTER the guarded INSERT
  // committed, and never clear an active lockout.
  if (needsLockoutClear && effectiveLockoutKey) {
    batchStmts.push(
      env.DB.prepare(
        `DELETE FROM auth_rate_limits
         WHERE key = ?
           AND (count < ? OR reset_at <= ?)
           AND EXISTS (SELECT 1 FROM attendance_changes WHERE id = ?)`,
      ).bind(effectiveLockoutKey, ATTENDANCE_ATTEMPT_LIMIT, nowMs, changeId),
    );
  }

  // Read live lockout state in the same batch so a concurrent lockout established
  // between Batch 1 and Batch 2 is reported accurately as 429 rate_limited.
  let liveLockoutIdx: number | null = null;
  if (effectiveLockoutKey) {
    liveLockoutIdx = batchStmts.length;
    batchStmts.push(
      env.DB.prepare("SELECT count, reset_at FROM auth_rate_limits WHERE key = ? LIMIT 1").bind(
        effectiveLockoutKey,
      ),
    );
  }

  const batchResults = await env.DB.batch(batchStmts);
  const insertResult = batchResults[insertIdx];
  const returnedRow = (insertResult?.results?.[0] ?? null) as {
    id?: string;
    non_member_id?: string | null;
    timestamp?: number;
  } | null;
  if (!input.userId && returnedRow?.non_member_id) {
    resolvedNonMemberId = returnedRow.non_member_id;
  }

  const inserted = Boolean(returnedRow?.id || insertResult?.meta?.changes);
  if (!inserted) {
    const liveLockoutRow =
      liveLockoutIdx !== null
        ? ((batchResults[liveLockoutIdx]?.results?.[0] ?? null) as {
            count: number;
            reset_at: number;
          } | null)
        : null;
    if (
      liveLockoutRow &&
      Number(liveLockoutRow.count) >= ATTENDANCE_ATTEMPT_LIMIT &&
      Number(liveLockoutRow.reset_at) > nowMs
    ) {
      return {
        ok: false,
        status: 429,
        code: "rate_limited",
        remainingSeconds: Math.max(1, Math.ceil((Number(liveLockoutRow.reset_at) - nowMs) / 1000)),
      };
    }
    return {
      ok: false,
      status: 409,
      code: input.type === "ENTER" ? "already_present" : "not_present",
    };
  }

  const committedTimestampMs =
    returnedRow?.timestamp !== undefined && Number.isFinite(Number(returnedRow.timestamp))
      ? Number(returnedRow.timestamp)
      : nowMs;

  const broadcastPromise = notifyAttendanceRoomChange(env, event.slug, {
    key: input.userId
      ? attendeeKey({ kind: "user", id: input.userId })
      : attendeeKey({ kind: "non-member", id: resolvedNonMemberId ?? "" }),
    name: displayName,
    type: input.type,
    present: input.type === "ENTER",
    timestamp: new Date(committedTimestampMs).toISOString(),
    changeId,
  });

  if (input.waitUntil) {
    input.waitUntil(broadcastPromise);
  } else {
    await broadcastPromise;
  }

  return { ok: true, changeId };
}

async function invalidateAttendanceEventById(
  env: PlatformEnv,
  db: ReturnType<typeof createDb>,
  eventId: string,
): Promise<void> {
  const event = await db.query.attendanceEvents.findFirst({
    where: eq(attendanceEvents.id, eventId),
  });
  if (event) {
    await notifyAttendanceRoomInvalidate(env, event.slug);
  }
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
  const set = {
    ...(patch.changeType !== undefined ? { changeType: patch.changeType } : {}),
    ...(patch.timestamp !== undefined ? { timestamp: patch.timestamp } : {}),
  };
  const updated =
    Object.keys(set).length > 0
      ? await db
          .update(attendanceChanges)
          .set(set)
          .where(eq(attendanceChanges.id, changeId))
          .returning({ eventId: attendanceChanges.eventId })
      : await db
          .select({ eventId: attendanceChanges.eventId })
          .from(attendanceChanges)
          .where(eq(attendanceChanges.id, changeId))
          .limit(1);
  const row = updated[0];
  if (!row) return { ok: false };
  await invalidateAttendanceEventById(env, db, row.eventId);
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
  const deleted = await db
    .delete(attendanceChanges)
    .where(eq(attendanceChanges.id, changeId))
    .returning({ eventId: attendanceChanges.eventId });
  const row = deleted[0];
  if (!row) return { ok: false };
  await invalidateAttendanceEventById(env, db, row.eventId);
  return { ok: true };
}
