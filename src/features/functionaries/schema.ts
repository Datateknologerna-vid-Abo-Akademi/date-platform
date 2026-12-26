import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { user } from "@/platform/auth/schema";

export const functionaryRoles = sqliteTable("functionary_roles", {
  id: text("id").primaryKey(),
  legacyId: integer("legacy_id").unique(),
  titleSv: text("title_sv").notNull(),
  titleEn: text("title_en"),
  titleFi: text("title_fi"),
  isBoard: integer("is_board", { mode: "boolean" }).notNull().default(false),
  isTutor: integer("is_tutor", { mode: "boolean" }).notNull().default(false),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const functionaryAssignments = sqliteTable(
  "functionary_assignments",
  {
    id: text("id").primaryKey(),
    legacyId: integer("legacy_id").unique(),
    roleId: text("role_id")
      .notNull()
      .references(() => functionaryRoles.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    displayName: text("display_name").notNull(),
    year: integer("year").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("idx_functionary_assignments_year").on(table.year),
    index("idx_functionary_assignments_role").on(table.roleId),
    uniqueIndex("uniq_functionary_member_role_year").on(table.userId, table.roleId, table.year),
  ],
);
