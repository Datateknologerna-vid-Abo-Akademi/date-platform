import { and, eq, lt, or } from "drizzle-orm";
import type { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { notifyOperationalAlert, scrubPiiFromAlertText } from "@/platform/observability/alerts";
import { enqueueJob } from "./producer";
import { jobOutbox } from "./schema";
import { type PlatformJob, PlatformJobSchema } from "./types";

/** Lease duration held by a cron worker while dispatching a pending outbox row. */
export const OUTBOX_CRON_CLAIM_LEASE_MS = 60_000;

/** Total dispatch attempts (fast path + cron retries) before marking a row permanently failed. */
export const OUTBOX_MAX_ATTEMPTS = 10;

export const OUTBOX_DISPATCHED_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export const OUTBOX_FAILED_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

const OUTBOX_SQL_CHUNK_SIZE = 50;
const OUTBOX_QUEUE_BATCH_SIZE = 100;
/**
 * Conservative total UTF-8 byte budget per Cloudflare Queues `sendBatch` call.
 * Cloudflare defines Queue limits in decimal KB: 256,000 B total per `sendBatch`
 * and 128,000 B per individual message. Reserving 16,000 B headroom and 128 B
 * per-message framing overhead keeps batches safely below the wire limit.
 */
export const OUTBOX_QUEUE_MAX_BATCH_BYTES = 240_000;
export const OUTBOX_QUEUE_MAX_MESSAGE_BYTES = 128_000;
const OUTBOX_QUEUE_MESSAGE_OVERHEAD_BYTES = 128;
const OUTBOX_FALLBACK_SEND_CONCURRENCY = 25;
const TEXT_ENCODER = new TextEncoder();

function estimateQueueMessageBytes(job: PlatformJob): number {
  return TEXT_ENCODER.encode(JSON.stringify(job)).byteLength + OUTBOX_QUEUE_MESSAGE_OVERHEAD_BYTES;
}

function isQueuePayloadSizeError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  if (/rate[\s_-]*limit|too many requests|\b429\b/i.test(message)) {
    return false;
  }
  return /(?:payload|message|body|batch)[^.\n]{0,40}(?:too large|size|exceed|limit)|(?:too large|max(?:imum)?\s+(?:payload|message|batch)?\s*size|\b256\s*k?b\b|\b128\s*k?b\b|128,?000|256,?000)/i.test(
    message,
  );
}

export function computeOutboxBackoffMs(attempts: number): number {
  const exponent = Math.max(0, attempts - 1);
  return Math.min(60 * 60 * 1000, 60_000 * 2 ** exponent);
}

export interface DrainOutboxSummary {
  scanned: number;
  claimed: number;
  dispatched: number;
  retried: number;
  failed: number;
}

interface OutboxPendingRow {
  id: string;
  job_type: string;
  payload_json: string;
  attempts: number;
}

async function runStatementsBatched(
  db: D1Database,
  statements: readonly D1PreparedStatement[],
): Promise<void> {
  for (let i = 0; i < statements.length; i += OUTBOX_SQL_CHUNK_SIZE) {
    const chunk = statements.slice(i, i + OUTBOX_SQL_CHUNK_SIZE);
    if (chunk.length === 1 && chunk[0]) {
      await chunk[0].run();
    } else if (chunk.length > 1) {
      await db.batch(chunk);
    }
  }
}

