import type { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import type { ResolvedAgentToken } from "../shared";

export type McpToolOutcome =
  | { kind: "ok"; payload: unknown }
  | { kind: "deny"; reason: string }
  | { kind: "fail"; reason: string };

export interface McpToolContext {
  env: PlatformEnv;
  db: ReturnType<typeof createDb>;
  resolved: ResolvedAgentToken;
  args: Record<string, unknown>;
  limit: number;
  offset: number;
  search: string;
  searchPattern: string | null;
}

export type McpToolHandler = (ctx: McpToolContext) => Promise<McpToolOutcome>;

export function okResult(payload: unknown): McpToolOutcome {
  return { kind: "ok", payload };
}

export function failResult(reason: string): McpToolOutcome {
  return { kind: "fail", reason };
}

export function denyResult(reason: string): McpToolOutcome {
  return { kind: "deny", reason };
}
