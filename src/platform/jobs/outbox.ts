import { and, eq, inArray, lt, or } from "drizzle-orm";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { notifyOperationalAlert, scrubPiiFromAlertText } from "@/platform/observability/alerts";
import { enqueueJob } from "./producer";
import { jobOutbox } from "./schema";
import { type PlatformJob, PlatformJobSchema } from "./types";

/**
 * Grace window while the originating request performs fast-path dispatch.
 * Prevents a simultaneous cron tick from double-sending during the same request.
 * If the fast path fails, `next_attempt_at` is reset to `now` so the next cron picks it up immediately.
 */
export const OUTBOX_FAST_PATH_LEASE_MS = 30_000;

/** Lease duration held by a cron worker while dispatching a pending outbox row. */
export const OUTBOX_CRON_CLAIM_LEASE_MS = 60_000;

/** Total dispatch attempts (fast path + cron retries) before marking a row permanently failed. */
export const OUTBOX_MAX_ATTEMPTS = 10;

export const OUTBOX_DISPATCHED_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export const OUTBOX_FAILED_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export interface PreparedOutboxEntry {
  id: string;
  job: PlatformJob;
  jobType: PlatformJob["type"];
  payloadJson: string;
  createdAt: Date;
  nextAttemptAt: Date;
}

export function computeOutboxBackoffMs(attempts: number): number {
  const exponent = Math.max(0, attempts - 1);
  return Math.min(60 * 60 * 1000, 60_000 * 2 ** exponent);
}

/**
 * Validates and prepares a transactional outbox entry with a stable `outboxId`
 * embedded in the job payload so queue consumers deduplicate any re-dispatches.
 */
export function prepareOutboxEntry(
  job: PlatformJob,
  options?: { id?: string; now?: Date; initialDelayMs?: number },
): PreparedOutboxEntry {
  const now = options?.now ?? new Date();
  const id = options?.id ?? crypto.randomUUID();
  const validated = PlatformJobSchema.parse({ ...job, outboxId: id });
  const initialDelayMs = options?.initialDelayMs ?? OUTBOX_FAST_PATH_LEASE_MS;
  return {
    id,
    job: validated,
    jobType: validated.type,
    payloadJson: JSON.stringify(validated),
    createdAt: now,
    nextAttemptAt: new Date(now.getTime() + initialDelayMs),
  };
}

/**
 * Builds a Drizzle insert statement to include inside the originating `db.batch([...])`.
 * Uses `onConflictDoNothing` so deterministic outbox IDs are idempotent.
 */
export function buildOutboxInsertStmt(db: ReturnType<typeof createDb>, entry: PreparedOutboxEntry) {
  return db
    .insert(jobOutbox)
    .values({
      id: entry.id,
      jobType: entry.jobType,
      payloadJson: entry.payloadJson,
      status: "pending",
      attempts: 0,
      nextAttemptAt: entry.nextAttemptAt,
      createdAt: entry.createdAt,
      updatedAt: entry.createdAt,
    })
    .onConflictDoNothing();
}

/**
 * Builds a raw D1 statement that inserts an outbox row only when a preceding
 * conditional statement in the same `env.DB.batch([...])` succeeded.
 */
export function buildConditionalRawOutboxInsert(
  env: Pick<PlatformEnv, "DB">,
  entry: PreparedOutboxEntry,
  existsSql: string,
  existsBindings: readonly unknown[],
): D1PreparedStatement {
  const createdMs = entry.createdAt.getTime();
  const nextAttemptMs = entry.nextAttemptAt.getTime();
  return env.DB.prepare(
    `INSERT OR IGNORE INTO job_outbox (
       id, job_type, payload_json, status, attempts, next_attempt_at, created_at, updated_at
     )
     SELECT ?, ?, ?, 'pending', 0, ?, ?, ?
     WHERE EXISTS (${existsSql})`,
  ).bind(
    entry.id,
    entry.jobType,
    entry.payloadJson,
    nextAttemptMs,
    createdMs,
    createdMs,
    ...existsBindings,
  );
}

/**
 * Inserts an outbox entry standalone (for compensation fallbacks after a prior
 * failure when no D1 domain batch is being executed).
 */
export async function insertOutboxEntryStandalone(
  env: Pick<PlatformEnv, "DB">,
  entry: PreparedOutboxEntry,
): Promise<boolean> {
  const createdMs = entry.createdAt.getTime();
  const nextAttemptMs = entry.nextAttemptAt.getTime();
  const result = await env.DB.prepare(
    `INSERT OR IGNORE INTO job_outbox (
       id, job_type, payload_json, status, attempts, next_attempt_at, created_at, updated_at
     ) VALUES (?, ?, ?, 'pending', 0, ?, ?, ?)`,
  )
    .bind(entry.id, entry.jobType, entry.payloadJson, nextAttemptMs, createdMs, createdMs)
    .run();
  return Number(result.meta?.changes ?? 0) > 0;
}

