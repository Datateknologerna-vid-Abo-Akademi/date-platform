import { DurableObject } from "cloudflare:workers";
import { and, count, eq, gt } from "drizzle-orm";
import { attendanceEvents } from "@/features/attendance/schema";
import {
  type AttendanceSnapshotEntry,
  getLatestAttendanceSnapshot,
} from "@/features/attendance/service";
import {
  generateAttendanceTotp,
  timeUntilNextAttendanceCode,
} from "@/features/attendance/validation";
import { session as authSessions, user as authUsers } from "@/platform/auth/schema";
import { loadActorByUserId } from "@/platform/auth/session";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { canAccessAdmin, hasPermission } from "@/platform/permissions";
import { constantTimeEqualHashedStrings, sha256Hex } from "@/platform/security/encoding";
import { eventAttendees, events } from "./schema";
import { isEventPublished } from "./validation";

const MAX_WS_LIFETIME_MS = 12 * 60 * 60 * 1000;
export const WS_REVERIFY_MAX_WINDOW_MS = 60 * 1000;
export const WS_REVERIFY_MIN_INTERVAL_MS = 35 * 1000;
export const WS_REVERIFY_MAX_INTERVAL_MS = 55 * 1000;
export const WS_VERIFY_CACHE_TTL_MS = 5 * 1000;
const WS_VERIFY_CACHE_MAX_ENTRIES = 512;
const MIN_CODE_REQUEST_INTERVAL_MS = 1000;
const WS_VERIFY_CONCURRENCY = 10;

export function computeReverifyIntervalMs(randomValue = Math.random()): number {
  const clamped = Number.isFinite(randomValue) ? Math.min(1, Math.max(0, randomValue)) : 0.5;
  return Math.round(
    WS_REVERIFY_MIN_INTERVAL_MS +
      clamped * (WS_REVERIFY_MAX_INTERVAL_MS - WS_REVERIFY_MIN_INTERVAL_MS),
  );
}

interface AttendanceWsAttachment {
  kind: "attendance";
  userId: string;
  sessionId: string | null;
  connectedAt: number;
  lastVerifiedAt: number;
  lastCodeSentAt: number;
}

interface EventWsAttachment {
  kind: "event";
  eventId: string | null;
  requiresAuth: boolean;
  userId: string | null;
  sessionId: string | null;
  passcodeHash: string | null;
  connectedAt: number;
  lastVerifiedAt: number;
  nextVerifyAt?: number;
}

export interface LiveAttendeeBroadcast {
  type: "attendee.registered";
  eventSlug: string;
  displayName: string;
  anonymous?: boolean;
  attendeeNr: number;
  publicPreferences?: Record<string, string | boolean>;
  totalCount: number;
  timestamp: string;
}

export interface RoomInvalidateBroadcast {
  type: "room.invalidate";
  eventSlug?: string;
  timestamp: string;
}

interface CacheEntry<T> {
  value: T;
  cachedAt: number;
  expiresAt: number;
}

interface EventVerifyState {
  publishedAt: Date | null;
  passcodeHash: string | null;
  signUpMembersOnly: boolean;
}

interface MemberAccessResult {
  sessionValid: boolean;
  userActive: boolean;
}

function getValidCacheEntry<T>(
  cache: Map<string, CacheEntry<T>>,
  key: string,
  nowMs: number,
): T | undefined {
  const entry = cache.get(key);
  if (!entry) return undefined;
  if (nowMs >= entry.expiresAt || nowMs < entry.cachedAt) {
    cache.delete(key);
    return undefined;
  }
  return entry.value;
}

