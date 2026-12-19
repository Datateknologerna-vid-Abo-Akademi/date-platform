import { DurableObject } from "cloudflare:workers";
import { and, eq, gt } from "drizzle-orm";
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
import { events } from "./schema";
import {
  allocateStep10AttendeeNumbers,
  evaluateEventCapacity,
  isEventPublished,
} from "./validation";

const MAX_WS_LIFETIME_MS = 12 * 60 * 60 * 1000;
const WS_REVERIFY_INTERVAL_MS = 60 * 1000;
const MIN_CODE_REQUEST_INTERVAL_MS = 1000;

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

export interface ReserveSlotRequest {
  email: string;
  /** Additional emails to claim atomically in the same reservation (e.g. avec). */
  extraEmails?: string[];
  seats: 1 | 2;
  maxParticipants: number;
  isChildEvent: boolean;
  /** Child (or standalone) event ID used for per-sub-event capacity tracking. */
  eventId?: string;
  /** Seeded from D1 when the DO initializes or reconciles after a migration (parent/storage total). */
  d1AttendeeCount: number;
  /** Seeded from D1 when reserving on a child event whose per-child count is not yet cached. */
  d1ChildAttendeeCount?: number;
  d1AttendeeNrCounter: number;
}

export type ReserveSlotResult =
  | {
      ok: true;
      assignedNumbers: number[];
      nextCounter: number;
      totalCount: number;
      isReserveOverflow: boolean;
      reservationId: string;
    }
  | {
      ok: false;
      reason: "duplicate_email" | "child_event_full";
    };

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

/**
 * Per-event Durable Object coordinating bursty registration spikes and real-time
 * WebSocket attendee list updates (replacing Django Channels + Postgres row locks).
 *
 * One instance per storage event (`env.EVENT_ROOM.getByName(storageEventId)`),
 * backed by synchronous SQLite storage (`exports.durableObject({ storage: "sqlite" })` in `cloudflare.config.ts`).
 */
