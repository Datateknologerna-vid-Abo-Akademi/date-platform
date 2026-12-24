import type { PlatformEnv } from "@/platform/env";
import {
  dispatchOutboxEntriesFastPath,
  insertOutboxEntryStandalone,
  type PreparedOutboxEntry,
} from "@/platform/jobs/outbox";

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