function setBoundedCacheEntry<T>(
  cache: Map<string, CacheEntry<T>>,
  key: string,
  value: T,
  nowMs: number,
  ttlMs: number,
  maxEntries: number,
): void {
  if (ttlMs <= 0) {
    cache.delete(key);
    return;
  }
  cache.delete(key);
  cache.set(key, { value, cachedAt: nowMs, expiresAt: nowMs + ttlMs });
  if (cache.size <= maxEntries) {
    return;
  }
  for (const [entryKey, entry] of cache) {
    if (nowMs >= entry.expiresAt || nowMs < entry.cachedAt) {
      cache.delete(entryKey);
    }
  }
  while (cache.size > maxEntries) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey === undefined) break;
    cache.delete(oldestKey);
  }
}

/**
 * Per-event Hibernatable WebSocket fan-out hub for real-time attendee updates
 * and live attendance TOTP / check-in broadcasts.
 *
 * Registration concurrency, capacity guards, and attendee numbering live
 * atomically in D1 (single source of truth), so this Durable Object stores no
 * duplicated registration state.
 */
export class EventRegistrationRoom extends DurableObject<PlatformEnv> {
  private eventVerifyEpoch = 0;
  private readonly eventStateCache = new Map<string, CacheEntry<EventVerifyState>>();
  private readonly eventStateInFlight = new Map<string, Promise<EventVerifyState | null>>();
  private readonly sessionValidCache = new Map<string, CacheEntry<true>>();
  private readonly sessionValidInFlight = new Map<string, Promise<boolean>>();
  private readonly userActiveCache = new Map<string, CacheEntry<true>>();
  private readonly memberAccessInFlight = new Map<string, Promise<MemberAccessResult>>();

  private async isSessionStillValid(
    sessionId: string | null | undefined,
    userId: string,
    nowMs: number,
  ): Promise<boolean> {
    if (!sessionId) return true;
    const cacheKey = `${userId}:${sessionId}`;
    if (getValidCacheEntry(this.sessionValidCache, cacheKey, nowMs) === true) {
      return true;
    }
    const existing = this.sessionValidInFlight.get(cacheKey);
    if (existing) {
      return existing;
    }
    const pending = (async () => {
      try {
        const db = createDb(this.env.DB);
        const rows = await db
          .select({ id: authSessions.id, expiresAt: authSessions.expiresAt })
          .from(authSessions)
          .where(
            and(
              eq(authSessions.id, sessionId),
              eq(authSessions.userId, userId),
              gt(authSessions.expiresAt, new Date(nowMs)),
            ),
          )
          .limit(1);
        const row = rows[0];
        if (!row) {
          this.sessionValidCache.delete(cacheKey);
          return false;
        }
        const expiresAtMs =
          row.expiresAt instanceof Date ? row.expiresAt.getTime() : Number(row.expiresAt);
        const ttlMs = Number.isFinite(expiresAtMs)
          ? Math.min(WS_VERIFY_CACHE_TTL_MS, Math.max(0, expiresAtMs - nowMs))
          : WS_VERIFY_CACHE_TTL_MS;
        setBoundedCacheEntry(
          this.sessionValidCache,
          cacheKey,
          true,
          nowMs,
          ttlMs,
          WS_VERIFY_CACHE_MAX_ENTRIES,
        );
        return true;
      } catch {
        this.sessionValidCache.delete(cacheKey);
        return false;
      } finally {
        this.sessionValidInFlight.delete(cacheKey);
      }
    })();
    this.sessionValidInFlight.set(cacheKey, pending);
    return pending;
  }

