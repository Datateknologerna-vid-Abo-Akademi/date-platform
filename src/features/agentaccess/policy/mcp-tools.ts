import type { AssociationConfig } from "@associations/schema";
import type { McpToolAnnotations, McpToolDescriptor } from "./mcp-tool-helpers";
import { COMMUNITY_MCP_TOOLS } from "./mcp-tools-community";
import { CORE_MCP_TOOLS } from "./mcp-tools-core";
import { OPERATIONS_MCP_TOOLS } from "./mcp-tools-operations";
import { parseAgentScope } from "./scopes";

export type { McpToolAnnotations, McpToolDescriptor };

export const MCP_TOOL_CATALOG: readonly McpToolDescriptor[] = [
  ...CORE_MCP_TOOLS,
  ...OPERATIONS_MCP_TOOLS,
  ...COMMUNITY_MCP_TOOLS,
];

export function listAvailableMcpToolsForAssociation(
  association: AssociationConfig,
  grantedScopes: ReadonlySet<string>,
): McpToolDescriptor[] {
  return MCP_TOOL_CATALOG.filter(
    (tool) =>
      parseAgentScope(tool.requiredScope, association) !== null &&
      grantedScopes.has(tool.requiredScope),
  );
}
