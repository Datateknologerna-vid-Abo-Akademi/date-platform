import type { BatchItem } from "drizzle-orm/batch";
import type { Database } from "./index";

/**
 * Splits an array into consecutive chunks of at most `size` items.
 * Useful for keeping D1 `IN (...)` lists and batched writes safely under
 * Cloudflare D1's 100 bound-parameter limit.
 */
export function chunkArray<T>(items: readonly T[], size: number): T[][] {
  const safeSize = Math.max(1, Math.trunc(size));
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += safeSize) {
    chunks.push(items.slice(i, i + safeSize));
  }
  return chunks;
}

/**
 * Executes a list of Drizzle D1 batch statements in non-empty chunks of at most
 * `chunkSize` statements per `db.batch(...)` call. No-ops on an empty list.
 */
export async function runChunkedBatch(
  db: Pick<Database, "batch">,
  statements: readonly BatchItem<"sqlite">[],
  chunkSize = 40,
): Promise<void> {
  if (statements.length === 0) return;
  for (const chunk of chunkArray(statements, chunkSize)) {
    const [first, ...rest] = chunk;
    if (first) {
      await db.batch([first, ...rest]);
    }
  }
}
