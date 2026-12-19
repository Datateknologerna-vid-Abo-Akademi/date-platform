import { and, asc, desc, eq, gt, gte, isNotNull, isNull, lte, or } from "drizzle-orm";
import { user as authUsers } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { type AuthActor, canAccessAdmin, hasPermission } from "@/platform/permissions";
import { attendanceChanges, attendanceEvents, attendanceNonMembers } from "../schema";
import {
  attendeeKey,
  generateAttendanceTotp,
  timeUntilNextAttendanceCode,
  verifyAttendanceTotp,
} from "../validation";
import {
  ATTENDANCE_ENTER,
  ATTENDANCE_LEAVE,
  attendanceListingWindow,
  clearAttendanceLockout,
  consumeAttendanceCodeAttempt,
  getPresentAttendees,
  getPresentCountAndActorState,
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
