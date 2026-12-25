export interface BenchThresholds {
  maxP95MsAt100Concurrent: number;
  maxProdP95MsAt100Concurrent: number;
  maxBillingP95MsAt100Concurrent: number;
  maxOversubscriptions: number;
  maxInvariantFailures: number;
  maxOverloadErrorsAt100: number;
  maxOtherErrors: number;
}

export interface LatencySummary {
  count: number;
  min: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
  mean: number;
}

export interface BenchResponseSample {
  status: number;
  ok: boolean;
  clientMs: number;
  serverMs: number | null;
  data: Record<string, unknown> | null;
  transportError: string | null;
}

export interface OutcomeSummary {
  totalRequests: number;
  accepted: number;
  businessRejected: number;
  httpOverloadErrors: number;
  otherErrors: number;
  authenticatedCount: number;
  rateLimitPath: string | null;
  queueMode: string | null;
  codeCounts: Record<string, number>;
  errorSamples: string[];
  wallMs: number;
  successfulReqPerSec: number;
  clientLatencyMs: LatencySummary;
  serverLatencyMs: LatencySummary;
  stageLatencyMs?: {
    preload: LatencySummary;
    rateLimit: LatencySummary;
    register: LatencySummary;
  };
}

export interface BenchCellResult {
  name?: string;
  kind?: string;
  stopReason?: string;
  error?: string;
  authMode?: string;
  billingEnabled?: boolean;
  billingDispatchDrainMs?: number;
  isStress?: boolean;
  initialExisting?: number;
  initialSeeded?: number;
  includesAvec?: boolean;
  concurrency?: number;
  maxChild?: number;
  totalRequests?: number;
  accepted?: number;
  businessRejected?: number;
  httpOverloadErrors?: number;
  otherErrors?: number;
  authenticatedCount?: number;
  idempotencyPassed?: boolean;
  codeCounts?: Record<string, number>;
  cancellations?: {
    accepted?: number;
    httpOverloadErrors?: number;
    otherErrors?: number;
  };
  clientLatencyMs?: LatencySummary;
  serverLatencyMs?: LatencySummary;
  verify?: {
    ok?: boolean;
    invariants?: {
      totalAttendees?: number;
      childAttendees?: number;
      maxChild?: number;
      oversubscribed?: boolean;
      invoiceOutbox?: {
        total?: number;
        dispatched?: number;
        pending?: number;
        failed?: number;
      };
    };
    outbox?: {
      invoiceTotal?: number;
      invoiceDispatched?: number;
      invoicePending?: number;
      invoiceFailed?: number;
    };
    failures?: string[];
  };
}

export interface BenchArmInput {
  suite?: string;
  controls?: {
    allPassed: boolean;
    controls?: Array<Record<string, unknown>>;
  };
  cells: BenchCellResult[];
}

export interface SuiteVerdict {
  passed: boolean;
  serverP95At100Ms: number | null;
  billingServerP95At100Ms: number | null;
  directServerP95At100Ms: number | null;
  clientP95At100Ms: number | null;
  serverP95At100Summary: LatencySummary | null;
  billingServerP95At100Summary: LatencySummary | null;
  directServerP95At100Summary: LatencySummary | null;
  clientP95At100Summary: LatencySummary | null;
  overloadAt100: number;
  nonStressOverloadErrors: number;
  totalOtherErrors: number;
  oversubscriptions: number;
  invariantFailures: number;
  checks: {
    controlsPassed: boolean;
    serverLatencyMeasuredOk: boolean;
    serverP95At100WithinThreshold: boolean;
    billingServerP95At100WithinThreshold: boolean;
    directServerP95At100WithinThreshold: boolean;
    clientP95At100WithinThreshold: boolean;
    zeroOversubscriptions: boolean;
    zeroInvariantFailures: boolean;
    zeroOverloadAt100: boolean;
    zeroOverloadNonStressCells: boolean;
    zeroOtherErrorsAt100: boolean;
    zeroOtherErrorsAllCells: boolean;
    idempotencyOk: boolean;
    expectedAcceptancesOk: boolean;
    rejectionReasonsOk: boolean;
    persistedCountsOk: boolean;
    authenticatedResolutionOk: boolean;
  };
  checkFailures: string[];
}

export const BENCH_THRESHOLDS: BenchThresholds;

export function getInstrumentMetadata(suite: string): Record<string, unknown>;
export function summarizeOutcomes(
  responses: readonly BenchResponseSample[],
  wallMs: number,
): OutcomeSummary;
export function evaluateSuiteVerdict(armResult: BenchArmInput): SuiteVerdict;
export function runSuiteAgainstTarget(
  options: Record<string, unknown>,
): Promise<Record<string, unknown>>;
