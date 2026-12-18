import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { membershipTypes } from "@/features/members/schema";

export const publicationCollections = sqliteTable(
  "publication_collections",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    slug: text("slug").notNull().unique(),
    titleSv: text("title_sv").notNull(),
    titleEn: text("title_en"),
    titleFi: text("title_fi"),
    description: text("description").notNull().default(""),
    coverImageKey: text("cover_image_key"),
    /** public | login | membership_types | password | hidden */
    accessMode: text("access_mode").notNull().default("public"),
    passwordHash: text("password_hash"),
    isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("idx_pub_collections_order").on(table.sortOrder)],
);

export const publicationCollectionAllowedTypes = sqliteTable(
  "publication_collection_allowed_types",
  {
    id: text("id").primaryKey(),
    collectionId: text("collection_id")
      .notNull()
      .references(() => publicationCollections.id, { onDelete: "cascade" }),
    membershipTypeId: text("membership_type_id")
      .notNull()
      .references(() => membershipTypes.id, { onDelete: "cascade" }),
  },
  (table) => [
    uniqueIndex("uniq_pub_collection_mt").on(table.collectionId, table.membershipTypeId),
    index("idx_pub_collection_mt_membership_type").on(table.membershipTypeId),
  ],
);

export const publications = sqliteTable(
  "publications",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    collectionId: text("collection_id")
      .notNull()
      .references(() => publicationCollections.id, { onDelete: "cascade" }),
    slug: text("slug").notNull().unique(),
    titleSv: text("title_sv").notNull(),
    titleEn: text("title_en"),
    titleFi: text("title_fi"),
    description: text("description").notNull().default(""),
    storageKey: text("storage_key"),
    redirectUrl: text("redirect_url"),
    coverImageKey: text("cover_image_key"),
    isPublic: integer("is_public", { mode: "boolean" }).notNull().default(true),
    requiresLogin: integer("requires_login", { mode: "boolean" }).notNull().default(false),
    publishedAt: integer("published_at", { mode: "timestamp_ms" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("idx_publications_collection_pub").on(table.collectionId, table.publishedAt)],
);
