#!/usr/bin/env node
/**
 * Remote Cloudflare WebSocket fan-out, 90s revalidation stampede, and jittered
 * reconnect + attendee resync storm benchmark runner for EventRegistrationRoom.
 *
 * Safety guardrails:
 *   - Ephemeral resources always use the `date-platform-bench-ws-` prefix.
 *   - Never touches production or QA Cloudflare Workers or D1 databases.
 *   - Automatically deletes the ephemeral Worker and EU D1 database in cleanup.
 *
 * Usage:
 *   # Dry run (bundles ws-bench-worker.ts and verifies Build Output v1, no remote resources):
 *   node scripts/bench/run-ws-bench.mjs --ephemeral --dry-run
 *
 *   # Full remote EU Cloudflare WebSocket benchmark (provisions, runs, cleans up):
 *   node scripts/bench/run-ws-bench.mjs --ephemeral --viewers 50,100,200 --broadcasts 10
 *
 *   # Against an already-deployed ws-bench worker:
 *   node scripts/bench/run-ws-bench.mjs --url https://...workers.dev --token <token>
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "../lib/parse-args.mjs";
import { provisionBenchWorker } from "./deploy-bench-worker.mjs";

const BENCH_DIR = path.dirname(fileURLToPath(import.meta.url));
const HARNESS_ROOT = path.resolve(BENCH_DIR, "../..");
const WS_BENCH_WORKER_ENTRY = path.join(BENCH_DIR, "ws-bench-worker.ts");
const WS_BENCH_PREFIX = "date-platform-bench-ws-";

const DEFAULT_VIEWER_LEVELS = [50, 100, 200];
const DEFAULT_BROADCASTS = 10;
const DEFAULT_REVERIFY_OFFSET_MS = 90_000;
const CONNECT_TIMEOUT_MS = 20_000;
const FANOUT_TIMEOUT_MS = 25_000;
const HTTP_TIMEOUT_MS = 30_000;

const INITIAL_BACKOFF_MS = 1_000;
const MIN_RECONNECT_DELAY_MS = 500;
const MAX_BACKOFF_MS = 30_000;

export function computeDeliveryCompletenessPct(
  connectedViewers,
  expectedMessages,
  receivedMessages,
) {
  if (
    !Number.isFinite(connectedViewers) ||
    connectedViewers <= 0 ||
    !Number.isFinite(expectedMessages) ||
    expectedMessages <= 0
  ) {
    return 0;
  }
  const safeReceived = Number.isFinite(receivedMessages) ? Math.max(0, receivedMessages) : 0;
  return Number(((Math.min(safeReceived, expectedMessages) / expectedMessages) * 100).toFixed(2));
}

function resolveBurstDeliveryPct(phase) {
  const connected = Number(phase?.connectedViewers ?? 0);
  if (!Number.isFinite(connected) || connected <= 0) {
    return 0;
  }
  if (phase?.expectedMessages !== undefined) {
    const expected = Number(phase.expectedMessages);
    const received = Number(phase?.receivedMessages ?? 0);
    return computeDeliveryCompletenessPct(connected, expected, received);
  }
  const rawPct = Number(phase?.completenessPct ?? 0);
  return Number.isFinite(rawPct) ? rawPct : 0;
}

export function evaluateWsBenchResult(report) {
  const cells = Array.isArray(report?.cells) ? report.cells : [];
  if (cells.length === 0) {
    return {
      passed: false,
      reasons: ["no benchmark cells recorded"],
      cells: [],
    };
  }

  const evaluatedCells = cells.map((cell) => {
    const targetViewers = Number(cell?.viewerCount ?? 0);
    const reasons = [];

    const setupConnected = Number(cell?.steadySetup?.connected ?? 0);
    const agedConnected = Number(
      cell?.reverifySetup?.connected ?? cell?.reverifyBurst?.connectedViewers ?? 0,
    );
    const steadyConnected = Number(cell?.steadyFanout?.connectedViewers ?? 0);
    const revalConnected = Number(cell?.reverifyBurst?.connectedViewers ?? 0);
    const stormRecovered = Number(cell?.reconnectStorm?.reconnected ?? 0);

    const steadyDeliveryPct = resolveBurstDeliveryPct(cell?.steadyFanout);
    const revalDeliveryPct = resolveBurstDeliveryPct(cell?.reverifyBurst);
    const postRecoveryDeliveryPct =
      stormRecovered > 0 && Number.isFinite(Number(cell?.reconnectStorm?.postRecoveryDeliveryPct))
        ? Number(cell.reconnectStorm.postRecoveryDeliveryPct)
        : 0;
    const hasResyncMetric = Boolean(cell?.reconnectStorm && "resyncOk" in cell.reconnectStorm);
    const resyncOk = hasResyncMetric ? Number(cell.reconnectStorm.resyncOk ?? 0) : null;

    if (!Number.isFinite(targetViewers) || targetViewers <= 0) {
      reasons.push(`invalid targetViewers (${targetViewers})`);
    }
    if (setupConnected !== targetViewers) {
      reasons.push(`setupConnected ${setupConnected} !== targetViewers ${targetViewers}`);
    }
    if (steadyConnected !== targetViewers) {
      reasons.push(`steadyConnected ${steadyConnected} !== targetViewers ${targetViewers}`);
    }
    if (steadyDeliveryPct !== 100) {
      reasons.push(`steadyDeliveryPct ${steadyDeliveryPct}% !== 100%`);
    }
    if (cell?.steadyFanout?.timedOut) {
      reasons.push("steadyFanout timed out");
    }
    if (agedConnected !== targetViewers) {
      reasons.push(`agedConnected ${agedConnected} !== targetViewers ${targetViewers}`);
    }
    if (revalConnected !== targetViewers) {
      reasons.push(`revalConnected ${revalConnected} !== targetViewers ${targetViewers}`);
    }
    if (revalDeliveryPct !== 100) {
      reasons.push(`revalDeliveryPct ${revalDeliveryPct}% !== 100%`);
    }
    if (cell?.reverifyBurst?.timedOut) {
      reasons.push("reverifyBurst timed out");
    }
    if (stormRecovered !== targetViewers) {
      reasons.push(`stormRecovered ${stormRecovered} !== targetViewers ${targetViewers}`);
    }
    if (postRecoveryDeliveryPct !== 100) {
      reasons.push(`postRecoveryDeliveryPct ${postRecoveryDeliveryPct}% !== 100%`);
    }
    if (resyncOk !== null && resyncOk !== targetViewers) {
      reasons.push(`resyncOk ${resyncOk} !== targetViewers ${targetViewers}`);
    }

    return {
      viewerCount: targetViewers,
      passed: reasons.length === 0,
      reasons,
      metrics: {
        setupConnected,
        agedConnected,
        stormRecovered,
        steadyDeliveryPct,
        revalDeliveryPct,
        postRecoveryDeliveryPct,
        resyncOk,
      },
    };
  });

  const allReasons = evaluatedCells.flatMap((entry) =>
    entry.reasons.map((reason) => `[${entry.viewerCount} viewers] ${reason}`),
  );

  return {
    passed: allReasons.length === 0,
    reasons: allReasons,
    cells: evaluatedCells,
  };
}

function computeReconnectDelayMs(backoffMs = INITIAL_BACKOFF_MS, randomValue = Math.random()) {
  const safeBackoff = Math.min(MAX_BACKOFF_MS, Math.max(MIN_RECONNECT_DELAY_MS, backoffMs));
  const clampedRand = Math.min(1, Math.max(0, randomValue));
  const jittered = Math.round(safeBackoff * (0.5 + clampedRand * 0.5));
  return Math.min(MAX_BACKOFF_MS, Math.max(MIN_RECONNECT_DELAY_MS, jittered));
}

function percentile(sortedValues, p) {
  if (sortedValues.length === 0) return 0;
  const idx = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.ceil((p / 100) * sortedValues.length) - 1),
  );
  return Number(sortedValues[idx].toFixed(2));
}

function summarizeLatency(values) {
  if (values.length === 0) {
    return { count: 0, min: 0, p50: 0, p95: 0, p99: 0, max: 0, mean: 0 };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    count: sorted.length,
    min: Number(sorted[0].toFixed(2)),
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99),
    max: Number(sorted[sorted.length - 1].toFixed(2)),
    mean: Number((sum / sorted.length).toFixed(2)),
  };
}

function toWsBaseUrl(httpBaseUrl) {
  const normalized = httpBaseUrl.replace(/\/+$/, "");
  if (normalized.startsWith("https://")) {
    return `wss://${normalized.slice("https://".length)}`;
  }
  if (normalized.startsWith("http://")) {
    return `ws://${normalized.slice("http://".length)}`;
  }
  return normalized;
}

async function benchRequest(baseUrl, token, method, routePath, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
  const startedAt = performance.now();
  try {
    const response = await fetch(`${baseUrl}${routePath}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal,
    });
    const clientMs = Number((performance.now() - startedAt).toFixed(2));
    const text = await response.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = { rawText: text.slice(0, 300) };
    }
    return { status: response.status, ok: response.ok, clientMs, data, transportError: null };
  } catch (error) {
    return {
      status: 0,
      ok: false,
      clientMs: Number((performance.now() - startedAt).toFixed(2)),
      data: null,
      transportError: error instanceof Error ? error.message : String(error),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function runControls(baseUrl, token) {
  const unauth = await benchRequest(baseUrl, "invalid-bench-token", "GET", "/bench/health");
  if (unauth.status !== 401) {
    throw new Error(`Negative auth control failed: expected HTTP 401, got ${unauth.status}`);
  }
  const health = await benchRequest(baseUrl, token, "GET", "/bench/health");
  if (!health.ok || !health.data?.ok) {
    throw new Error(`Health control failed: HTTP ${health.status} ${JSON.stringify(health.data)}`);
  }
  return {
    authRejectsInvalidToken: true,
    healthOk: true,
    mode: health.data.mode,
  };
}

/**
 * Opens a real WebSocket client and resolves once the connection is open and
 * the initial `room.snapshot` frame arrives.
 */