  private async getEventVerifyState(
    eventId: string,
    nowMs: number,
  ): Promise<EventVerifyState | null> {
    const cached = getValidCacheEntry(this.eventStateCache, eventId, nowMs);
    if (cached !== undefined) {
      return cached;
    }
    const existing = this.eventStateInFlight.get(eventId);
    if (existing) {
      return existing;
    }
    const requestEpoch = this.eventVerifyEpoch;
    let pending: Promise<EventVerifyState | null> | undefined;
    pending = (async () => {
      try {
        const db = createDb(this.env.DB);
        const rows = await db
          .select({
            publishedAt: events.publishedAt,
            passcode: events.passcode,
            signUpMembersOnly: events.signUpMembersOnly,
          })
          .from(events)
          .where(eq(events.id, eventId))
          .limit(1);
        const row = rows[0];
        if (!row || !isEventPublished(row, new Date(nowMs))) {
          if (this.eventVerifyEpoch === requestEpoch) {
            this.eventStateCache.delete(eventId);
          }
          return null;
        }
        const passcodeHash =
          row.passcode && row.passcode.length > 0 ? await sha256Hex(row.passcode) : null;
        const state: EventVerifyState = {
          publishedAt: row.publishedAt,
          passcodeHash,
          signUpMembersOnly: row.signUpMembersOnly,
        };
        if (this.eventVerifyEpoch === requestEpoch) {
          setBoundedCacheEntry(
            this.eventStateCache,
            eventId,
            state,
            nowMs,
            WS_VERIFY_CACHE_TTL_MS,
            WS_VERIFY_CACHE_MAX_ENTRIES,
          );
        }
        return state;
      } catch {
        if (this.eventVerifyEpoch === requestEpoch) {
          this.eventStateCache.delete(eventId);
        }
        return null;
      } finally {
        if (pending && this.eventStateInFlight.get(eventId) === pending) {
          this.eventStateInFlight.delete(eventId);
        }
      }
    })();
    this.eventStateInFlight.set(eventId, pending);
    return pending;
  }

  private async checkMemberSocketAccess(
    userId: string,
    sessionId: string | null | undefined,
    nowMs: number,
  ): Promise<MemberAccessResult> {
    const normalizedSessionId = sessionId || null;
    const sessionKey = normalizedSessionId ? `${userId}:${normalizedSessionId}` : null;
    const userActiveCached = getValidCacheEntry(this.userActiveCache, userId, nowMs) === true;
    const sessionValidCached =
      !sessionKey || getValidCacheEntry(this.sessionValidCache, sessionKey, nowMs) === true;
    if (userActiveCached && sessionValidCached) {
      return { sessionValid: true, userActive: true };
    }

    const inFlightKey = `${userId}:${normalizedSessionId ?? ""}`;
    const existing = this.memberAccessInFlight.get(inFlightKey);
    if (existing) {
      return existing;
    }

    const pending = (async (): Promise<MemberAccessResult> => {
      try {
        const db = createDb(this.env.DB);
        if (normalizedSessionId && sessionKey) {
          const rows = await db
            .select({
              userIsActive: authUsers.isActive,
              sessionId: authSessions.id,
              sessionExpiresAt: authSessions.expiresAt,
            })
            .from(authUsers)
            .leftJoin(
              authSessions,
              and(
                eq(authSessions.id, normalizedSessionId),
                eq(authSessions.userId, authUsers.id),
                gt(authSessions.expiresAt, new Date(nowMs)),
              ),
            )
            .where(eq(authUsers.id, userId))
            .limit(1);
          const row = rows[0];
          const sessionValid = Boolean(row?.sessionId);
          const userActive = Boolean(row?.userIsActive);
          if (!userActive) {
            this.userActiveCache.delete(userId);
            this.sessionValidCache.delete(sessionKey);
            return { sessionValid, userActive: false };
          }
          if (!sessionValid) {
            this.sessionValidCache.delete(sessionKey);
            return { sessionValid: false, userActive: true };
          }
          const expiresAtMs =
            row?.sessionExpiresAt instanceof Date
              ? row.sessionExpiresAt.getTime()
              : Number(row?.sessionExpiresAt);
          const sessionTtlMs = Number.isFinite(expiresAtMs)
            ? Math.min(WS_VERIFY_CACHE_TTL_MS, Math.max(0, expiresAtMs - nowMs))
            : WS_VERIFY_CACHE_TTL_MS;
          setBoundedCacheEntry(
            this.sessionValidCache,
            sessionKey,
            true,
            nowMs,
            sessionTtlMs,
            WS_VERIFY_CACHE_MAX_ENTRIES,
          );
          setBoundedCacheEntry(
            this.userActiveCache,
            userId,
            true,
            nowMs,
            WS_VERIFY_CACHE_TTL_MS,
            WS_VERIFY_CACHE_MAX_ENTRIES,
          );
          return { sessionValid: true, userActive: true };
        }

        const rows = await db
          .select({ isActive: authUsers.isActive })
          .from(authUsers)
          .where(eq(authUsers.id, userId))
          .limit(1);
        const userActive = Boolean(rows[0]?.isActive);
        if (!userActive) {
          this.userActiveCache.delete(userId);
          return { sessionValid: true, userActive: false };
        }
        setBoundedCacheEntry(
          this.userActiveCache,
          userId,
          true,
          nowMs,
          WS_VERIFY_CACHE_TTL_MS,
          WS_VERIFY_CACHE_MAX_ENTRIES,
        );
        return { sessionValid: true, userActive: true };
      } catch {
        this.userActiveCache.delete(userId);
        if (sessionKey) {
          this.sessionValidCache.delete(sessionKey);
        }
        return { sessionValid: !normalizedSessionId, userActive: false };
      } finally {
        this.memberAccessInFlight.delete(inFlightKey);
      }
    })();

    this.memberAccessInFlight.set(inFlightKey, pending);
    return pending;
  }

