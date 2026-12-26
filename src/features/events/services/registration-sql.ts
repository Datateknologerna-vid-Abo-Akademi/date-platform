import { and, count, eq, getTableName, lte, sql } from "drizzle-orm";
import type { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { eventAttendees, events } from "../schema";
import { isEventPublished, isRegistrationOpen } from "../validation";

const EVENTS_TABLE = getTableName(events);
const ATTENDEES_TABLE = getTableName(eventAttendees);

const EV = {
  id: events.id.name,
  signUpEnabled: events.signUpEnabled.name,
  publishedAt: events.publishedAt.name,
  signUpMembersOnly: events.signUpMembersOnly.name,
  signUpOpenMembers: events.signUpOpenMembers.name,
  signUpOpenOthers: events.signUpOpenOthers.name,
  signUpDeadline: events.signUpDeadline.name,
  eventDateEnd: events.eventDateEnd.name,
} as const;

const ATT = {
  eventId: eventAttendees.eventId.name,
  originalEventId: eventAttendees.originalEventId.name,
} as const;

export interface RegistrationWindowSqlGuard {
  predicate: string;
  bindings: Array<string | number>;
}

/**
 * Builds an atomic SQLite `EXISTS (...)` predicate enforcing that the live
 * target event row is still published, signup-enabled, and within the
 * opening/deadline window at the request's post-Turnstile admission timestamp
 * (`nowMs`, matching `isRegistrationOpen`). Evaluating against `nowMs` rather
 * than a post-queue wall clock ensures stale preloads cannot bypass concurrent
 * admin schedule changes while bursts submitted before the deadline are not
 * rejected due to D1 write-queue latency.
 */
export function buildRegistrationWindowSqlGuard(params: {
  eventId: string;
  isMember: boolean;
  isCommodore: boolean;
  nowMs: number;
}): RegistrationWindowSqlGuard {
  const { eventId, isMember, isCommodore, nowMs } = params;
  if (isCommodore) {
    return {
      predicate: `EXISTS (
         SELECT 1 FROM ${EVENTS_TABLE} target
         WHERE target.${EV.id} = ?
           AND target.${EV.signUpEnabled} = 1
           AND target.${EV.publishedAt} IS NOT NULL
           AND target.${EV.publishedAt} <= ?
           AND MIN(COALESCE(target.${EV.signUpDeadline}, target.${EV.eventDateEnd}), target.${EV.eventDateEnd}) >= ?
       )`,
      bindings: [eventId, nowMs, nowMs],
    };
  }
  if (isMember) {
    return {
      predicate: `EXISTS (
         SELECT 1 FROM ${EVENTS_TABLE} target
         WHERE target.${EV.id} = ?
           AND target.${EV.signUpEnabled} = 1
           AND target.${EV.publishedAt} IS NOT NULL
           AND target.${EV.publishedAt} <= ?
           AND MIN(COALESCE(target.${EV.signUpDeadline}, target.${EV.eventDateEnd}), target.${EV.eventDateEnd}) >= ?
           AND COALESCE(target.${EV.signUpOpenMembers}, target.${EV.signUpOpenOthers}, ?) <= ?
       )`,
      bindings: [eventId, nowMs, nowMs, nowMs, nowMs],
    };
  }
  return {
    predicate: `EXISTS (
       SELECT 1 FROM ${EVENTS_TABLE} target
       WHERE target.${EV.id} = ?
         AND target.${EV.signUpEnabled} = 1
         AND target.${EV.publishedAt} IS NOT NULL
         AND target.${EV.publishedAt} <= ?
         AND MIN(COALESCE(target.${EV.signUpDeadline}, target.${EV.eventDateEnd}), target.${EV.eventDateEnd}) >= ?
         AND target.${EV.signUpMembersOnly} = 0
         AND COALESCE(target.${EV.signUpOpenOthers}, ?) <= ?
     )`,
    bindings: [eventId, nowMs, nowMs, nowMs, nowMs],
  };
}

export interface RegistrationCountAndWindowRow {
  total?: number;
  child_total?: number;
  target_id?: string | null;
  target_sign_up_enabled?: number | null;
  target_published_at?: number | null;
  target_sign_up_members_only?: number | null;
  target_sign_up_open_members?: number | null;
  target_sign_up_open_others?: number | null;
  target_sign_up_deadline?: number | null;
  target_event_date_end?: number | null;
}

/**
 * Reads post-insert attendee counts alongside the target event's live window
 * fields inside the same atomic registration batch (0 extra round trips).
 */
export function buildRegistrationCountAndWindowStmt(
  env: Pick<PlatformEnv, "DB">,
  params: { storageEventId: string; eventId: string; hasParentEvent: boolean },
): D1PreparedStatement {
  const childCountSql = params.hasParentEvent
    ? `(SELECT COUNT(*) FROM ${ATTENDEES_TABLE} WHERE ${ATT.eventId} = ? AND ${ATT.originalEventId} = ?)`
    : "0";
  const sql = `SELECT
      (SELECT COUNT(*) FROM ${ATTENDEES_TABLE} WHERE ${ATT.eventId} = ?) AS total,
      ${childCountSql} AS child_total,
      e.${EV.id} AS target_id,
      e.${EV.signUpEnabled} AS target_sign_up_enabled,
      e.${EV.publishedAt} AS target_published_at,
      e.${EV.signUpMembersOnly} AS target_sign_up_members_only,
      e.${EV.signUpOpenMembers} AS target_sign_up_open_members,
      e.${EV.signUpOpenOthers} AS target_sign_up_open_others,
      e.${EV.signUpDeadline} AS target_sign_up_deadline,
      e.${EV.eventDateEnd} AS target_event_date_end
    FROM ${EVENTS_TABLE} e
    WHERE e.${EV.id} = ?`;
  return params.hasParentEvent
    ? env.DB.prepare(sql).bind(
        params.storageEventId,
        params.storageEventId,
        params.eventId,
        params.eventId,
      )
    : env.DB.prepare(sql).bind(params.storageEventId, params.eventId);
}

/**
 * Classifies why an atomic registration batch admitted 0 rows using the live
 * event row read in the same transaction.
 */
export function classifyRegistrationAdmissionFailure(
  countRow: RegistrationCountAndWindowRow | undefined,
  params: {
    signUpMaxParticipants: number;
    parentEventId: string | null;
    isHardCappedChild: boolean;
    isMember: boolean;
    isCommodore: boolean;
    now: Date;
  },
): "event_not_found" | "registration_closed" | "child_event_full" {
  if (!countRow?.target_id || countRow.target_published_at === null) {
    return "event_not_found";
  }
  const liveEventWindow = {
    publishedAt:
      typeof countRow.target_published_at === "number"
        ? new Date(countRow.target_published_at)
        : null,
    eventDateEnd: new Date(Number(countRow.target_event_date_end ?? 0)),
    signUpEnabled: Boolean(countRow.target_sign_up_enabled),
    signUpMembersOnly: Boolean(countRow.target_sign_up_members_only),
    signUpOpenMembers:
      typeof countRow.target_sign_up_open_members === "number"
        ? new Date(countRow.target_sign_up_open_members)
        : null,
    signUpOpenOthers:
      typeof countRow.target_sign_up_open_others === "number"
        ? new Date(countRow.target_sign_up_open_others)
        : null,
    signUpDeadline:
      typeof countRow.target_sign_up_deadline === "number"
        ? new Date(countRow.target_sign_up_deadline)
        : null,
    signUpCancelling: false,
    signUpCancellingDeadline: null,
    signUpMaxParticipants: params.signUpMaxParticipants,
    parentEventId: params.parentEventId,
  };
  if (!isEventPublished(liveEventWindow, params.now)) {
    return "event_not_found";
  }
  if (
    !isRegistrationOpen(liveEventWindow, {
      isMember: params.isMember,
      isCommodore: params.isCommodore,
      now: params.now,
    })
  ) {
    return "registration_closed";
  }
  return params.isHardCappedChild ? "child_event_full" : "event_not_found";
}

/**
 * Looks up a previously committed idempotent registration (including paired avec
 * and reserve overflow status across the highest allocated seat in the pair).
 */
export async function findIdempotentRegistration(
  db: ReturnType<typeof createDb>,
  storageEventId: string,
  event: Pick<typeof events.$inferSelect, "id" | "parentEventId" | "signUpMaxParticipants">,
  idempotencyKeyHash: string,
  email: string,
): Promise<{
  ok: true;
  attendeeId: string;
  attendeeNr: number;
  avecAttendeeId?: string;
  avecAttendeeNr?: number;
  isReserveOverflow: boolean;
  replayed: true;
} | null> {
  const matchConditions = [
    eq(eventAttendees.eventId, storageEventId),
    eq(eventAttendees.idempotencyKeyHash, idempotencyKeyHash),
    eq(eventAttendees.email, email),
  ];
  if (event.parentEventId) {
    matchConditions.push(eq(eventAttendees.originalEventId, event.id));
  }
  const [primary] = await db
    .select({
      id: eventAttendees.id,
      attendeeNr: eventAttendees.attendeeNr,
    })
    .from(eventAttendees)
    .where(and(...matchConditions))
    .limit(1);
  if (!primary) {
    return null;
  }

  const [avecRows, positionRows] = await Promise.all([
    db
      .select({
        id: eventAttendees.id,
        attendeeNr: eventAttendees.attendeeNr,
      })
      .from(eventAttendees)
      .where(
        and(eq(eventAttendees.eventId, storageEventId), eq(eventAttendees.avecForId, primary.id)),
      )
      .limit(1),
    event.signUpMaxParticipants > 0 && !event.parentEventId
      ? db
          .select({ position: count() })
          .from(eventAttendees)
          .where(
            and(
              eq(eventAttendees.eventId, storageEventId),
              lte(
                eventAttendees.attendeeNr,
                sql`COALESCE((SELECT MAX(${eventAttendees.attendeeNr}) FROM ${eventAttendees} WHERE ${eventAttendees.eventId} = ${storageEventId} AND (${eventAttendees.id} = ${primary.id} OR ${eventAttendees.avecForId} = ${primary.id})), ${primary.attendeeNr})`,
              ),
            ),
          )
      : Promise.resolve([]),
  ]);
  const avec = avecRows[0];
  const position = Number(positionRows[0]?.position ?? 0);
  const isReserveOverflow =
    event.signUpMaxParticipants > 0 &&
    !event.parentEventId &&
    position > event.signUpMaxParticipants;

  return {
    ok: true,
    attendeeId: primary.id,
    attendeeNr: primary.attendeeNr,
    ...(avec ? { avecAttendeeId: avec.id, avecAttendeeNr: avec.attendeeNr } : {}),
    isReserveOverflow,
    replayed: true,
  };
}