function openViewerSocket({
  wsBaseUrl,
  token,
  eventSlug,
  viewer,
  initialLastVerifiedOffsetMs = 0,
  forceDue = false,
}) {
  const params = new URLSearchParams({
    token,
    userId: viewer.userId,
    sessionId: viewer.sessionId,
  });
  if (initialLastVerifiedOffsetMs > 0) {
    params.set("initialLastVerifiedOffsetMs", String(initialLastVerifiedOffsetMs));
  }
  if (forceDue) {
    params.set("forceDue", "1");
  }
  const url = `${wsBaseUrl}/ws/events/${encodeURIComponent(eventSlug)}?${params.toString()}`;
  const startedAt = performance.now();

  return new Promise((resolve) => {
    let settled = false;
    let openedAt = null;
    let ws = null;
    const receivedFrames = [];
    const frameListeners = new Set();
    const closeListeners = new Set();
    const closes = [];

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const timer = setTimeout(() => {
      try {
        ws?.close();
      } catch {
        // Ignore close errors during timeout.
      }
      finish({
        ok: false,
        viewer,
        setupMs: Number((performance.now() - startedAt).toFixed(2)),
        error: "connect timeout",
        client: null,
      });
    }, CONNECT_TIMEOUT_MS);

    try {
      ws = new WebSocket(url);
    } catch (error) {
      finish({
        ok: false,
        viewer,
        setupMs: Number((performance.now() - startedAt).toFixed(2)),
        error: error instanceof Error ? error.message : String(error),
        client: null,
      });
      return;
    }

    const client = {
      ws,
      viewer,
      receivedFrames,
      closes,
      onBroadcast(fn) {
        frameListeners.add(fn);
        return () => frameListeners.delete(fn);
      },
      onClose(fn) {
        closeListeners.add(fn);
        return () => closeListeners.delete(fn);
      },
      close() {
        try {
          if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
            ws.close(1000, "bench done");
          }
        } catch {
          // Ignore close errors.
        }
      },
    };

    ws.addEventListener("open", () => {
      openedAt = performance.now();
    });

    ws.addEventListener("message", (event) => {
      const receivedAt = performance.now();
      let parsed = null;
      try {
        parsed = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (parsed?.type === "room.snapshot" && !settled) {
        finish({
          ok: true,
          viewer,
          setupMs: Number((receivedAt - startedAt).toFixed(2)),
          openMs: openedAt !== null ? Number((openedAt - startedAt).toFixed(2)) : null,
          error: null,
          client,
        });
        return;
      }
      if (parsed?.type === "attendee.registered") {
        const entry = {
          attendeeNr: parsed.attendeeNr,
          receivedAt,
          timestamp: parsed.timestamp,
        };
        receivedFrames.push(entry);
        for (const listener of frameListeners) {
          listener(entry);
        }
      }
    });

    ws.addEventListener("error", () => {
      if (!settled) {
        finish({
          ok: false,
          viewer,
          setupMs: Number((performance.now() - startedAt).toFixed(2)),
          error: "websocket error",
          client: null,
        });
      }
    });

    ws.addEventListener("close", (event) => {
      const closeInfo = {
        code: event.code,
        reason: event.reason,
        closedAt: performance.now(),
      };
      closes.push(closeInfo);
      for (const listener of closeListeners) {
        listener(closeInfo);
      }
      if (!settled) {
        finish({
          ok: false,
          viewer,
          setupMs: Number((performance.now() - startedAt).toFixed(2)),
          error: `closed before snapshot (${event.code} ${event.reason || ""})`.trim(),
          client: null,
        });
      }
    });
  });
}

