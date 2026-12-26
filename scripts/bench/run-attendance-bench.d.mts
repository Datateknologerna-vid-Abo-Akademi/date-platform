export interface LatencySummary {
  count: number;
  min: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
  mean: number;
}

export interface AttendanceOutcomeSummary {
  totalRequests: number;
  accepted: number;
  businessRejected: number;
  httpOverloadErrors: number;
  otherErrors: number;
  authenticatedCount: number;
  codeCounts: Record<string, number>;
  errorSamples: string[];
  wallMs: number;
  successfulReqPerSec: number;
  clientLatencyMs: LatencySummary;
  serverLatencyMs: LatencySummary;
  stageLatencyMs?: {
    preload: LatencySummary;
    checkin: LatencySummary;
  };
}

export interface AttendanceSuiteVerdict {
  passed: boolean;
  serverP95At100Ms: number | null;
  directServerP95At100Ms: number | null;
  detailServerP95At100Ms: number | null;
  clientP95At100Ms: number | null;
  overloadAt100: number;
  nonStressOverloadErrors: number;
  totalOtherErrors: number;
  duplicateConsecutiveEnters: number;
  invalidTransitions: number;
  invariantFailures: number;
  checks: Record<string, boolean>;
  checkFailures: string[];
}

export const ATTENDANCE_BENCH_THRESHOLDS: {
  maxP95MsAt100Concurrent: number;
  maxProdP95MsAt100Concurrent: number;
  maxDetailP95MsAt100Concurrent: number;
  maxDuplicateConsecutiveEnters: number;
  maxInvalidTransitions: number;
  maxInvariantFailures: number;
  maxOverloadErrorsAt100: number;
  maxOtherErrors: number;
};

export function getAttendanceInstrumentMetadata(suite?: string): Record<string, unknown>;
export function summarizeAttendanceOutcomes(
  responses: Array<{
    status: number;
    ok: boolean;
    clientMs: number;
    serverMs: number | null;
    data: Record<string, unknown> | null;
    transportError: string | null;
  }>,
  wallMs: number,
): AttendanceOutcomeSummary;
export function evaluateAttendanceSuiteVerdict(
  armResult: Record<string, unknown>,
): AttendanceSuiteVerdict;
export function runAttendanceSuiteAgainstTarget(
  options: Record<string, unknown>,
): Promise<Record<string, unknown>>;