function buildFailedOutboxStmt(
  db: D1Database,
  rowId: string,
  nextAttempts: number | null,
  errorText: string,
  nowMs: number,
): D1PreparedStatement {
  if (nextAttempts === null) {
    return db
      .prepare(
        `UPDATE job_outbox
         SET status = 'failed',
             payload_json = '{}',
             recipient_email = NULL,
             subject_email = NULL,
             attempts = attempts + 1,
             last_error = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .bind(errorText, nowMs, rowId);
  }
  return db
    .prepare(
      `UPDATE job_outbox
       SET status = 'failed',
           payload_json = '{}',
           recipient_email = NULL,
           subject_email = NULL,
           attempts = ?,
           last_error = ?,
           updated_at = ?
       WHERE id = ?`,
    )
    .bind(nextAttempts, errorText, nowMs, rowId);
}

function buildRetriedOutboxStmt(
  db: D1Database,
  rowId: string,
  nextAttempts: number,
  nextAttemptMs: number,
  errorText: string,
  nowMs: number,
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE job_outbox
       SET attempts = ?,
           next_attempt_at = ?,
           last_error = ?,
           updated_at = ?
       WHERE id = ?`,
    )
    .bind(nextAttempts, nextAttemptMs, errorText, nowMs, rowId);
}

/**
 * Drains overdue `pending` rows from `job_outbox` onto Cloudflare Queues.
 * Designed to run on a frequent scheduled trigger (every 5 minutes) as well as
 * the daily cron. Uses batched conditional lease claims, `JOBS.sendBatch`, and
 * batched status updates so a full drain completes in O(1) D1 and Queue round trips.
 */
export async function drainJobOutbox(
  env: PlatformEnv,
  ctx?: Pick<ExecutionContext, "waitUntil">,
  options?: { limit?: number; now?: Date },
): Promise<DrainOutboxSummary> {
  const limit = Math.min(Math.max(options?.limit ?? 100, 1), 250);
  const now = options?.now ?? new Date();
  const nowMs = now.getTime();
  const claimUntilMs = nowMs + OUTBOX_CRON_CLAIM_LEASE_MS;

  const pendingResult = await env.DB.prepare(
    `SELECT id, job_type, payload_json, attempts
     FROM job_outbox
     WHERE status = 'pending' AND next_attempt_at <= ?
     ORDER BY next_attempt_at ASC
     LIMIT ?`,
  )
    .bind(nowMs, limit)
    .all<OutboxPendingRow>();

  const rows = pendingResult.results ?? [];
  const summary: DrainOutboxSummary = {
    scanned: rows.length,
    claimed: 0,
    dispatched: 0,
    retried: 0,
    failed: 0,
  };
  if (rows.length === 0) {
    return summary;
  }

  // Batch conditional lease claims in <= 50-id chunks so overlapping cron ticks cannot race.
  const claimStmts: D1PreparedStatement[] = [];
  for (let i = 0; i < rows.length; i += OUTBOX_SQL_CHUNK_SIZE) {
    const chunkIds = rows.slice(i, i + OUTBOX_SQL_CHUNK_SIZE).map((row) => row.id);
    const placeholders = chunkIds.map(() => "?").join(", ");
    claimStmts.push(
      env.DB.prepare(
        `UPDATE job_outbox
           SET next_attempt_at = ?, updated_at = ?
           WHERE id IN (${placeholders}) AND status = 'pending' AND next_attempt_at <= ?
           RETURNING id, job_type, payload_json, attempts`,
      ).bind(claimUntilMs, nowMs, ...chunkIds, nowMs),
    );
  }

  const claimResults =
    claimStmts.length === 1 && claimStmts[0]
      ? [await claimStmts[0].all<OutboxPendingRow>()]
      : await env.DB.batch<OutboxPendingRow>(claimStmts);

  const claimedById = new Map<string, OutboxPendingRow>();
  for (const result of claimResults) {
    for (const claimedRow of result.results ?? []) {
      claimedById.set(claimedRow.id, claimedRow);
    }
  }
  const claimedRows: OutboxPendingRow[] = [];
  for (const row of rows) {
    const claimed = claimedById.get(row.id);
    if (claimed) claimedRows.push(claimed);
  }
  summary.claimed = claimedRows.length;
  if (claimedRows.length === 0) {
    return summary;
  }

  const validEntries: Array<{ row: OutboxPendingRow; parsedJob: PlatformJob }> = [];
  const failureStmts: D1PreparedStatement[] = [];

  for (const row of claimedRows) {
    try {
      const raw: unknown = JSON.parse(row.payload_json);
      const parsed = PlatformJobSchema.safeParse(raw);
      if (!parsed.success) {
        throw new Error(`Invalid outbox payload for ${row.job_type}`);
      }
      validEntries.push({ row, parsedJob: { ...parsed.data, outboxId: row.id } });
    } catch (parseError) {
      const errorText = scrubPiiFromAlertText(
        parseError instanceof Error ? parseError.message : String(parseError),
      ).slice(0, 500);
      failureStmts.push(buildFailedOutboxStmt(env.DB, row.id, null, errorText, nowMs));
      notifyOperationalAlert(
        env,
        {
          event: "outbox.job_invalid_payload",
          summary: errorText,
          fingerprint: `outbox-invalid:${row.job_type}`,
          details: { outboxId: row.id, jobType: row.job_type },
        },
        ctx,
      );
      summary.failed++;
    }
  }

  const recordDispatchFailure = (row: OutboxPendingRow, error: unknown) => {
    const nextAttempts = Number(row.attempts) + 1;
    const errorText = scrubPiiFromAlertText(
      error instanceof Error ? error.message : String(error),
    ).slice(0, 500);
    if (nextAttempts >= OUTBOX_MAX_ATTEMPTS) {
      failureStmts.push(buildFailedOutboxStmt(env.DB, row.id, nextAttempts, errorText, nowMs));
      console.error(
        JSON.stringify({
          level: "error",
          event: "outbox.job_failed_final",
          association: env.ASSOCIATION_ID,
          outboxId: row.id,
          jobType: row.job_type,
          attempts: nextAttempts,
          error: errorText,
        }),
      );
      notifyOperationalAlert(
        env,
        {
          event: "outbox.job_failed_final",
          summary: errorText,
          fingerprint: `outbox:${row.job_type}`,
          details: { outboxId: row.id, jobType: row.job_type, attempts: nextAttempts },
        },
        ctx,
      );
      summary.failed++;
    } else {
      const nextAttemptMs = nowMs + computeOutboxBackoffMs(nextAttempts);
      failureStmts.push(
        buildRetriedOutboxStmt(env.DB, row.id, nextAttempts, nextAttemptMs, errorText, nowMs),
      );
      summary.retried++;
    }
  };

  const dispatchedIds: string[] = [];
  const hasSendBatch = typeof env.JOBS.sendBatch === "function";

  const dispatchIndividually = async (
    entries: ReadonlyArray<{ row: OutboxPendingRow; parsedJob: PlatformJob }>,
  ) => {
    for (let i = 0; i < entries.length; i += OUTBOX_FALLBACK_SEND_CONCURRENCY) {
      const chunk = entries.slice(i, i + OUTBOX_FALLBACK_SEND_CONCURRENCY);
      const outcomes = await Promise.all(
        chunk.map(async (entry) => {
          try {
            await enqueueJob(env, entry.parsedJob);
            return { entry, ok: true as const };
          } catch (error) {
            return { entry, ok: false as const, error };
          }
        }),
      );
      for (const outcome of outcomes) {
        if (outcome.ok) {
          dispatchedIds.push(outcome.entry.row.id);
        } else {
          recordDispatchFailure(outcome.entry.row, outcome.error);
        }
      }
    }
  };

  if (validEntries.length === 1 && validEntries[0]) {
    const entry = validEntries[0];
    try {
      await enqueueJob(env, entry.parsedJob);
      dispatchedIds.push(entry.row.id);
    } catch (error) {
      recordDispatchFailure(entry.row, error);
    }
  } else if (validEntries.length > 1 && hasSendBatch) {
    // Partition by both message count (<= 100) and serialized UTF-8 byte budget
    // (<= 240 KiB) so large payloads never fail Cloudflare Queues' 256 KB cap.
    // Individually oversized messages (> 128 KiB) are isolated so they cannot
    // poison otherwise healthy messages in a batch.
    const sendBatches: Array<Array<{ row: OutboxPendingRow; parsedJob: PlatformJob }>> = [];
    const isolatedOversized: Array<{ row: OutboxPendingRow; parsedJob: PlatformJob }> = [];
    let currentBatch: Array<{ row: OutboxPendingRow; parsedJob: PlatformJob }> = [];
    let currentBatchBytes = 0;

    for (const entry of validEntries) {
      const msgBytes = estimateQueueMessageBytes(entry.parsedJob);
      if (msgBytes > OUTBOX_QUEUE_MAX_MESSAGE_BYTES) {
        isolatedOversized.push(entry);
        continue;
      }
      if (
        currentBatch.length >= OUTBOX_QUEUE_BATCH_SIZE ||
        (currentBatch.length > 0 && currentBatchBytes + msgBytes > OUTBOX_QUEUE_MAX_BATCH_BYTES)
      ) {
        sendBatches.push(currentBatch);
        currentBatch = [];
        currentBatchBytes = 0;
      }
      currentBatch.push(entry);
      currentBatchBytes += msgBytes;
    }
    if (currentBatch.length > 0) {
      sendBatches.push(currentBatch);
    }

    for (const chunk of sendBatches) {
      if (chunk.length === 1 && chunk[0]) {
        try {
          await enqueueJob(env, chunk[0].parsedJob);
          dispatchedIds.push(chunk[0].row.id);
        } catch (error) {
          recordDispatchFailure(chunk[0].row, error);
        }
        continue;
      }
      try {
        await env.JOBS.sendBatch(chunk.map((entry) => ({ body: entry.parsedJob })));
        for (const entry of chunk) {
          dispatchedIds.push(entry.row.id);
        }
      } catch (error) {
        if (isQueuePayloadSizeError(error)) {
          // Isolate whichever entry pushed the batch over Cloudflare's limit.
          await dispatchIndividually(chunk);
        } else {
          for (const entry of chunk) {
            recordDispatchFailure(entry.row, error);
          }
        }
      }
    }

    if (isolatedOversized.length > 0) {
      await dispatchIndividually(isolatedOversized);
    }
  } else if (validEntries.length > 1) {
    await dispatchIndividually(validEntries);
  }

  summary.dispatched = dispatchedIds.length;

  if (failureStmts.length > 0) {
    await runStatementsBatched(env.DB, failureStmts);
  }

  if (dispatchedIds.length > 0) {
    const dispatchedStmts: D1PreparedStatement[] = [];
    for (let i = 0; i < dispatchedIds.length; i += OUTBOX_SQL_CHUNK_SIZE) {
      const chunkIds = dispatchedIds.slice(i, i + OUTBOX_SQL_CHUNK_SIZE);
      const placeholders = chunkIds.map(() => "?").join(", ");
      dispatchedStmts.push(
        env.DB.prepare(
          `UPDATE job_outbox
             SET status = 'dispatched',
                 payload_json = '{}',
                 recipient_email = NULL,
                 subject_email = NULL,
                 attempts = attempts + 1,
                 dispatched_at = ?,
                 last_error = NULL,
                 updated_at = ?
             WHERE id IN (${placeholders}) AND status = 'pending'`,
        ).bind(nowMs, nowMs, ...chunkIds),
      );
    }
    try {
      await runStatementsBatched(env.DB, dispatchedStmts);
    } catch (markError) {
      console.warn(
        JSON.stringify({
          level: "warn",
          event: "outbox.cron_mark_dispatched_failed",
          association: env.ASSOCIATION_ID,
          count: dispatchedIds.length,
          error: scrubPiiFromAlertText(
            markError instanceof Error ? markError.message : String(markError),
          ),
        }),
      );
    }
  }

  return summary;
}

/**
 * Builds the retention cleanup statement for daily cron execution.
 */
export function buildOutboxRetentionCleanupStmt(db: ReturnType<typeof createDb>, now = new Date()) {
  const dispatchedCutoff = new Date(now.getTime() - OUTBOX_DISPATCHED_RETENTION_MS);
  const failedCutoff = new Date(now.getTime() - OUTBOX_FAILED_RETENTION_MS);
  return db
    .delete(jobOutbox)
    .where(
      or(
        and(eq(jobOutbox.status, "dispatched"), lt(jobOutbox.updatedAt, dispatchedCutoff)),
        and(eq(jobOutbox.status, "failed"), lt(jobOutbox.updatedAt, failedCutoff)),
      ),
    );
}

/**
 * Deletes any still-pending or failed outbox entries referencing an erased email
 * address (as recipient or data subject) using exact normalized identifier matches
 * so GDPR erasure never removes unrelated jobs or scans serialized JSON payloads.
 */
export async function purgeOutboxEntriesForEmail(
  env: Pick<PlatformEnv, "DB">,
  normalizedEmail: string,
): Promise<number> {
  const email = normalizedEmail.trim().toLowerCase();
  if (!email) {
    return 0;
  }
  const [byRecipient, bySubject] = await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM job_outbox
       WHERE recipient_email = ? AND status IN ('pending', 'failed')`,
    ).bind(email),
    env.DB.prepare(
      `DELETE FROM job_outbox
       WHERE subject_email = ? AND status IN ('pending', 'failed')`,
    ).bind(email),
  ]);
  return Number(byRecipient?.meta?.changes ?? 0) + Number(bySubject?.meta?.changes ?? 0);
}