async function openViewerPool({
  wsBaseUrl,
  token,
  eventSlug,
  viewers,
  initialLastVerifiedOffsetMs = 0,
  forceDue = false,
}) {
  const startedAt = performance.now();
  const outcomes = await Promise.all(
    viewers.map((viewer) =>
      openViewerSocket({
        wsBaseUrl,
        token,
        eventSlug,
        viewer,
        initialLastVerifiedOffsetMs,
        forceDue,
      }),
    ),
  );
  const wallMs = Number((performance.now() - startedAt).toFixed(2));
  const clients = outcomes.filter((o) => o.ok && o.client).map((o) => o.client);
  const failed = outcomes.filter((o) => !o.ok);
  const setupLatencies = outcomes.filter((o) => o.ok).map((o) => o.setupMs);

  return {
    requested: viewers.length,
    connected: clients.length,
    failed: failed.length,
    errorSamples: failed.slice(0, 5).map((f) => f.error),
    wallMs,
    setupLatencyMs: summarizeLatency(setupLatencies),
    clients,
  };
}

function closeAllClients(clients) {
  for (const client of clients) {
    client.close();
  }
}

async function runBroadcastBurst({
  baseUrl,
  token,
  storageEventId,
  eventSlug,
  clients,
  targetViewers = clients.length,
  broadcastCount,
  startAttendeeNr,
}) {
  const expectedNrs = new Set(
    Array.from({ length: broadcastCount }, (_, i) => startAttendeeNr + i * 10),
  );
  const expectedTotalMessages = clients.length * broadcastCount;
  const receivedByClient = new Map();
  const endToEndLatencies = [];
  const unexpectedCloses = [];
  let totalReceived = 0;
  let burstStartedAt = 0;

  if (clients.length === 0 || expectedTotalMessages === 0) {
    return {
      targetViewers,
      connectedViewers: clients.length,
      broadcastCount,
      expectedMessages: expectedTotalMessages,
      receivedMessages: 0,
      completenessPct: 0,
      passed: false,
      timedOut: false,
      unexpectedCloseCount: 0,
      unexpectedCloseSamples: [],
      d1Queries: 0,
      serverTotalMs: 0,
      serverReportedDelivered: 0,
      serverCallLatencyMs: summarizeLatency([]),
      clientWallMs: 0,
      endToEndLatencyMs: summarizeLatency([]),
    };
  }

  let resolveWait = null;
  const allReceivedPromise = new Promise((resolve) => {
    resolveWait = resolve;
  });

  const unsubscribers = [];
  for (const client of clients) {
    const seen = new Set();
    receivedByClient.set(client, seen);
    unsubscribers.push(
      client.onBroadcast((frame) => {
        if (!expectedNrs.has(frame.attendeeNr) || seen.has(frame.attendeeNr)) return;
        seen.add(frame.attendeeNr);
        totalReceived++;
        if (burstStartedAt > 0) {
          endToEndLatencies.push(Math.max(0, frame.receivedAt - burstStartedAt));
        }
        if (totalReceived >= expectedTotalMessages && resolveWait) {
          resolveWait("complete");
        }
      }),
    );
    unsubscribers.push(
      client.onClose((info) => {
        unexpectedCloses.push(info);
      }),
    );
  }

  await benchRequest(baseUrl, token, "POST", "/bench/reset-metrics", { storageEventId });

  burstStartedAt = performance.now();
  const broadcastRes = await benchRequest(baseUrl, token, "POST", "/bench/broadcast", {
    storageEventId,
    eventSlug,
    count: broadcastCount,
    startAttendeeNr,
  });

  if (!broadcastRes.ok || !broadcastRes.data?.ok) {
    for (const unsub of unsubscribers) unsub();
    throw new Error(
      `Broadcast request failed: HTTP ${broadcastRes.status} ${JSON.stringify(broadcastRes.data)}`,
    );
  }

  let waitResult = "complete";
  if (totalReceived < expectedTotalMessages) {
    let timeoutId = null;
    waitResult = await Promise.race([
      allReceivedPromise,
      new Promise((resolve) => {
        timeoutId = setTimeout(() => resolve("timeout"), FANOUT_TIMEOUT_MS);
      }),
    ]);
    if (timeoutId) clearTimeout(timeoutId);
  }

  const wallMs = Number((performance.now() - burstStartedAt).toFixed(2));
  for (const unsub of unsubscribers) unsub();

  const completenessPct = computeDeliveryCompletenessPct(
    clients.length,
    expectedTotalMessages,
    totalReceived,
  );
  const passed =
    clients.length > 0 &&
    clients.length === targetViewers &&
    expectedTotalMessages > 0 &&
    completenessPct === 100 &&
    waitResult !== "timeout" &&
    unexpectedCloses.length === 0;

  return {
    targetViewers,
    connectedViewers: clients.length,
    broadcastCount,
    expectedMessages: expectedTotalMessages,
    receivedMessages: totalReceived,
    completenessPct,
    passed,
    timedOut: waitResult === "timeout",
    unexpectedCloseCount: unexpectedCloses.length,
    unexpectedCloseSamples: unexpectedCloses.slice(0, 5),
    d1Queries: typeof broadcastRes.data.d1Queries === "number" ? broadcastRes.data.d1Queries : null,
    serverTotalMs: broadcastRes.data.totalServerMs,
    serverReportedDelivered: broadcastRes.data.totalDelivered,
    serverCallLatencyMs: summarizeLatency(broadcastRes.data.callServerMs ?? []),
    clientWallMs: wallMs,
    endToEndLatencyMs: summarizeLatency(endToEndLatencies),
  };
}

