import type { PermissionKey } from "@/platform/permissions";
import type { McpToolDescriptor } from "./mcp-tool-helpers";
import { COMMUNITY_MCP_TOOLS } from "./mcp-tools-community";
import { CORE_MCP_TOOLS } from "./mcp-tools-core";
import { OPERATIONS_MCP_TOOLS } from "./mcp-tools-operations";

export const MCP_TOOL_CATALOG: readonly McpToolDescriptor[] = [
  ...CORE_MCP_TOOLS,
  ...OPERATIONS_MCP_TOOLS,
  ...COMMUNITY_MCP_TOOLS,
];

/**
 * Derives the permission requirement for each OAuth/MCP scope directly from
 * the registered tool catalog so scope grants and tool authorization cannot
 * drift apart. A scope is grantable to an actor when they hold at least one
 * permission required by a tool in that scope.
 */
export function deriveScopeRequiredPermissions(
  catalog: readonly McpToolDescriptor[] = MCP_TOOL_CATALOG,
): Readonly<Record<string, readonly PermissionKey[]>> {
  const byScope = new Map<string, Set<PermissionKey>>();
  for (const tool of catalog) {
    let permissions = byScope.get(tool.requiredScope);
    if (!permissions) {
      permissions = new Set<PermissionKey>();
      byScope.set(tool.requiredScope, permissions);
    }
    permissions.add(tool.requiredPermission);
  }

  const out: Record<string, readonly PermissionKey[]> = {};
  for (const [scope, permissions] of byScope.entries()) {
    out[scope] = Array.from(permissions);
  }
  return out;
}
