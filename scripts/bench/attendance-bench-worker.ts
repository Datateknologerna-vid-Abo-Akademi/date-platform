import { makeSignature } from "better-auth/crypto";
import { getTableName } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { z } from "zod";
import {
  attendanceChanges,
  attendanceEvents,
  attendanceNonMembers,
  attendancePolls,
} from "@/features/attendance/schema";
import {
  ATTENDANCE_ENTER,
  ATTENDANCE_LEAVE,
  getAttendanceDetailForRequest,
  preloadAttendanceCheckinContext,
  recordAttendanceChange,
} from "@/features/attendance/service";
import { authRateLimit, session, user } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { constantTimeEqualHashedStrings } from "@/platform/security/encoding";

export { EventRegistrationRoom } from "@/features/events/room.do";

interface BenchEnv extends PlatformEnv {
  BENCH_TOKEN?: string;
}

const BENCH_MODE = "pure-d1" as const;
const MAX_AUTH_USERS_SEED = 500;
const BENCH_TOTP_SECRET = "JBSWY3DPEHPK3PXP";
const BENCH_CODE_VALIDITY_SECONDS = 30;

const ATTENDANCE_EVENTS_TABLE = getTableName(attendanceEvents);
const ATTENDANCE_CHANGES_TABLE = getTableName(attendanceChanges);
const ATTENDANCE_NON_MEMBERS_TABLE = getTableName(attendanceNonMembers);
const ATTENDANCE_POLLS_TABLE = getTableName(attendancePolls);
const RATE_LIMIT_TABLE = getTableName(authRateLimit);
const USER_TABLE = getTableName(user);
const SESSION_TABLE = getTableName(session);

const AC = {
  id: attendanceChanges.id.name,
  eventId: attendanceChanges.eventId.name,
  userId: attendanceChanges.userId.name,
  nonMemberId: attendanceChanges.nonMemberId.name,
  changeType: attendanceChanges.changeType.name,
  timestamp: attendanceChanges.timestamp.name,
} as const;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function isOverloadError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes("overload") ||
    lower.includes("too many requests") ||
    lower.includes("sqlite_busy") ||
    lower.includes("database is locked") ||
    lower.includes("timeout") ||
    lower.includes("timed out") ||
    lower.includes("rate limit") ||
    lower.includes("exceeded")
  );
}

function errorResponse(error: unknown, startedAt: number): Response {
  const serverMs = Number((performance.now() - startedAt).toFixed(2));
  const message = error instanceof Error ? error.message : String(error);
  const overloaded = isOverloadError(message);
  return jsonResponse(
    { ok: false, error: message, overloaded, serverMs, mode: BENCH_MODE },
    overloaded ? 503 : 500,
  );
}

function createBenchPlatformEnv(env: BenchEnv): PlatformEnv {
  const publicSiteUrl = env.PUBLIC_SITE_URL || "https://bench.example.invalid";
  return {
    ...env,
    ASSOCIATION_ID: env.ASSOCIATION_ID || "default",
    ENABLE_LANGUAGE_FEATURES: env.ENABLE_LANGUAGE_FEATURES || "true",
    PUBLIC_SITE_URL: publicSiteUrl,
    BETTER_AUTH_URL: env.BETTER_AUTH_URL || publicSiteUrl,
    BETTER_AUTH_SECRET:
      env.BETTER_AUTH_SECRET || "bench-ephemeral-better-auth-secret-do-not-use-in-prod",
    SIGNING_SECRET: env.SIGNING_SECRET || "bench-ephemeral-signing-secret",
  };
}

function resolveSessionCookieName(platformEnv: PlatformEnv): string {
  const baseUrl = platformEnv.BETTER_AUTH_URL || platformEnv.PUBLIC_SITE_URL;
  return baseUrl.startsWith("https://")
    ? "__Secure-better-auth.session_token"
    : "better-auth.session_token";
}

function getClientIp(
  headers: { get(name: string): string | null },
  explicitClientKey?: string,
): string {
  const explicit = explicitClientKey?.trim();
  if (explicit) return explicit;
  const benchHeader = headers.get("x-bench-client-key")?.trim();
  if (benchHeader) return benchHeader;
  const direct = headers.get("cf-connecting-ip")?.trim();
  if (direct) return direct;
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || "unknown";
}