async function runReconnectStorm({
  baseUrl,
  wsBaseUrl,
  token,
  storageEventId,
  eventSlug,
  clients,
  targetViewers = clients.length,
  startAttendeeNr,
}) {
  if (clients.length === 0) {
    return {
      targetViewers,
      includesAttendeeResync: true,
      initialConnected: 0,
      serverClosed: 0,
      clientObservedDrops: 0,
      reconnected: 0,
      failed: targetViewers,
      errorSamples: ["no initial connected clients"],
      jitterDelayMs: summarizeLatency([]),
      reconnectSetupLatencyMs: summarizeLatency([]),
      resyncOk: 0,
      resyncFailed: targetViewers,
      resyncErrorSamples: ["no initial connected clients"],
      resyncLatencyMs: summarizeLatency([]),
      resyncP95Ms: 0,
      d1QueriesDo: 0,
      d1QueriesResync: 0,
      d1Queries: 0,
      recoveryWallMs: 0,
      postRecoveryDeliveryPct: 0,
      passed: false,
    };
  }

  await benchRequest(baseUrl, token, "POST", "/bench/reset-metrics", { storageEventId });

  const stormStartedAt = performance.now();
  let droppedCount = 0;

  const reconnectPromises = clients.map(
    (client) =>
      new Promise((resolve) => {
        let handled = false;
        const jitterDelayMs = computeReconnectDelayMs(INITIAL_BACKOFF_MS);
        const timer = setTimeout(() => {
          if (handled) return;
          handled = true;
          resolve({
            ok: false,
            jitterDelayMs,
            reconnectMs: null,
            error: "close event timeout",
            client: null,
            resyncOk: false,
            resyncMs: null,
            resyncD1Queries: 0,
            resyncError: "skipped (reconnect did not run)",
          });
        }, CONNECT_TIMEOUT_MS);

        client.onClose(() => {
          if (handled) return;
          handled = true;
          droppedCount++;
          clearTimeout(timer);
          setTimeout(async () => {
            const reconnected = await openViewerSocket({
              wsBaseUrl,
              token,
              eventSlug,
              viewer: client.viewer,
            });
            if (!reconnected.ok || !reconnected.client) {
              resolve({
                ok: false,
                jitterDelayMs,
                reconnectMs: reconnected.setupMs,
                error: reconnected.error,
                client: null,
                resyncOk: false,
                resyncMs: null,
                resyncD1Queries: 0,
                resyncError: "skipped (reconnect failed)",
              });
              return;
            }

            // Mirror useLiveAttendees: on reconnect open, resync the canonical attendee list via getPublishedEventBySlug.
            const resyncParams = new URLSearchParams({
              slug: eventSlug,
              userId: client.viewer.userId,
              sessionId: client.viewer.sessionId,
            });
            const resyncRes = await benchRequest(
              baseUrl,
              token,
              "GET",
              `/bench/resync?${resyncParams.toString()}`,
            );
            const resyncOk = Boolean(resyncRes.ok && resyncRes.data?.ok);
            const resyncD1Queries =
              typeof resyncRes.data?.d1Queries === "number" ? resyncRes.data.d1Queries : 0;

            resolve({
              ok: true,
              jitterDelayMs,
              reconnectMs: reconnected.setupMs,
              error: null,
              client: reconnected.client,
              resyncOk,
              resyncMs: resyncRes.clientMs,
              resyncD1Queries,
              resyncError: resyncOk
                ? null
                : (resyncRes.transportError ??
                  `HTTP ${resyncRes.status} ${JSON.stringify(resyncRes.data)}`),
            });
          }, jitterDelayMs);
        });
      }),
  );

  const disconnectRes = await benchRequest(baseUrl, token, "POST", "/bench/disconnect-all", {
    storageEventId,
    code: 1012,
    reason: "Bench reconnect storm",
  });
  if (!disconnectRes.ok || !disconnectRes.data?.ok) {
    throw new Error(
      `Disconnect-all failed: HTTP ${disconnectRes.status} ${JSON.stringify(disconnectRes.data)}`,
    );
  }

  const outcomes = await Promise.all(reconnectPromises);
  const recoveryWallMs = Number((performance.now() - stormStartedAt).toFixed(2));
  const metricsRes = await benchRequest(
    baseUrl,
    token,
    "GET",
    `/bench/metrics?storageEventId=${encodeURIComponent(storageEventId)}`,
  );
  const d1QueriesDo =
    metricsRes.ok && typeof metricsRes.data?.d1Queries === "number"
      ? metricsRes.data.d1Queries
      : null;

  const reconnectedClients = outcomes.filter((o) => o.ok && o.client).map((o) => o.client);
  const failed = outcomes.filter((o) => !o.ok);
  const resyncSucceeded = outcomes.filter((o) => o.resyncOk);
  const resyncFailedList = outcomes.filter((o) => !o.resyncOk);
  const resyncLatencies = resyncSucceeded
    .filter((o) => typeof o.resyncMs === "number")
    .map((o) => o.resyncMs);
  const resyncLatencySummary = summarizeLatency(resyncLatencies);
  const d1QueriesResync = outcomes.reduce((sum, o) => sum + (o.resyncD1Queries ?? 0), 0);
  const d1Queries = (d1QueriesDo ?? 0) + d1QueriesResync;

  const postRecoveryBroadcast = await runBroadcastBurst({
    baseUrl,
    token,
    storageEventId,
    eventSlug,
    clients: reconnectedClients,
    targetViewers,
    broadcastCount: 1,
    startAttendeeNr,
  });

  closeAllClients(reconnectedClients);

  const passed =
    clients.length === targetViewers &&
    reconnectedClients.length === targetViewers &&
    resyncSucceeded.length === targetViewers &&
    postRecoveryBroadcast.completenessPct === 100 &&
    postRecoveryBroadcast.passed;

  return {
    targetViewers,
    includesAttendeeResync: true,
    initialConnected: clients.length,
    serverClosed: disconnectRes.data.closed,
    clientObservedDrops: droppedCount,
    reconnected: reconnectedClients.length,
    failed: failed.length,
    errorSamples: failed.slice(0, 5).map((f) => f.error),
    jitterDelayMs: summarizeLatency(outcomes.map((o) => o.jitterDelayMs)),
    reconnectSetupLatencyMs: summarizeLatency(
      outcomes.filter((o) => o.ok && o.reconnectMs !== null).map((o) => o.reconnectMs),
    ),
    resyncOk: resyncSucceeded.length,
    resyncFailed: resyncFailedList.length,
    resyncErrorSamples: resyncFailedList.slice(0, 5).map((f) => f.resyncError),
    resyncLatencyMs: resyncLatencySummary,
    resyncP95Ms: resyncLatencySummary.p95,
    d1QueriesDo,
    d1QueriesResync,
    d1Queries,
    recoveryWallMs,
    postRecoveryDeliveryPct: postRecoveryBroadcast.completenessPct,
    passed,
  };
}