export class EventRegistrationRoom extends DurableObject<PlatformEnv> {
  constructor(ctx: DurableObjectState, env: PlatformEnv) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS room_state (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          attendee_count INTEGER NOT NULL DEFAULT 0,
          attendee_nr_counter INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS claimed_emails (
          email TEXT PRIMARY KEY,
          attendee_nr INTEGER NOT NULL,
          claimed_at INTEGER NOT NULL,
          event_id TEXT,
          reservation_id TEXT
        );
        CREATE TABLE IF NOT EXISTS event_counts (
          event_id TEXT PRIMARY KEY,
          attendee_count INTEGER NOT NULL DEFAULT 0
        );
        INSERT OR IGNORE INTO room_state (id, attendee_count, attendee_nr_counter)
        VALUES (1, 0, 0);
      `);
      try {
        this.ctx.storage.sql.exec("ALTER TABLE claimed_emails ADD COLUMN event_id TEXT");
      } catch {
        // Column already exists on newly created or upgraded Durable Objects.
      }
      try {
        this.ctx.storage.sql.exec("ALTER TABLE claimed_emails ADD COLUMN reservation_id TEXT");
      } catch {
        // Column already exists on newly created or upgraded Durable Objects.
      }
    });
  }

  /**
   * Synchronously reserves attendee number(s) and enforces capacity/duplicate-email
   * invariants inside the single-threaded Durable Object SQLite transaction.
   */
  async reserveSlot(input: ReserveSlotRequest): Promise<ReserveSlotResult> {
    const normalizedPrimary = input.email.trim().toLowerCase();
    const extraList = (input.extraEmails ?? [])
      .map((item) => item.trim().toLowerCase())
      .filter((item) => item.length > 0);
    const allEmails = [normalizedPrimary, ...extraList];
    if (new Set(allEmails).size !== allEmails.length) {
      return { ok: false, reason: "duplicate_email" };
    }

    return this.ctx.storage.transactionSync(() => {
      for (const candidate of allEmails) {
        const existing = this.ctx.storage.sql
          .exec<{ email: string }>("SELECT email FROM claimed_emails WHERE email = ?", candidate)
          .toArray();
        if (existing.length > 0) {
          return { ok: false, reason: "duplicate_email" } as const;
        }
      }

      const state = this.ctx.storage.sql
        .exec<{ attendee_count: number; attendee_nr_counter: number }>(
          "SELECT attendee_count, attendee_nr_counter FROM room_state WHERE id = 1",
        )
        .one();

      const hasClaims =
        this.ctx.storage.sql
          .exec<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM claimed_emails")
          .one().cnt > 0;

      const effectiveCounter = Math.max(state.attendee_nr_counter, input.d1AttendeeNrCounter);
      const effectiveRoomCount =
        state.attendee_count === 0 && !hasClaims ? input.d1AttendeeCount : state.attendee_count;

      let capacityCount: number;
      const nextTotalCount = effectiveRoomCount + input.seats;
      if (input.isChildEvent && input.eventId) {
        const childRow = this.ctx.storage.sql
          .exec<{ attendee_count: number }>(
            "SELECT attendee_count FROM event_counts WHERE event_id = ?",
            input.eventId,
          )
          .toArray()[0];
        const childCount =
          childRow !== undefined
            ? childRow.attendee_count
            : (input.d1ChildAttendeeCount ?? input.d1AttendeeCount);
        capacityCount = childCount;
      } else {
        capacityCount = effectiveRoomCount;
      }

      const capacity = evaluateEventCapacity(
        {
          signUpMaxParticipants: input.maxParticipants,
          parentEventId: input.isChildEvent ? "parent" : null,
        },
        capacityCount,
        input.seats,
      );

      if (!capacity.allowed) {
        return { ok: false, reason: "child_event_full" } as const;
      }

      const { nextCounter, assignedNumbers } = allocateStep10AttendeeNumbers(
        effectiveCounter,
        effectiveCounter,
        input.seats,
      );

      const nowMs = Date.now();
      const reservationId = crypto.randomUUID();
      const claimedEventId = input.isChildEvent && input.eventId ? input.eventId : null;

      for (let i = 0; i < allEmails.length; i++) {
        const emailToClaim = allEmails[i];
        const nrToClaim = assignedNumbers[i] ?? assignedNumbers[0] ?? nextCounter;
        if (!emailToClaim) continue;
        this.ctx.storage.sql.exec(
          "INSERT INTO claimed_emails (email, attendee_nr, claimed_at, event_id, reservation_id) VALUES (?, ?, ?, ?, ?)",
          emailToClaim,
          nrToClaim,
          nowMs,
          claimedEventId,
          reservationId,
        );
      }
      if (input.isChildEvent && input.eventId) {
        this.ctx.storage.sql.exec(
          `INSERT INTO event_counts (event_id, attendee_count) VALUES (?, ?)
           ON CONFLICT(event_id) DO UPDATE SET attendee_count = ?`,
          input.eventId,
          capacityCount + input.seats,
          capacityCount + input.seats,
        );
      }
      this.ctx.storage.sql.exec(
        "UPDATE room_state SET attendee_count = ?, attendee_nr_counter = ? WHERE id = 1",
        nextTotalCount,
        nextCounter,
      );

      return {
        ok: true,
        assignedNumbers,
        nextCounter,
        totalCount:
          input.isChildEvent && input.eventId ? capacityCount + input.seats : nextTotalCount,
        isReserveOverflow: capacity.isReserveOverflow,
        reservationId,
      } as const;
    });
  }

  /**
   * Releases claimed email(s) if a subsequent D1 insert fails or an attendee cancels,
   * preventing stuck reservations on transient storage errors.
   */
  async releaseClaimedEmail(
    emails: string | string[],
    seats: number,
    eventId?: string | null,
  ): Promise<void> {
    const list = (Array.isArray(emails) ? emails : [emails])
      .map((item) => item.trim().toLowerCase())
      .filter((item) => item.length > 0);
    if (list.length === 0) return;

    this.ctx.storage.transactionSync(() => {
      let deletedCount = 0;
      for (const normalizedEmail of list) {
        const deleted = this.ctx.storage.sql
          .exec<{ email: string }>(
            "DELETE FROM claimed_emails WHERE email = ? RETURNING email",
            normalizedEmail,
          )
          .toArray();
        deletedCount += deleted.length;
      }
      const decrement = Math.max(seats, deletedCount);
      if (decrement > 0) {
        this.ctx.storage.sql.exec(
          "UPDATE room_state SET attendee_count = MAX(0, attendee_count - ?) WHERE id = 1",
          decrement,
        );
        if (eventId) {
          this.ctx.storage.sql.exec(
            "UPDATE event_counts SET attendee_count = MAX(0, attendee_count - ?) WHERE event_id = ?",
            decrement,
            eventId,
          );
        }
      }
    });
  }

  /**
   * Reconciles the Durable Object's local SQLite state from canonical D1 rows
   * (used after admin attendee edits/deletes or crash recovery so seat counts
   * and email locks never drift).
   */
  async reconcileFromD1(
    attendees: Array<{ email: string; attendeeNr: number; originalEventId?: string | null }>,
    attendeeNrCounter: number,
    options?: { dropAttendeeNrs?: number[]; dropReservationId?: string },
  ): Promise<{ attendeeCount: number; attendeeNrCounter: number }> {
    return this.ctx.storage.transactionSync(() => {
      const now = Date.now();
      const inFlightCutoff = now - 10_000;
      const currentState = this.ctx.storage.sql
        .exec<{ attendee_nr_counter: number }>(
          "SELECT attendee_nr_counter FROM room_state WHERE id = 1",
        )
        .one();
      const inFlight = this.ctx.storage.sql
        .exec<{
          email: string;
          attendee_nr: number;
          claimed_at: number;
          event_id: string | null;
          reservation_id: string | null;
        }>(
          "SELECT email, attendee_nr, claimed_at, event_id, reservation_id FROM claimed_emails WHERE claimed_at > ?",
          inFlightCutoff,
        )
        .toArray();

      this.ctx.storage.sql.exec("DELETE FROM claimed_emails");
      this.ctx.storage.sql.exec("DELETE FROM event_counts");

      const d1Emails = new Set<string>();
      const d1AttendeeNrs = new Set<number>();
      const dropAttendeeNrSet = new Set(options?.dropAttendeeNrs ?? []);
      const dropReservationId = options?.dropReservationId;
      const childCounts = new Map<string, number>();
      // Keep room_state.attendee_nr_counter monotonic across reconciliations so a
      // failed registration's rolled-back number is not immediately reissued.
      let maxNr = Math.max(attendeeNrCounter, currentState.attendee_nr_counter);
      for (const droppedNr of dropAttendeeNrSet) {
        if (droppedNr > maxNr) maxNr = droppedNr;
      }
      for (const attendee of attendees) {
        const normalized = attendee.email.trim().toLowerCase();
        if (!normalized) continue;
        d1Emails.add(normalized);
        d1AttendeeNrs.add(attendee.attendeeNr);
        if (attendee.attendeeNr > maxNr) maxNr = attendee.attendeeNr;
        if (attendee.originalEventId) {
          childCounts.set(
            attendee.originalEventId,
            (childCounts.get(attendee.originalEventId) ?? 0) + 1,
          );
        }
        this.ctx.storage.sql.exec(
          "INSERT OR REPLACE INTO claimed_emails (email, attendee_nr, claimed_at, event_id, reservation_id) VALUES (?, ?, ?, ?, NULL)",
          normalized,
          attendee.attendeeNr,
          0,
          attendee.originalEventId ?? null,
        );
      }

      // Preserve any very recent in-flight reservations not yet committed to D1,
      // skipping rows whose attendee_nr already exists in D1 (e.g. email edit or
      // GDPR anonymization) or was explicitly cancelled/failed. When dropReservationId
      // is present, require an exact reservation match so a reused attendee_nr from a
      // different live reservation is never dropped.
      let extraInFlightCount = 0;
      for (const pending of inFlight) {
        const isExplicitlyDropped = dropReservationId
          ? pending.reservation_id === dropReservationId &&
            (dropAttendeeNrSet.size === 0 || dropAttendeeNrSet.has(pending.attendee_nr))
          : dropAttendeeNrSet.has(pending.attendee_nr);
        if (
          d1Emails.has(pending.email) ||
          d1AttendeeNrs.has(pending.attendee_nr) ||
          isExplicitlyDropped
        ) {
          continue;
        }
        extraInFlightCount++;
        if (pending.attendee_nr > maxNr) maxNr = pending.attendee_nr;
        if (pending.event_id) {
          childCounts.set(pending.event_id, (childCounts.get(pending.event_id) ?? 0) + 1);
        }
        this.ctx.storage.sql.exec(
          "INSERT OR IGNORE INTO claimed_emails (email, attendee_nr, claimed_at, event_id, reservation_id) VALUES (?, ?, ?, ?, ?)",
          pending.email,
          pending.attendee_nr,
          pending.claimed_at,
          pending.event_id,
          pending.reservation_id,
        );
      }

      for (const [childEventId, cnt] of childCounts.entries()) {
        this.ctx.storage.sql.exec(
          "INSERT INTO event_counts (event_id, attendee_count) VALUES (?, ?)",
          childEventId,
          cnt,
        );
      }

      const totalCount = attendees.length + extraInFlightCount;
      this.ctx.storage.sql.exec(
        "UPDATE room_state SET attendee_count = ?, attendee_nr_counter = ? WHERE id = 1",
        totalCount,
        maxNr,
      );
      return { attendeeCount: totalCount, attendeeNrCounter: maxNr };
    });
  }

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

  private async verifyEventSocket(
    ws: WebSocket,
    nowMs: number,
    eventStateCache: Map<
      string,
      { publishedAt: Date | null; passcode: string | null; signUpMembersOnly: boolean } | null
    >,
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
      let ev = eventStateCache.get(attachment.eventId);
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
        eventStateCache.set(attachment.eventId, ev);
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
        const sessionOk = await this.isSessionStillValid(
          attachment.sessionId,
          attachment.userId,
          nowMs,
        ).catch(() => false);
        if (!sessionOk) {
          ws.close(4401, "Session revoked");
          return false;
        }
        const current = await loadActorByUserId(this.env, attachment.userId, {
          sessionId: attachment.sessionId ?? null,
        }).catch(() => null);
        if (!current?.actor?.isActive) {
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

  /**
   * Broadcasts a new public registration to all connected WebSocket clients
   * using the Hibernatable WebSockets API.
   */
  async broadcastRegistration(payload: LiveAttendeeBroadcast): Promise<number> {
    const serialized = JSON.stringify(payload);
    const sockets = this.ctx.getWebSockets();
    const targetTag = `event:${payload.eventSlug}`;
    const nowMs = Date.now();
    const eventStateCache = new Map<
      string,
      { publishedAt: Date | null; passcode: string | null; signUpMembersOnly: boolean } | null
    >();
    let delivered = 0;

    for (const socket of sockets) {
      const tags = this.ctx.getTags(socket);
      const eventTag = tags.find((t) => t.startsWith("event:"));
      if (eventTag && eventTag !== targetTag) {
        continue;
      }
      if (!(await this.verifyEventSocket(socket, nowMs, eventStateCache))) {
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
   * Returns current live attendee count and connected viewer count.
   */
  async getRoomSnapshot(): Promise<{ attendeeCount: number; activeViewers: number }> {
    const state = this.ctx.storage.sql
      .exec<{ attendee_count: number }>("SELECT attendee_count FROM room_state WHERE id = 1")
      .one();
    return {
      attendeeCount: state.attendee_count,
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
    const socketTags = eventSlugParam ? [`event:${eventSlugParam}`] : [];
    server.serializeAttachment({
      kind: "event",
      eventId: request.headers.get("x-ws-event-id")?.trim() || null,
      requiresAuth: request.headers.get("x-ws-requires-auth") === "1",
      userId: request.headers.get("x-ws-actor-id")?.trim() || null,
      sessionId: request.headers.get("x-ws-session-id")?.trim() || null,
      passcodeHash: request.headers.get("x-ws-passcode-hash")?.trim() || null,
      connectedAt: nowMs,
      lastVerifiedAt: nowMs,
    } satisfies EventWsAttachment);
    this.ctx.acceptWebSocket(server, socketTags);

    const snapshot = await this.getRoomSnapshot();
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
