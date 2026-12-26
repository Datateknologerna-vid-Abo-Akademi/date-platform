import { isLocalDevMediaFallback } from "./dev-local";
import {
  type B2StorageConfig,
  deleteMediaObject,
  extractPublicMediaStorageKey,
  hasB2Credentials,
  isSafeStorageKey,
  type StorageVisibility,
} from "./index";

function hasMediaDeleteBackend(env: B2StorageConfig): boolean {
  return hasB2Credentials(env) || isLocalDevMediaFallback(env);
}

/**
 * Deletes a batch of media objects on a best-effort basis with bounded
 * concurrency so container deletions never exceed Workers subrequest limits.
 * Skips silently when neither B2 credentials nor the local dev store are active,
 * or when keys fail safety validation.
 */
export async function deleteMediaObjectsBestEffort(
  env: B2StorageConfig,
  objects: ReadonlyArray<{ visibility: StorageVisibility; key: string | null | undefined }>,
  options?: { concurrency?: number; requiredPrefix?: string },
): Promise<void> {
  if (!hasMediaDeleteBackend(env) || objects.length === 0) {
    return;
  }

  const seen = new Set<string>();
  const uniqueObjects: Array<{ visibility: StorageVisibility; key: string }> = [];
  for (const item of objects) {
    if (typeof item.key !== "string") continue;
    const trimmed = item.key.trim();
    if (!isSafeStorageKey(trimmed, options?.requiredPrefix)) continue;
    const dedupeKey = `${item.visibility}:${trimmed}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    uniqueObjects.push({ visibility: item.visibility, key: trimmed });
  }

  if (uniqueObjects.length === 0) {
    return;
  }

  const concurrency = Math.max(1, Math.trunc(options?.concurrency ?? 5));
  for (let i = 0; i < uniqueObjects.length; i += concurrency) {
    const batch = uniqueObjects.slice(i, i + concurrency);
    await Promise.allSettled(batch.map((obj) => deleteMediaObject(env, obj.visibility, obj.key)));
  }
}

/**
 * Deletes a single public media object (referenced by logical key or public URL)
 * on a best-effort basis, validating the required prefix before calling storage.
 */
export async function deletePublicMediaBestEffort(
  env: B2StorageConfig,
  value: string | null | undefined,
  label: string,
  requiredPrefix: string,
): Promise<void> {
  if (!hasMediaDeleteBackend(env)) return;
  const key = extractPublicMediaStorageKey(env, value, requiredPrefix);
  if (!key || !isSafeStorageKey(key, requiredPrefix)) return;
  try {
    await deleteMediaObject(env, "public", key);
  } catch (error) {
    console.error(`Failed to delete ${label} storage object`, {
      message: error instanceof Error ? error.message : String(error),
    });
  }
}
