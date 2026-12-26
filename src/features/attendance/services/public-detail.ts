import { and, asc, desc, eq, gt, gte, isNotNull, isNull, or } from "drizzle-orm";
import { user as authUsers } from "@/platform/auth/schema";
import {
  buildSessionUserPermissionHintStatement,
  getCurrentActor,
  type RawSessionUserPermissionHintRow,
  verifyBetterAuthSessionCookieToken,
} from "@/platform/auth/session";
import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { type AuthActor, canAccessAdmin, hasPermission } from "@/platform/permissions";
import { attendanceChanges, attendanceEvents, attendanceNonMembers } from "../schema";
import { attendeeKey, generateAttendanceTotp, timeUntilNextAttendanceCode } from "../validation";
import {
  ATTENDANCE_ENTER,
  type AttendanceSnapshotEntry,
  type AttendanceTimelineRow,
  attendanceListingWindow,
  buildLatestAttendanceSnapshotStatement,
  buildRecentAttendanceChangesStatement,
  mapRawSnapshotRow,
  mapRawTimelineRow,
  type PublicAttendanceEvent,
  projectPublicAttendanceEvent,
  type RawAttendanceSnapshotRow,
  type RawAttendanceTimelineRow,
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

export interface AttendanceVisitorDetail {
  event: PublicAttendanceEvent;
  authenticated: boolean;
  isPresent: boolean | null;
  canSeeOverview: boolean;
  changes: AttendanceTimelineRow[] | null;
  presentCount: number | null;
  present: AttendanceSnapshotEntry[] | null;
}

interface RawPublicAttendanceEventRow {
  id: string;
  slug: string;
  title: string;
  description: string;
  start_at: number;
  end_at: number | null;
  allow_non_members: number;
  code_validity_seconds: number;
  created_at: number;
}

function mapRawPublicAttendanceEvent(row: RawPublicAttendanceEventRow): PublicAttendanceEvent {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    description: row.description,
    startAt: new Date(Number(row.start_at)),
    endAt: row.end_at !== null && row.end_at !== undefined ? new Date(Number(row.end_at)) : null,
    allowNonMembers: Boolean(row.allow_non_members),
    codeValiditySeconds: Number(row.code_validity_seconds),
    createdAt: new Date(Number(row.created_at)),
  };
}

function buildPublicEventBySlugStatement(env: PlatformEnv, slug: string): D1PreparedStatement {
  return env.DB.prepare(
    `SELECT
       id, slug, title, description, start_at, end_at,
       allow_non_members, code_validity_seconds, created_at
     FROM attendance_events
     WHERE slug = ?
     LIMIT 1`,
  ).bind(slug);
}

function buildAnonymousCountStatement(
  env: PlatformEnv,
  slug: string,
  asOfMs: number,
): D1PreparedStatement {
  return env.DB.prepare(
    `WITH ranked AS (
       SELECT
         ac.change_type,
         ROW_NUMBER() OVER (
           PARTITION BY CASE
             WHEN ac.user_id IS NOT NULL THEN 'u:' || ac.user_id
             ELSE 'g:' || COALESCE(ac.non_member_id, '')
           END
           ORDER BY ac.timestamp DESC, ac.id DESC
         ) AS rn
       FROM attendance_changes AS ac
       INNER JOIN attendance_events AS ae ON ae.id = ac.event_id
       WHERE ae.slug = ? AND ae.allow_non_members = 1 AND ac.timestamp <= ?
     )
     SELECT COUNT(*) AS present_count
     FROM ranked
     WHERE rn = 1 AND change_type = ?`,
  ).bind(slug, asOfMs, ATTENDANCE_ENTER);
}

function buildVisitorOverviewResult(
  event: PublicAttendanceEvent,
  actorUserId: string,
  presentRes: D1Result | undefined,
  changesRes: D1Result | undefined,
): AttendanceVisitorDetail {
  const presentList = ((presentRes?.results ?? []) as RawAttendanceSnapshotRow[]).map(
    mapRawSnapshotRow,
  );
  const changes = ((changesRes?.results ?? []) as RawAttendanceTimelineRow[]).map(
    mapRawTimelineRow,
  );
  const actorKey = attendeeKey({ kind: "user", id: actorUserId });
  return {
    event,
    authenticated: true,
    isPresent: presentList.some((entry) => entry.key === actorKey),
    canSeeOverview: true,
    changes,
    presentCount: presentList.length,
    present: presentList,
  };
}

function nonOverviewDetail(
  event: PublicAttendanceEvent,
  authenticated: boolean,
  presentCount: number | null,
  isPresent: boolean | null,
): AttendanceVisitorDetail {
  return {
    event,
    authenticated,
    isPresent,
    canSeeOverview: false,
    changes: null,
    presentCount,
    present: null,
  };
}

/**
 * Loads public meeting attendance detail in 1 D1 round trip for anonymous and
 * regular-member visitors (2 round trips for staff operators with
 * `attendance.event.view` who also receive the live roster and timeline).
 */
