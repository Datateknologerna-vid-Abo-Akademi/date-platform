export const CORE_RESTORE_TABLES: readonly string[];

export interface SanitizeD1ExportResult {
  sql: string;
  totalInputStatements: number;
  keptStatements: number;
  strippedStatements: number;
  tableCount: number;
  insertCount: number;
  indexCount: number;
  otherCount: number;
}

export function sanitizeD1ExportSqlWithStats(
  rawSql: string,
  options?: { orderByForeignKeys?: boolean },
): SanitizeD1ExportResult;

export function sanitizeD1ExportSql(
  rawSql: string,
  options?: { orderByForeignKeys?: boolean },
): string;

export function buildOutboxNeutralizationSql(nowMs?: number): string;

export function buildEventRoomReconcileOutboxSql(
  storageEventIds: readonly string[],
  options?: { nowMs?: number; idPrefix?: string },
): string;

export function formatBackupTimestampSlug(timestamp?: Date | number | string): string;

export interface BackupObjectKeys {
  timestampSlug: string;
  basePrefix: string;
  sqlGzKey: string;
  metaKey: string;
}

export function buildBackupObjectKeys(options: {
  prefix?: string;
  association: string;
  timestamp?: Date | number | string;
}): BackupObjectKeys;

export function parseBackupTimestampFromKey(key: string): number | null;

export interface BackupObjectEntry {
  key: string;
  lastModified?: Date | string | number | null;
  size?: number;
}

export function selectExpiredBackupKeys(
  objects: readonly (string | BackupObjectEntry)[],
  options?: { retentionDays?: number; nowMs?: number; keepMinCount?: number },
): string[];

export function selectLatestBackupKey(
  objects: readonly (string | BackupObjectEntry)[],
): string | null;

export function scrubAlertText(input: string): string;

export function isAllowedWebhookUrl(raw: string | undefined): string | null;

export function sendBackupAlert(options: {
  webhookUrl?: string;
  association?: string;
  event: string;
  summary: string;
  severity?: "error" | "warn";
  details?: Record<string, string | number | boolean | null | undefined>;
  fetchImpl?: typeof fetch;
}): Promise<boolean>;
