import { and, eq, gte, or, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { authRateLimit, session as authSessions, user as authUsers } from "@/platform/auth/schema";
import {
  buildActiveSessionUserIdSubquery,
  verifyBetterAuthSessionCookieToken,
} from "@/platform/auth/session";
import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { attendanceEvents, attendanceNonMembers } from "../schema";
import { attendanceLockoutKey } from "./shared";

export interface PreloadedAttendanceCheckinActor {
  id: string;
  name: string;
}

export interface AttendanceLockoutBucket {
  key: string;
  count: number;
  resetAtMs: number;
}

export interface PrefetchedAttendanceCheckinContext {
  event: typeof attendanceEvents.$inferSelect | null;
  actorName: string | null;
  existingNonMember: { id: string; name: string } | null;
  nonMemberChecked: boolean;
  lockoutBucket: AttendanceLockoutBucket | null;
  lockoutChecked: boolean;
}

export interface PreloadedAttendanceCheckinRequest {
  actor: PreloadedAttendanceCheckinActor | null;
  prefetched: PrefetchedAttendanceCheckinContext;
  evaluatedAtMs: number;
}

/**
 * Preloads the attendance event, optional authenticated member `{ id, name }`,
 * lockout rate-limit bucket, and optional existing non-member guest in a single
 * D1 `db.batch([...])` round trip after locally verifying the Better Auth
 * session cookie via Web Crypto.
 */
export async function preloadAttendanceCheckinContext(
  env: PlatformEnv,
  headers: Headers,
  eventSlug: string,
  options?: { clientIp?: string; nonMemberName?: string; now?: Date },
): Promise<PreloadedAttendanceCheckinRequest> {
  const now = options?.now ?? new Date();
  const nowMs = now.getTime();
  const association = getAssociationConfig(env);

  if (!association.features.attendance) {
    return {
      actor: null,
      prefetched: {
        event: null,
        actorName: null,
        existingNonMember: null,
        nonMemberChecked: false,
        lockoutBucket: null,
        lockoutChecked: false,
      },
      evaluatedAtMs: nowMs,
    };
  }

  const sessionToken = await verifyBetterAuthSessionCookieToken(env, headers);
  const db = createDb(env.DB);
  const clientIp = options?.clientIp?.trim() || "";
  const normalizedNonMemberName = options?.nonMemberName?.trim().toLowerCase() ?? "";

  const eventQuery = db
    .select()
    .from(attendanceEvents)
    .where(eq(attendanceEvents.slug, eventSlug))
    .limit(1);

  const batchItems: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [eventQuery];

  let actorIdx: number | null = null;
  if (sessionToken) {
    actorIdx = batchItems.length;
    batchItems.push(
      db
        .select({
          userId: sql<string>`${authUsers.id}`.as("att_actor_user_id"),
          name: sql<string>`${authUsers.name}`.as("att_actor_name"),
        })
        .from(authSessions)
        .innerJoin(authUsers, eq(authUsers.id, authSessions.userId))
        .where(
          and(
            eq(authSessions.token, sessionToken),
            gte(authSessions.expiresAt, now),
            eq(authUsers.isActive, true),
          ),
        )
        .limit(1),
    );
  }

  let lockoutIdx: number | null = null;
  if (sessionToken || clientIp) {
    lockoutIdx = batchItems.length;
    const eventIdSubquery = sql`(
      SELECT ${attendanceEvents.id}
      FROM ${attendanceEvents}
      WHERE ${attendanceEvents.slug} = ${eventSlug}
      LIMIT 1
    )`;
    const userLockoutCond = sessionToken
      ? eq(
          authRateLimit.key,
          sql`${"attendance:lockout:"} || ${eventIdSubquery} || ${":user:"} || ${buildActiveSessionUserIdSubquery(sessionToken, now)}`,
        )
      : null;
    const ipLockoutCond = clientIp
      ? eq(
          authRateLimit.key,
          sql`${"attendance:lockout:"} || ${eventIdSubquery} || ${`:ip:${clientIp}`}`,
        )
      : null;
    const lockoutWhere =
      userLockoutCond && ipLockoutCond
        ? or(userLockoutCond, ipLockoutCond)
        : (userLockoutCond ?? ipLockoutCond);

    if (lockoutWhere) {
      batchItems.push(
        db
          .select({
            key: authRateLimit.key,
            count: authRateLimit.count,
            resetAt: authRateLimit.resetAt,
          })
          .from(authRateLimit)
          .where(lockoutWhere),
      );
    }
  }

  let nonMemberIdx: number | null = null;
  if (normalizedNonMemberName) {
    nonMemberIdx = batchItems.length;
    batchItems.push(
      db
        .select({
          id: sql<string>`${attendanceNonMembers.id}`.as("att_guest_id"),
          name: sql<string>`${attendanceNonMembers.name}`.as("att_guest_name"),
        })
        .from(attendanceNonMembers)
        .where(eq(attendanceNonMembers.normalizedName, normalizedNonMemberName))
        .limit(1),
    );
  }

  const batchResults = await db.batch(batchItems);
  const event = (batchResults[0] as Array<typeof attendanceEvents.$inferSelect>)[0] ?? null;

  let actor: PreloadedAttendanceCheckinActor | null = null;
  if (actorIdx !== null) {
    const actorRow = (batchResults[actorIdx] as Array<{ userId: string; name: string }>)[0];
    if (actorRow?.userId) {
      actor = { id: actorRow.userId, name: actorRow.name };
    }
  }

  const effectiveSessionKey = actor ? `user:${actor.id}` : clientIp ? `ip:${clientIp}` : undefined;

  let lockoutBucket: AttendanceLockoutBucket | null = null;
  const lockoutChecked = Boolean(event && effectiveSessionKey && lockoutIdx !== null);
  if (lockoutChecked && event && effectiveSessionKey && lockoutIdx !== null) {
    const expectedKey = attendanceLockoutKey(event.id, effectiveSessionKey);
    const lockoutRows = batchResults[lockoutIdx] as Array<{
      key: string;
      count: number;
      resetAt: number;
    }>;
    const matched = lockoutRows.find((row) => row.key === expectedKey);
    if (matched) {
      lockoutBucket = {
        key: matched.key,
        count: Number(matched.count),
        resetAtMs: Number(matched.resetAt),
      };
    }
  }

  let existingNonMember: { id: string; name: string } | null = null;
  const nonMemberChecked = nonMemberIdx !== null;
  if (nonMemberIdx !== null) {
    const guestRow = (batchResults[nonMemberIdx] as Array<{ id: string; name: string }>)[0];
    if (guestRow?.id) {
      existingNonMember = { id: guestRow.id, name: guestRow.name };
    }
  }

  return {
    actor,
    prefetched: {
      event,
      actorName: actor?.name ?? null,
      existingNonMember,
      nonMemberChecked,
      lockoutBucket,
      lockoutChecked,
    },
    evaluatedAtMs: nowMs,
  };
}

/**
 * Single-batch preload used when `recordAttendanceChange` is invoked directly
 * without `preloadAttendanceCheckinContext` (e.g., direct service callers/tests).
 */
export async function loadDirectCheckinContext(
  env: PlatformEnv,
  input: {
    eventSlug: string;
    userId?: string | null;
    cleanName: string;
    effectiveSessionKey?: string;
  },
): Promise<PrefetchedAttendanceCheckinContext> {
  const db = createDb(env.DB);
  const eventQuery = db
    .select()
    .from(attendanceEvents)
    .where(eq(attendanceEvents.slug, input.eventSlug))
    .limit(1);

  const batchItems: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [eventQuery];

  let userIdx: number | null = null;
  let guestIdx: number | null = null;
  if (input.userId) {
    userIdx = batchItems.length;
    batchItems.push(
      db
        .select({ name: authUsers.name })
        .from(authUsers)
        .where(eq(authUsers.id, input.userId))
        .limit(1),
    );
  } else if (input.cleanName) {
    guestIdx = batchItems.length;
    batchItems.push(
      db
        .select({ id: attendanceNonMembers.id, name: attendanceNonMembers.name })
        .from(attendanceNonMembers)
        .where(eq(attendanceNonMembers.normalizedName, input.cleanName.toLowerCase()))
        .limit(1),
    );
  }

  let lockoutIdx: number | null = null;
  if (input.effectiveSessionKey) {
    lockoutIdx = batchItems.length;
    const eventIdSubquery = sql`(
      SELECT ${attendanceEvents.id}
      FROM ${attendanceEvents}
      WHERE ${attendanceEvents.slug} = ${input.eventSlug}
      LIMIT 1
    )`;
    batchItems.push(
      db
        .select({
          key: authRateLimit.key,
          count: authRateLimit.count,
          resetAt: authRateLimit.resetAt,
        })
        .from(authRateLimit)
        .where(
          eq(
            authRateLimit.key,
            sql`${"attendance:lockout:"} || ${eventIdSubquery} || ${`:${input.effectiveSessionKey}`}`,
          ),
        )
        .limit(1),
    );
  }

  const batchResults = await db.batch(batchItems);
  const event = (batchResults[0] as Array<typeof attendanceEvents.$inferSelect>)[0] ?? null;
  const actorName =
    userIdx !== null ? ((batchResults[userIdx] as Array<{ name: string }>)[0]?.name ?? null) : null;
  const guestRow =
    guestIdx !== null
      ? ((batchResults[guestIdx] as Array<{ id: string; name: string }>)[0] ?? null)
      : null;

  let lockoutBucket: AttendanceLockoutBucket | null = null;
  if (lockoutIdx !== null && event && input.effectiveSessionKey) {
    const rawBucket = (
      batchResults[lockoutIdx] as Array<{ key: string; count: number; resetAt: number }>
    )[0];
    if (rawBucket) {
      lockoutBucket = {
        key: rawBucket.key,
        count: Number(rawBucket.count),
        resetAtMs: Number(rawBucket.resetAt),
      };
    }
  }

  return {
    event,
    actorName,
    existingNonMember: guestRow,
    nonMemberChecked: guestIdx !== null,
    lockoutBucket,
    lockoutChecked: lockoutIdx !== null && Boolean(event && input.effectiveSessionKey),
  };
}