/**
 * Marks an outbox row as dispatched and scrubs `payload_json` so PII/tokens
 * are not retained at rest once Cloudflare Queues has accepted the message.
 */
export async function markOutboxEntryDispatched(
  env: Pick<PlatformEnv, "DB">,
  id: string,
  now = new Date(),
): Promise<void> {
  const nowMs = now.getTime();
  await env.DB.prepare(
    `UPDATE job_outbox
     SET status = 'dispatched',
         payload_json = '{}',
         attempts = attempts + 1,
         dispatched_at = ?,
         last_error = NULL,
         updated_at = ?
     WHERE id = ? AND status = 'pending'`,
  )
    .bind(nowMs, nowMs, id)
    .run();
}

/**
 * Removes an outbox entry when a direct inline side effect (such as an immediate
 * Durable Object release) succeeded and no queued fallback is needed.
 */
export async function deleteOutboxEntry(env: Pick<PlatformEnv, "DB">, id: string): Promise<void> {
  await env.DB.prepare("DELETE FROM job_outbox WHERE id = ?").bind(id).run();
}

/**
 * Best-effort immediate dispatch after the originating D1 batch commits.
 * Never throws: any entry whose `JOBS.send` fails remains `pending` in
 * `job_outbox` with `next_attempt_at = now` for the scheduled drainer.
 */
export async function dispatchOutboxEntriesFastPath(
  env: Pick<PlatformEnv, "DB" | "JOBS" | "ASSOCIATION_ID">,
  entries: readonly PreparedOutboxEntry[],
  options?: { now?: Date },
): Promise<{ dispatched: number; failed: number }> {
  if (entries.length === 0) {
    return { dispatched: 0, failed: 0 };
  }
  const now = options?.now ?? new Date();
  const nowMs = now.getTime();
  let dispatched = 0;
  let failed = 0;

  for (const entry of entries) {
    try {
      await enqueueJob(env, entry.job);
      dispatched++;
      try {
        await markOutboxEntryDispatched(env, entry.id, now);
      } catch (markError) {
        console.warn(
          JSON.stringify({
            level: "warn",
            event: "outbox.fast_path_mark_dispatched_failed",
            association: env.ASSOCIATION_ID,
            outboxId: entry.id,
            jobType: entry.jobType,
            error: scrubPiiFromAlertText(
              markError instanceof Error ? markError.message : String(markError),
            ),
          }),
        );
      }
    } catch (queueError) {
      failed++;
      const message = scrubPiiFromAlertText(
        queueError instanceof Error ? queueError.message : String(queueError),
      ).slice(0, 500);
      console.error(
        JSON.stringify({
          level: "error",
          event: "outbox.fast_path_dispatch_failed",
          association: env.ASSOCIATION_ID,
          outboxId: entry.id,
          jobType: entry.jobType,
          error: message,
        }),
      );
      try {
        await env.DB.prepare(
          `UPDATE job_outbox
           SET attempts = attempts + 1,
               next_attempt_at = ?,
               last_error = ?,
               updated_at = ?
           WHERE id = ? AND status = 'pending'`,
        )
          .bind(nowMs, message, nowMs, entry.id)
          .run();
      } catch (updateError) {
        console.error(
          JSON.stringify({
            level: "error",
            event: "outbox.fast_path_record_failure_failed",
            association: env.ASSOCIATION_ID,
            outboxId: entry.id,
            jobType: entry.jobType,
            error: scrubPiiFromAlertText(
              updateError instanceof Error ? updateError.message : String(updateError),
            ),
          }),
        );
      }
    }
  }

  return { dispatched, failed };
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
      await markOutboxEntryDispatched(env, row.id, now);
      summary.dispatched++;
    } catch (error) {
      const nextAttempts = Number(row.attempts) + 1;
      const errorText = scrubPiiFromAlertText(
        error instanceof Error ? error.message : String(error),
      ).slice(0, 500);
      if (nextAttempts >= OUTBOX_MAX_ATTEMPTS) {
        await env.DB.prepare(
          `UPDATE job_outbox
           SET status = 'failed',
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
 * address so GDPR erasure does not leave personal data queued in `job_outbox`.
 */
export async function purgeOutboxEntriesForEmail(
  env: Pick<PlatformEnv, "DB">,
  normalizedEmail: string,
): Promise<number> {
  const pattern = `%${normalizedEmail.trim().toLowerCase()}%`;
  const result = await env.DB.prepare(
    `DELETE FROM job_outbox
     WHERE status IN ('pending', 'failed')
       AND LOWER(payload_json) LIKE ?`,
  )
    .bind(pattern)
    .run();
  return Number(result.meta?.changes ?? 0);
}

/**
 * Helper to fetch existing pending outbox entries by IDs (useful in tests and checks).
 */
export async function listOutboxEntriesByIds(env: Pick<PlatformEnv, "DB">, ids: readonly string[]) {
  if (ids.length === 0) return [];
  const db = createDb(env.DB);
  return db
    .select()
    .from(jobOutbox)
    .where(inArray(jobOutbox.id, [...ids]));
}
