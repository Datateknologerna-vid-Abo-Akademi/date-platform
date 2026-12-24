import { applyD1Migrations, env, runInDurableObject } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { events } from "@/features/events/schema";
import { session as authSessions, user as authUsers } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { sha256Hex } from "@/platform/security/encoding";
import wsBenchWorker, { wrapD1WithCounter } from "../../scripts/bench/ws-bench-worker";

interface TestEnv extends PlatformEnv {
  TEST_MIGRATIONS: Array<{ name: string; queries: string[] }>;
  BENCH_TOKEN?: string;
}

const testEnv = env as unknown as TestEnv;
const TOKEN = "ws-bench-runtime-test-token-123456";

function makeBenchEnv(overrides: Partial<TestEnv> = {}): TestEnv {
  return {
    ...testEnv,
    BENCH_TOKEN: TOKEN,
    SIGNING_SECRET: "ws-bench-runtime-signing-secret",
    ...overrides,
  } as unknown as TestEnv;
}

async function callWsBench(
  method: string,
  path: string,
  options: { token?: string; body?: unknown; env?: TestEnv } = {},
) {
  const headers = new Headers();
  if (options.token !== undefined) {
    headers.set("Authorization", `Bearer ${options.token}`);
  }
  if (options.body !== undefined) {
    headers.set("Content-Type", "application/json");
  }
  const req = new Request(`https://bench.example.invalid${path}`, {
    method,
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });
  const res = await wsBenchWorker.fetch(req, (options.env ?? makeBenchEnv()) as never);
  const data = (await res.json()) as Record<string, unknown>;
  return { status: res.status, data };
}

function nextWsMessage(ws: WebSocket, timeoutMs = 3_000): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("Timed out waiting for WebSocket message"));
    }, timeoutMs);
    ws.addEventListener(
      "message",
      (event) => {
        clearTimeout(timer);
        resolve(JSON.parse(String(event.data)) as Record<string, unknown>);
      },
      { once: true },
    );
  });
}

function waitForWsClose(
  ws: WebSocket,
  timeoutMs = 3_000,
): Promise<{ code: number; reason: string }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("Timed out waiting for WebSocket close"));
    }, timeoutMs);
    ws.addEventListener(
      "close",
      (event) => {
        clearTimeout(timer);
        resolve({ code: event.code, reason: event.reason });
      },
      { once: true },
    );
  });
}

async function ageAllRoomSockets(storageEventId: string, offsetMs: number) {
  const stub = testEnv.EVENT_ROOM.getByName(storageEventId);
  await runInDurableObject(stub, (_instance, state) => {
    const now = Date.now();
    for (const socket of state.getWebSockets()) {
      const att = socket.deserializeAttachment() as Record<string, unknown> | null;
      if (att?.kind === "event") {
        socket.serializeAttachment({
          ...att,
          lastVerifiedAt: now - offsetMs,
          nextVerifyAt: now - 1,
        });
      }
    }
  });
}

