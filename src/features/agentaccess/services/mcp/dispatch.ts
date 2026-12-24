import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { hasPermission } from "@/platform/permissions";
import {
  decodeMcpCursor,
  hasScopePermissionForActor,
  listAvailableMcpToolsForAssociation,
  MCP_SUPPORTED_VERSIONS,
  type McpToolDescriptor,
} from "../../policy";
import { type ResolvedAgentToken, recordAgentAudit } from "../shared";
import { activitiesToolHandlers } from "./activities-tools";
import { adminToolHandlers } from "./admin-tools";
import { communityToolHandlers } from "./community-tools";
import { contentToolHandlers } from "./content-tools";
import type { McpToolContext, McpToolHandler, McpToolOutcome } from "./context";
import { mediaArchiveToolHandlers } from "./media-archive-tools";

export type { McpToolDescriptor };

const MCP_TOOL_HANDLERS: Record<string, McpToolHandler> = {
  ...contentToolHandlers,
  ...mediaArchiveToolHandlers,
  ...communityToolHandlers,
  ...activitiesToolHandlers,
  ...adminToolHandlers,
};

export function listAvailableMcpTools(
  env: PlatformEnv,
  grantedScopes: ReadonlySet<string>,
): McpToolDescriptor[] {
  return listAvailableMcpToolsForAssociation(getAssociationConfig(env), grantedScopes);
}

function getPermittedTools(env: PlatformEnv, resolved: ResolvedAgentToken): McpToolDescriptor[] {
  return listAvailableMcpTools(env, resolved.scopes).filter(
    (tool) =>
      hasScopePermissionForActor(resolved.actor, tool.requiredScope) &&
      hasPermission(resolved.actor, tool.requiredPermission),
  );
}

function toolErrorResponse(
  id: string | number | null,
  code: "denied" | "error",
  message: string,
): Record<string, unknown> {
  return {
    jsonrpc: "2.0",
    id,
    result: {
      isError: true,
      content: [{ type: "text", text: message }],
      structuredContent: { error: { code, message } },
    },
  };
}

export async function executeMcpJsonRpc(
  env: PlatformEnv,
  resolved: ResolvedAgentToken,
  rpc: {
    jsonrpc?: string;
    id?: string | number | null;
    method?: string;
    params?: Record<string, unknown>;
  },
): Promise<Record<string, unknown>> {
  const id = rpc.id ?? null;
  const method = rpc.method ?? "";

  if (method === "ping" || method === "notifications/initialized") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (method === "initialize" || method === "server/discover") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: MCP_SUPPORTED_VERSIONS[1],
        supportedVersions: [...MCP_SUPPORTED_VERSIONS],
        capabilities: { tools: {} },
        serverInfo: { name: "date-platform-mcp", version: "3.0.0" },
      },
    };
  }

  if (method === "tools/list") {
    const tools = getPermittedTools(env, resolved).map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema,
      annotations: t.annotations,
    }));
    await recordAgentAudit(env, {
      userId: resolved.userId,
      tokenId: resolved.tokenId,
      toolName: "tools/list",
      action: "list_tools",
      outcome: "ok",
      args: {},
    });
    return { jsonrpc: "2.0", id, result: { tools } };
  }

  if (method === "tools/call") {
    const toolName = typeof rpc.params?.name === "string" ? rpc.params.name : "";
    const args =
      rpc.params?.arguments &&
      typeof rpc.params.arguments === "object" &&
      !Array.isArray(rpc.params.arguments)
        ? (rpc.params.arguments as Record<string, unknown>)
        : {};

    const matched = getPermittedTools(env, resolved).find((t) => t.name === toolName);
    if (!matched) {
      await recordAgentAudit(env, {
        userId: resolved.userId,
        tokenId: resolved.tokenId,
        toolName: toolName || "unknown",
        action: "call",
        outcome: "denied",
        args,
      });
      return toolErrorResponse(id, "denied", `Tool not permitted or unknown: ${toolName}`);
    }

    const db = createDb(env.DB);
    const limit =
      typeof args.limit === "number" && Number.isFinite(args.limit)
        ? Math.min(Math.max(1, Math.floor(args.limit)), 100)
        : 25;
    const search = typeof args.search === "string" ? args.search.trim().slice(0, 100) : "";
    const searchPattern = search ? `%${search}%` : null;
    const actionLabel = matched.requiredScope.split(":")[0] ?? "read";

    const auditAndError = async (outcome: "denied" | "error", reason: string) => {
      await recordAgentAudit(env, {
        userId: resolved.userId,
        tokenId: resolved.tokenId,
        toolName,
        action: actionLabel,
        outcome,
        args,
      });
      return toolErrorResponse(id, outcome, reason);
    };

    const parsedOffset = decodeMcpCursor(args.cursor);
    if (toolName.endsWith("_list") && parsedOffset === null) {
      return auditAndError("error", "Invalid pagination cursor");
    }

    const ctx: McpToolContext = {
      env,
      db,
      resolved,
      args,
      limit,
      offset: parsedOffset ?? 0,
      search,
      searchPattern,
    };

    let outcome: McpToolOutcome;
    try {
      const handler = Object.hasOwn(MCP_TOOL_HANDLERS, toolName)
        ? MCP_TOOL_HANDLERS[toolName]
        : undefined;
      outcome = handler ? await handler(ctx) : { kind: "ok", payload: {} };
    } catch (error) {
      console.error("agentaccess.mcp_tool_error", {
        toolName,
        message: error instanceof Error ? error.message : String(error),
      });
      await recordAgentAudit(env, {
        userId: resolved.userId,
        tokenId: resolved.tokenId,
        toolName,
        action: actionLabel,
        outcome: "error",
        args,
      }).catch(() => undefined);
      return toolErrorResponse(id, "error", "Tool execution failed");
    }

    if (outcome.kind === "deny") return auditAndError("denied", outcome.reason);
    if (outcome.kind === "fail") return auditAndError("error", outcome.reason);

    await recordAgentAudit(env, {
      userId: resolved.userId,
      tokenId: resolved.tokenId,
      toolName,
      action: actionLabel,
      outcome: "ok",
      args,
    });

    return {
      jsonrpc: "2.0",
      id,
      result: {
        isError: false,
        content: [{ type: "text", text: JSON.stringify(outcome.payload) }],
        structuredContent: outcome.payload,
      },
    };
  }

  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}
