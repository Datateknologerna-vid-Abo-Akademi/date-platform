import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { user } from "@/platform/auth/schema";

export const pollQuestions = sqliteTable(
  "poll_questions",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    questionSv: text("question_sv").notNull(),
    questionEn: text("question_en"),
    questionFi: text("question_fi"),
    /** anyone | members | ordinary_members | voting_members */
    restriction: text("restriction").notNull().default("members"),
    allowMultiple: integer("allow_multiple", { mode: "boolean" }).notNull().default(false),
    requiredMultipleChoices: integer("required_multiple_choices"),
    showResults: integer("show_results", { mode: "boolean" }).notNull().default(false),
    ended: integer("ended", { mode: "boolean" }).notNull().default(false),
    publishedAt: integer("published_at", { mode: "timestamp_ms" }),
    closesAt: integer("closes_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("idx_poll_questions_published").on(table.publishedAt),
    index("idx_poll_questions_created").on(table.createdAt),
  ],
);

export const pollChoices = sqliteTable(
  "poll_choices",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    questionId: text("question_id")
      .notNull()
      .references(() => pollQuestions.id, { onDelete: "cascade" }),
    labelSv: text("label_sv").notNull(),
    labelEn: text("label_en"),
    labelFi: text("label_fi"),
    votes: integer("votes").notNull().default(0),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [index("idx_poll_choices_question").on(table.questionId)],
);

export const pollVotes = sqliteTable(
  "poll_votes",
  {
    id: text("id").primaryKey(),
    questionId: text("question_id")
      .notNull()
      .references(() => pollQuestions.id, { onDelete: "cascade" }),
    choiceId: text("choice_id").references(() => pollChoices.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("uniq_poll_votes_question_user").on(table.questionId, table.userId),
    index("idx_poll_votes_choice").on(table.choiceId),
    index("idx_poll_votes_user").on(table.userId),
  ],
);
