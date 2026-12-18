import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const galleryAlbums = sqliteTable(
  "gallery_albums",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    slug: text("slug").notNull().unique(),
    titleSv: text("title_sv").notNull(),
    titleEn: text("title_en"),
    titleFi: text("title_fi"),
    year: integer("year").notNull().default(2026),
    coverPhotoKey: text("cover_photo_key"),
    redirectUrl: text("redirect_url"),
    membersOnly: integer("members_only", { mode: "boolean" }).notNull().default(true),
    hideForGulis: integer("hide_for_gulis", { mode: "boolean" }).notNull().default(false),
    publishedAt: integer("published_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("idx_gallery_albums_published").on(table.publishedAt),
    index("idx_gallery_albums_year_published").on(table.year, table.publishedAt),
  ],
);

export const galleryPhotos = sqliteTable(
  "gallery_photos",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    albumId: text("album_id")
      .notNull()
      .references(() => galleryAlbums.id, { onDelete: "cascade" }),
    storageKey: text("storage_key").notNull(),
    thumbnailKey: text("thumbnail_key"),
    captionSv: text("caption_sv"),
    captionEn: text("caption_en"),
    captionFi: text("caption_fi"),
    width: integer("width"),
    height: integer("height"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("idx_gallery_photos_album_order_created").on(
      table.albumId,
      table.sortOrder,
      table.createdAt,
    ),
  ],
);