  private async verifyAttendanceSocket(
    ws: WebSocket,
    nowMs: number,
  ): Promise<AttendanceWsAttachment | null> {
    if (typeof ws.deserializeAttachment !== "function") {
      ws.close(4401, "Session expired");
      return null;
    }
    const attachment = ws.deserializeAttachment() as Partial<AttendanceWsAttachment> | null;
    if (!attachment?.userId || !attachment.connectedAt) {
      ws.close(4401, "Session expired");
      return null;
    }
    if (nowMs - attachment.connectedAt > MAX_WS_LIFETIME_MS) {
      ws.close(4401, "Session expired");
      return null;
    }
    let lastVerifiedAt = attachment.lastVerifiedAt ?? 0;
    if (nowMs - lastVerifiedAt >= WS_REVERIFY_MAX_INTERVAL_MS) {
      const sessionOk = await this.isSessionStillValid(
        attachment.sessionId,
        attachment.userId,
        nowMs,
      ).catch(() => false);
      if (!sessionOk) {
        ws.close(4401, "Session revoked");
        return null;
      }
      const current = await loadActorByUserId(this.env, attachment.userId, {
        sessionId: attachment.sessionId ?? null,
      }).catch(() => null);
      if (
        !current?.actor ||
        !canAccessAdmin(current.actor) ||
        !hasPermission(current.actor, "attendance.event.view")
      ) {
        ws.close(4403, "Forbidden");
        return null;
      }
      lastVerifiedAt = nowMs;
      ws.serializeAttachment({
        kind: "attendance",
        userId: attachment.userId,
        sessionId: attachment.sessionId ?? null,
        connectedAt: attachment.connectedAt,
        lastVerifiedAt,
        lastCodeSentAt: attachment.lastCodeSentAt ?? 0,
      } satisfies AttendanceWsAttachment);
    }
    return {
      kind: "attendance",
      userId: attachment.userId,
      sessionId: attachment.sessionId ?? null,
      connectedAt: attachment.connectedAt,
      lastVerifiedAt,
      lastCodeSentAt: attachment.lastCodeSentAt ?? 0,
    };
  }