async function runCell({ baseUrl, token, viewerCount, broadcastCount, reverifyOffsetMs }) {
  const wsBaseUrl = toWsBaseUrl(baseUrl);
  const runId = `${viewerCount}_${crypto.randomBytes(3).toString("hex")}`;

  console.log(
    `\n[ws-bench] Seeding members-only event + ${viewerCount} authenticated viewers (run ${runId}) ...`,
  );
  const seedRes = await benchRequest(baseUrl, token, "POST", "/bench/seed", {
    runId,
    viewerCount,
    membersOnly: true,
    reset: true,
  });
  if (!seedRes.ok || !seedRes.data?.ok) {
    throw new Error(`Seed failed: HTTP ${seedRes.status} ${JSON.stringify(seedRes.data)}`);
  }

  const { event, viewers } = seedRes.data;

  // 1. Steady-state connection setup + concurrent broadcast fan-out.
  console.log(`[ws-bench] [${viewerCount} viewers] Opening steady-state WebSockets ...`);
  const steadyPool = await openViewerPool({
    wsBaseUrl,
    token,
    eventSlug: event.slug,
    viewers,
  });
  let steadyFanout = null;
  try {
    console.log(
      `[ws-bench] [${viewerCount} viewers] Connected ${steadyPool.connected}/${steadyPool.requested} (p95 ${steadyPool.setupLatencyMs.p95}ms). Firing ${broadcastCount} concurrent broadcasts ...`,
    );
    steadyFanout = await runBroadcastBurst({
      baseUrl,
      token,
      storageEventId: event.id,
      eventSlug: event.slug,
      clients: steadyPool.clients,
      targetViewers: viewerCount,
      broadcastCount,
      startAttendeeNr: 10,
    });
  } finally {
    closeAllClients(steadyPool.clients);
  }

  await new Promise((resolve) => setTimeout(resolve, 500));

  // 2. Simultaneous aged-socket revalidation burst (default 90s, strictly past the 60s window for every socket).
  console.log(
    `[ws-bench] [${viewerCount} viewers] Opening aged WebSockets (offset=${reverifyOffsetMs}ms) ...`,
  );
  const reverifyPool = await openViewerPool({
    wsBaseUrl,
    token,
    eventSlug: event.slug,
    viewers,
    initialLastVerifiedOffsetMs: reverifyOffsetMs,
  });

  let reverifyFanout = null;
  let reconnectStorm = null;
  try {
    console.log(
      `[ws-bench] [${viewerCount} viewers] Connected ${reverifyPool.connected}/${reverifyPool.requested} aged sockets. Firing ${broadcastCount} concurrent broadcasts into ${reverifyOffsetMs}ms-aged room ...`,
    );
    reverifyFanout = await runBroadcastBurst({
      baseUrl,
      token,
      storageEventId: event.id,
      eventSlug: event.slug,
      clients: reverifyPool.clients,
      targetViewers: viewerCount,
      broadcastCount,
      startAttendeeNr: 10 + broadcastCount * 10,
    });

    // 3. Reconnect storm recovery with equal-jitter reconnects + real getPublishedEventBySlug attendee resync.
    console.log(
      `[ws-bench] [${viewerCount} viewers] Triggering simultaneous disconnect + jittered reconnect + attendee resync storm ...`,
    );
    reconnectStorm = await runReconnectStorm({
      baseUrl,
      wsBaseUrl,
      token,
      storageEventId: event.id,
      eventSlug: event.slug,
      clients: reverifyPool.clients,
      targetViewers: viewerCount,
      startAttendeeNr: 10 + broadcastCount * 20,
    });
  } finally {
    closeAllClients(reverifyPool.clients);
  }

  return {
    viewerCount,
    broadcastCount,
    reverifyOffsetMs,
    steadySetup: {
      requested: steadyPool.requested,
      connected: steadyPool.connected,
      failed: steadyPool.failed,
      passed: steadyPool.connected === viewerCount && steadyPool.connected > 0,
      wallMs: steadyPool.wallMs,
      latencyMs: steadyPool.setupLatencyMs,
      errorSamples: steadyPool.errorSamples,
    },
    steadyFanout,
    reverifySetup: {
      requested: reverifyPool.requested,
      connected: reverifyPool.connected,
      failed: reverifyPool.failed,
      passed: reverifyPool.connected === viewerCount && reverifyPool.connected > 0,
      wallMs: reverifyPool.wallMs,
      latencyMs: reverifyPool.setupLatencyMs,
      errorSamples: reverifyPool.errorSamples,
    },
    reverifyBurst: reverifyFanout,
    reconnectStorm,
  };
}

