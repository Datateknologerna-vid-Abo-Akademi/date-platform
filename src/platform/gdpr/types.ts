import type { Database } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";

export interface GdprSubjectLookup {
  normalizedEmail: string;
  userIds: readonly string[];
  userIdSet: ReadonlySet<string>;
}

export interface GdprExportContext {
  env: PlatformEnv;
  db: Database;
  subject: GdprSubjectLookup;
}

export interface GdprErasureContext {
  env: PlatformEnv;
  db: Database;
  normalizedEmail: string;
  userIds: readonly string[];
  dryRun: boolean;
  now: Date;
  anonymizedEmail: (entityId: string) => string;
}

export function buildAnonymizedEmail(entityId: string): string {
  return `deleted-${entityId}@anonymized.invalid`;
}

export function chunkGdprValues<T>(items: readonly T[], chunkSize = 50): T[][] {
  if (items.length === 0) return [];
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += chunkSize) {
    chunks.push(items.slice(index, index + chunkSize));
  }
  return chunks;
}
