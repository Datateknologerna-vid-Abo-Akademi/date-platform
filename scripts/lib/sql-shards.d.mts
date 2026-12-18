export interface SqlShard {
  index: number;
  statementCount: number;
  bytes: number;
  sql: string;
}

export interface BuildSqlShardsResult {
  totalStatements: number;
  shards: SqlShard[];
  oversizedStatements: Array<{ statementIndex: number; bytes: number }>;
}

export function splitSqlStatements(sql: string): string[];

export function buildSqlShards(
  sql: string,
  options?: { maxBytes?: number; includeForeignKeysPragma?: boolean },
): BuildSqlShardsResult;

export const VERIFICATION_TABLES: readonly string[];

export function buildRowCountsSql(tables?: readonly string[]): string;