function parseIntList(raw, fallback) {
  if (typeof raw !== "string" || !raw.trim()) return fallback;
  const parsed = raw
    .split(",")
    .map((part) => Number.parseInt(part.trim(), 10))
    .filter((n) => Number.isFinite(n) && n > 0);
  return parsed.length > 0 ? parsed : fallback;
}

function printSummaryTable(cells, verdict) {
  const offsetSec = Math.round((cells[0]?.reverifyOffsetMs ?? DEFAULT_REVERIFY_OFFSET_MS) / 1000);
  console.log("\n=== Remote EU Cloudflare WebSocket Benchmark Summary ===");
  console.log(
    "Note: Reconnect storm exercises both WSS reconnect (equal jitter) and real GET /bench/resync (getPublishedEventBySlug).",
  );
  const header = [
    "Viewers",
    "Setup OK",
    "Steady Deliv%",
    "Steady p50/p95/p99",
    "Steady D1Q",
    `${offsetSec}s Reval Deliv%`,
    `${offsetSec}s Reval Srv/p95`,
    `${offsetSec}s Reval D1Q`,
    "Storm Recov",
    "Resync OK / p95",
    "Storm D1Q",
    "Verdict",
  ];
  console.log(header.join(" | "));
  console.log(header.map((col) => "-".repeat(col.length)).join("-|-"));
  cells.forEach((cell, index) => {
    const cellVerdict = verdict?.cells?.[index];
    const row = [
      String(cell.viewerCount),
      `${cell.steadySetup.connected}/${cell.steadySetup.requested}`,
      `${cell.steadyFanout.completenessPct}%`,
      `${cell.steadyFanout.endToEndLatencyMs.p50}/${cell.steadyFanout.endToEndLatencyMs.p95}/${cell.steadyFanout.endToEndLatencyMs.p99}ms`,
      String(cell.steadyFanout.d1Queries ?? "n/a"),
      `${cell.reverifyBurst.completenessPct}%`,
      `${cell.reverifyBurst.serverTotalMs}ms/${cell.reverifyBurst.endToEndLatencyMs.p95}ms`,
      String(cell.reverifyBurst.d1Queries ?? "n/a"),
      `${cell.reconnectStorm.reconnected}/${cell.viewerCount} in ${cell.reconnectStorm.recoveryWallMs}ms`,
      `${cell.reconnectStorm.resyncOk}/${cell.viewerCount} / ${cell.reconnectStorm.resyncP95Ms}ms`,
      String(cell.reconnectStorm.d1Queries ?? "n/a"),
      cellVerdict?.passed ? "PASS" : "FAIL",
    ];
    console.log(row.join(" | "));
  });
  if (verdict && !verdict.passed) {
    console.error("\n[ws-bench] FAILED verdict reasons:");
    for (const reason of verdict.reasons) {
      console.error(`  - ${reason}`);
    }
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const ephemeral = Boolean(args.ephemeral);
  const dryRun = Boolean(args["dry-run"]);
  const worktreePath = typeof args.worktree === "string" ? args.worktree : HARNESS_ROOT;
  const profile = typeof args.profile === "string" ? args.profile : undefined;
  const outputPath = typeof args.output === "string" ? args.output : null;
  const viewerLevels = parseIntList(args.viewers, DEFAULT_VIEWER_LEVELS);
  const broadcastCount =
    typeof args.broadcasts === "string"
      ? Math.max(1, Number.parseInt(args.broadcasts, 10) || DEFAULT_BROADCASTS)
      : DEFAULT_BROADCASTS;
  const reverifyOffsetMs =
    typeof args["reverify-offset-ms"] === "string"
      ? Math.max(
          1_000,
          Number.parseInt(args["reverify-offset-ms"], 10) || DEFAULT_REVERIFY_OFFSET_MS,
        )
      : DEFAULT_REVERIFY_OFFSET_MS;

  let baseUrl = typeof args.url === "string" ? args.url.replace(/\/+$/, "") : null;
  let token = typeof args.token === "string" ? args.token : null;
  let deployment = null;

  const handleSignal = (signal) => {
    console.error(`\n[ws-bench] Received ${signal}; cleaning up ephemeral resources ...`);
    deployment?.cleanup();
    process.exit(130);
  };
  process.on("SIGINT", handleSignal);
  process.on("SIGTERM", handleSignal);

  try {
    if (ephemeral || dryRun) {
      deployment = await provisionBenchWorker({
        worktreePath,
        label: "fanout",
        dryRun,
        profile,
        workerEntry: WS_BENCH_WORKER_ENTRY,
        prefix: WS_BENCH_PREFIX,
      });
      if (dryRun) {
        console.log("[ws-bench] Dry run succeeded.");
        return;
      }
      baseUrl = deployment.url;
      token = deployment.token;
    }

    if (!baseUrl || !token) {
      throw new Error(
        "Provide --ephemeral (to provision and tear down an ephemeral EU Worker) or --url <url> --token <token>.",
      );
    }

    console.log(`[ws-bench] Running negative/health controls against ${baseUrl} ...`);
    const controls = await runControls(baseUrl, token);

    const cells = [];
    for (const viewerCount of viewerLevels) {
      const cell = await runCell({
        baseUrl,
        token,
        viewerCount,
        broadcastCount,
        reverifyOffsetMs,
      });
      cells.push(cell);
    }

    const report = {
      generatedAt: new Date().toISOString(),
      target: {
        url: baseUrl,
        workerName: deployment?.workerName ?? null,
        dbName: deployment?.dbName ?? null,
      },
      config: {
        viewerLevels,
        broadcastCount,
        reverifyOffsetMs,
        stormIncludesAttendeeResync: true,
      },
      controls,
      cells,
    };
    const verdict = evaluateWsBenchResult(report);
    report.verdict = verdict;

    printSummaryTable(cells, verdict);

    if (outputPath) {
      fs.mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true });
      fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
      console.log(`\n[ws-bench] Wrote JSON report to ${outputPath}`);
    }

    if (!verdict.passed) {
      process.exitCode = 1;
    }
  } finally {
    process.off("SIGINT", handleSignal);
    process.off("SIGTERM", handleSignal);
    if (deployment) {
      console.log("[ws-bench] Cleaning up ephemeral EU Worker + D1 database ...");
      deployment.cleanup();
    }
  }
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isDirectRun) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
