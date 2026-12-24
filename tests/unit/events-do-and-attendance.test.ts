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
import {
  computeReverifyIntervalMs,
  EventRegistrationRoom,
  WS_REVERIFY_MAX_INTERVAL_MS,
  WS_REVERIFY_MAX_WINDOW_MS,
  WS_REVERIFY_MIN_INTERVAL_MS,
  WS_VERIFY_CACHE_TTL_MS,
} from "@/features/events/room.do";
import { events } from "@/features/events/schema";
import { normalizeSafeEventRedirectLink } from "@/features/events/validation";
import { session as authSessions, user as authUsers } from "@/platform/auth/schema";
import * as authSessionModule from "@/platform/auth/session";
import * as databaseModule from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { sha256Hex } from "@/platform/security/encoding";

interface MockSocketEntry {
  socket: WebSocket;
  tags: string[];
  messages: string[];
  closes: Array<{ code?: number; reason?: string }>;
  attachment: unknown;
}

function createMockDurableObjectState() {
  const sockets: MockSocketEntry[] = [];

  const ctx = {
    getWebSockets: () => sockets.map((entry) => entry.socket),
    getTags: (ws: WebSocket) => sockets.find((entry) => entry.socket === ws)?.tags ?? [],
  } as unknown as DurableObjectState;

  return {
    ctx,
    sockets,
    attachMockSocket(tags: string[], initialAttachment?: unknown) {
      const entry: MockSocketEntry = {
        socket: null as unknown as WebSocket,
        tags,
        messages: [],
        closes: [],
        attachment: initialAttachment ?? null,
      };
      const socket = {
        send: (data: string) => {
          entry.messages.push(data);
        },
        close: (code?: number, reason?: string) => {
          entry.closes.push({ code, reason });
        },
        deserializeAttachment: () => entry.attachment,
        serializeAttachment: (next: unknown) => {
          entry.attachment = next;
        },
      } as unknown as WebSocket;
      entry.socket = socket;
      sockets.push(entry);
      return entry.messages;
    },
  };
}

interface FakeDbState {
  eventRow: {
    publishedAt: Date | null;
    passcode: string | null;
    signUpMembersOnly: boolean;
  } | null;
  memberRow: {
    userIsActive: boolean;
    sessionId: string | null;
    sessionExpiresAt: Date | null;
  } | null;
  delayMs?: number;
}

