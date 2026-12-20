import type { PermissionKey } from "@/platform/permissions";

export interface McpToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
}

export const READ_ANNOTATIONS: McpToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
};

export const CREATE_ANNOTATIONS: McpToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
};

export const UPDATE_ANNOTATIONS: McpToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
};

export const DELETE_ANNOTATIONS: McpToolAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: true,
};

export function listInputSchema(
  extraProperties: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    type: "object",
    properties: {
      search: { type: "string" },
      cursor: { type: "string" },
      limit: { type: "integer" },
      ...extraProperties,
    },
  };
}

export interface McpToolDescriptor {
  name: string;
  requiredScope: string;
  requiredPermission: PermissionKey;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: McpToolAnnotations;
}
