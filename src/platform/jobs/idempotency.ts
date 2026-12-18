import type { PlatformEnv } from "@/platform/env";

/**
 * A processing claim older than this is considered abandoned (for example after
 * a Worker crash before delivery completion) and may be taken over by a retry.
 */
export const QUEUE_JOB_CLAIM_STALE_MS = 60_000;
export const QUEUE_JOB_RETRY_DELAY_SECONDS = 30;

export type QueueJobClaimResult = "claimed" | "completed" | "in_progress";

export function queueJobIdempotencyKey(jobType: string, messageId: string): string {
  return `${jobType}:${messageId}`;
}

/**
 * Atomically claims a queue message for side-effect delivery. A completed marker
 * means the side effect already ran, a recent processing marker means another
 * delivery is in flight, and a stale processing marker can be taken over.
 */
export async function claimQueueJob(
  env: Pick<PlatformEnv, "DB">,
  input: { jobType: string; messageId: string; now?: number },
): Promise<QueueJobClaimResult> {
  const now = input.now ?? Date.now();
  const key = queueJobIdempotencyKey(input.jobType, input.messageId);
  const staleBefore = now - QUEUE_JOB_CLAIM_STALE_MS;

  const inserted = await env.DB.prepare(
    `INSERT INTO job_idempotency (key, job_type, message_id, status, created_at, updated_at)
     VALUES (?, ?, ?, 'processing', ?, ?)
     ON CONFLICT(key) DO NOTHING
     RETURNING key`,
  )
    .bind(key, input.jobType, input.messageId, now, now)
    .first<{ key: string }>();
  if (inserted) return "claimed";

  const row = await env.DB.prepare("SELECT status, updated_at FROM job_idempotency WHERE key = ?")
    .bind(key)
    .first<{ status: string; updated_at: number }>();
  if (!row) {
    const retried = await env.DB.prepare(
      `INSERT INTO job_idempotency (key, job_type, message_id, status, created_at, updated_at)
       VALUES (?, ?, ?, 'processing', ?, ?)
       ON CONFLICT(key) DO NOTHING
       RETURNING key`,
    )
      .bind(key, input.jobType, input.messageId, now, now)
      .first<{ key: string }>();
    return retried ? "claimed" : "in_progress";
  }
  if (row.status === "completed") return "completed";
  if (Number(row.updated_at) > staleBefore) return "in_progress";

  const takeover = await env.DB.prepare(
    `UPDATE job_idempotency
     SET updated_at = ?
     WHERE key = ? AND status = 'processing' AND updated_at <= ?
     RETURNING key`,
  )
    .bind(now, key, staleBefore)
    .first<{ key: string }>();
  if (takeover) return "claimed";

  const latest = await env.DB.prepare("SELECT status FROM job_idempotency WHERE key = ?")
    .bind(key)
    .first<{ status: string }>();
  return latest?.status === "completed" ? "completed" : "in_progress";
}

export async function completeQueueJob(
  env: Pick<PlatformEnv, "DB">,
  input: { jobType: string; messageId: string; now?: number },
): Promise<void> {
  const now = input.now ?? Date.now();
  const key = queueJobIdempotencyKey(input.jobType, input.messageId);
  await env.DB.prepare(
    `INSERT INTO job_idempotency (key, job_type, message_id, status, created_at, updated_at)
     VALUES (?, ?, ?, 'completed', ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       status = 'completed',
       updated_at = excluded.updated_at`,
  )
    .bind(key, input.jobType, input.messageId, now, now)
    .run();
}

/** Releases an in-flight claim after a retryable failure so the retry can send. */
export async function releaseQueueJobClaim(
  env: Pick<PlatformEnv, "DB">,
  input: { jobType: string; messageId: string },
): Promise<void> {
  const key = queueJobIdempotencyKey(input.jobType, input.messageId);
  await env.DB.prepare("DELETE FROM job_idempotency WHERE key = ? AND status = 'processing'")
    .bind(key)
    .run();
}
