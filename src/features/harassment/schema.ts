import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const harassmentRecipients = sqliteTable("harassment_recipients", {
  id: text("id").primaryKey(),
  legacyId: integer("legacy_id").unique(),
  email: text("email").notNull().unique(),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
});

export const harassmentReports = sqliteTable(
  "harassment_reports",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    email: text("email"),
    message: text("message").notNull(),
    isReviewed: integer("is_reviewed", { mode: "boolean" }).notNull().default(false),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("idx_harassment_reports_created").on(table.createdAt),
    index("idx_harassment_reports_reviewed_created").on(table.isReviewed, table.createdAt),
  ],
);
