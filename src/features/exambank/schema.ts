import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const examBankSettings = sqliteTable("exam_bank_settings", {
  id: text("id").primaryKey(),
  requireSignIn: integer("require_sign_in", { mode: "boolean" }).notNull().default(true),
  passwordHash: text("password_hash"),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const examArchives = sqliteTable(
  "exam_archives",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    courseCode: text("course_code"),
    hideForGulis: integer("hide_for_gulis", { mode: "boolean" }).notNull().default(false),
    publishedAt: integer("published_at", { mode: "timestamp_ms" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("idx_exam_archives_title").on(table.title),
    index("idx_exam_archives_published_at").on(table.publishedAt),
  ],
);

export const examFiles = sqliteTable(
  "exam_files",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    archiveId: text("archive_id")
      .notNull()
      .references(() => examArchives.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    storageKey: text("storage_key").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("idx_exam_files_archive_created").on(table.archiveId, table.createdAt),
    index("idx_exam_files_storage_key").on(table.storageKey),
  ],
);
