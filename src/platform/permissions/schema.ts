import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { user } from "@/platform/auth/schema";

export const permissions = sqliteTable("permissions", {
  key: text("key").primaryKey(),
  area: text("area").notNull(),
  resource: text("resource").notNull(),
  action: text("action").notNull(),
  label: text("label").notNull(),
  description: text("description").notNull().default(""),
  /** access | action | scope */
  kind: text("kind").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const staffGroups = sqliteTable("staff_groups", {
  id: text("id").primaryKey(),
  legacyId: integer("legacy_id").unique(),
  name: text("name").notNull().unique(),
  description: text("description").notNull().default(""),
  isSystem: integer("is_system", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const staffGroupPermissions = sqliteTable(
  "staff_group_permissions",
  {
    groupId: text("group_id")
      .notNull()
      .references(() => staffGroups.id, { onDelete: "cascade" }),
    permissionKey: text("permission_key")
      .notNull()
      .references(() => permissions.key, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.groupId, table.permissionKey] }),
    index("idx_staff_group_permissions_key").on(table.permissionKey),
  ],
);

export const staffGroupMembers = sqliteTable(
  "staff_group_members",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    groupId: text("group_id")
      .notNull()
      .references(() => staffGroups.id, { onDelete: "cascade" }),
    assignedBy: text("assigned_by").references(() => user.id, { onDelete: "set null" }),
    assignedAt: integer("assigned_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.groupId] }),
    index("idx_staff_group_members_group").on(table.groupId),
    index("idx_staff_group_members_assigned_by").on(table.assignedBy),
  ],
);

export const memberPermissions = sqliteTable(
  "member_permissions",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    permissionKey: text("permission_key")
      .notNull()
      .references(() => permissions.key, { onDelete: "cascade" }),
    grantedBy: text("granted_by").references(() => user.id, { onDelete: "set null" }),
    grantedAt: integer("granted_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.permissionKey] }),
    index("idx_member_permissions_key").on(table.permissionKey),
    index("idx_member_permissions_granted_by").on(table.grantedBy),
  ],
);

export const adminAuditLog = sqliteTable(
  "admin_audit_log",
  {
    id: text("id").primaryKey(),
    actorUserId: text("actor_user_id").references(() => user.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    targetType: text("target_type").notNull(),
    targetId: text("target_id").notNull(),
    summary: text("summary").notNull(),
    detailsJson: text("details_json"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("idx_admin_audit_log_created_at").on(table.createdAt),
    index("idx_admin_audit_log_target").on(table.targetType, table.targetId),
    index("idx_admin_audit_log_actor_created").on(table.actorUserId, table.createdAt),
    index("idx_admin_audit_log_action").on(table.action),
  ],
);

export const permissionSeedState = sqliteTable("permission_seed_state", {
  associationId: text("association_id").primaryKey(),
  seededAt: integer("seeded_at", { mode: "timestamp_ms" }).notNull(),
  version: integer("version").notNull(),
});
