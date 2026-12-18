import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const feedbackRecipients = sqliteTable("feedback_recipients", {
  id: text("id").primaryKey(),
  legacyId: integer("legacy_id").unique(),
  email: text("email").notNull().unique(),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
});

export const feedbackSettings = sqliteTable("feedback_settings", {
  id: text("id").primaryKey(),
  introTextSv: text("intro_text_sv").notNull().default(""),
  introTextEn: text("intro_text_en").notNull().default(""),
  introTextFi: text("intro_text_fi").notNull().default(""),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const feedbackSubmissions = sqliteTable(
  "feedback_submissions",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    email: text("email"),
    message: text("message").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("idx_feedback_submissions_created").on(table.createdAt)],
);