function installMockVerifyDb(state: FakeDbState) {
  const counts = { events: 0, memberJoin: 0, userOnly: 0, sessionOnly: 0 };

  const spy = vi.spyOn(databaseModule, "createDb").mockImplementation(() => {
    const fakeDb = {
      select: () => ({
        from: (table: unknown) => {
          let joinedTable: unknown = null;
          const builder = {
            leftJoin: (joined: unknown) => {
              joinedTable = joined;
              return builder;
            },
            where: () => ({
              limit: async () => {
                if (state.delayMs && state.delayMs > 0) {
                  await new Promise((resolve) => setTimeout(resolve, state.delayMs));
                }
                if (table === events) {
                  counts.events++;
                  return state.eventRow ? [state.eventRow] : [];
                }
                if (table === authUsers && joinedTable === authSessions) {
                  counts.memberJoin++;
                  return state.memberRow ? [state.memberRow] : [];
                }
                if (table === authUsers) {
                  counts.userOnly++;
                  return state.memberRow ? [{ isActive: state.memberRow.userIsActive }] : [];
                }
                if (table === authSessions) {
                  counts.sessionOnly++;
                  return state.memberRow?.sessionId
                    ? [
                        {
                          id: state.memberRow.sessionId,
                          expiresAt: state.memberRow.sessionExpiresAt,
                        },
                      ]
                    : [];
                }
                return [];
              },
            }),
          };
          return builder;
        },
      }),
    };
    return fakeDb as unknown as ReturnType<typeof databaseModule.createDb>;
  });

  return { spy, counts };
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

  it("deduplicates D1 event and member queries across overlapping broadcasts without calling loadActorByUserId", async () => {
    const mock = createMockDurableObjectState();
    const room = new EventRegistrationRoom(mock.ctx, { DB: {} } as PlatformEnv);
    const now = Date.now();

    // Two aged sockets for the same user/session that both need revalidation simultaneously.
    mock.attachMockSocket(["event:members-gala"], {
      kind: "event",
      eventId: "evt_members_1",
      requiresAuth: true,
      userId: "user_1",
      sessionId: "sess_1",
      passcodeHash: null,
      connectedAt: now - 120_000,
      lastVerifiedAt: now - 70_000,
      nextVerifyAt: now - 1_000,
    });
    mock.attachMockSocket(["event:members-gala"], {
      kind: "event",
      eventId: "evt_members_1",
      requiresAuth: true,
      userId: "user_1",
      sessionId: "sess_1",
      passcodeHash: null,
      connectedAt: now - 120_000,
      lastVerifiedAt: now - 70_000,
      nextVerifyAt: now - 1_000,
    });

    const dbMock = installMockVerifyDb({
      eventRow: {
        publishedAt: new Date(now - 60_000),
        passcode: null,
        signUpMembersOnly: true,
      },
      memberRow: {
        userIsActive: true,
        sessionId: "sess_1",
        sessionExpiresAt: new Date(now + 3_600_000),
      },
      delayMs: 15,
    });
    const loadActorSpy = vi.spyOn(authSessionModule, "loadActorByUserId");

    try {
      // Fire 4 overlapping broadcasts concurrently while D1 queries are in-flight.
      const deliveries = await Promise.all(
        [10, 20, 30, 40].map((nr) =>
          room.broadcastRegistration({
            type: "attendee.registered",
            eventSlug: "members-gala",
            displayName: `Member ${nr}`,
            attendeeNr: nr,
            totalCount: nr / 10,
            timestamp: new Date(now).toISOString(),
          }),
        ),
      );

      expect(deliveries).toEqual([2, 2, 2, 2]);
      // Overlapping broadcasts + two due sockets share a single event query and a single joined member/session query.
      expect(dbMock.counts.events).toBe(1);
      expect(dbMock.counts.memberJoin).toBe(1);
      expect(dbMock.counts.sessionOnly).toBe(0);
      expect(loadActorSpy).not.toHaveBeenCalled();

      // A third aged socket revalidating within the 5s positive cache window hits zero additional D1 queries.
      mock.attachMockSocket(["event:members-gala"], {
        kind: "event",
        eventId: "evt_members_1",
        requiresAuth: true,
        userId: "user_1",
        sessionId: "sess_1",
        passcodeHash: null,
        connectedAt: now - 120_000,
        lastVerifiedAt: now - 70_000,
        nextVerifyAt: now - 1_000,
      });

      const deliveredCached = await room.broadcastRegistration({
        type: "attendee.registered",
        eventSlug: "members-gala",
        displayName: "Member 50",
        attendeeNr: 50,
        totalCount: 5,
        timestamp: new Date(now).toISOString(),
      });
      expect(deliveredCached).toBe(3);
      expect(dbMock.counts.events).toBe(1);
      expect(dbMock.counts.memberJoin).toBe(1);
    } finally {
      dbMock.spy.mockRestore();
      loadActorSpy.mockRestore();
    }
  });

  it("closes sockets immediately on revalidation for revoked session, deactivated user, passcode rotation, and unpublish", async () => {
    const initialPasscodeHash = await sha256Hex("secret-v1");
    const baseNow = Date.now();
    const state: FakeDbState = {
      eventRow: {
        publishedAt: new Date(baseNow - 60_000),
        passcode: "secret-v1",
        signUpMembersOnly: true,
      },
      memberRow: {
        userIsActive: true,
        sessionId: "sess_ok",
        sessionExpiresAt: new Date(baseNow + 3_600_000),
      },
    };

    const dbMock = installMockVerifyDb(state);
    const dateNowSpy = vi.spyOn(Date, "now").mockReturnValue(baseNow);

    try {
      // 1. Revoked session -> 4401 "Session revoked" (and negative result is never cached).
      {
        const mock = createMockDurableObjectState();
        const room = new EventRegistrationRoom(mock.ctx, { DB: {} } as PlatformEnv);
        state.memberRow = { userIsActive: true, sessionId: null, sessionExpiresAt: null };
        mock.attachMockSocket(["event:secure-gala"], {
          kind: "event",
          eventId: "evt_sec",
          requiresAuth: true,
          userId: "user_revoked",
          sessionId: "sess_revoked",
          passcodeHash: initialPasscodeHash,
          connectedAt: baseNow - 120_000,
          lastVerifiedAt: baseNow - 65_000,
        });
        const delivered = await room.broadcastRegistration({
          type: "attendee.registered",
          eventSlug: "secure-gala",
          displayName: "A",
          attendeeNr: 10,
          totalCount: 1,
          timestamp: new Date(baseNow).toISOString(),
        });
        expect(delivered).toBe(0);
        expect(mock.sockets[0]?.closes).toEqual([{ code: 4401, reason: "Session revoked" }]);
      }

      // 2. Deactivated user (even with valid session) -> 4403 "Forbidden".
      {
        const mock = createMockDurableObjectState();
        const room = new EventRegistrationRoom(mock.ctx, { DB: {} } as PlatformEnv);
        state.memberRow = {
          userIsActive: false,
          sessionId: "sess_ok",
          sessionExpiresAt: new Date(baseNow + 3_600_000),
        };
        mock.attachMockSocket(["event:secure-gala"], {
          kind: "event",
          eventId: "evt_sec",
          requiresAuth: true,
          userId: "user_inactive",
          sessionId: "sess_ok",
          passcodeHash: initialPasscodeHash,
          connectedAt: baseNow - 120_000,
          lastVerifiedAt: baseNow - 65_000,
        });
        const delivered = await room.broadcastRegistration({
          type: "attendee.registered",
          eventSlug: "secure-gala",
          displayName: "B",
          attendeeNr: 20,
          totalCount: 2,
          timestamp: new Date(baseNow).toISOString(),
        });
        expect(delivered).toBe(0);
        expect(mock.sockets[0]?.closes).toEqual([{ code: 4403, reason: "Forbidden" }]);
      }

      // 3. Rotated passcode -> 4403 "Passcode changed".
      {
        const mock = createMockDurableObjectState();
        const room = new EventRegistrationRoom(mock.ctx, { DB: {} } as PlatformEnv);
        state.eventRow = {
          publishedAt: new Date(baseNow - 60_000),
          passcode: "secret-v2",
          signUpMembersOnly: false,
        };
        mock.attachMockSocket(["event:secure-gala"], {
          kind: "event",
          eventId: "evt_sec",
          requiresAuth: false,
          userId: null,
          sessionId: null,
          passcodeHash: initialPasscodeHash,
          connectedAt: baseNow - 120_000,
          lastVerifiedAt: baseNow - 65_000,
        });
        const delivered = await room.broadcastRegistration({
          type: "attendee.registered",
          eventSlug: "secure-gala",
          displayName: "C",
          attendeeNr: 30,
          totalCount: 3,
          timestamp: new Date(baseNow).toISOString(),
        });
        expect(delivered).toBe(0);
        expect(mock.sockets[0]?.closes).toEqual([{ code: 4403, reason: "Passcode changed" }]);
      }

      // 4. Unpublished event -> 4404 "Event unavailable" (after cache TTL expires or room.invalidate clears cache).
      {
        const mock = createMockDurableObjectState();
        const room = new EventRegistrationRoom(mock.ctx, { DB: {} } as PlatformEnv);
        state.eventRow = {
          publishedAt: new Date(baseNow - 60_000),
          passcode: null,
          signUpMembersOnly: false,
        };
        mock.attachMockSocket(["event:secure-gala"], {
          kind: "event",
          eventId: "evt_unpub",
          requiresAuth: false,
          userId: null,
          sessionId: null,
          passcodeHash: null,
          connectedAt: baseNow - 120_000,
          lastVerifiedAt: baseNow - 65_000,
        });
        // First broadcast populates positive cache.
        expect(
          await room.broadcastRegistration({
            type: "attendee.registered",
            eventSlug: "secure-gala",
            displayName: "D",
            attendeeNr: 40,
            totalCount: 4,
            timestamp: new Date(baseNow).toISOString(),
          }),
        ).toBe(1);

        // Unpublish event and advance past cache TTL + jitter window.
        state.eventRow = { publishedAt: null, passcode: null, signUpMembersOnly: false };
        dateNowSpy.mockReturnValue(
          baseNow + WS_REVERIFY_MAX_INTERVAL_MS + WS_VERIFY_CACHE_TTL_MS + 100,
        );
        expect(
          await room.broadcastRegistration({
            type: "attendee.registered",
            eventSlug: "secure-gala",
            displayName: "E",
            attendeeNr: 50,
            totalCount: 5,
            timestamp: new Date(baseNow).toISOString(),
          }),
        ).toBe(0);
        expect(mock.sockets[0]?.closes).toEqual([{ code: 4404, reason: "Event unavailable" }]);
      }
    } finally {
      dbMock.spy.mockRestore();
      dateNowSpy.mockRestore();
    }
  });

  it("jitters nextVerifyAt strictly within [35s, 55s] so interval + 5s cache stays <= 60s", async () => {
    expect(WS_REVERIFY_MIN_INTERVAL_MS).toBe(35_000);
    expect(WS_REVERIFY_MAX_INTERVAL_MS).toBe(55_000);
    expect(WS_REVERIFY_MAX_WINDOW_MS).toBe(60_000);
    expect(WS_REVERIFY_MAX_INTERVAL_MS + WS_VERIFY_CACHE_TTL_MS).toBeLessThanOrEqual(
      WS_REVERIFY_MAX_WINDOW_MS,
    );
    expect(computeReverifyIntervalMs(0)).toBe(WS_REVERIFY_MIN_INTERVAL_MS);
    expect(computeReverifyIntervalMs(0.5)).toBe(45_000);
    expect(computeReverifyIntervalMs(1)).toBe(WS_REVERIFY_MAX_INTERVAL_MS);
    expect(computeReverifyIntervalMs(-1)).toBe(WS_REVERIFY_MIN_INTERVAL_MS);
    expect(computeReverifyIntervalMs(2)).toBe(WS_REVERIFY_MAX_INTERVAL_MS);
    for (let step = 0; step <= 20; step++) {
      const interval = computeReverifyIntervalMs(step / 20);
      expect(interval).toBeGreaterThanOrEqual(35_000);
      expect(interval).toBeLessThanOrEqual(55_000);
      expect(interval + WS_VERIFY_CACHE_TTL_MS).toBeLessThanOrEqual(60_000);
    }

    const mock = createMockDurableObjectState();
    const room = new EventRegistrationRoom(mock.ctx, { DB: {} } as PlatformEnv);
    const now = Date.now();
    const randomValues = [0.05, 0.25, 0.5, 0.75, 0.95];
    let randomIndex = 0;
    const randomSpy = vi
      .spyOn(Math, "random")
      .mockImplementation(() => randomValues[randomIndex++ % randomValues.length] ?? 0.5);
    const dateNowSpy = vi.spyOn(Date, "now").mockReturnValue(now);
    const dbMock = installMockVerifyDb({
      eventRow: {
        publishedAt: new Date(now - 60_000),
        passcode: null,
        signUpMembersOnly: false,
      },
      memberRow: null,
    });

    try {
      // Legacy attachment missing nextVerifyAt must reverify at lastVerifiedAt + 55s (so +5s cache <= 60s).
      mock.attachMockSocket(["event:jitter-gala"], {
        kind: "event",
        eventId: "evt_jitter",
        requiresAuth: false,
        userId: null,
        sessionId: null,
        passcodeHash: null,
        connectedAt: now - 120_000,
        lastVerifiedAt: now - WS_REVERIFY_MAX_INTERVAL_MS,
      });
      for (let i = 1; i < randomValues.length; i++) {
        mock.attachMockSocket(["event:jitter-gala"], {
          kind: "event",
          eventId: "evt_jitter",
          requiresAuth: false,
          userId: null,
          sessionId: null,
          passcodeHash: null,
          connectedAt: now - 120_000,
          lastVerifiedAt: now - 70_000,
        });
      }

      const delivered = await room.broadcastRegistration({
        type: "attendee.registered",
        eventSlug: "jitter-gala",
        displayName: "Jitter",
        attendeeNr: 10,
        totalCount: 1,
        timestamp: new Date(now).toISOString(),
      });
      expect(delivered).toBe(randomValues.length);
      expect(dbMock.counts.events).toBe(1);

      const scheduledIntervals = mock.sockets.map((entry) => {
        const att = entry.attachment as { lastVerifiedAt: number; nextVerifyAt: number };
        expect(att.lastVerifiedAt).toBe(now);
        return att.nextVerifyAt - att.lastVerifiedAt;
      });
      expect(new Set(scheduledIntervals).size).toBe(randomValues.length);
      for (const interval of scheduledIntervals) {
        expect(interval).toBeGreaterThanOrEqual(WS_REVERIFY_MIN_INTERVAL_MS);
        expect(interval).toBeLessThanOrEqual(WS_REVERIFY_MAX_INTERVAL_MS);
        expect(interval + WS_VERIFY_CACHE_TTL_MS).toBeLessThanOrEqual(WS_REVERIFY_MAX_WINDOW_MS);
      }
    } finally {
      randomSpy.mockRestore();
      dateNowSpy.mockRestore();
      dbMock.spy.mockRestore();
    }
  });

  it("forces immediate re-verification on broadcastRoomInvalidate within 1s and ignores stale in-flight cache writes", async () => {
    const oldPasscodeHash = await sha256Hex("pass-v1");
    const newPasscodeHash = await sha256Hex("pass-v2");
    const baseNow = Date.now();
    const dateNowSpy = vi.spyOn(Date, "now").mockReturnValue(baseNow);

    // Custom controllable DB mock to simulate an overlapping pre-invalidation in-flight query.
    const slowQuery: { resolve: ((rows: unknown[]) => void) | null } = { resolve: null };
    let queryMode: "slow_old_passcode" | "fast_rotated_passcode" | "fast_unpublished" =
      "slow_old_passcode";
    let eventQueryCount = 0;

    const createDbSpy = vi.spyOn(databaseModule, "createDb").mockImplementation(() => {
      const fakeDb = {
        select: () => ({
          from: () => ({
            where: () => ({
              limit: () => {
                eventQueryCount++;
                if (queryMode === "slow_old_passcode") {
                  return new Promise((resolve) => {
                    slowQuery.resolve = resolve;
                  });
                }
                if (queryMode === "fast_rotated_passcode") {
                  return Promise.resolve([
                    {
                      publishedAt: new Date(baseNow - 60_000),
                      passcode: "pass-v2",
                      signUpMembersOnly: false,
                    },
                  ]);
                }
                return Promise.resolve([
                  {
                    publishedAt: null,
                    passcode: null,
                    signUpMembersOnly: false,
                  },
                ]);
              },
            }),
          }),
        }),
      };
      return fakeDb as unknown as ReturnType<typeof databaseModule.createDb>;
    });

    try {
      const mock = createMockDurableObjectState();
      const room = new EventRegistrationRoom(mock.ctx, { DB: {} } as PlatformEnv);

      // Socket 0 is due so a broadcast starts an in-flight event verification query at epoch 0.
      mock.attachMockSocket(["event:live-gala"], {
        kind: "event",
        eventId: "evt_race",
        requiresAuth: false,
        userId: null,
        sessionId: null,
        passcodeHash: oldPasscodeHash,
        connectedAt: baseNow - 60_000,
        lastVerifiedAt: baseNow - 56_000,
        nextVerifyAt: baseNow - 1_000,
      });

      // Socket 1 was verified only 500ms ago (nextVerifyAt is 50s in the future) with the old passcode.
      mock.attachMockSocket(["event:live-gala"], {
        kind: "event",
        eventId: "evt_race",
        requiresAuth: false,
        userId: null,
        sessionId: null,
        passcodeHash: oldPasscodeHash,
        connectedAt: baseNow - 1_000,
        lastVerifiedAt: baseNow - 500,
        nextVerifyAt: baseNow + 50_000,
      });

      // Socket 2 was verified 500ms ago and already holds the rotated passcode (should survive invalidate).
      mock.attachMockSocket(["event:live-gala"], {
        kind: "event",
        eventId: "evt_race",
        requiresAuth: false,
        userId: null,
        sessionId: null,
        passcodeHash: newPasscodeHash,
        connectedAt: baseNow - 1_000,
        lastVerifiedAt: baseNow - 500,
        nextVerifyAt: baseNow + 50_000,
      });

      // Start a broadcast that triggers an in-flight epoch-0 query for evt_race.
      const slowBroadcastPromise = room.broadcastRegistration({
        type: "attendee.registered",
        eventSlug: "live-gala",
        displayName: "Pre-invalidation",
        attendeeNr: 10,
        totalCount: 1,
        timestamp: new Date(baseNow).toISOString(),
      });

      // Wait a microtask so the epoch-0 D1 query is in-flight.
      await Promise.resolve();
      expect(slowQuery.resolve).toBeTypeOf("function");

      // Rotate passcode in D1 and invoke broadcastRoomInvalidate 500ms after lastVerifiedAt.
      queryMode = "fast_rotated_passcode";
      dateNowSpy.mockReturnValue(baseNow + 500);
      const deliveredInvalidate = await room.broadcastRoomInvalidate(["live-gala"]);

      // Both old-passcode sockets (including the one verified <1s ago!) are closed immediately.
      expect(deliveredInvalidate).toBe(1);
      expect(mock.sockets[0]?.closes).toEqual([{ code: 4403, reason: "Passcode changed" }]);
      expect(mock.sockets[1]?.closes).toEqual([{ code: 4403, reason: "Passcode changed" }]);
      expect(mock.sockets[2]?.closes).toEqual([]);
      expect(
        mock.sockets[2]?.messages.map((m) => (JSON.parse(m) as { type: string }).type),
      ).toEqual(["attendee.registered", "room.invalidate"]);
      const survivingAtt = mock.sockets[2]?.attachment as {
        lastVerifiedAt: number;
        nextVerifyAt: number;
      };
      expect(survivingAtt.lastVerifiedAt).toBe(baseNow + 500);
      expect(survivingAtt.nextVerifyAt - survivingAtt.lastVerifiedAt).toBeGreaterThanOrEqual(
        WS_REVERIFY_MIN_INTERVAL_MS,
      );
      expect(survivingAtt.nextVerifyAt - survivingAtt.lastVerifiedAt).toBeLessThanOrEqual(
        WS_REVERIFY_MAX_INTERVAL_MS,
      );

      // Now let the stale epoch-0 in-flight query resolve with the old passcode.
      slowQuery.resolve?.([
        {
          publishedAt: new Date(baseNow - 60_000),
          passcode: "pass-v1",
          signUpMembersOnly: false,
        },
      ]);
      await slowBroadcastPromise;

      // Verify the stale epoch-0 response did NOT overwrite eventStateCache:
      // a fresh due socket with the old passcode must still be rejected using the epoch-1 cached state.
      mock.attachMockSocket(["event:live-gala"], {
        kind: "event",
        eventId: "evt_race",
        requiresAuth: false,
        userId: null,
        sessionId: null,
        passcodeHash: oldPasscodeHash,
        connectedAt: baseNow - 60_000,
        lastVerifiedAt: baseNow - 56_000,
        nextVerifyAt: baseNow,
      });
      const queryCountBeforeCheck = eventQueryCount;
      await room.broadcastRegistration({
        type: "attendee.registered",
        eventSlug: "live-gala",
        displayName: "Post-race",
        attendeeNr: 20,
        totalCount: 2,
        timestamp: new Date(baseNow + 500).toISOString(),
      });
      // Served from epoch-1 cache (pass-v2), not polluted by stale epoch-0 (pass-v1)!
      expect(eventQueryCount).toBe(queryCountBeforeCheck);
      expect(mock.sockets[3]?.closes).toEqual([{ code: 4403, reason: "Passcode changed" }]);

      // Unpublish event and trigger broadcastRoomInvalidate 200ms later: surviving socket closes immediately.
      queryMode = "fast_unpublished";
      dateNowSpy.mockReturnValue(baseNow + 700);
      const deliveredAfterUnpublish = await room.broadcastRoomInvalidate(["live-gala"]);
      expect(deliveredAfterUnpublish).toBe(0);
      expect(mock.sockets[2]?.closes).toEqual([{ code: 4404, reason: "Event unavailable" }]);
    } finally {
      createDbSpy.mockRestore();
      dateNowSpy.mockRestore();
    }
  });
});
