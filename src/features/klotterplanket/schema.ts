import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const klotterPosts = sqliteTable(
  "klotter_posts",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    pseudonym: text("pseudonym").notNull(),
    content: text("content").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("idx_klotter_posts_created").on(table.createdAt)],
);
