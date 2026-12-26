import { verifyBetterAuthSessionCookieToken } from "@/platform/auth/session";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { type AuthActor, canAccessAdmin, hasPermission } from "@/platform/permissions";
import { attendeeKey, generateAttendanceTotp, timeUntilNextAttendanceCode } from "../validation";
import { getAttendanceEventBySlug } from "./checkin";
import {
  ATTENDANCE_ENTER,
  type AttendanceSnapshotEntry,
  type AttendanceTimelineRow,
  buildLatestAttendanceSnapshotStatement,
  buildRecentAttendanceChangesStatement,
  mapRawSnapshotRow,
  mapRawTimelineRow,
  type PublicAttendanceEvent,
  type RawAttendanceSnapshotRow,
  type RawAttendanceTimelineRow,
} from "./shared";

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

interface RawDetailActorRow {
  att_detail_user_id: string;
  att_detail_is_superuser: number;
  att_detail_two_factor_enabled: number;
  att_detail_session_id: string;
  att_detail_has_view_perm: number;
}

interface StoredSessionAmr {
  mfaVerified?: boolean;
}

function parseSessionAmr(raw: string | undefined): StoredSessionAmr | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StoredSessionAmr;
  } catch {
    return null;
  }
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

  const actorStmt = env.DB.prepare(
    `SELECT
       u.id AS att_detail_user_id,
       u.is_superuser AS att_detail_is_superuser,
       u.two_factor_enabled AS att_detail_two_factor_enabled,
       s.id AS att_detail_session_id,
       EXISTS (
         SELECT 1
         FROM member_permissions AS mp
         WHERE mp.user_id = u.id AND mp.permission_key = ?
         UNION ALL
         SELECT 1
         FROM staff_group_members AS sgm
         INNER JOIN staff_group_permissions AS sgp ON sgp.group_id = sgm.group_id
         WHERE sgm.user_id = u.id AND sgp.permission_key = ?
       ) AS att_detail_has_view_perm
     FROM session AS s
     INNER JOIN user AS u ON u.id = s.user_id
     WHERE s.token = ? AND s.expires_at >= ? AND u.is_active = 1
     LIMIT 1`,
  ).bind("attendance.event.view", "attendance.event.view", sessionToken, nowMs);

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
  const actorRow = (actorRes?.results?.[0] ?? null) as RawDetailActorRow | null;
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
  const hasStaffViewPermission =
    Boolean(actorRow.att_detail_is_superuser) || Boolean(actorRow.att_detail_has_view_perm);

  if (!hasStaffViewPermission) {
    return nonOverviewDetail(event, true, presentCount, isPresent);
  }

  // Staff operator with attendance.event.view: fetch overview + enforce staff MFA policy in Batch 2.
  const staffBatch: D1PreparedStatement[] = [
    buildLatestAttendanceSnapshotStatement(env, { eventId: event.id }, { asOf, presentOnly: true }),
    buildRecentAttendanceChangesStatement(env, { eventId: event.id }, 100),
  ];

  let totpIdx: number | null = null;
  let passkeyIdx: number | null = null;
  let amrIdx: number | null = null;
  if (association.requireStaffMfa) {
    totpIdx = staffBatch.length;
    staffBatch.push(
      env.DB.prepare("SELECT id FROM two_factor WHERE user_id = ? AND verified = 1 LIMIT 1").bind(
        actorRow.att_detail_user_id,
      ),
    );
    passkeyIdx = staffBatch.length;
    staffBatch.push(
      env.DB.prepare("SELECT id FROM passkey WHERE user_id = ? LIMIT 1").bind(
        actorRow.att_detail_user_id,
      ),
    );
    if (actorRow.att_detail_session_id) {
      amrIdx = staffBatch.length;
      staffBatch.push(
        env.DB.prepare("SELECT value FROM verification WHERE id = ? LIMIT 1").bind(
          `session_amr:${actorRow.att_detail_session_id}`,
        ),
      );
    }
  }

  const staffResults = await env.DB.batch(staffBatch);
  let staffMfaSatisfied = true;
  if (association.requireStaffMfa) {
    const hasSecondaryMfaFactor =
      (totpIdx !== null && (staffResults[totpIdx]?.results?.length ?? 0) > 0) ||
      (passkeyIdx !== null && (staffResults[passkeyIdx]?.results?.length ?? 0) > 0);
    const hasEnrolledMfa = Boolean(actorRow.att_detail_two_factor_enabled) || hasSecondaryMfaFactor;
    const rawAmr =
      amrIdx !== null
        ? ((staffResults[amrIdx]?.results?.[0] as { value?: string } | undefined)?.value ??
          undefined)
        : undefined;
    const sessionAmr = parseSessionAmr(rawAmr);
    const sessionMfaVerified = sessionAmr ? sessionAmr.mfaVerified === true : hasEnrolledMfa;
    staffMfaSatisfied =
      hasEnrolledMfa &&
      (!association.requireStaffMfaVerifiedSession ||
        !actorRow.att_detail_session_id ||
        sessionMfaVerified);
  }

  if (!staffMfaSatisfied) {
    return nonOverviewDetail(event, true, presentCount, isPresent);
  }

  return buildVisitorOverviewResult(
    event,
    actorRow.att_detail_user_id,
    staffResults[0],
    staffResults[1],
  );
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
