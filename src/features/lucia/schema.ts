import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const luciaCandidates = sqliteTable(
  "lucia_candidates",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    content: text("content").notNull().default(""),
    imgUrl: text("img_url").notNull().default(""),
    pollUrl: text("poll_url").notNull().default(""),
    publishedAt: integer("published_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("idx_lucia_candidates_published").on(table.publishedAt)],
);
