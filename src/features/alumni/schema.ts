import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const alumniEmailRecipients = sqliteTable("alumni_email_recipients", {
  id: text("id").primaryKey(),
  legacyId: integer("legacy_id").unique(),
  email: text("email").notNull().unique(),
});

export const alumniUpdateTokens = sqliteTable(
  "alumni_update_tokens",
  {
    id: text("id").primaryKey(),
    /** SHA-256 hex digest of the emailed token (the raw token is never stored). */
    token: text("token").notNull().unique(),
    email: text("email").notNull(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    usedAt: integer("used_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("idx_alumni_tokens_email").on(table.email),
    index("idx_alumni_tokens_expires_at").on(table.expiresAt),
  ],
);

export const alumniSubmissions = sqliteTable(
  "alumni_submissions",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull(),
    fullName: text("full_name").notNull(),
    graduationYear: integer("graduation_year"),
    operation: text("operation").notNull().default("CREATE"),
    payloadJson: text("payload_json").notNull().default("{}"),
    sheetReference: text("sheet_reference").unique(),
    /** Set once the audit log append stage has completed (or been claimed). */
    auditLoggedAt: integer("audit_logged_at", { mode: "timestamp_ms" }),
    /** Set once the notification enqueue stage has completed (or been claimed). */
    notifiedAt: integer("notified_at", { mode: "timestamp_ms" }),
    /** Set when Google Sheets sync fails permanently so cron stops re-enqueueing it. */
    syncFailedAt: integer("sync_failed_at", { mode: "timestamp_ms" }),
    syncedAt: integer("synced_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("idx_alumni_submissions_email").on(table.email),
    index("idx_alumni_submissions_synced_created").on(table.syncedAt, table.createdAt),
    index("idx_alumni_submissions_sync_failed_at").on(table.syncFailedAt),
  ],
);

export const alumniSyncState = sqliteTable("alumni_sync_state", {
  /** Singleton per-association sheet sync lease row, id `'sheet'`. */
  id: text("id").primaryKey(),
  leaseOwner: text("lease_owner"),
  leaseExpiresAt: integer("lease_expires_at", { mode: "timestamp_ms" }),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});
