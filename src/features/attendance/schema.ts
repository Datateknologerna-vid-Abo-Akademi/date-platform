import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { pollQuestions } from "@/features/polls/schema";
import { user } from "@/platform/auth/schema";

export const attendanceEvents = sqliteTable(
  "attendance_events",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    startAt: integer("start_at", { mode: "timestamp_ms" }).notNull(),
    endAt: integer("end_at", { mode: "timestamp_ms" }),
    allowNonMembers: integer("allow_non_members", { mode: "boolean" }).notNull().default(false),
    codeSecret: text("code_secret").notNull(),
    codeValiditySeconds: integer("code_validity_seconds").notNull().default(30),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("idx_attendance_events_start_at").on(table.startAt)],
);

export const attendanceNonMembers = sqliteTable("attendance_non_members", {
  id: text("id").primaryKey(),
  legacyId: integer("legacy_id").unique(),
  name: text("name").notNull(),
  normalizedName: text("normalized_name").notNull().unique(),
});

export const attendanceChanges = sqliteTable(
  "attendance_changes",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    eventId: text("event_id")
      .notNull()
      .references(() => attendanceEvents.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    nonMemberId: text("non_member_id").references(() => attendanceNonMembers.id, {
      onDelete: "cascade",
    }),
    /** 0 = ENTER, 1 = LEAVE */
    changeType: integer("change_type").notNull(),
    timestamp: integer("timestamp", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("idx_attendance_changes_event_time").on(table.eventId, table.timestamp),
    index("idx_attendance_changes_user").on(table.eventId, table.userId),
    index("idx_attendance_changes_event_user_time").on(
      table.eventId,
      table.userId,
      table.timestamp,
    ),
    index("idx_attendance_changes_user_id").on(table.userId),
    index("idx_attendance_changes_non_member").on(table.eventId, table.nonMemberId),
    index("idx_attendance_changes_non_member_id").on(table.nonMemberId),
  ],
);

export const attendancePolls = sqliteTable(
  "attendance_polls",
  {
    id: text("id").primaryKey(),
    questionId: text("question_id")
      .notNull()
      .references(() => pollQuestions.id, { onDelete: "cascade" }),
    eventId: text("event_id")
      .notNull()
      .references(() => attendanceEvents.id, { onDelete: "restrict" }),
  },
  (table) => [
    uniqueIndex("uniq_attendance_poll_question").on(table.questionId),
    index("idx_attendance_polls_event").on(table.eventId),
  ],
);