export async function getAttendanceDetailForRequest(
  env: PlatformEnv,
  headers: Headers,
  slug: string,
  options?: { asOf?: Date; now?: Date },
): Promise<AttendanceVisitorDetail | null> {
  const association = getAssociationConfig(env);
  if (!association.features.attendance) {
    return null;
  }

  const now = options?.now ?? new Date();
  const asOf = options?.asOf ?? now;
  const nowMs = now.getTime();
  const asOfMs = asOf.getTime();
  const sessionToken = await verifyBetterAuthSessionCookieToken(env, headers);
  const eventStmt = buildPublicEventBySlugStatement(env, slug);

  if (!sessionToken) {
    const [eventRes, countRes] = await env.DB.batch([
      eventStmt,
      buildAnonymousCountStatement(env, slug, asOfMs),
    ]);
    const rawEvent = (eventRes?.results?.[0] ?? null) as RawPublicAttendanceEventRow | null;
    if (!rawEvent) return null;

    const event = mapRawPublicAttendanceEvent(rawEvent);
    if (!event.allowNonMembers) return nonOverviewDetail(event, false, null, null);

    const countRow = (countRes?.results?.[0] ?? null) as { present_count?: number } | null;
    return nonOverviewDetail(event, false, Number(countRow?.present_count ?? 0), null);
  }

  const actorStmt = buildSessionUserPermissionHintStatement(
    env.DB,
    sessionToken,
    "attendance.event.view",
    nowMs,
  );

  const authCountStmt = env.DB.prepare(
    `WITH actor AS (
       SELECT u.id AS user_id
       FROM session AS s
       INNER JOIN user AS u ON u.id = s.user_id
       WHERE s.token = ? AND s.expires_at >= ? AND u.is_active = 1
       LIMIT 1
     ),
     ranked AS (
       SELECT
         ac.user_id,
         ac.change_type,
         ROW_NUMBER() OVER (
           PARTITION BY CASE
             WHEN ac.user_id IS NOT NULL THEN 'u:' || ac.user_id
             ELSE 'g:' || COALESCE(ac.non_member_id, '')
           END
           ORDER BY ac.timestamp DESC, ac.id DESC
         ) AS rn
       FROM attendance_changes AS ac
       INNER JOIN attendance_events AS ae ON ae.id = ac.event_id
       WHERE ae.slug = ?
         AND (ae.allow_non_members = 1 OR EXISTS (SELECT 1 FROM actor))
         AND ac.timestamp <= ?
     )
     SELECT
       COALESCE(SUM(CASE WHEN change_type = ? THEN 1 ELSE 0 END), 0) AS present_count,
       COALESCE(MAX(CASE WHEN user_id = (SELECT user_id FROM actor) AND change_type = ? THEN 1 ELSE 0 END), 0) AS actor_present
     FROM ranked
     WHERE rn = 1`,
  ).bind(sessionToken, nowMs, slug, asOfMs, ATTENDANCE_ENTER, ATTENDANCE_ENTER);

  const [eventRes, actorRes, countRes] = await env.DB.batch([eventStmt, actorStmt, authCountStmt]);
  const rawEvent = (eventRes?.results?.[0] ?? null) as RawPublicAttendanceEventRow | null;
  if (!rawEvent) return null;

  const event = mapRawPublicAttendanceEvent(rawEvent);
  const actorRow = (actorRes?.results?.[0] ?? null) as RawSessionUserPermissionHintRow | null;
  const countRow = (countRes?.results?.[0] ?? null) as {
    present_count?: number;
    actor_present?: number;
  } | null;

  if (!actorRow) {
    if (!event.allowNonMembers) return nonOverviewDetail(event, false, null, null);
    return nonOverviewDetail(event, false, Number(countRow?.present_count ?? 0), null);
  }

  const presentCount = Number(countRow?.present_count ?? 0);
  const isPresent = Number(countRow?.actor_present ?? 0) === 1;
  const hasStaffViewCandidate =
    Boolean(actorRow.session_actor_is_superuser) || Boolean(actorRow.session_actor_has_perm_hint);

  if (!hasStaffViewCandidate) {
    return nonOverviewDetail(event, true, presentCount, isPresent);
  }

  // Staff operator candidate: authorize via canonical `getCurrentActor` (full
  // permissions + staff MFA/AMR policy) in parallel with the overview snapshot
  // so staff detail still completes in 2 D1 round trips without duplicating auth logic.
  const [current, staffResults] = await Promise.all([
    getCurrentActor(env, headers),
    env.DB.batch([
      buildLatestAttendanceSnapshotStatement(
        env,
        { eventId: event.id },
        { asOf, presentOnly: true },
      ),
      buildRecentAttendanceChangesStatement(env, { eventId: event.id }, 100),
    ]),
  ]);

  if (
    !current ||
    !canAccessAdmin(current.actor) ||
    !hasPermission(current.actor, "attendance.event.view")
  ) {
    return nonOverviewDetail(event, true, presentCount, isPresent);
  }

  return buildVisitorOverviewResult(event, current.actor.id, staffResults[0], staffResults[1]);
}

