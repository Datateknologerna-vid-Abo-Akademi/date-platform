export interface WsBenchCellInput {
  viewerCount?: number;
  broadcastCount?: number;
  reverifyOffsetMs?: number;
  steadySetup?: {
    requested?: number;
    connected?: number;
    failed?: number;
    passed?: boolean;
  };
  steadyFanout?: {
    targetViewers?: number;
    connectedViewers?: number;
    broadcastCount?: number;
    expectedMessages?: number;
    receivedMessages?: number;
    completenessPct?: number;
    passed?: boolean;
    timedOut?: boolean;
    d1Queries?: number | null;
  };
  reverifySetup?: {
    requested?: number;
    connected?: number;
    failed?: number;
    passed?: boolean;
  };
  reverifyBurst?: {
    targetViewers?: number;
    connectedViewers?: number;
    broadcastCount?: number;
    expectedMessages?: number;
    receivedMessages?: number;
    completenessPct?: number;
    passed?: boolean;
    timedOut?: boolean;
    d1Queries?: number | null;
  };
  reconnectStorm?: {
    targetViewers?: number;
    includesAttendeeResync?: boolean;
    initialConnected?: number;
    reconnected?: number;
    failed?: number;
    resyncOk?: number;
    resyncFailed?: number;
    resyncP95Ms?: number;
    d1Queries?: number | null;
    postRecoveryDeliveryPct?: number;
    passed?: boolean;
  };
}

export interface WsBenchReportInput {
  cells?: WsBenchCellInput[];
}

export interface WsBenchCellVerdict {
  viewerCount: number;
  passed: boolean;
  reasons: string[];
  metrics: {
    setupConnected: number;
    agedConnected: number;
    stormRecovered: number;
    steadyDeliveryPct: number;
    revalDeliveryPct: number;
    postRecoveryDeliveryPct: number;
    resyncOk: number | null;
  };
}

export interface WsBenchVerdict {
  passed: boolean;
  reasons: string[];
  cells: WsBenchCellVerdict[];
}

export function computeDeliveryCompletenessPct(
  connectedViewers: number,
  expectedMessages: number,
  receivedMessages: number,
): number;

export function evaluateWsBenchResult(report: WsBenchReportInput): WsBenchVerdict;
