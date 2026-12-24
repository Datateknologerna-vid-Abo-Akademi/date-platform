import type { AssociationConfig } from "@associations/schema";
import {
  MCP_TOOL_CATALOG,
  type McpToolAnnotations,
  type McpToolDescriptor,
} from "./mcp-tool-catalog";
import { parseAgentScope } from "./scopes";

export { MCP_TOOL_CATALOG, type McpToolAnnotations, type McpToolDescriptor };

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
