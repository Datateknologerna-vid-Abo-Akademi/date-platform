import type { PlatformEnv } from "@/platform/env";
import { deleteMediaObject, isSafeStorageKey } from "@/platform/storage";
import { extractPublicMediaStorageKey } from "../validation";

function hasB2Credentials(env: PlatformEnv): boolean {
  return Boolean(env.B2_ACCESS_KEY_ID && env.B2_SECRET_ACCESS_KEY);
}

export async function deletePublicMediaBestEffort(
  env: PlatformEnv,
  value: string | null | undefined,
  label: string,
  requiredPrefix: string,
): Promise<void> {
  if (!hasB2Credentials(env)) return;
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
