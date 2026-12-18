import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class MockDurableObject<E> {
    ctx: DurableObjectState;
    env: E;
    constructor(ctx: DurableObjectState, env: E) {
      this.ctx = ctx;
      this.env = env;
    }
  },
}));

import { validateAttendanceEventTimes } from "@/features/attendance/validation";
import {
  extractPublicPreferences,
  parsePublicPreferences,
} from "@/features/events/public-preferences";
import { EventRegistrationRoom } from "@/features/events/room.do";
import { normalizeSafeEventRedirectLink } from "@/features/events/validation";
import type { PlatformEnv } from "@/platform/env";

type SqlValue = string | number | null | Uint8Array;

function createMockDurableObjectState(preInitSql?: string) {
  const db = new DatabaseSync(":memory:");
  if (preInitSql) {
    db.exec(preInitSql);
  }
  const initPromises: Array<Promise<unknown>> = [];
  const sockets: Array<{ socket: WebSocket; tags: string[]; messages: string[] }> = [];

  const sql = {
    exec<T extends Record<string, unknown>>(query: string, ...params: SqlValue[]) {
      const trimmed = query.trim();
      const upper = trimmed.toUpperCase();
      if (
        params.length === 0 &&
        (upper.startsWith("CREATE ") ||
          upper.startsWith("ALTER ") ||
          (trimmed.includes(";") && !upper.startsWith("SELECT")))
      ) {
        db.exec(query);
        return {
          toArray: () => [] as T[],
          one: () => ({}) as T,
        };
      }
      const stmt = db.prepare(query);
      if (upper.startsWith("SELECT") || upper.includes("RETURNING")) {
        const rows = stmt.all(...params) as T[];
        return {
          toArray: () => rows,
          one: () => {
            const first = rows[0];
            if (!first) throw new Error("Expected one row");
            return first;
          },
        };
      }
      stmt.run(...params);
      return {
        toArray: () => [] as T[],
        one: () => ({}) as T,
      };
    },
  };

  const ctx = {
    storage: {
      sql,
      transactionSync<T>(fn: () => T): T {
        return fn();
      },
    },
    blockConcurrencyWhile<T>(fn: () => Promise<T>): Promise<T> {
      const p = fn();
      initPromises.push(p);
      return p;
    },
    getWebSockets: () => sockets.map((entry) => entry.socket),
    getTags: (ws: WebSocket) => sockets.find((entry) => entry.socket === ws)?.tags ?? [],
  } as unknown as DurableObjectState;

  return {
    db,
    ctx,
    ready: async () => {
      await Promise.all(initPromises);
    },
    attachMockSocket(tags: string[]) {
      const messages: string[] = [];
      const socket = {
        send: (data: string) => {
          messages.push(data);
        },
        close: () => {},
      } as unknown as WebSocket;
      sockets.push({ socket, tags, messages });
      return messages;
    },
  };
}

const ROOT = path.resolve(import.meta.dirname, "../..");

