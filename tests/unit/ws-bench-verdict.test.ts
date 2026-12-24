import { describe, expect, it } from "vitest";
import {
  computeDeliveryCompletenessPct,
  evaluateWsBenchResult,
} from "../../scripts/bench/run-ws-bench.mjs";

function makePassingCell(viewerCount = 50, broadcastCount = 10) {
  const expectedMessages = viewerCount * broadcastCount;
  return {
    viewerCount,
    broadcastCount,
    reverifyOffsetMs: 90_000,
    steadySetup: {
      requested: viewerCount,
      connected: viewerCount,
      failed: 0,
      passed: true,
    },
    steadyFanout: {
      targetViewers: viewerCount,
      connectedViewers: viewerCount,
      broadcastCount,
      expectedMessages,
      receivedMessages: expectedMessages,
      completenessPct: 100,
      passed: true,
      timedOut: false,
      d1Queries: 0,
    },
    reverifySetup: {
      requested: viewerCount,
      connected: viewerCount,
      failed: 0,
      passed: true,
    },
    reverifyBurst: {
      targetViewers: viewerCount,
      connectedViewers: viewerCount,
      broadcastCount,
      expectedMessages,
      receivedMessages: expectedMessages,
      completenessPct: 100,
      passed: true,
      timedOut: false,
      d1Queries: viewerCount + 1,
    },
    reconnectStorm: {
      targetViewers: viewerCount,
      includesAttendeeResync: true,
      initialConnected: viewerCount,
      reconnected: viewerCount,
      failed: 0,
      resyncOk: viewerCount,
      resyncFailed: 0,
      resyncP95Ms: 85,
      d1Queries: viewerCount * 5,
      postRecoveryDeliveryPct: 100,
      passed: true,
    },
  };
}

describe("WebSocket benchmark delivery math and verdict evaluator", () => {
  it("returns 0% delivery (never 100%) when connected viewers or expected messages are 0", () => {
    expect(computeDeliveryCompletenessPct(0, 0, 0)).toBe(0);
    expect(computeDeliveryCompletenessPct(0, 100, 0)).toBe(0);
    expect(computeDeliveryCompletenessPct(50, 0, 0)).toBe(0);
    expect(computeDeliveryCompletenessPct(50, 500, 500)).toBe(100);
    expect(computeDeliveryCompletenessPct(50, 500, 250)).toBe(50);
  });

  it("marks 0 connected viewers as 0% delivery and passed: false even if raw completenessPct is 100", () => {
    const report = {
      cells: [
        {
          viewerCount: 50,
          broadcastCount: 10,
          reverifyOffsetMs: 90_000,
          steadySetup: { requested: 50, connected: 0, failed: 50 },
          steadyFanout: {
            connectedViewers: 0,
            expectedMessages: 0,
            receivedMessages: 0,
            completenessPct: 100,
            timedOut: false,
          },
          reverifySetup: { requested: 50, connected: 0, failed: 50 },
          reverifyBurst: {
            connectedViewers: 0,
            expectedMessages: 0,
            receivedMessages: 0,
            completenessPct: 100,
            timedOut: false,
          },
          reconnectStorm: {
            initialConnected: 0,
            reconnected: 0,
            resyncOk: 0,
            postRecoveryDeliveryPct: 100,
          },
        },
      ],
    };

    const verdict = evaluateWsBenchResult(report);
    expect(verdict.passed).toBe(false);
    expect(verdict.cells).toHaveLength(1);
    expect(verdict.cells[0]?.passed).toBe(false);
    expect(verdict.cells[0]?.metrics.steadyDeliveryPct).toBe(0);
    expect(verdict.cells[0]?.metrics.revalDeliveryPct).toBe(0);
    expect(verdict.cells[0]?.metrics.postRecoveryDeliveryPct).toBe(0);
    expect(verdict.reasons.some((r) => r.includes("setupConnected 0 !== targetViewers 50"))).toBe(
      true,
    );
    expect(verdict.reasons.some((r) => r.includes("steadyDeliveryPct 0% !== 100%"))).toBe(true);
    expect(verdict.reasons.some((r) => r.includes("revalDeliveryPct 0% !== 100%"))).toBe(true);
    expect(verdict.reasons.some((r) => r.includes("stormRecovered 0 !== targetViewers 50"))).toBe(
      true,
    );
  });

  it("passes when every tier meets full viewer count, 100% delivery, and full reconnect resync", () => {
    const verdict = evaluateWsBenchResult({
      cells: [makePassingCell(50, 10), makePassingCell(100, 10), makePassingCell(200, 10)],
    });
    expect(verdict.passed).toBe(true);
    expect(verdict.reasons).toEqual([]);
    expect(verdict.cells.every((cell) => cell.passed)).toBe(true);
  });

  it("fails if any phase loses a viewer, misses delivery, or fails attendee resync", () => {
    const droppedAged = makePassingCell(100, 10);
    droppedAged.reverifySetup.connected = 99;
    droppedAged.reverifyBurst.connectedViewers = 99;
    droppedAged.reverifyBurst.expectedMessages = 990;
    droppedAged.reverifyBurst.receivedMessages = 990;

    const failedResync = makePassingCell(50, 10);
    failedResync.reconnectStorm.resyncOk = 49;

    const verdict = evaluateWsBenchResult({ cells: [droppedAged, failedResync] });
    expect(verdict.passed).toBe(false);
    expect(verdict.cells[0]?.passed).toBe(false);
    expect(verdict.cells[1]?.passed).toBe(false);
    expect(verdict.reasons.some((r) => r.includes("agedConnected 99 !== targetViewers 100"))).toBe(
      true,
    );
    expect(verdict.reasons.some((r) => r.includes("resyncOk 49 !== targetViewers 50"))).toBe(true);
  });

  it("fails when a report contains no benchmark cells", () => {
    const verdict = evaluateWsBenchResult({ cells: [] });
    expect(verdict.passed).toBe(false);
    expect(verdict.reasons).toContain("no benchmark cells recorded");
  });
});