  private async verifyEventSocket(
    ws: WebSocket,
    nowMs: number,
    options?: { forceReverify?: boolean },
  ): Promise<boolean> {
    if (typeof ws.deserializeAttachment !== "function") {
      return true;
    }
    const attachment = ws.deserializeAttachment() as Partial<EventWsAttachment> | null;
    if (attachment?.kind !== "event") {
      return true;
    }
    if (!attachment.connectedAt || nowMs - attachment.connectedAt > MAX_WS_LIFETIME_MS) {
      ws.close(4401, "Session expired");
      return false;
    }
    const lastVerifiedAt = attachment.lastVerifiedAt ?? 0;
    const nextVerifyAt =
      typeof attachment.nextVerifyAt === "number" && Number.isFinite(attachment.nextVerifyAt)
        ? attachment.nextVerifyAt
        : lastVerifiedAt + WS_REVERIFY_MAX_INTERVAL_MS;
    if (!options?.forceReverify && nowMs < nextVerifyAt) {
      return true;
    }
    if (attachment.eventId) {
      const ev = await this.getEventVerifyState(attachment.eventId, nowMs);
      if (!ev || !isEventPublished(ev, new Date(nowMs))) {
        ws.close(4404, "Event unavailable");
        return false;
      }
      if (ev.passcodeHash) {
        if (!attachment.passcodeHash) {
          ws.close(4403, "Passcode required");
          return false;
        }
        if (!(await constantTimeEqualHashedStrings(attachment.passcodeHash, ev.passcodeHash))) {
          ws.close(4403, "Passcode changed");
          return false;
        }
      }
      if (ev.signUpMembersOnly) {
        if (!attachment.userId) {
          ws.close(4401, "Authentication required");
          return false;
        }
        const access = await this.checkMemberSocketAccess(
          attachment.userId,
          attachment.sessionId,
          nowMs,
        );
        if (!access.sessionValid) {
          ws.close(4401, "Session revoked");
          return false;
        }
        if (!access.userActive) {
          ws.close(4403, "Forbidden");
          return false;
        }
      }
    }
    ws.serializeAttachment({
      kind: "event",
      eventId: attachment.eventId ?? null,
      requiresAuth: Boolean(attachment.requiresAuth),
      userId: attachment.userId ?? null,
      sessionId: attachment.sessionId ?? null,
      passcodeHash: attachment.passcodeHash ?? null,
      connectedAt: attachment.connectedAt,
      lastVerifiedAt: nowMs,
      nextVerifyAt: nowMs + computeReverifyIntervalMs(),
    } satisfies EventWsAttachment);
    return true;
  }

  private async deliverToEventSockets(
    matchingSockets: WebSocket[],
    serialized: string,
    options?: { forceReverify?: boolean },
  ): Promise<number> {
    if (matchingSockets.length === 0) {
      return 0;
    }
    const nowMs = Date.now();
    let delivered = 0;

    for (let i = 0; i < matchingSockets.length; i += WS_VERIFY_CONCURRENCY) {
      const batch = matchingSockets.slice(i, i + WS_VERIFY_CONCURRENCY);
      const results = await Promise.all(
        batch.map(async (socket) => {
          if (!(await this.verifyEventSocket(socket, nowMs, options))) {
            return 0;
          }
          try {
            socket.send(serialized);
            return 1;
          } catch {
            socket.close(1011, "Broadcast error");
            return 0;
          }
        }),
      );
      for (const sent of results) {
        delivered += sent;
      }
    }
    return delivered;
  }

  /**
   * Broadcasts a new public registration to all connected WebSocket clients
   * using the Hibernatable WebSockets API.
   */
  async broadcastRegistration(payload: LiveAttendeeBroadcast): Promise<number> {
    const serialized = JSON.stringify(payload);
    const targetTag = `event:${payload.eventSlug}`;
    const matchingSockets = this.ctx.getWebSockets().filter((socket) => {
      const tags = this.ctx.getTags(socket);
      const eventTag = tags.find((t) => t.startsWith("event:"));
      return !eventTag || eventTag === targetTag;
    });
    return this.deliverToEventSockets(matchingSockets, serialized);
  }

