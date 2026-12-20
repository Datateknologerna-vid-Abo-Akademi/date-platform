import type { PlatformEnv } from "@/platform/env";
import { scrubPiiFromAlertText } from "@/platform/observability/alerts";
import {
  claimQueueJob,
  completeQueueJob,
  QUEUE_JOB_RETRY_DELAY_SECONDS,
  releaseQueueJobClaim,
} from "./idempotency";
import type { PlatformJob } from "./types";

export type QueueJobOutcome = "ack" | "retry" | { action: "retry"; delaySeconds?: number };

export interface QueueJobContext {
  env: PlatformEnv;
  messageId: string;
  messageKey: string;
}

export type QueueJobHandler<TJob extends PlatformJob> = (
  job: TJob,
  context: QueueJobContext,
) => Promise<QueueJobOutcome>;

export type IdempotentJobWorkResult =
  | "complete"
  | "retry"
  | { action: "complete"; onCompleted?: () => void }
  | { action: "retry"; delaySeconds?: number; strictRelease?: boolean };

export interface IdempotentQueueJobOptions {
  onDuplicate?: () => void;
  claimReleaseLogEvent?: string;
  claimReleaseLogMessageId?: string;
}

export function derivedOutboxId(jobType: string, messageKey: string): string {
  return `derived:${jobType}:${messageKey}`;
}

export async function releaseQueueJobClaimSafely(
  env: PlatformEnv,
  jobIdentity: { jobType: string; messageId: string },
  options?: { event?: string; logMessageId?: string },
): Promise<void> {
  try {
    await releaseQueueJobClaim(env, jobIdentity);
  } catch (releaseError) {
    console.error(
      JSON.stringify({
        level: "error",
        event: options?.event ?? "queue.claim_release_failed",
        association: env.ASSOCIATION_ID,
        ...(options?.event ? {} : { jobType: jobIdentity.jobType }),
        messageId: options?.logMessageId ?? jobIdentity.messageId,
        error: scrubPiiFromAlertText(
          releaseError instanceof Error ? releaseError.message : String(releaseError),
        ),
      }),
    );
  }
}

/**
 * Claims an idempotency marker for a queue job, executes `work`, and releases
 * or completes the marker according to the outcome so handlers do not duplicate
 * claim/release boilerplate.
 */
export async function runIdempotentQueueJob(
  context: QueueJobContext,
  jobType: string,
  work: () => Promise<IdempotentJobWorkResult>,
  options?: IdempotentQueueJobOptions,
): Promise<QueueJobOutcome> {
  const jobIdentity = { jobType, messageId: context.messageKey };
  const claim = await claimQueueJob(context.env, jobIdentity);
  if (claim === "completed") {
    options?.onDuplicate?.();
    return "ack";
  }
  if (claim === "in_progress") {
    return { action: "retry", delaySeconds: QUEUE_JOB_RETRY_DELAY_SECONDS };
  }

  let result: IdempotentJobWorkResult;
  try {
    result = await work();
  } catch (error) {
    await releaseQueueJobClaimSafely(context.env, jobIdentity, {
      event: options?.claimReleaseLogEvent,
      logMessageId: options?.claimReleaseLogMessageId,
    });
    throw error;
  }

  if (result === "retry") {
    await releaseQueueJobClaimSafely(context.env, jobIdentity, {
      event: options?.claimReleaseLogEvent,
      logMessageId: options?.claimReleaseLogMessageId,
    });
    return "retry";
  }

  if (typeof result === "object" && result !== null && result.action === "retry") {
    if (result.strictRelease) {
      await releaseQueueJobClaim(context.env, jobIdentity);
    } else {
      await releaseQueueJobClaimSafely(context.env, jobIdentity, {
        event: options?.claimReleaseLogEvent,
        logMessageId: options?.claimReleaseLogMessageId,
      });
    }
    return result.delaySeconds !== undefined
      ? { action: "retry", delaySeconds: result.delaySeconds }
      : "retry";
  }

  await completeQueueJob(context.env, jobIdentity);
  if (typeof result === "object" && result !== null && result.action === "complete") {
    result.onCompleted?.();
  }
  return "ack";
}
