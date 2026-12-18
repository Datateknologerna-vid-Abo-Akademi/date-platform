import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const archiveCollections = sqliteTable(
  "archive_collections",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    slug: text("slug").notNull().unique(),
    titleSv: text("title_sv").notNull(),
    titleEn: text("title_en"),
    titleFi: text("title_fi"),
    /** documents | public_files */
    collectionType: text("collection_type").notNull().default("documents"),
    hideForGulis: integer("hide_for_gulis", { mode: "boolean" }).notNull().default(false),
    publishedAt: integer("published_at", { mode: "timestamp_ms" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("idx_archive_collections_type_pub").on(table.collectionType, table.publishedAt),
  ],
);

export const archiveDocuments = sqliteTable(
  "archive_documents",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id"),
    collectionId: text("collection_id")
      .notNull()
      .references(() => archiveCollections.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    storageKey: text("storage_key").notNull(),
    isPublicFile: integer("is_public_file", { mode: "boolean" }).notNull().default(false),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("idx_archive_documents_collection_pub_created").on(
      table.collectionId,
      table.isPublicFile,
      table.createdAt,
    ),
    uniqueIndex("archive_documents_legacy_source_unique").on(table.legacyId, table.isPublicFile),
  ],
);
