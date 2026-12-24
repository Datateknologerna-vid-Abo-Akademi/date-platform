import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * Lightweight D1-backed TTL cache and atomic deduplication store used for
 * small application values (lunch menus, external policy documents, and
 * operational alert deduplication). Expired rows are pruned by the daily
 * scheduled cleanup job.
 */
export const appCache = sqliteTable(
  "app_cache",
  {
    key: text("key").primaryKey(),
    value: text("value").notNull(),
    expiresAt: integer("expires_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [index("idx_app_cache_expires_at").on(table.expiresAt)],
);
