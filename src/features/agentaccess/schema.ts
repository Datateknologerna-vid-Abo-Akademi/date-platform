import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { user } from "@/platform/auth/schema";

export const agentSettings = sqliteTable("agent_settings", {
  id: text("id").primaryKey(),
  dcrEnabled: integer("dcr_enabled", { mode: "boolean" }).notNull().default(false),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});

export const agentOauthClients = sqliteTable(
  "agent_oauth_clients",
  {
    id: text("id").primaryKey(),
    clientId: text("client_id").notNull().unique(),
    clientSecretHash: text("client_secret_hash"),
    name: text("name").notNull(),
    redirectUrisJson: text("redirect_uris_json").notNull().default("[]"),
    allowedScopesJson: text("allowed_scopes_json").notNull().default("[]"),
    isPublic: integer("is_public", { mode: "boolean" }).notNull().default(true),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [index("idx_agent_oauth_clients_created").on(table.createdAt)],
);

export const agentAccessTokens = sqliteTable(
  "agent_access_tokens",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    clientId: text("client_id"),
    name: text("name").notNull(),
    tokenPrefix: text("token_prefix").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    scopesJson: text("scopes_json").notNull().default("[]"),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }),
    revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
    lastUsedAt: integer("last_used_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("idx_agent_access_tokens_user_created").on(table.userId, table.createdAt),
    index("idx_agent_access_tokens_client_created").on(table.clientId, table.createdAt),
    index("idx_agent_access_tokens_created").on(table.createdAt),
  ],
);

export const agentAuditLogs = sqliteTable(
  "agent_audit_logs",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    tokenId: text("token_id"),
    toolName: text("tool_name").notNull(),
    action: text("action").notNull(),
    outcome: text("outcome").notNull(),
    summary: text("summary").notNull().default(""),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("idx_agent_audit_logs_created").on(table.createdAt),
    index("idx_agent_audit_logs_user").on(table.userId),
    index("idx_agent_audit_logs_outcome").on(table.outcome),
    index("idx_agent_audit_logs_tool_name").on(table.toolName),
  ],
);

export const agentHandleMappings = sqliteTable(
  "agent_handle_mappings",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    tokenId: text("token_id")
      .notNull()
      .references(() => agentAccessTokens.id, { onDelete: "cascade" }),
    handle: text("handle").notNull(),
    targetAppLabel: text("target_app_label").notNull(),
    targetModelName: text("target_model_name").notNull(),
    targetId: text("target_id").notNull(),
    firstSeenAt: integer("first_seen_at", { mode: "timestamp_ms" }).notNull(),
    lastSeenAt: integer("last_seen_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    uniqueIndex("agent_handle_unique_token_handle").on(table.tokenId, table.handle),
    index("idx_agent_handle_user_last_seen").on(table.userId, table.lastSeenAt),
    index("idx_agent_handle_handle").on(table.handle),
    index("idx_agent_handle_mappings_last_seen").on(table.lastSeenAt),
  ],
);
