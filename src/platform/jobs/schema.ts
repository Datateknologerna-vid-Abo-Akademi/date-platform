import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * D1-backed idempotency markers for queue jobs with external side effects.
 * Keys combine the job type and the stable Cloudflare Queue message id so a
 * redelivered message is skipped once delivery has been recorded.
 */
export const jobIdempotency = sqliteTable(
  "job_idempotency",
  {
    key: text("key").primaryKey(),
    jobType: text("job_type").notNull(),
    messageId: text("message_id").notNull(),
    status: text("status").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("idx_job_idempotency_updated_at").on(table.updatedAt)],
);

/**
 * Transactional outbox for durable background jobs written inside the same D1
 * batch as the originating domain mutation. Fast-path dispatch immediately
 * sends to Cloudflare Queues and scrubs `payload_json` on success; a scheduled
 * drainer retries any rows whose fast-path send failed or crashed.
 */
export const jobOutbox = sqliteTable(
  "job_outbox",
  {
    id: text("id").primaryKey(),
    jobType: text("job_type").notNull(),
    payloadJson: text("payload_json").notNull(),
    /** Normalized (trimmed, lowercase) recipient email for exact GDPR erasure matching. */
    recipientEmail: text("recipient_email"),
    /** Normalized (trimmed, lowercase) data-subject email when payload PII refers to another person. */
    subjectEmail: text("subject_email"),
    /** 'pending' | 'dispatched' | 'failed' */
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: integer("next_attempt_at", { mode: "timestamp_ms" }).notNull(),
    lastError: text("last_error"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
    dispatchedAt: integer("dispatched_at", { mode: "timestamp_ms" }),
  },
  (table) => [
    index("idx_job_outbox_status_next_attempt").on(table.status, table.nextAttemptAt),
    index("idx_job_outbox_updated_at").on(table.updatedAt),
    index("idx_job_outbox_recipient_email_status").on(table.recipientEmail, table.status),
    index("idx_job_outbox_subject_email_status").on(table.subjectEmail, table.status),
  ],
);