export async function getAttendanceDetailForVisitor(
  env: PlatformEnv,
  slug: string,
  actor: AuthActor | null,
  asOf = new Date(),
): Promise<AttendanceVisitorDetail | null> {
  if (!getAssociationConfig(env).features.attendance) return null;

  const authenticated = Boolean(actor?.isActive);
  const canSeeOverview = Boolean(
    actor?.isActive && canAccessAdmin(actor) && hasPermission(actor, "attendance.event.view"),
  );
  const asOfMs = asOf.getTime();
  const eventStmt = buildPublicEventBySlugStatement(env, slug);

  if (canSeeOverview && actor) {
    const [eventRes, presentRes, changesRes] = await env.DB.batch([
      eventStmt,
      buildLatestAttendanceSnapshotStatement(env, { eventSlug: slug }, { asOf, presentOnly: true }),
      buildRecentAttendanceChangesStatement(env, { eventSlug: slug }, 100),
    ]);
    const rawEvent = (eventRes?.results?.[0] ?? null) as RawPublicAttendanceEventRow | null;
    if (!rawEvent) return null;
    return buildVisitorOverviewResult(
      mapRawPublicAttendanceEvent(rawEvent),
      actor.id,
      presentRes,
      changesRes,
    );
  }

  const countStmt =
    authenticated && actor
      ? env.DB.prepare(
          `WITH ranked AS (
             SELECT
               ac.user_id,
               ac.change_type,
               ROW_NUMBER() OVER (
                 PARTITION BY CASE
                   WHEN ac.user_id IS NOT NULL THEN 'u:' || ac.user_id
                   ELSE 'g:' || COALESCE(ac.non_member_id, '')
                 END
                 ORDER BY ac.timestamp DESC, ac.id DESC
               ) AS rn
             FROM attendance_changes AS ac
             INNER JOIN attendance_events AS ae ON ae.id = ac.event_id
             WHERE ae.slug = ? AND ac.timestamp <= ?
           )
           SELECT
             COALESCE(SUM(CASE WHEN change_type = ? THEN 1 ELSE 0 END), 0) AS present_count,
             COALESCE(MAX(CASE WHEN user_id = ? AND change_type = ? THEN 1 ELSE 0 END), 0) AS actor_present
           FROM ranked
           WHERE rn = 1`,
        ).bind(slug, asOfMs, ATTENDANCE_ENTER, actor.id, ATTENDANCE_ENTER)
      : buildAnonymousCountStatement(env, slug, asOfMs);

  const [eventRes, countRes] = await env.DB.batch([eventStmt, countStmt]);
  const rawEvent = (eventRes?.results?.[0] ?? null) as RawPublicAttendanceEventRow | null;
  if (!rawEvent) return null;

  const event = mapRawPublicAttendanceEvent(rawEvent);
  if (!event.allowNonMembers && !authenticated) return nonOverviewDetail(event, false, null, null);

  const countRow = (countRes?.results?.[0] ?? null) as {
    present_count?: number;
    actor_present?: number;
  } | null;
  return nonOverviewDetail(
    event,
    authenticated,
    Number(countRow?.present_count ?? 0),
    authenticated ? Number(countRow?.actor_present ?? 0) === 1 : null,
  );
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
  if (!getAssociationConfig(env).features.attendance) return null;
  const presentAsOf = new Date();
  const [eventRes, presentRes, changesRes] = await env.DB.batch([
    env.DB.prepare(
      `SELECT
         id, slug, title, description, start_at, end_at,
         allow_non_members, code_secret, code_validity_seconds, created_at
       FROM attendance_events
       WHERE slug = ?
       LIMIT 1`,
    ).bind(slug),
    buildLatestAttendanceSnapshotStatement(
      env,
      { eventSlug: slug },
      { asOf: presentAsOf, presentOnly: true },
    ),
    buildRecentAttendanceChangesStatement(env, { eventSlug: slug }, 100),
  ]);
  const rawEvent = (eventRes?.results?.[0] ?? null) as
    | (RawPublicAttendanceEventRow & { code_secret: string })
    | null;
  if (!rawEvent) return null;

  const event = mapRawPublicAttendanceEvent(rawEvent);
  const currentCode = await generateAttendanceTotp(
    rawEvent.code_secret,
    event.codeValiditySeconds,
    now.getTime(),
  );
  return {
    event,
    currentCode,
    secondsRemaining: timeUntilNextAttendanceCode(event.codeValiditySeconds, now.getTime()),
    present: ((presentRes?.results ?? []) as RawAttendanceSnapshotRow[]).map(mapRawSnapshotRow),
    changes: ((changesRes?.results ?? []) as RawAttendanceTimelineRow[]).map(mapRawTimelineRow),
  };
}
