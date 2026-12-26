import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { user } from "@/platform/auth/schema";

export const staticPages = sqliteTable("static_pages", {
  id: text("id").primaryKey(),
  legacyId: integer("legacy_id").unique(),
  slug: text("slug").notNull().unique(),
  titleSv: text("title_sv").notNull(),
  titleEn: text("title_en"),
  titleFi: text("title_fi"),
  bodySv: text("body_sv").notNull().default(""),
  bodyEn: text("body_en"),
  bodyFi: text("body_fi"),
  membersOnly: integer("members_only", { mode: "boolean" }).notNull().default(false),
  published: integer("published", { mode: "boolean" }).notNull().default(true),
  backgroundImageKey: text("background_image_key"),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const newsCategories = sqliteTable(
  "news_categories",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    slug: text("slug").notNull().unique(),
    nameSv: text("name_sv").notNull(),
    nameEn: text("name_en"),
    nameFi: text("name_fi"),
  },
  (table) => [index("idx_news_categories_name_sv").on(table.nameSv)],
);

export const newsPosts = sqliteTable(
  "news_posts",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    slug: text("slug").notNull().unique(),
    categoryId: text("category_id").references(() => newsCategories.id, { onDelete: "set null" }),
    titleSv: text("title_sv").notNull(),
    titleEn: text("title_en"),
    titleFi: text("title_fi"),
    bodySv: text("body_sv").notNull().default(""),
    bodyEn: text("body_en"),
    bodyFi: text("body_fi"),
    titleShine: integer("title_shine", { mode: "boolean" }).notNull().default(false),
    authorId: text("author_id").references(() => user.id, { onDelete: "set null" }),
    publishedAt: integer("published_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("idx_news_posts_published").on(table.publishedAt),
    index("idx_news_posts_updated_id").on(table.updatedAt, table.id),
    index("idx_news_posts_category").on(table.categoryId),
    index("idx_news_posts_category_published").on(table.categoryId, table.publishedAt),
    index("idx_news_posts_author").on(table.authorId),
  ],
);

export const navigationItems = sqliteTable(
  "navigation_items",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    parentKey: text("parent_key"),
    labelSv: text("label_sv").notNull(),
    labelEn: text("label_en"),
    labelFi: text("label_fi"),
    href: text("href").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    membersOnly: integer("members_only", { mode: "boolean" }).notNull().default(false),
  },
  (table) => [index("idx_navigation_items_order").on(table.parentKey, table.sortOrder)],
);

export const adBanners = sqliteTable(
  "ad_banners",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    name: text("name").notNull(),
    targetUrl: text("target_url").notNull(),
    imageUrl: text("image_url").notNull(),
    isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("idx_ad_banners_active_order").on(table.isActive, table.sortOrder)],
);

export const instagramEmbeds = sqliteTable(
  "instagram_embeds",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    embedUrl: text("embed_url").notNull().unique(),
    imageUrl: text("image_url").notNull().default(""),
    caption: text("caption").notNull().default(""),
    publishedAt: integer("published_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("idx_instagram_embeds_published").on(table.publishedAt)],
);
