import { and, eq, lt, or } from "drizzle-orm";
import type { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { notifyOperationalAlert, scrubPiiFromAlertText } from "@/platform/observability/alerts";
import { markOutboxEntryDispatched } from "./outbox";
import { enqueueJob } from "./producer";
import { jobOutbox } from "./schema";
import { type PlatformJob, PlatformJobSchema } from "./types";

/** Lease duration held by a cron worker while dispatching a pending outbox row. */
export const OUTBOX_CRON_CLAIM_LEASE_MS = 60_000;

/** Total dispatch attempts (fast path + cron retries) before marking a row permanently failed. */
export const OUTBOX_MAX_ATTEMPTS = 10;

export const OUTBOX_DISPATCHED_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export const OUTBOX_FAILED_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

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

/**
 * Drains overdue `pending` rows from `job_outbox` onto Cloudflare Queues.
 * Designed to run on a frequent scheduled trigger (every 5 minutes) as well as
 * the daily cron. Uses conditional lease claims so overlapping runs do not race.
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
    .all<{ id: string; job_type: string; payload_json: string; attempts: number }>();

  const rows = pendingResult.results ?? [];
  const summary: DrainOutboxSummary = {
    scanned: rows.length,
    claimed: 0,
    dispatched: 0,
    retried: 0,
    failed: 0,
  };

  for (const row of rows) {
    const claim = await env.DB.prepare(
      `UPDATE job_outbox
       SET next_attempt_at = ?, updated_at = ?
       WHERE id = ? AND status = 'pending' AND next_attempt_at <= ?
       RETURNING id`,
    )
      .bind(claimUntilMs, nowMs, row.id, nowMs)
      .first<{ id: string }>();

    if (!claim) {
      continue;
    }
    summary.claimed++;

    let parsedJob: PlatformJob;
    try {
      const raw: unknown = JSON.parse(row.payload_json);
      const parsed = PlatformJobSchema.safeParse(raw);
      if (!parsed.success) {
        throw new Error(`Invalid outbox payload for ${row.job_type}`);
      }
      parsedJob = { ...parsed.data, outboxId: row.id };
    } catch (parseError) {
      const errorText = scrubPiiFromAlertText(
        parseError instanceof Error ? parseError.message : String(parseError),
      ).slice(0, 500);
      await env.DB.prepare(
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
        .bind(errorText, nowMs, row.id)
        .run();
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
      continue;
    }

    try {
      await enqueueJob(env, parsedJob);
    } catch (error) {
      const nextAttempts = Number(row.attempts) + 1;
      const errorText = scrubPiiFromAlertText(
        error instanceof Error ? error.message : String(error),
      ).slice(0, 500);
      if (nextAttempts >= OUTBOX_MAX_ATTEMPTS) {
        await env.DB.prepare(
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
          .bind(nextAttempts, errorText, nowMs, row.id)
          .run();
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
        await env.DB.prepare(
          `UPDATE job_outbox
           SET attempts = ?,
               next_attempt_at = ?,
               last_error = ?,
               updated_at = ?
           WHERE id = ?`,
        )
          .bind(nextAttempts, nextAttemptMs, errorText, nowMs, row.id)
          .run();
        summary.retried++;
      }
      continue;
    }

    summary.dispatched++;
    try {
      await markOutboxEntryDispatched(env, row.id, now);
    } catch (markError) {
      console.warn(
        JSON.stringify({
          level: "warn",
          event: "outbox.cron_mark_dispatched_failed",
          association: env.ASSOCIATION_ID,
          outboxId: row.id,
          jobType: row.job_type,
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
