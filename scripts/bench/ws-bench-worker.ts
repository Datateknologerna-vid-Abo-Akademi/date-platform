import { and, eq, getTableName, gt } from "drizzle-orm";
import {
  EventRegistrationRoom as BaseEventRegistrationRoom,
  type LiveAttendeeBroadcast,
  WS_REVERIFY_MAX_INTERVAL_MS,
} from "@/features/events/room.do";
import { eventAttendees, events } from "@/features/events/schema";
import { getPublishedEventBySlug } from "@/features/events/services/publication";
import { session as authSessions, user as authUsers } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { constantTimeEqualHashedStrings, sha256Hex } from "@/platform/security/encoding";

interface WsBenchEnv extends Omit<PlatformEnv, "EVENT_ROOM"> {
  EVENT_ROOM: DurableObjectNamespace<EventRegistrationRoom>;
  BENCH_TOKEN?: string;
}

const RAW_D1_STMT = Symbol("rawD1Stmt");

interface WrappedD1Stmt {
  [RAW_D1_STMT]: D1PreparedStatement;
}

export interface D1QueryMetrics {
  queries: number;
}

function wrapPreparedStatement(
  rawStmt: D1PreparedStatement,
  metrics: D1QueryMetrics,
): D1PreparedStatement {
  return new Proxy(rawStmt, {
    get(target, prop) {
      if (prop === RAW_D1_STMT) {
        return target;
      }
      if (prop === "bind") {
        return (...values: unknown[]) => wrapPreparedStatement(target.bind(...values), metrics);
      }
      if (prop === "first" || prop === "run" || prop === "all" || prop === "raw") {
        return (...args: unknown[]) => {
          metrics.queries += 1;
          const fn = target[prop] as (...callArgs: unknown[]) => unknown;
          return fn.apply(target, args);
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

export function wrapD1WithCounter(rawDb: D1Database, metrics: D1QueryMetrics): D1Database {
  return new Proxy(rawDb, {
    get(target, prop) {
      if (prop === "prepare") {
        return (query: string) => wrapPreparedStatement(target.prepare(query), metrics);
      }
      if (prop === "batch") {
        return <T = unknown>(statements: D1PreparedStatement[]) => {
          const unwrapped = statements.map((stmt) => {
            const wrapped = stmt as unknown as Partial<WrappedD1Stmt>;
            return wrapped[RAW_D1_STMT] ?? stmt;
          });
          metrics.queries += unwrapped.length;
          return target.batch<T>(unwrapped);
        };
      }
      if (prop === "exec") {
        return (query: string) => {
          metrics.queries += 1;
          return target.exec(query);
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

function createCountingEnv<T extends { DB: D1Database }>(env: T, metrics: D1QueryMetrics): T {
  const wrappedDb = env?.DB ? wrapD1WithCounter(env.DB, metrics) : env?.DB;
  return new Proxy(env, {
    get(target, prop) {
      if (prop === "DB") {
        return wrappedDb;
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

const MAX_VIEWERS = 500;
const MAX_BROADCAST_BURST = 100;
const MAX_OFFSET_MS = 24 * 60 * 60 * 1000;
const USER_INSERT_CHUNK = 8;
const SESSION_INSERT_CHUNK = 10;
const BATCH_STMT_CHUNK = 25;

const EVENTS_TABLE = getTableName(events);
const ATTENDEES_TABLE = getTableName(eventAttendees);
const USERS_TABLE = getTableName(authUsers);
const SESSIONS_TABLE = getTableName(authSessions);

const EV_ID_COL = events.id.name;
const ATT_EVENT_ID_COL = eventAttendees.eventId.name;
const USER_ID_COL = authUsers.id.name;
const SESSION_ID_COL = authSessions.id.name;

interface AgedEventAttachment {
  kind?: string;
  userId?: string | null;
  sessionId?: string | null;
  lastVerifiedAt?: number;
  nextVerifyAt?: number;
  [key: string]: unknown;
}

/**
 * Benchmark-only subclass of production `EventRegistrationRoom`.
 * Keeps production `room.do.ts` completely free of benchmark backdoors while
 * letting the remote WS benchmark simulate aged sockets (e.g. 90s since last
 * verification), count exact D1 queries executed by the DO, and trigger
 * server-side disconnect storms without sleeping 90s.
 */
export class EventRegistrationRoom extends BaseEventRegistrationRoom {
  private readonly agedBenchSockets = new WeakSet<WebSocket>();
  private readonly d1Metrics: D1QueryMetrics;

  constructor(ctx: DurableObjectState, env: PlatformEnv) {
    const metrics: D1QueryMetrics = { queries: 0 };
    super(ctx, createCountingEnv(env, metrics));
    this.d1Metrics = metrics;
  }

  resetBenchMetrics(): { d1Queries: number; previousD1Queries: number } {
    const previousD1Queries = this.d1Metrics.queries;
    this.d1Metrics.queries = 0;
    return { d1Queries: 0, previousD1Queries };
  }

  getBenchMetrics(): { d1Queries: number } {
    return { d1Queries: this.d1Metrics.queries };
  }

  override async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      if (request.method === "GET" && url.pathname === "/__bench/metrics") {
        return jsonResponse({ ok: true, ...this.getBenchMetrics() });
      }
      if (request.method === "POST" && url.pathname === "/__bench/reset-metrics") {
        return jsonResponse({ ok: true, ...this.resetBenchMetrics() });
      }
      return super.fetch(request);
    }

    const offsetRaw = url.searchParams.get("initialLastVerifiedOffsetMs");
    const offsetMs = offsetRaw ? Number.parseInt(offsetRaw, 10) : 0;
    const validOffsetMs =
      Number.isFinite(offsetMs) && offsetMs > 0 ? Math.min(MAX_OFFSET_MS, offsetMs) : 0;
    const forceDue = url.searchParams.get("forceDue") === "1";

    const beforeSockets = validOffsetMs > 0 ? new Set(this.ctx.getWebSockets()) : null;
    const response = await super.fetch(request);

    if (response.status === 101 && validOffsetMs > 0) {
      const targetSessionId = request.headers.get("x-ws-session-id")?.trim() || null;
      const targetUserId = request.headers.get("x-ws-actor-id")?.trim() || null;
      const nowMs = Date.now();

      let targetSocket: WebSocket | null = null;
      for (const socket of this.ctx.getWebSockets()) {
        if (this.agedBenchSockets.has(socket)) continue;
        const att =
          typeof socket.deserializeAttachment === "function"
            ? (socket.deserializeAttachment() as AgedEventAttachment | null)
            : null;
        if (att?.kind !== "event") continue;
        if (targetSessionId && att.sessionId === targetSessionId) {
          targetSocket = socket;
          break;
        }
        if (!targetSessionId && targetUserId && att.userId === targetUserId) {
          targetSocket = socket;
          break;
        }
        if (!targetSessionId && !targetUserId && beforeSockets && !beforeSockets.has(socket)) {
          targetSocket = socket;
          break;
        }
      }

      if (targetSocket && typeof targetSocket.deserializeAttachment === "function") {
        const existing = targetSocket.deserializeAttachment() as AgedEventAttachment | null;
        if (existing?.kind === "event") {
          const baseLastVerified =
            typeof existing.lastVerifiedAt === "number" ? existing.lastVerifiedAt : nowMs;
          const agedLastVerified = baseLastVerified - validOffsetMs;
          const agedNextVerify = forceDue
            ? nowMs - 1
            : typeof existing.nextVerifyAt === "number"
              ? existing.nextVerifyAt - validOffsetMs
              : agedLastVerified + WS_REVERIFY_MAX_INTERVAL_MS;
          targetSocket.serializeAttachment({
            ...existing,
            lastVerifiedAt: agedLastVerified,
            nextVerifyAt: agedNextVerify,
          });
          this.agedBenchSockets.add(targetSocket);
        }
      }
    }

    return response;
  }

  async closeAllBenchSockets(code = 1012, reason = "Bench reconnect storm"): Promise<number> {
    const sockets = this.ctx.getWebSockets();
    let closed = 0;
    for (const socket of sockets) {
      try {
        socket.close(code, reason);
        closed++;
      } catch {
        // Ignore already-closed sockets.
      }
    }
    return closed;
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

async function authorizeBenchRequest(
  request: Request,
  env: WsBenchEnv,
  allowQueryToken = false,
): Promise<Response | null> {
  const expectedToken = env.BENCH_TOKEN?.trim();
  if (!expectedToken) {
    return jsonResponse({ ok: false, error: "BENCH_TOKEN is not configured" }, 503);
  }
  let candidateToken = "";
  const authHeader = request.headers.get("authorization") ?? "";
  if (authHeader.startsWith("Bearer ")) {
    candidateToken = authHeader.slice("Bearer ".length).trim();
  } else if (allowQueryToken) {
    candidateToken = new URL(request.url).searchParams.get("token")?.trim() ?? "";
  }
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
  viewerCount?: number;
  membersOnly?: boolean;
  passcode?: string | null;
  reset?: boolean;
}

async function handleSeed(request: Request, env: WsBenchEnv): Promise<Response> {
  const body = (await request.json().catch(() => ({}))) as SeedBody;
  const runId = (body.runId?.trim() || crypto.randomUUID().slice(0, 8)).replace(
    /[^a-zA-Z0-9_-]/g,
    "",
  );
  const viewerCount =
    typeof body.viewerCount === "number" && Number.isFinite(body.viewerCount)
      ? Math.min(MAX_VIEWERS, Math.max(0, Math.floor(body.viewerCount)))
      : 200;
  const membersOnly = body.membersOnly ?? true;
  const passcode =
    typeof body.passcode === "string" && body.passcode.length > 0 ? body.passcode : null;

  if (body.reset) {
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM ${SESSIONS_TABLE} WHERE ${SESSION_ID_COL} LIKE 'bench_ws_%'`),
      env.DB.prepare(`DELETE FROM ${USERS_TABLE} WHERE ${USER_ID_COL} LIKE 'bench_ws_%'`),
      env.DB.prepare(`DELETE FROM ${ATTENDEES_TABLE} WHERE ${ATT_EVENT_ID_COL} LIKE 'bench_ws_%'`),
      env.DB.prepare(`DELETE FROM ${EVENTS_TABLE} WHERE ${EV_ID_COL} LIKE 'bench_ws_%'`),
    ]);
  }

  const db = createDb(env.DB);
  const now = new Date();
  const sessionExpiresAt = new Date(now.getTime() + 6 * 3_600_000);
  const eventId = `bench_ws_${runId}_event`;
  const eventSlug = `bench-ws-${runId}-event`;

  await db.insert(events).values({
    id: eventId,
    slug: eventSlug,
    titleSv: `Bench WS Event ${runId}`,
    contentSv: "Synthetic WebSocket benchmark event",
    eventDateStart: new Date(now.getTime() + 7 * 86_400_000),
    eventDateEnd: new Date(now.getTime() + 7 * 86_400_000 + 3 * 3_600_000),
    signUpEnabled: true,
    requireRegistrationTerms: false,
    signUpMembersOnly: membersOnly,
    signUpOpenMembers: new Date(now.getTime() - 60_000),
    signUpOpenOthers: new Date(now.getTime() - 60_000),
    signUpDeadline: new Date(now.getTime() + 6 * 86_400_000),
    signUpCancelling: true,
    signUpCancellingDeadline: new Date(now.getTime() + 6 * 86_400_000),
    signUpMaxParticipants: 1000,
    attendeeNrCounter: 0,
    avecAllowed: false,
    passcode,
    captchaRequired: false,
    titleShine: false,
    backgroundImageLayout: "full",
    publishedAt: new Date(now.getTime() - 60_000),
    createdAt: now,
    updatedAt: now,
  });

  const viewers: Array<{ userId: string; sessionId: string }> = [];
  const userRows: Array<typeof authUsers.$inferInsert> = [];
  const sessionRows: Array<typeof authSessions.$inferInsert> = [];

  for (let i = 0; i < viewerCount; i++) {
    const userId = `bench_ws_${runId}_u${i}`;
    const sessionId = `bench_ws_${runId}_s${i}`;
    viewers.push({ userId, sessionId });
    userRows.push({
      id: userId,
      name: `Bench Viewer ${i}`,
      email: `bench-ws-${runId}-${i}@example.invalid`,
      emailVerified: true,
      username: `bench_ws_${runId}_${i}`,
      isActive: true,
      isSuperuser: false,
      createdAt: now,
      updatedAt: now,
    });
    sessionRows.push({
      id: sessionId,
      userId,
      token: `bench_ws_tok_${runId}_${i}`,
      expiresAt: sessionExpiresAt,
      createdAt: now,
      updatedAt: now,
    });
  }

  const userStmts = [];
  for (let i = 0; i < userRows.length; i += USER_INSERT_CHUNK) {
    userStmts.push(db.insert(authUsers).values(userRows.slice(i, i + USER_INSERT_CHUNK)));
  }
  for (let i = 0; i < userStmts.length; i += BATCH_STMT_CHUNK) {
    const chunk = userStmts.slice(i, i + BATCH_STMT_CHUNK);
    if (chunk[0]) {
      await db.batch([chunk[0], ...chunk.slice(1)]);
    }
  }

  const sessionStmts = [];
  for (let i = 0; i < sessionRows.length; i += SESSION_INSERT_CHUNK) {
    sessionStmts.push(
      db.insert(authSessions).values(sessionRows.slice(i, i + SESSION_INSERT_CHUNK)),
    );
  }
  for (let i = 0; i < sessionStmts.length; i += BATCH_STMT_CHUNK) {
    const chunk = sessionStmts.slice(i, i + BATCH_STMT_CHUNK);
    if (chunk[0]) {
      await db.batch([chunk[0], ...chunk.slice(1)]);
    }
  }

  const passcodeHash = passcode ? await sha256Hex(passcode) : null;

  return jsonResponse({
    ok: true,
    mode: "ws-bench",
    runId,
    event: {
      id: eventId,
      slug: eventSlug,
      signUpMembersOnly: membersOnly,
      passcodeHash,
    },
    viewerCount: viewers.length,
    viewers,
  });
}

async function handleWsUpgrade(request: Request, env: WsBenchEnv, slug: string): Promise<Response> {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
    return jsonResponse({ ok: false, error: "Expected WebSocket upgrade" }, 426);
  }
  const db = createDb(env.DB);
  const eventRow = await db
    .select({
      id: events.id,
      slug: events.slug,
      parentEventId: events.parentEventId,
      signUpMembersOnly: events.signUpMembersOnly,
      passcode: events.passcode,
    })
    .from(events)
    .where(eq(events.slug, slug))
    .limit(1);
  const ev = eventRow[0];
  if (!ev) {
    return jsonResponse({ ok: false, error: "Event not found" }, 404);
  }

  const url = new URL(request.url);
  const storageEventId = ev.parentEventId ?? ev.id;
  const userId = url.searchParams.get("userId")?.trim() || null;
  const sessionId = url.searchParams.get("sessionId")?.trim() || null;
  const passcodeHash =
    url.searchParams.get("passcodeHash")?.trim() ||
    (ev.passcode && ev.passcode.length > 0 ? await sha256Hex(ev.passcode) : null);

  const forwardUrl = new URL(request.url);
  forwardUrl.searchParams.set("eventSlug", ev.slug);
  forwardUrl.searchParams.delete("token");

  const wsHeaders = new Headers(request.headers);
  wsHeaders.set("x-ws-event-id", ev.id);
  wsHeaders.set("x-ws-storage-event-id", storageEventId);
  if (ev.id !== storageEventId) wsHeaders.set("x-ws-is-child", "1");
  if (ev.signUpMembersOnly) wsHeaders.set("x-ws-requires-auth", "1");
  if (userId) wsHeaders.set("x-ws-actor-id", userId);
  if (sessionId) wsHeaders.set("x-ws-session-id", sessionId);
  if (passcodeHash) wsHeaders.set("x-ws-passcode-hash", passcodeHash);

  const stub = env.EVENT_ROOM.getByName(storageEventId);
  return stub.fetch(new Request(forwardUrl.toString(), { method: "GET", headers: wsHeaders }));
}

interface BroadcastBody {
  storageEventId?: string;
  eventSlug?: string;
  count?: number;
  startAttendeeNr?: number;
}

async function readRoomMetrics(
  stub: DurableObjectStub<EventRegistrationRoom>,
): Promise<{ d1Queries: number } | null> {
  const res = await stub.fetch("https://bench.internal/__bench/metrics");
  if (!res.ok) return null;
  const data = (await res.json().catch(() => null)) as { d1Queries?: unknown } | null;
  return typeof data?.d1Queries === "number" ? { d1Queries: data.d1Queries } : null;
}

async function resetRoomMetrics(
  stub: DurableObjectStub<EventRegistrationRoom>,
): Promise<{ d1Queries: number; previousD1Queries: number } | null> {
  const res = await stub.fetch("https://bench.internal/__bench/reset-metrics", {
    method: "POST",
  });
  if (!res.ok) return null;
  const data = (await res.json().catch(() => null)) as {
    d1Queries?: unknown;
    previousD1Queries?: unknown;
  } | null;
  if (typeof data?.d1Queries !== "number") return null;
  return {
    d1Queries: data.d1Queries,
    previousD1Queries: typeof data.previousD1Queries === "number" ? data.previousD1Queries : 0,
  };
}

async function handleBroadcast(request: Request, env: WsBenchEnv): Promise<Response> {
  const body = (await request.json().catch(() => ({}))) as BroadcastBody;
  const storageEventId = body.storageEventId?.trim();
  const eventSlug = body.eventSlug?.trim();
  if (!storageEventId || !eventSlug) {
    return jsonResponse({ ok: false, error: "storageEventId and eventSlug are required" }, 400);
  }
  const count =
    typeof body.count === "number" && Number.isFinite(body.count)
      ? Math.min(MAX_BROADCAST_BURST, Math.max(1, Math.floor(body.count)))
      : 1;
  const startAttendeeNr =
    typeof body.startAttendeeNr === "number" && Number.isFinite(body.startAttendeeNr)
      ? Math.max(10, Math.floor(body.startAttendeeNr))
      : 10;

  const stub = env.EVENT_ROOM.getByName(storageEventId);
  const metricsBefore = await readRoomMetrics(stub);
  const burstStartedAt = performance.now();

  const results = await Promise.all(
    Array.from({ length: count }, async (_, index) => {
      const attendeeNr = startAttendeeNr + index * 10;
      const payload: LiveAttendeeBroadcast = {
        type: "attendee.registered",
        eventSlug,
        displayName: `Bench Attendee ${attendeeNr}`,
        attendeeNr,
        totalCount: Math.floor(attendeeNr / 10),
        timestamp: new Date().toISOString(),
      };
      const callStartedAt = performance.now();
      const delivered = await stub.broadcastRegistration(payload);
      const serverMs = Number((performance.now() - callStartedAt).toFixed(2));
      return { attendeeNr, delivered, serverMs };
    }),
  );

  const totalServerMs = Number((performance.now() - burstStartedAt).toFixed(2));
  const metricsAfter = await readRoomMetrics(stub);
  const d1Queries =
    metricsBefore !== null && metricsAfter !== null
      ? Math.max(0, metricsAfter.d1Queries - metricsBefore.d1Queries)
      : null;
  const totalDelivered = results.reduce((sum, entry) => sum + entry.delivered, 0);

  return jsonResponse({
    ok: true,
    mode: "ws-bench",
    count,
    totalServerMs,
    totalDelivered,
    d1Queries,
    deliveredCounts: results.map((entry) => entry.delivered),
    callServerMs: results.map((entry) => entry.serverMs),
    attendeeNrs: results.map((entry) => entry.attendeeNr),
  });
}

async function handleResetMetrics(request: Request, url: URL, env: WsBenchEnv): Promise<Response> {
  const body = (await request.json().catch(() => ({}))) as { storageEventId?: string };
  const storageEventId =
    body.storageEventId?.trim() || url.searchParams.get("storageEventId")?.trim();
  if (!storageEventId) {
    return jsonResponse({ ok: false, error: "storageEventId is required" }, 400);
  }
  const stub = env.EVENT_ROOM.getByName(storageEventId);
  const result = await resetRoomMetrics(stub);
  return jsonResponse({
    ok: true,
    d1Queries: result?.d1Queries ?? 0,
    previousD1Queries: result?.previousD1Queries ?? 0,
  });
}

async function handleMetrics(url: URL, env: WsBenchEnv): Promise<Response> {
  const storageEventId = url.searchParams.get("storageEventId")?.trim();
  if (!storageEventId) {
    return jsonResponse({ ok: false, error: "storageEventId is required" }, 400);
  }
  const stub = env.EVENT_ROOM.getByName(storageEventId);
  const result = await readRoomMetrics(stub);
  return jsonResponse({
    ok: true,
    d1Queries: result?.d1Queries ?? null,
  });
}

async function handleResync(url: URL, env: WsBenchEnv): Promise<Response> {
  const slug = url.searchParams.get("slug")?.trim();
  if (!slug) {
    return jsonResponse({ ok: false, error: "slug is required" }, 400);
  }
  const userId = url.searchParams.get("userId")?.trim() || null;
  const sessionId = url.searchParams.get("sessionId")?.trim() || null;
  const passcodeHash = url.searchParams.get("passcodeHash")?.trim() || null;
  const authenticatedFlag = url.searchParams.get("authenticated") === "1";

  const metrics: D1QueryMetrics = { queries: 0 };
  const countingEnv = createCountingEnv(env, metrics) as unknown as PlatformEnv;
  const startedAt = performance.now();

  let isAuthenticated = authenticatedFlag || Boolean(userId && !sessionId);
  if (userId && sessionId) {
    const db = createDb(countingEnv.DB);
    const rows = await db
      .select({ id: authSessions.id })
      .from(authSessions)
      .where(
        and(
          eq(authSessions.id, sessionId),
          eq(authSessions.userId, userId),
          gt(authSessions.expiresAt, new Date()),
        ),
      )
      .limit(1);
    isAuthenticated = Boolean(rows[0]?.id);
  }

  const detail = await getPublishedEventBySlug(countingEnv, slug, {
    sessionPasscodeHash: passcodeHash,
    isMember: isAuthenticated,
    isLoggedIn: isAuthenticated,
    isAuthenticated,
  });
  const serverMs = Number((performance.now() - startedAt).toFixed(2));

  if (!detail) {
    return jsonResponse(
      { ok: false, error: "Event not found", d1Queries: metrics.queries, serverMs },
      404,
    );
  }
  if (detail.status !== "ok") {
    return jsonResponse(
      { ok: false, status: detail.status, d1Queries: metrics.queries, serverMs },
      403,
    );
  }

  return jsonResponse({
    ok: true,
    slug: detail.event.slug,
    attendeeCount: detail.attendeeCount,
    attendeesLength: detail.attendees.length,
    showAttendeeList: detail.registrationState.showAttendeeList,
    d1Queries: metrics.queries,
    serverMs,
  });
}

interface DisconnectBody {
  storageEventId?: string;
  code?: number;
  reason?: string;
}

async function handleDisconnectAll(request: Request, env: WsBenchEnv): Promise<Response> {
  const body = (await request.json().catch(() => ({}))) as DisconnectBody;
  const storageEventId = body.storageEventId?.trim();
  if (!storageEventId) {
    return jsonResponse({ ok: false, error: "storageEventId is required" }, 400);
  }
  const code = typeof body.code === "number" ? body.code : 1012;
  const reason = typeof body.reason === "string" ? body.reason : "Bench reconnect storm";
  const stub = env.EVENT_ROOM.getByName(storageEventId);
  const closed = await stub.closeAllBenchSockets(code, reason);
  return jsonResponse({ ok: true, closed });
}

async function handleSnapshot(url: URL, env: WsBenchEnv): Promise<Response> {
  const storageEventId = url.searchParams.get("storageEventId")?.trim();
  if (!storageEventId) {
    return jsonResponse({ ok: false, error: "storageEventId is required" }, 400);
  }
  const stub = env.EVENT_ROOM.getByName(storageEventId);
  const snapshot = await stub.getRoomSnapshot(storageEventId);
  return jsonResponse({ ok: true, ...snapshot });
}

const WS_EVENT_RE = /^\/ws\/events\/([^/]+)\/?$/;

export default {
  async fetch(request: Request, env: WsBenchEnv): Promise<Response> {
    const url = new URL(request.url);
    const wsMatch = WS_EVENT_RE.exec(url.pathname);
    if (request.method === "GET" && wsMatch?.[1]) {
      const authError = await authorizeBenchRequest(request, env, true);
      if (authError) {
        return authError;
      }
      let slug: string;
      try {
        slug = decodeURIComponent(wsMatch[1]);
      } catch {
        return jsonResponse({ ok: false, error: "Invalid event slug" }, 400);
      }
      return handleWsUpgrade(request, env, slug);
    }

    const authError = await authorizeBenchRequest(request, env, false);
    if (authError) {
      return authError;
    }

    if (request.method === "GET" && url.pathname === "/bench/health") {
      return jsonResponse({
        ok: true,
        mode: "ws-bench",
        association: env.ASSOCIATION_ID || "default",
      });
    }
    if (request.method === "POST" && url.pathname === "/bench/seed") {
      return handleSeed(request, env);
    }
    if (request.method === "POST" && url.pathname === "/bench/broadcast") {
      return handleBroadcast(request, env);
    }
    if (request.method === "POST" && url.pathname === "/bench/reset-metrics") {
      return handleResetMetrics(request, url, env);
    }
    if (request.method === "GET" && url.pathname === "/bench/metrics") {
      return handleMetrics(url, env);
    }
    if (request.method === "GET" && url.pathname === "/bench/resync") {
      return handleResync(url, env);
    }
    if (request.method === "POST" && url.pathname === "/bench/disconnect-all") {
      return handleDisconnectAll(request, env);
    }
    if (request.method === "GET" && url.pathname === "/bench/snapshot") {
      return handleSnapshot(url, env);
    }

    return jsonResponse({ ok: false, error: "Not Found" }, 404);
  },
};