describe("Events Durable Object, billing, and attendance regressions", () => {
  it("seeds parent room_state.attendee_count on a cold DO during a child event signup", async () => {
    const mock = createMockDurableObjectState();
    const room = new EventRegistrationRoom(mock.ctx, {} as PlatformEnv);
    await mock.ready();

    // Parent already has 12 committed attendees in D1, child-1 has 2 committed attendees.
    const childRes = await room.reserveSlot({
      email: "child-user@abo.fi",
      seats: 1,
      maxParticipants: 5,
      isChildEvent: true,
      eventId: "child-1",
      d1AttendeeCount: 12,
      d1ChildAttendeeCount: 2,
      d1AttendeeNrCounter: 120,
    });
    expect(childRes).toEqual({
      ok: true,
      assignedNumbers: [130],
      nextCounter: 130,
      totalCount: 3,
      isReserveOverflow: false,
    });

    const snapshot = await room.getRoomSnapshot();
    expect(snapshot.attendeeCount).toBe(13);

    // Subsequent parent registration increments from 13 (not clobbered to 1).
    const parentRes = await room.reserveSlot({
      email: "parent-user@abo.fi",
      seats: 1,
      maxParticipants: 50,
      isChildEvent: false,
      eventId: "parent-1",
      d1AttendeeCount: 13,
      d1AttendeeNrCounter: 130,
    });
    expect(parentRes).toEqual({
      ok: true,
      assignedNumbers: [140],
      nextCounter: 140,
      totalCount: 14,
      isReserveOverflow: false,
    });
  });

  it("upgrades legacy claimed_emails without event_id and preserves in-flight child counts across reconcileFromD1", async () => {
    const legacySchema = `
      CREATE TABLE room_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        attendee_count INTEGER NOT NULL DEFAULT 0,
        attendee_nr_counter INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE claimed_emails (
        email TEXT PRIMARY KEY,
        attendee_nr INTEGER NOT NULL,
        claimed_at INTEGER NOT NULL
      );
      CREATE TABLE event_counts (
        event_id TEXT PRIMARY KEY,
        attendee_count INTEGER NOT NULL DEFAULT 0
      );
      INSERT INTO room_state (id, attendee_count, attendee_nr_counter) VALUES (1, 0, 0);
    `;
    const mock = createMockDurableObjectState(legacySchema);
    const room = new EventRegistrationRoom(mock.ctx, {} as PlatformEnv);
    await mock.ready();

    // Reserve a child seat (in-flight, not yet committed to D1).
    const first = await room.reserveSlot({
      email: "inflight@abo.fi",
      seats: 1,
      maxParticipants: 2,
      isChildEvent: true,
      eventId: "child-cap-2",
      d1AttendeeCount: 1,
      d1ChildAttendeeCount: 1,
      d1AttendeeNrCounter: 10,
    });
    expect(first.ok).toBe(true);

    // Reconcile from D1 before inflight@abo.fi commits: D1 only sees existing@abo.fi.
    const reconciled = await room.reconcileFromD1(
      [{ email: "existing@abo.fi", attendeeNr: 10, originalEventId: "child-cap-2" }],
      10,
    );
    expect(reconciled.attendeeCount).toBe(2);

    // A 3rd signup for child-cap-2 MUST be blocked because the in-flight claim was preserved in event_counts.
    const overflow = await room.reserveSlot({
      email: "third@abo.fi",
      seats: 1,
      maxParticipants: 2,
      isChildEvent: true,
      eventId: "child-cap-2",
      d1AttendeeCount: 1,
      d1ChildAttendeeCount: 1,
      d1AttendeeNrCounter: 10,
    });
    expect(overflow).toEqual({ ok: false, reason: "child_event_full" });
  });

  it("delivers live broadcasts only to sockets tagged for matching eventSlug", async () => {
    const mock = createMockDurableObjectState();
    const room = new EventRegistrationRoom(mock.ctx, {} as PlatformEnv);
    await mock.ready();

    const parentMsgs = mock.attachMockSocket(["event:parent-gala"]);
    const childMsgs = mock.attachMockSocket(["event:child-gala"]);

    await room.broadcastRegistration({
      type: "attendee.registered",
      eventSlug: "child-gala",
      displayName: "Ada Lovelace",
      attendeeNr: 10,
      publicPreferences: { table: "7" },
      totalCount: 1,
      timestamp: "2026-12-17T12:00:00.000Z",
    });

    expect(childMsgs).toHaveLength(1);
    expect(parentMsgs).toHaveLength(0);
  });

  it("preserves numeric public preferences as strings across extraction and parsing", () => {
    const publicNames = new Set(["year", "vegan", "diet", "zero"]);
    const record = { year: 2026, vegan: true, diet: "Vegan", zero: 0, secret: "hidden" };

    expect(extractPublicPreferences(record, publicNames)).toEqual({
      year: "2026",
      vegan: true,
      diet: "Vegan",
      zero: "0",
    });
    expect(parsePublicPreferences(JSON.stringify(record), publicNames)).toEqual({
      year: "2026",
      vegan: true,
      diet: "Vegan",
      zero: "0",
    });
  });

  it("rejects backslashes and control characters in event redirect links", () => {
    expect(normalizeSafeEventRedirectLink("/events/arsfest")).toBe("/events/arsfest");
    expect(normalizeSafeEventRedirectLink("https://example.org/gala")).toBe(
      "https://example.org/gala",
    );
    expect(normalizeSafeEventRedirectLink("//evil.example/path")).toBeNull();
    expect(normalizeSafeEventRedirectLink("/\\evil.example")).toBeNull();
    expect(normalizeSafeEventRedirectLink("/foo\\bar")).toBeNull();
    expect(normalizeSafeEventRedirectLink("/events/\narsfest")).toBeNull();
    expect(normalizeSafeEventRedirectLink("/events/\u0000arsfest")).toBeNull();
    expect(normalizeSafeEventRedirectLink("https://example.org/\r\nfoo")).toBeNull();
    expect(normalizeSafeEventRedirectLink("javascript:alert(1)")).toBeNull();
  });

  it("validates attendance event start/end times and code validity", () => {
    const start = new Date("2026-12-17T18:00:00Z");
    const same = new Date("2026-12-17T18:00:00Z");
    const earlier = new Date("2026-12-17T17:00:00Z");
    const later = new Date("2026-12-17T20:00:00Z");

    expect(validateAttendanceEventTimes(start, later, 30)).toEqual({ ok: true });
    expect(validateAttendanceEventTimes(start, null, 30)).toEqual({ ok: true });
    expect(validateAttendanceEventTimes(start, same, 30)).toEqual({
      ok: false,
      code: "end_not_after_start",
    });
    expect(validateAttendanceEventTimes(start, earlier, 30)).toEqual({
      ok: false,
      code: "end_not_after_start",
    });
    expect(validateAttendanceEventTimes(start, later, 0)).toEqual({
      ok: false,
      code: "invalid_code_validity",
    });
  });

  it("enforces route-level invariants for events and attendance", () => {
    const eventDetailRoute = fs.readFileSync(
      path.join(ROOT, "src/routes/events/$slug/index.tsx"),
      "utf8",
    );
    const eventChangeRoute = fs.readFileSync(
      path.join(ROOT, "src/routes/events/$slug/change/index.tsx"),
      "utf8",
    );
    const eventEditAdminRoute = fs.readFileSync(
      path.join(ROOT, "src/routes/admin/events.$eventId.tsx"),
      "utf8",
    );
    const eventNewAdminRoute = fs.readFileSync(
      path.join(ROOT, "src/routes/admin/events.new.tsx"),
      "utf8",
    );
    const attendanceIndexRoute = fs.readFileSync(
      path.join(ROOT, "src/routes/attendance/index.tsx"),
      "utf8",
    );

    expect(eventDetailRoute).toContain("remountDeps: ({ params }) => params");
    expect(eventChangeRoute).toContain("remountDeps: ({ params }) => params");
    expect(eventEditAdminRoute).toContain("helsinkiLocalToIso");
    expect(eventNewAdminRoute).toContain("helsinkiLocalToIso");
    expect(attendanceIndexRoute).toContain("nowMs: Date.now()");
    expect(attendanceIndexRoute).toContain("getAttendanceEventStatus(event, now)");
  });
});