describe("WebSocket revalidation and ws-bench-worker runtime", () => {
  beforeAll(async () => {
    await applyD1Migrations(testEnv.DB, testEnv.TEST_MIGRATIONS);
  });

  it("enforces Bearer auth, seeds members-only viewers, and fans out concurrent broadcasts", async () => {
    const unauth = await callWsBench("GET", "/bench/health", { token: "wrong" });
    expect(unauth.status).toBe(401);

    const healthy = await callWsBench("GET", "/bench/health", { token: TOKEN });
    expect(healthy.status).toBe(200);
    expect(healthy.data).toMatchObject({ ok: true, mode: "ws-bench" });

    const seeded = await callWsBench("POST", "/bench/seed", {
      token: TOKEN,
      body: { runId: "rt1", viewerCount: 3, membersOnly: true, reset: true },
    });
    expect(seeded.status).toBe(200);
    expect(seeded.data.ok).toBe(true);

    const event = seeded.data.event as { id: string; slug: string };
    const viewers = seeded.data.viewers as Array<{ userId: string; sessionId: string }>;
    expect(viewers).toHaveLength(3);

    const sockets: WebSocket[] = [];
    for (const viewer of viewers) {
      const wsReq = new Request(
        `https://bench.example.invalid/ws/events/${encodeURIComponent(event.slug)}?token=${encodeURIComponent(TOKEN)}&userId=${encodeURIComponent(viewer.userId)}&sessionId=${encodeURIComponent(viewer.sessionId)}`,
        { headers: { Upgrade: "websocket" } },
      );
      const upgradeRes = await wsBenchWorker.fetch(wsReq, makeBenchEnv() as never);
      expect(upgradeRes.status).toBe(101);
      const ws = upgradeRes.webSocket;
      expect(ws).toBeTruthy();
      if (!ws) return;
      const snapPromise = nextWsMessage(ws);
      ws.accept();
      expect(await snapPromise).toMatchObject({ type: "room.snapshot" });
      sockets.push(ws);
    }

    const receivedPromises = sockets.map((ws) => nextWsMessage(ws));
    const broadcast = await callWsBench("POST", "/bench/broadcast", {
      token: TOKEN,
      body: { storageEventId: event.id, eventSlug: event.slug, count: 1, startAttendeeNr: 10 },
    });
    expect(broadcast.status).toBe(200);
    expect(broadcast.data).toMatchObject({ ok: true, count: 1, totalDelivered: 3 });

    const frames = await Promise.all(receivedPromises);
    for (const frame of frames) {
      expect(frame).toMatchObject({ type: "attendee.registered", attendeeNr: 10 });
    }

    for (const ws of sockets) {
      ws.close(1000, "done");
    }
  });

  it("revalidates members-only and passcode sockets against real D1 and enforces immediate revocation", async () => {
    const db = createDb(testEnv.DB);
    const seeded = await callWsBench("POST", "/bench/seed", {
      token: TOKEN,
      body: {
        runId: "rev1",
        viewerCount: 3,
        membersOnly: true,
        passcode: "sitz-pass-v1",
        reset: false,
      },
    });
    expect(seeded.status).toBe(200);
    const event = seeded.data.event as { id: string; slug: string; passcodeHash: string };
    const viewers = seeded.data.viewers as Array<{ userId: string; sessionId: string }>;
    const [activeViewer, revokedViewer, inactiveViewer] = viewers;
    expect(activeViewer && revokedViewer && inactiveViewer).toBeTruthy();
    if (!activeViewer || !revokedViewer || !inactiveViewer) return;

    const openViewer = async (viewer: { userId: string; sessionId: string }) => {
      const wsReq = new Request(
        `https://bench.example.invalid/ws/events/${encodeURIComponent(event.slug)}?token=${encodeURIComponent(TOKEN)}&userId=${encodeURIComponent(viewer.userId)}&sessionId=${encodeURIComponent(viewer.sessionId)}&passcodeHash=${encodeURIComponent(event.passcodeHash)}`,
        { headers: { Upgrade: "websocket" } },
      );
      const upgradeRes = await wsBenchWorker.fetch(wsReq, makeBenchEnv() as never);
      expect(upgradeRes.status).toBe(101);
      const ws = upgradeRes.webSocket;
      expect(ws).toBeTruthy();
      if (!ws) throw new Error("Missing webSocket on 101 response");
      const snapPromise = nextWsMessage(ws);
      ws.accept();
      await snapPromise;
      return ws;
    };

    const activeWs = await openViewer(activeViewer);
    const revokedWs = await openViewer(revokedViewer);
    const inactiveWs = await openViewer(inactiveViewer);

    // Revoke viewer 2's session and deactivate viewer 3 in real D1.
    await db.delete(authSessions).where(eq(authSessions.id, revokedViewer.sessionId));
    await db
      .update(authUsers)
      .set({ isActive: false })
      .where(eq(authUsers.id, inactiveViewer.userId));

    // Age all three sockets past nextVerifyAt so the next broadcast revalidates them against D1.
    await ageAllRoomSockets(event.id, 70_000);

    const activeMsgPromise = nextWsMessage(activeWs);
    const revokedClosePromise = waitForWsClose(revokedWs);
    const inactiveClosePromise = waitForWsClose(inactiveWs);

    const firstBroadcast = await callWsBench("POST", "/bench/broadcast", {
      token: TOKEN,
      body: { storageEventId: event.id, eventSlug: event.slug, count: 1, startAttendeeNr: 10 },
    });
    expect(firstBroadcast.data).toMatchObject({ ok: true, totalDelivered: 1 });
    expect(await activeMsgPromise).toMatchObject({ type: "attendee.registered", attendeeNr: 10 });
    expect(await revokedClosePromise).toEqual({ code: 4401, reason: "Session revoked" });
    expect(await inactiveClosePromise).toEqual({ code: 4403, reason: "Forbidden" });

    // Rotate passcode in real D1 and verify room.invalidate forces immediate revalidation WITHOUT aging sockets!
    await db.update(events).set({ passcode: "sitz-pass-v2" }).where(eq(events.id, event.id));
    const passcodeClosePromise = waitForWsClose(activeWs);
    const stub = testEnv.EVENT_ROOM.getByName(event.id);
    expect(await stub.broadcastRoomInvalidate([event.slug])).toBe(0);
    expect(await passcodeClosePromise).toEqual({ code: 4403, reason: "Passcode changed" });

    // Reconnect active viewer with the new passcode, then unpublish event -> immediate 4404 "Event unavailable" without aging!
    const rotatedHash = await sha256Hex("sitz-pass-v2");
    const wsReq2 = new Request(
      `https://bench.example.invalid/ws/events/${encodeURIComponent(event.slug)}?token=${encodeURIComponent(TOKEN)}&userId=${encodeURIComponent(activeViewer.userId)}&sessionId=${encodeURIComponent(activeViewer.sessionId)}&passcodeHash=${encodeURIComponent(rotatedHash)}`,
      { headers: { Upgrade: "websocket" } },
    );
    const upgradeRes2 = await wsBenchWorker.fetch(wsReq2, makeBenchEnv() as never);
    expect(upgradeRes2.status).toBe(101);
    const activeWs2 = upgradeRes2.webSocket;
    expect(activeWs2).toBeTruthy();
    if (!activeWs2) return;
    const snap2 = nextWsMessage(activeWs2);
    activeWs2.accept();
    await snap2;

    await db.update(events).set({ publishedAt: null }).where(eq(events.id, event.id));
    const unpublishClosePromise = waitForWsClose(activeWs2);
    expect(await stub.broadcastRoomInvalidate([event.slug])).toBe(0);
    expect(await unpublishClosePromise).toEqual({ code: 4404, reason: "Event unavailable" });
  });

  it("exercises GET /bench/resync via getPublishedEventBySlug and counts D1 queries across prepare and batch", async () => {
    const seeded = await callWsBench("POST", "/bench/seed", {
      token: TOKEN,
      body: { runId: "resync1", viewerCount: 2, membersOnly: true, reset: false },
    });
    expect(seeded.status).toBe(200);
    const event = seeded.data.event as { id: string; slug: string };
    const viewers = seeded.data.viewers as Array<{ userId: string; sessionId: string }>;
    const viewer = viewers[0];
    expect(viewer).toBeTruthy();
    if (!viewer) return;

    // Authorized member resync succeeds and reports real D1 query volume (> 0).
    const okResync = await callWsBench(
      "GET",
      `/bench/resync?slug=${encodeURIComponent(event.slug)}&userId=${encodeURIComponent(viewer.userId)}&sessionId=${encodeURIComponent(viewer.sessionId)}`,
      { token: TOKEN },
    );
    expect(okResync.status).toBe(200);
    expect(okResync.data).toMatchObject({
      ok: true,
      slug: event.slug,
      attendeeCount: 0,
    });
    expect(typeof okResync.data.d1Queries).toBe("number");
    expect(Number(okResync.data.d1Queries)).toBeGreaterThan(0);

    // Unauthenticated resync against members-only event returns 403 requires_auth.
    const anonResync = await callWsBench(
      "GET",
      `/bench/resync?slug=${encodeURIComponent(event.slug)}`,
      { token: TOKEN },
    );
    expect(anonResync.status).toBe(403);
    expect(anonResync.data).toMatchObject({ ok: false, status: "requires_auth" });

    // Verify wrapD1WithCounter accurately counts native workerd D1 prepare + batch queries.
    const metrics = { queries: 0 };
    const countingDb = wrapD1WithCounter(testEnv.DB, metrics);
    const single = await countingDb.prepare("SELECT 1 AS n").first<{ n: number }>();
    expect(single?.n).toBe(1);
    expect(metrics.queries).toBe(1);

    const batched = await countingDb.batch([
      countingDb.prepare("SELECT 1 AS n"),
      countingDb.prepare("SELECT 2 AS n"),
    ]);
    expect(batched).toHaveLength(2);
    expect(metrics.queries).toBe(3);
  });
});