  /**
   * Broadcasts a `room.invalidate` event when cancellations, edits, reorders, or
   * admin/GDPR mutations change the attendee list so connected pages resync from D1.
   */
  async broadcastRoomInvalidate(eventSlugs?: Array<string | null | undefined>): Promise<number> {
    this.eventVerifyEpoch += 1;
    this.eventStateCache.clear();
    this.eventStateInFlight.clear();
    const normalizedSlugs = Array.from(
      new Set(
        (eventSlugs ?? []).filter((slug): slug is string => Boolean(slug && slug.length > 0)),
      ),
    );
    const targetTags =
      normalizedSlugs.length > 0 ? new Set(normalizedSlugs.map((slug) => `event:${slug}`)) : null;
    const matchingSockets = this.ctx.getWebSockets().filter((socket) => {
      const tags = this.ctx.getTags(socket);
      if (tags.some((t) => t.startsWith("attendance:"))) {
        return false;
      }
      if (!targetTags) return true;
      const eventTag = tags.find((t) => t.startsWith("event:"));
      return !eventTag || targetTags.has(eventTag);
    });
    const payload: RoomInvalidateBroadcast = {
      type: "room.invalidate",
      ...(normalizedSlugs.length === 1 ? { eventSlug: normalizedSlugs[0] } : {}),
      timestamp: new Date().toISOString(),
    };
    return this.deliverToEventSockets(matchingSockets, JSON.stringify(payload), {
      forceReverify: true,
    });
  }

  /**
   * Broadcasts an attendance check-in/check-out update to all live overview subscribers.
   */
  async broadcastAttendanceChange(entry: AttendanceSnapshotEntry): Promise<number> {
    const serialized = JSON.stringify({
      type: "attendance_change",
      data: entry,
    });
    const sockets = this.ctx.getWebSockets();
    const nowMs = Date.now();
    let delivered = 0;
    for (const socket of sockets) {
      if (!(await this.verifyAttendanceSocket(socket, nowMs))) {
        continue;
      }
      try {
        socket.send(serialized);
        delivered++;
      } catch {
        socket.close(1011, "Broadcast error");
      }
    }
    return delivered;
  }

  /**
   * Broadcasts an invalidation event after an admin edits or deletes an attendance change.
   */
  async broadcastAttendanceInvalidate(): Promise<number> {
    const serialized = JSON.stringify({ type: "attendance_invalidate" });
    const sockets = this.ctx.getWebSockets();
    const nowMs = Date.now();
    let delivered = 0;
    for (const socket of sockets) {
      if (!(await this.verifyAttendanceSocket(socket, nowMs))) {
        continue;
      }
      try {
        socket.send(serialized);
        delivered++;
      } catch {
        socket.close(1011, "Broadcast error");
      }
    }
    return delivered;
  }

