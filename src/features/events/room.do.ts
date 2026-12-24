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
import { session as authSessions } from "@/platform/auth/schema";
import { loadActorByUserId } from "@/platform/auth/session";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { canAccessAdmin, hasPermission } from "@/platform/permissions";
import { constantTimeEqualHashedStrings, sha256Hex } from "@/platform/security/encoding";
import { eventAttendees, events } from "./schema";
import { isEventPublished } from "./validation";

const MAX_WS_LIFETIME_MS = 12 * 60 * 60 * 1000;
const WS_REVERIFY_INTERVAL_MS = 60 * 1000;
const MIN_CODE_REQUEST_INTERVAL_MS = 1000;
const WS_VERIFY_CONCURRENCY = 10;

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

interface BroadcastVerifyCaches {
  eventStateCache: Map<
    string,
    { publishedAt: Date | null; passcode: string | null; signUpMembersOnly: boolean } | null
  >;
  sessionValidCache: Map<string, Promise<boolean>>;
  actorActiveCache: Map<string, Promise<boolean>>;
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
  private async isSessionStillValid(
    sessionId: string | null | undefined,
    userId: string,
    nowMs: number,
  ): Promise<boolean> {
    if (!sessionId) return true;
    const db = createDb(this.env.DB);
    const rows = await db
      .select({ id: authSessions.id })
      .from(authSessions)
      .where(
        and(
          eq(authSessions.id, sessionId),
          eq(authSessions.userId, userId),
          gt(authSessions.expiresAt, new Date(nowMs)),
        ),
      )
      .limit(1);
    return rows.length > 0;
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
    if (nowMs - lastVerifiedAt >= WS_REVERIFY_INTERVAL_MS) {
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

  private createBroadcastVerifyCaches(): BroadcastVerifyCaches {
    return {
      eventStateCache: new Map(),
      sessionValidCache: new Map(),
      actorActiveCache: new Map(),
    };
  }

  private async verifyEventSocket(
    ws: WebSocket,
    nowMs: number,
    caches: BroadcastVerifyCaches,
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
    if (nowMs - lastVerifiedAt < WS_REVERIFY_INTERVAL_MS) {
      return true;
    }
    if (attachment.eventId) {
      let ev = caches.eventStateCache.get(attachment.eventId);
      if (ev === undefined) {
        const db = createDb(this.env.DB);
        const rows = await db
          .select({
            publishedAt: events.publishedAt,
            passcode: events.passcode,
            signUpMembersOnly: events.signUpMembersOnly,
          })
          .from(events)
          .where(eq(events.id, attachment.eventId))
          .limit(1);
        ev = rows[0] ?? null;
        caches.eventStateCache.set(attachment.eventId, ev);
      }
      if (!ev || !isEventPublished(ev, new Date(nowMs))) {
        ws.close(4404, "Event unavailable");
        return false;
      }
      if (ev.passcode && ev.passcode.length > 0) {
        if (!attachment.passcodeHash) {
          ws.close(4403, "Passcode required");
          return false;
        }
        const expectedHash = await sha256Hex(ev.passcode);
        if (!(await constantTimeEqualHashedStrings(attachment.passcodeHash, expectedHash))) {
          ws.close(4403, "Passcode changed");
          return false;
        }
      }
      if (ev.signUpMembersOnly) {
        if (!attachment.userId) {
          ws.close(4401, "Authentication required");
          return false;
        }
        const sessionCacheKey = `${attachment.userId}:${attachment.sessionId ?? ""}`;
        let sessionOkPromise = caches.sessionValidCache.get(sessionCacheKey);
        if (!sessionOkPromise) {
          sessionOkPromise = this.isSessionStillValid(
            attachment.sessionId,
            attachment.userId,
            nowMs,
          ).catch(() => false);
          caches.sessionValidCache.set(sessionCacheKey, sessionOkPromise);
        }
        if (!(await sessionOkPromise)) {
          ws.close(4401, "Session revoked");
          return false;
        }
        let actorActivePromise = caches.actorActiveCache.get(sessionCacheKey);
        if (!actorActivePromise) {
          actorActivePromise = loadActorByUserId(this.env, attachment.userId, {
            sessionId: attachment.sessionId ?? null,
          })
            .then((current) => Boolean(current?.actor?.isActive))
            .catch(() => false);
          caches.actorActiveCache.set(sessionCacheKey, actorActivePromise);
        }
        if (!(await actorActivePromise)) {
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
    } satisfies EventWsAttachment);
    return true;
  }

  private async deliverToEventSockets(
    matchingSockets: WebSocket[],
    serialized: string,
  ): Promise<number> {
    if (matchingSockets.length === 0) {
      return 0;
    }
    const nowMs = Date.now();
    const caches = this.createBroadcastVerifyCaches();
    let delivered = 0;

    for (let i = 0; i < matchingSockets.length; i += WS_VERIFY_CONCURRENCY) {
      const batch = matchingSockets.slice(i, i + WS_VERIFY_CONCURRENCY);
      const results = await Promise.all(
        batch.map(async (socket) => {
          if (!(await this.verifyEventSocket(socket, nowMs, caches))) {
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
    return this.deliverToEventSockets(matchingSockets, JSON.stringify(payload));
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