async function authorizeBenchRequest(request: Request, env: BenchEnv): Promise<Response | null> {
  const expectedToken = env.BENCH_TOKEN?.trim();
  if (!expectedToken) {
    return jsonResponse({ ok: false, error: "BENCH_TOKEN is not configured" }, 503);
  }
  const authHeader = request.headers.get("authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) {
    return jsonResponse({ ok: false, error: "Unauthorized" }, 401);
  }
  const candidateToken = authHeader.slice("Bearer ".length).trim();
  if (!candidateToken) {
    return jsonResponse({ ok: false, error: "Unauthorized" }, 401);
  }
  const valid = await constantTimeEqualHashedStrings(candidateToken, expectedToken);
  if (!valid) {
    return jsonResponse({ ok: false, error: "Unauthorized" }, 401);
  }
  return null;
}

interface SeedBody {
  runId?: string;
  reset?: boolean;
  seedAuthUsers?: number;
  presentAuthUsers?: number;
  allowNonMembers?: boolean;
}

interface SeededAuthUser {
  userId: string;
  email: string;
  sessionToken: string;
  sessionCookie: string;
  present: boolean;
}

async function seedSyntheticAuthUsers(
  platformEnv: PlatformEnv,
  runId: string,
  count: number,
  eventId: string,
  presentCount: number,
  now: Date,
): Promise<SeededAuthUser[]> {
  const db = createDb(platformEnv.DB);
  const expiresAt = new Date(now.getTime() + 7 * 86_400_000);
  const checkinTime = new Date(now.getTime() - 30_000);
  const secret = platformEnv.BETTER_AUTH_SECRET ?? "";
  const cookieName = resolveSessionCookieName(platformEnv);
  const seededUsers: SeededAuthUser[] = [];
  const usersPerBatch = 12;

  for (let offset = 0; offset < count; offset += usersPerBatch) {
    const chunkEnd = Math.min(count, offset + usersPerBatch);
    const batchItems: Array<BatchItem<"sqlite">> = [];
    const chunkMeta: Array<{
      userId: string;
      email: string;
      sessionToken: string;
      present: boolean;
    }> = [];

    for (let idx = offset; idx < chunkEnd; idx++) {
      const userId = `bench_auser_${runId}_${idx}`;
      const sessionId = `bench_asess_${runId}_${idx}`;
      const email = `bench-att-${runId}-${idx}@bench.invalid`;
      const username = `bench_a_${runId}_${idx}`;
      const sessionToken = `bench_atok_${runId}_${idx}_${crypto.randomUUID().replace(/-/g, "")}`;
      const present = idx < presentCount;

      chunkMeta.push({ userId, email, sessionToken, present });

      batchItems.push(
        db.insert(user).values({
          id: userId,
          name: `Bench Attendee ${idx}`,
          email,
          emailVerified: true,
          username,
          displayUsername: username,
          twoFactorEnabled: false,
          isActive: true,
          isSuperuser: false,
          createdAt: now,
          updatedAt: now,
        }),
        db.insert(session).values({
          id: sessionId,
          expiresAt,
          token: sessionToken,
          createdAt: now,
          updatedAt: now,
          ipAddress: "127.0.0.1",
          userAgent: "date-platform-attendance-bench",
          userId,
        }),
      );

      if (present) {
        batchItems.push(
          db.insert(attendanceChanges).values({
            id: `bench_achg_${runId}_${idx}`,
            eventId,
            userId,
            changeType: ATTENDANCE_ENTER,
            timestamp: checkinTime,
          }),
        );
      }
    }

    const [firstBatchItem, ...restBatchItems] = batchItems;
    if (firstBatchItem) {
      await db.batch([firstBatchItem, ...restBatchItems]);
    }

    const signedChunk = await Promise.all(
      chunkMeta.map(async (item) => {
        const signature = await makeSignature(item.sessionToken, secret);
        const signedValue = encodeURIComponent(`${item.sessionToken}.${signature}`);
        return {
          ...item,
          sessionCookie: `${cookieName}=${signedValue}`,
        };
      }),
    );
    seededUsers.push(...signedChunk);
  }

  return seededUsers;
}

