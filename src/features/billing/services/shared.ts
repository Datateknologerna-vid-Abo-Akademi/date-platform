import type { PlatformEnv } from "@/platform/env";
import {
  dispatchOutboxEntriesFastPath,
  insertOutboxEntryStandalone,
  type PreparedOutboxEntry,
} from "@/platform/jobs/outbox";

export function isForeignKeyConstraintError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && !seen.has(current)) {
    seen.add(current);
    const message =
      current instanceof Error
        ? current.message.toLowerCase()
        : typeof current === "string"
          ? current.toLowerCase()
          : "";
    if (
      message.includes("foreign key constraint") ||
      message.includes("constraint failed: foreign key") ||
      message.includes("foreign key")
    ) {
      return true;
    }
    if (typeof current !== "object" || current === null) break;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

export async function persistAndDispatchBillingEmailOnce(
  env: PlatformEnv,
  entry: PreparedOutboxEntry,
  now = new Date(),
): Promise<void> {
  const inserted = await insertOutboxEntryStandalone(env, entry);
  if (inserted) {
    await dispatchOutboxEntriesFastPath(env, [entry], { now });
  }
}

export function randomDigits(length: number): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < length; i++) {
    const digit = (bytes[i] ?? 0) % 10;
    // Keep the leading digit non-zero so reference numbers never drop digits.
    out += String(i === 0 && digit === 0 ? 1 : digit);
  }
  return out;
}
