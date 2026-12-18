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