async function handleSeed(request: Request, env: BenchEnv): Promise<Response> {
  const body = (await request.json().catch(() => ({}))) as SeedBody;
  const runId = (body.runId?.trim() || crypto.randomUUID().slice(0, 8)).replace(
    /[^a-zA-Z0-9_-]/g,
    "",
  );
  const allowNonMembers = body.allowNonMembers !== false;

  if (body.reset) {
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM ${ATTENDANCE_CHANGES_TABLE} WHERE event_id LIKE 'bench_%'`),
      env.DB.prepare(`DELETE FROM ${ATTENDANCE_POLLS_TABLE} WHERE event_id LIKE 'bench_%'`),
      env.DB.prepare(`DELETE FROM ${ATTENDANCE_EVENTS_TABLE} WHERE id LIKE 'bench_%'`),
      env.DB.prepare(
        `DELETE FROM ${ATTENDANCE_NON_MEMBERS_TABLE} WHERE normalized_name LIKE 'bench guest%'`,
      ),
      env.DB.prepare(`DELETE FROM ${RATE_LIMIT_TABLE} WHERE key LIKE 'attendance:lockout:bench_%'`),
      env.DB.prepare(`DELETE FROM ${SESSION_TABLE} WHERE id LIKE 'bench_%'`),
      env.DB.prepare(`DELETE FROM ${USER_TABLE} WHERE id LIKE 'bench_%'`),
    ]);
  }

  const platformEnv = createBenchPlatformEnv(env);
  const db = createDb(platformEnv.DB);
  const now = new Date();
  const startAt = new Date(now.getTime() - 60_000);
  const endAt = new Date(now.getTime() + 7 * 86_400_000);
  const eventId = `bench_att_${runId}`;
  const eventSlug = `bench-att-${runId}`;

  await db.insert(attendanceEvents).values({
    id: eventId,
    slug: eventSlug,
    title: `Bench Annual Meeting ${runId}`,
    description: "Synthetic attendance benchmark meeting",
    startAt,
    endAt,
    allowNonMembers,
    codeSecret: BENCH_TOTP_SECRET,
    codeValiditySeconds: BENCH_CODE_VALIDITY_SECONDS,
    createdAt: now,
  });

  const requestedAuthCount =
    typeof body.seedAuthUsers === "number" && Number.isFinite(body.seedAuthUsers)
      ? Math.min(MAX_AUTH_USERS_SEED, Math.max(0, Math.floor(body.seedAuthUsers)))
      : 0;
  const presentAuthUsers =
    typeof body.presentAuthUsers === "number" && Number.isFinite(body.presentAuthUsers)
      ? Math.min(requestedAuthCount, Math.max(0, Math.floor(body.presentAuthUsers)))
      : 0;

  const authUsers =
    requestedAuthCount > 0
      ? await seedSyntheticAuthUsers(
          platformEnv,
          runId,
          requestedAuthCount,
          eventId,
          presentAuthUsers,
          now,
        )
      : [];

  return jsonResponse({
    ok: true,
    mode: BENCH_MODE,
    runId,
    event: {
      id: eventId,
      slug: eventSlug,
      codeSecret: BENCH_TOTP_SECRET,
      codeValiditySeconds: BENCH_CODE_VALIDITY_SECONDS,
      allowNonMembers,
    },
    presentAuthUsers,
    authUsers,
  });
}

const DirectCheckinBodySchema = z.object({
  eventSlug: z.string().min(1),
  code: z.string().min(1),
  type: z.enum(["ENTER", "LEAVE"]),
  userId: z.string().min(1).nullable().optional(),
  nonMemberName: z.string().optional(),
  sessionKey: z.string().optional(),
});

async function handleCheckinDirect(
  request: Request,
  env: BenchEnv,
  ctx: ExecutionContext,
): Promise<Response> {
  const startedAt = performance.now();
  try {
    const body = DirectCheckinBodySchema.parse(await request.json());
    const platformEnv = createBenchPlatformEnv(env);
    const result = await recordAttendanceChange(platformEnv, {
      eventSlug: body.eventSlug,
      code: body.code,
      type: body.type,
      userId: body.userId ?? null,
      nonMemberName: body.nonMemberName,
      sessionKey: body.sessionKey,
      waitUntil: (promise) => ctx.waitUntil(promise),
    });
    const serverMs = Number((performance.now() - startedAt).toFixed(2));
    return jsonResponse({ ...result, serverMs, mode: BENCH_MODE });
  } catch (error) {
    return errorResponse(error, startedAt);
  }
}

const ProdCheckinBodySchema = z.object({
  eventSlug: z.string().min(1),
  code: z.string().min(1),
  type: z.enum(["ENTER", "LEAVE"]),
  nonMemberName: z.string().optional(),
  sessionCookie: z.string().optional(),
  clientKey: z.string().optional(),
});

async function handleCheckinProd(
  request: Request,
  env: BenchEnv,
  ctx: ExecutionContext,
): Promise<Response> {
  const startedAt = performance.now();
  try {
    const body = ProdCheckinBodySchema.parse(await request.json());
    const platformEnv = createBenchPlatformEnv(env);
    const effectiveHeaders = new Headers(request.headers);
    if (body.sessionCookie && !effectiveHeaders.has("cookie")) {
      effectiveHeaders.set("cookie", body.sessionCookie);
    }

    const clientIp = getClientIp(effectiveHeaders, body.clientKey);
    const preloadStart = performance.now();
    const preloaded = await preloadAttendanceCheckinContext(
      platformEnv,
      effectiveHeaders,
      body.eventSlug,
      {
        clientIp,
        nonMemberName: body.nonMemberName,
      },
    );
    const preloadMs = Number((performance.now() - preloadStart).toFixed(2));
    const sessionKey = preloaded.actor?.id ? `user:${preloaded.actor.id}` : `ip:${clientIp}`;

    const checkinStart = performance.now();
    const result = await recordAttendanceChange(platformEnv, {
      eventSlug: body.eventSlug,
      code: body.code,
      type: body.type,
      userId: preloaded.actor?.id ?? null,
      nonMemberName: body.nonMemberName,
      sessionKey,
      now: new Date(preloaded.evaluatedAtMs),
      prefetchedContext: preloaded.prefetched,
      waitUntil: (promise) => ctx.waitUntil(promise),
    });
    const checkinMs = Number((performance.now() - checkinStart).toFixed(2));
    const serverMs = Number((performance.now() - startedAt).toFixed(2));

    return jsonResponse({
      ...result,
      authenticated: Boolean(preloaded.actor?.id),
      timingsMs: { preloadMs, checkinMs },
      serverMs,
      mode: BENCH_MODE,
    });
  } catch (error) {
    return errorResponse(error, startedAt);
  }
}

async function handleDetailProd(request: Request, url: URL, env: BenchEnv): Promise<Response> {
  const startedAt = performance.now();
  try {
    const slug = url.searchParams.get("slug")?.trim();
    if (!slug) {
      return jsonResponse({ ok: false, error: "slug query param is required" }, 400);
    }
    const platformEnv = createBenchPlatformEnv(env);
    const detail = await getAttendanceDetailForRequest(platformEnv, request.headers, slug);
    const serverMs = Number((performance.now() - startedAt).toFixed(2));
    if (!detail) {
      return jsonResponse({ ok: false, code: "event_not_found", serverMs, mode: BENCH_MODE });
    }
    return jsonResponse({
      ok: true,
      authenticated: detail.authenticated,
      isPresent: detail.isPresent,
      presentCount: detail.presentCount,
      canSeeOverview: detail.canSeeOverview,
      serverMs,
      mode: BENCH_MODE,
    });
  } catch (error) {
    return errorResponse(error, startedAt);
  }
}

async function handleVerify(url: URL, env: BenchEnv): Promise<Response> {
  const eventId = url.searchParams.get("eventId")?.trim();
  if (!eventId) {
    return jsonResponse({ ok: false, error: "eventId query param is required" }, 400);
  }

  const [fkResult, summaryResult, transitionResult] = await env.DB.batch([
    env.DB.prepare("PRAGMA foreign_key_check"),
    env.DB.prepare(
      `WITH ranked AS (
         SELECT
           ${AC.changeType},
           ROW_NUMBER() OVER (
             PARTITION BY CASE
               WHEN ${AC.userId} IS NOT NULL THEN 'u:' || ${AC.userId}
               ELSE 'g:' || COALESCE(${AC.nonMemberId}, '')
             END
             ORDER BY ${AC.timestamp} DESC, ${AC.id} DESC
           ) AS rn
         FROM ${ATTENDANCE_CHANGES_TABLE}
         WHERE ${AC.eventId} = ?
       )
       SELECT
         (SELECT COUNT(*) FROM ${ATTENDANCE_CHANGES_TABLE} WHERE ${AC.eventId} = ?) AS total_changes,
         COALESCE(SUM(CASE WHEN rn = 1 AND ${AC.changeType} = ? THEN 1 ELSE 0 END), 0) AS present_count
       FROM ranked`,
    ).bind(eventId, eventId, ATTENDANCE_ENTER),
    env.DB.prepare(
      `WITH ordered AS (
         SELECT
           ${AC.changeType} AS change_type,
           LAG(${AC.changeType}) OVER (
             PARTITION BY CASE
               WHEN ${AC.userId} IS NOT NULL THEN 'u:' || ${AC.userId}
               ELSE 'g:' || COALESCE(${AC.nonMemberId}, '')
             END
             ORDER BY ${AC.timestamp} ASC, ${AC.id} ASC
           ) AS prev_change_type
         FROM ${ATTENDANCE_CHANGES_TABLE}
         WHERE ${AC.eventId} = ?
       )
       SELECT
         COALESCE(SUM(CASE WHEN change_type = ? AND prev_change_type = ? THEN 1 ELSE 0 END), 0) AS dup_consecutive_enters,
         COALESCE(SUM(CASE
           WHEN (change_type = ? AND prev_change_type = ?)
             OR (change_type = ? AND (prev_change_type IS NULL OR prev_change_type = ?))
           THEN 1 ELSE 0
         END), 0) AS invalid_transitions
       FROM ordered`,
    ).bind(
      eventId,
      ATTENDANCE_ENTER,
      ATTENDANCE_ENTER,
      ATTENDANCE_ENTER,
      ATTENDANCE_ENTER,
      ATTENDANCE_LEAVE,
      ATTENDANCE_LEAVE,
    ),
  ]);

  const fkErrorCount = (fkResult?.results ?? []).length;
  const summaryRow = (summaryResult?.results?.[0] ?? {}) as {
    total_changes?: number;
    present_count?: number;
  };
  const transitionRow = (transitionResult?.results?.[0] ?? {}) as {
    dup_consecutive_enters?: number;
    invalid_transitions?: number;
  };

  const totalChanges = Number(summaryRow.total_changes ?? 0);
  const presentCount = Number(summaryRow.present_count ?? 0);
  const duplicateConsecutiveEnters = Number(transitionRow.dup_consecutive_enters ?? 0);
  const invalidTransitions = Number(transitionRow.invalid_transitions ?? 0);

  const failures: string[] = [];
  if (fkErrorCount > 0) failures.push(`foreign_key_check returned ${fkErrorCount} errors`);
  if (duplicateConsecutiveEnters > 0) {
    failures.push(`duplicate consecutive ENTERs: ${duplicateConsecutiveEnters}`);
  }
  if (invalidTransitions > 0) {
    failures.push(`invalid state transitions: ${invalidTransitions}`);
  }

  return jsonResponse({
    ok: failures.length === 0,
    mode: BENCH_MODE,
    invariants: {
      fkErrorCount,
      totalChanges,
      presentCount,
      duplicateConsecutiveEnters,
      invalidTransitions,
    },
    failures,
  });
}

export default {
  async fetch(request: Request, env: BenchEnv, ctx: ExecutionContext): Promise<Response> {
    const authError = await authorizeBenchRequest(request, env);
    if (authError) return authError;

    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/bench/health") {
      return jsonResponse({
        ok: true,
        mode: BENCH_MODE,
        association: env.ASSOCIATION_ID || "default",
        hasAttendancePreloadFastPath: true,
        hasEventRoomBinding: Boolean(env.EVENT_ROOM),
      });
    }
    if (request.method === "POST" && url.pathname === "/bench/seed") {
      return handleSeed(request, env);
    }
    if (request.method === "POST" && url.pathname === "/bench/checkin") {
      return handleCheckinDirect(request, env, ctx);
    }
    if (request.method === "POST" && url.pathname === "/bench/checkin-prod") {
      return handleCheckinProd(request, env, ctx);
    }
    if (request.method === "GET" && url.pathname === "/bench/detail-prod") {
      return handleDetailProd(request, url, env);
    }
    if (request.method === "GET" && url.pathname === "/bench/verify") {
      return handleVerify(url, env);
    }
    return jsonResponse({ ok: false, error: "Not found" }, 404);
  },
};