  /**
   * Reads the canonical attendee count from D1 along with the active viewer count
   * for newly connected WebSocket clients so reconnects immediately detect drift.
   */
  async getRoomSnapshot(
    storageEventId?: string | null,
    childEventId?: string | null,
  ): Promise<{ attendeeCount: number; activeViewers: number }> {
    let attendeeCount = 0;
    if (storageEventId && this.env?.DB) {
      const db = createDb(this.env.DB);
      const whereClause = childEventId
        ? and(
            eq(eventAttendees.eventId, storageEventId),
            eq(eventAttendees.originalEventId, childEventId),
          )
        : eq(eventAttendees.eventId, storageEventId);
      const [row] = await db.select({ total: count() }).from(eventAttendees).where(whereClause);
      attendeeCount = Number(row?.total ?? 0);
    }
    return {
      attendeeCount,
      activeViewers: this.ctx.getWebSockets().length,
    };
  }

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }

    const url = new URL(request.url);
    const attendanceMatch = /^\/ws\/attendance\/([^/]+)\/?$/.exec(url.pathname);
    if (attendanceMatch?.[1]) {
      let slug: string;
      try {
        slug = decodeURIComponent(attendanceMatch[1]);
      } catch {
        return new Response("Invalid attendance path", { status: 400 });
      }
      const db = createDb(this.env.DB);
      const event = await db.query.attendanceEvents.findFirst({
        where: eq(attendanceEvents.slug, slug),
      });
      if (!event) {
        return new Response("Attendance event not found", { status: 404 });
      }

      const actorUserId = request.headers.get("x-ws-actor-id")?.trim() || null;
      if (!actorUserId) {
        return new Response("Forbidden", { status: 403 });
      }
      const actorSessionId = request.headers.get("x-ws-session-id")?.trim() || null;
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
      const nowMs = Date.now();
      server.serializeAttachment({
        kind: "attendance",
        userId: actorUserId,
        sessionId: actorSessionId,
        connectedAt: nowMs,
        lastVerifiedAt: nowMs,
        lastCodeSentAt: 0,
      } satisfies AttendanceWsAttachment);
      this.ctx.acceptWebSocket(server, [`attendance:${slug}`]);

      const snapshot = await getLatestAttendanceSnapshot(this.env, event.id);
      server.send(JSON.stringify({ type: "attendance_snapshot", data: snapshot }));

      return new Response(null, { status: 101, webSocket: client });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
    const nowMs = Date.now();
    const eventSlugParam = url.searchParams.get("eventSlug");
    const eventId = request.headers.get("x-ws-event-id")?.trim() || null;
    const storageEventId = request.headers.get("x-ws-storage-event-id")?.trim() || null;
    const isChildEvent = request.headers.get("x-ws-is-child") === "1";
    const socketTags = eventSlugParam ? [`event:${eventSlugParam}`] : [];
    server.serializeAttachment({
      kind: "event",
      eventId,
      requiresAuth: request.headers.get("x-ws-requires-auth") === "1",
      userId: request.headers.get("x-ws-actor-id")?.trim() || null,
      sessionId: request.headers.get("x-ws-session-id")?.trim() || null,
      passcodeHash: request.headers.get("x-ws-passcode-hash")?.trim() || null,
      connectedAt: nowMs,
      lastVerifiedAt: nowMs,
      nextVerifyAt: nowMs + computeReverifyIntervalMs(),
    } satisfies EventWsAttachment);
    this.ctx.acceptWebSocket(server, socketTags);

    const snapshot = await this.getRoomSnapshot(storageEventId, isChildEvent ? eventId : null);
    server.send(JSON.stringify({ type: "room.snapshot", ...snapshot }));

    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (message === "ping") {
      ws.send("pong");
      return;
    }
    if (typeof message !== "string") return;

    const tags = this.ctx.getTags(ws);
    const attendanceTag = tags.find((tag) => tag.startsWith("attendance:"));
    if (!attendanceTag) return;

    try {
      const parsed = JSON.parse(message) as { type?: string };
      if (parsed.type !== "get_code") return;

      const nowMs = Date.now();
      const verified = await this.verifyAttendanceSocket(ws, nowMs);
      if (!verified) {
        return;
      }
      if (
        verified.lastCodeSentAt &&
        nowMs - verified.lastCodeSentAt < MIN_CODE_REQUEST_INTERVAL_MS
      ) {
        return;
      }

      const slug = attendanceTag.slice("attendance:".length);
      const db = createDb(this.env.DB);
      const event = await db.query.attendanceEvents.findFirst({
        where: eq(attendanceEvents.slug, slug),
      });
      if (!event) {
        ws.close(4004, "Event gone");
        return;
      }
      const code = await generateAttendanceTotp(event.codeSecret, event.codeValiditySeconds, nowMs);
      const untilNext = timeUntilNextAttendanceCode(event.codeValiditySeconds, nowMs);
      ws.serializeAttachment({
        ...verified,
        lastCodeSentAt: nowMs,
      } satisfies AttendanceWsAttachment);
      ws.send(JSON.stringify({ type: "code", code, until_next: untilNext }));
    } catch {
      // Ignore malformed JSON frames cleanly.
    }
  }

  override async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    ws.close(code);
  }
}
