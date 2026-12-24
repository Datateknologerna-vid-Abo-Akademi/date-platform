import { inArray } from "drizzle-orm";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { scrubPiiFromAlertText } from "@/platform/observability/alerts";
import { enqueueJob } from "./producer";
import { jobOutbox } from "./schema";
import { type PlatformJob, PlatformJobSchema } from "./types";

/**
 * Grace window while the originating request performs fast-path dispatch.
 * Prevents a simultaneous cron tick from double-sending during the same request.
 * If the fast path fails, `next_attempt_at` is reset to `now` so the next cron picks it up immediately.
 */
export const OUTBOX_FAST_PATH_LEASE_MS = 30_000;

export interface PreparedOutboxEntry {
  id: string;
  job: PlatformJob;
  jobType: PlatformJob["type"];
  payloadJson: string;
  recipientEmail: string | null;
  subjectEmail: string | null;
  createdAt: Date;
  nextAttemptAt: Date;
}

function normalizeOutboxEmail(email: string | null | undefined): string | null {
  const normalized = email?.trim().toLowerCase();
  return normalized ? normalized : null;
}

/**
 * Extracts and normalizes the explicit recipient email carried by a job payload,
 * if any, so GDPR erasure can match outbox rows with exact indexed comparisons.
 */
export function extractOutboxRecipientEmail(job: PlatformJob): string | null {
  switch (job.type) {
    case "email.send":
      return normalizeOutboxEmail(job.to);
    case "event.send_management_link":
    case "alumni.send_update_token":
      return normalizeOutboxEmail(job.email);
    case "booking.confirmation":
      return normalizeOutboxEmail(job.bookerEmail);
    case "billing.create_event_invoice":
    case "event.reconcile_room":
    case "alumni.sync_sheet":
    case "expense.notify_board":
      return null;
  }
}

/**
 * Validates and prepares a transactional outbox entry with a stable `outboxId`
 * embedded in the job payload so queue consumers deduplicate any re-dispatches.
 */
export function prepareOutboxEntry(
  job: PlatformJob,
  options?: { id?: string; now?: Date; initialDelayMs?: number; subjectEmail?: string | null },
): PreparedOutboxEntry {
  const now = options?.now ?? new Date();
  const id = options?.id ?? crypto.randomUUID();
  const validated = PlatformJobSchema.parse({ ...job, outboxId: id });
  const initialDelayMs = options?.initialDelayMs ?? OUTBOX_FAST_PATH_LEASE_MS;
  const recipientEmail = extractOutboxRecipientEmail(validated);
  const subjectEmail = normalizeOutboxEmail(options?.subjectEmail);
  return {
    id,
    job: validated,
    jobType: validated.type,
    payloadJson: JSON.stringify(validated),
    recipientEmail,
    subjectEmail,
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
      recipientEmail: entry.recipientEmail,
      subjectEmail: entry.subjectEmail,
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
       id, job_type, payload_json, recipient_email, subject_email, status, attempts, next_attempt_at, created_at, updated_at
     )
     SELECT ?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?
     WHERE EXISTS (${existsSql})`,
  ).bind(
    entry.id,
    entry.jobType,
    entry.payloadJson,
    entry.recipientEmail,
    entry.subjectEmail,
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
       id, job_type, payload_json, recipient_email, subject_email, status, attempts, next_attempt_at, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, 'pending', 0, ?, ?, ?)`,
  )
    .bind(
      entry.id,
      entry.jobType,
      entry.payloadJson,
      entry.recipientEmail,
      entry.subjectEmail,
      nextAttemptMs,
      createdMs,
      createdMs,
    )
    .run();
  return Number(result.meta?.changes ?? 0) > 0;
}

const OUTBOX_UPDATE_BATCH_CHUNK_SIZE = 50;

function buildMarkOutboxEntryDispatchedStmt(
  env: Pick<PlatformEnv, "DB">,
  id: string,
  nowMs: number,
): D1PreparedStatement {
  return env.DB.prepare(
    `UPDATE job_outbox
     SET status = 'dispatched',
         payload_json = '{}',
         recipient_email = NULL,
         subject_email = NULL,
         attempts = attempts + 1,
         dispatched_at = ?,
         last_error = NULL,
         updated_at = ?
     WHERE id = ? AND status = 'pending'`,
  ).bind(nowMs, nowMs, id);
}

function buildRecordOutboxFastPathFailureStmt(
  env: Pick<PlatformEnv, "DB">,
  id: string,
  message: string,
  nowMs: number,
): D1PreparedStatement {
  return env.DB.prepare(
    `UPDATE job_outbox
     SET attempts = attempts + 1,
         next_attempt_at = ?,
         last_error = ?,
         updated_at = ?
     WHERE id = ? AND status = 'pending'`,
  ).bind(nowMs, message, nowMs, id);
}

/**
 * Marks an outbox row as dispatched and scrubs `payload_json` and email
 * identifiers so PII/tokens are not retained at rest once Cloudflare Queues
 * has accepted the message.
 */
export async function markOutboxEntryDispatched(
  env: Pick<PlatformEnv, "DB">,
  id: string,
  now = new Date(),
): Promise<void> {
  await buildMarkOutboxEntryDispatchedStmt(env, id, now.getTime()).run();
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
 * Sends queued messages and batches the resulting `job_outbox` status updates
 * in a single D1 batch per chunk. Never throws: any entry whose `JOBS.send`
 * fails remains `pending` in `job_outbox` with `next_attempt_at = now` for the
 * scheduled drainer.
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

  const outcomes = await Promise.all(
    entries.map(async (entry) => {
      try {
        await enqueueJob(env, entry.job);
        return { entry, ok: true as const };
      } catch (queueError) {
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
        return { entry, ok: false as const, message };
      }
    }),
  );

  const updateStatements: D1PreparedStatement[] = [];
  for (const outcome of outcomes) {
    if (outcome.ok) {
      dispatched++;
      updateStatements.push(buildMarkOutboxEntryDispatchedStmt(env, outcome.entry.id, nowMs));
    } else {
      failed++;
      updateStatements.push(
        buildRecordOutboxFastPathFailureStmt(env, outcome.entry.id, outcome.message, nowMs),
      );
    }
  }

  for (let i = 0; i < updateStatements.length; i += OUTBOX_UPDATE_BATCH_CHUNK_SIZE) {
    const chunk = updateStatements.slice(i, i + OUTBOX_UPDATE_BATCH_CHUNK_SIZE);
    try {
      if (chunk.length === 1 && chunk[0]) {
        await chunk[0].run();
      } else if (chunk.length > 1) {
        await env.DB.batch(chunk);
      }
    } catch (updateError) {
      console.warn(
        JSON.stringify({
          level: "warn",
          event: "outbox.fast_path_status_update_failed",
          association: env.ASSOCIATION_ID,
          count: chunk.length,
          error: scrubPiiFromAlertText(
            updateError instanceof Error ? updateError.message : String(updateError),
          ),
        }),
      );
    }
  }

  return { dispatched, failed };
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

export {
  buildOutboxRetentionCleanupStmt,
  computeOutboxBackoffMs,
  type DrainOutboxSummary,
  drainJobOutbox,
  OUTBOX_CRON_CLAIM_LEASE_MS,
  OUTBOX_DISPATCHED_RETENTION_MS,
  OUTBOX_FAILED_RETENTION_MS,
  OUTBOX_MAX_ATTEMPTS,
  purgeOutboxEntriesForEmail,
} from "./outbox-drainer";
