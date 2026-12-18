export const LOCAL_DEFAULT_D1_ID: string;

export function isD1DatabaseId(value: unknown): value is string;

export function resolveCfBin(): string;

export function resolveD1DatabaseId(options?: {
  databaseId?: string;
  configPath?: string;
  remote?: boolean;
}): string;

export interface D1ExecResult<T = Record<string, unknown>> {
  results?: T[];
  meta?: { changes?: number };
  success?: boolean;
}

export function executeD1Sql<T = Record<string, unknown>>(options: {
  sql: string;
  databaseId?: string;
  configPath?: string;
  remote?: boolean;
  persistTo?: string;
  maxChunkBytes?: number;
}): D1ExecResult<T>[];
