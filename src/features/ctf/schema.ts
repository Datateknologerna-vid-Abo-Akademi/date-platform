import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { user } from "@/platform/auth/schema";

export const ctfEvents = sqliteTable(
  "ctf_events",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    slug: text("slug").notNull().unique(),
    titleSv: text("title_sv").notNull(),
    titleEn: text("title_en"),
    titleFi: text("title_fi"),
    contentSv: text("content_sv").notNull().default(""),
    contentEn: text("content_en"),
    contentFi: text("content_fi"),
    startDate: integer("start_date", { mode: "timestamp_ms" }).notNull(),
    endDate: integer("end_date", { mode: "timestamp_ms" }).notNull(),
    publishedAt: integer("published_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("idx_ctf_events_start_date").on(table.startDate),
    index("idx_ctf_events_published_at").on(table.publishedAt),
  ],
);

export const ctfFlags = sqliteTable(
  "ctf_flags",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    ctfId: text("ctf_id")
      .notNull()
      .references(() => ctfEvents.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    flagValue: text("flag_value").notNull(),
    clues: text("clues").notNull().default(""),
    solution: text("solution").notNull().default(""),
    solverId: text("solver_id").references(() => user.id, { onDelete: "set null" }),
    solvedAt: integer("solved_at", { mode: "timestamp_ms" }),
  },
  (table) => [
    uniqueIndex("uniq_ctf_flags_ctf_slug").on(table.ctfId, table.slug),
    index("idx_ctf_flags_ctf_solver").on(table.ctfId, table.solverId),
    index("idx_ctf_flags_solver").on(table.solverId),
  ],
);

export const ctfGuesses = sqliteTable(
  "ctf_guesses",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    ctfId: text("ctf_id")
      .notNull()
      .references(() => ctfEvents.id, { onDelete: "cascade" }),
    flagId: text("flag_id")
      .notNull()
      .references(() => ctfFlags.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    guess: text("guess").notNull(),
    correct: integer("correct", { mode: "boolean" }).notNull().default(false),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("idx_ctf_guesses_ctf_flag").on(table.ctfId, table.flagId),
    index("idx_ctf_guesses_flag").on(table.flagId),
    index("idx_ctf_guesses_user").on(table.userId),
  ],
);

export const ctfPostMortems = sqliteTable("ctf_post_mortems", {
  id: text("id").primaryKey(),
  legacyId: integer("legacy_id").unique(),
  ctfId: text("ctf_id")
    .notNull()
    .unique()
    .references(() => ctfEvents.id, { onDelete: "cascade" }),
  overview: text("overview").notNull().default(""),
  publishedAt: integer("published_at", { mode: "timestamp_ms" }),
});
