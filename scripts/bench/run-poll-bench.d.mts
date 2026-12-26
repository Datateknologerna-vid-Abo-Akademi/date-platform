export interface LatencySummary {
  count: number;
  min: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
  mean: number;
}

export interface PollOutcomeSummary {
  totalRequests: number;
  accepted: number;
  businessRejected: number;
  httpOverloadErrors: number;
  otherErrors: number;
  authenticatedCount: number;
  rateLimitPath: string | null;
  codeCounts: Record<string, number>;
  errorSamples: string[];
  wallMs: number;
  successfulReqPerSec: number;
  clientLatencyMs: LatencySummary;
  serverLatencyMs: LatencySummary;
  stageLatencyMs?: {
    preload: LatencySummary;
    rateLimit: LatencySummary;
    vote: LatencySummary;
  };
}

export interface PollSuiteVerdict {
  passed: boolean;
  serverP95At100Ms: number | null;
  multiServerP95At100Ms: number | null;
  attendanceServerP95At100Ms: number | null;
  directServerP95At100Ms: number | null;
  detailServerP95At100Ms: number | null;
  clientP95At100Ms: number | null;
  overloadAt100: number;
  nonStressOverloadErrors: number;
  totalOtherErrors: number;
  duplicateVotes: number;
  secrecyViolations: number;
  voteCountDrift: number;
  invariantFailures: number;
  checks: Record<string, boolean>;
  checkFailures: string[];
}

export const POLL_BENCH_THRESHOLDS: {
  maxP95MsAt100Concurrent: number;
  maxProdP95MsAt100Concurrent: number;
  maxMultiP95MsAt100Concurrent: number;
  maxAttendanceP95MsAt100Concurrent: number;
  maxDetailP95MsAt100Concurrent: number;
  maxDuplicateVotes: number;
  maxSecrecyViolations: number;
  maxVoteCountDrift: number;
  maxInvariantFailures: number;
  maxOverloadErrorsAt100: number;
  maxOtherErrors: number;
};

export function getPollInstrumentMetadata(suite?: string): Record<string, unknown>;
export function summarizePollOutcomes(
  responses: Array<{
    status: number;
    ok: boolean;
    clientMs: number;
    serverMs: number | null;
    data: Record<string, unknown> | null;
    transportError: string | null;
  }>,
  wallMs: number,
): PollOutcomeSummary;
export function evaluatePollSuiteVerdict(armResult: Record<string, unknown>): PollSuiteVerdict;
export function runPollSuiteAgainstTarget(
  options: Record<string, unknown>,
): Promise<Record<string, unknown>>;
