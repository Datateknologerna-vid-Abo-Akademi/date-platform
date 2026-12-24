export function resolveCloudflareToken(options?: {
  env?: Record<string, string | undefined>;
  homeDir?: string;
  xdgConfigHome?: string;
  profile?: string;
}): { token: string; source: "env" | "cf-config" };

export function resolveCloudflareAccountId(options?: {
  accountId?: string;
  token?: string;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
}): Promise<string>;

export interface RemoteD1ExportResult {
  sql: string;
  bookmark: string | null;
  filename: string | null;
  pollAttempts: number;
}

export function exportRemoteD1Sql(options: {
  accountId: string;
  databaseId: string;
  token: string;
  pollIntervalMs?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<RemoteD1ExportResult>;

export interface RemoteD1ImportResult {
  etag: string;
  sqlBytes: number;
  bookmark: string | null;
  numQueries: number | null;
  pollAttempts: number;
}

export function importRemoteD1Sql(options: {
  accountId: string;
  databaseId: string;
  token: string;
  sql: string | Buffer;
  pollIntervalMs?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<RemoteD1ImportResult>;
