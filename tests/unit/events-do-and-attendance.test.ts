import fs from "node:fs";
import path from "node:path";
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

function createMockDurableObjectState() {
  const sockets: Array<{ socket: WebSocket; tags: string[]; messages: string[] }> = [];

  const ctx = {
    getWebSockets: () => sockets.map((entry) => entry.socket),
    getTags: (ws: WebSocket) => sockets.find((entry) => entry.socket === ws)?.tags ?? [],
  } as unknown as DurableObjectState;

  return {
    ctx,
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

describe("Events Durable Object live hub, billing, and attendance regressions", () => {
  it("keeps EventRegistrationRoom strictly as a WebSocket hub without legacy reservation RPCs", () => {
    const proto = EventRegistrationRoom.prototype as unknown as Record<string, unknown>;
    expect(proto.reserveSlot).toBeUndefined();
    expect(proto.confirmReservation).toBeUndefined();
    expect(proto.releaseClaimedEmail).toBeUndefined();
    expect(proto.reconcileFromD1).toBeUndefined();
    expect(proto.reapStalePendingClaims).toBeUndefined();
  });

  it("delivers live broadcasts only to sockets tagged for matching eventSlug", async () => {
    const mock = createMockDurableObjectState();
    const room = new EventRegistrationRoom(mock.ctx, {} as PlatformEnv);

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

  it("scopes room.invalidate broadcasts by slug and excludes attendance sockets", async () => {
    const mock = createMockDurableObjectState();
    const room = new EventRegistrationRoom(mock.ctx, {} as PlatformEnv);

    const alphaMessages = mock.attachMockSocket(["event:child-alpha-slug"]);
    const betaMessages = mock.attachMockSocket(["event:child-beta-slug"]);
    const attendanceMessages = mock.attachMockSocket(["attendance:rollcall-1"]);

    expect((await room.getRoomSnapshot()).activeViewers).toBe(3);

    const delivered = await room.broadcastRoomInvalidate(["child-alpha-slug"]);
    expect(delivered).toBe(1);
    expect(alphaMessages).toHaveLength(1);
    expect(JSON.parse(alphaMessages[0] ?? "{}")).toMatchObject({
      type: "room.invalidate",
      eventSlug: "child-alpha-slug",
    });
    expect(betaMessages).toHaveLength(0);
    expect(attendanceMessages).toHaveLength(0);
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
    expect(eventDetailRoute).toContain("events_signup_network_error");
  });
});
