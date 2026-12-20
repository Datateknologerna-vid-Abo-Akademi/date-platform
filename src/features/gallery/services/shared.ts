import type { PlatformEnv } from "@/platform/env";
import {
  buildPublicMediaUrl,
  createPresignedDownloadUrl,
  deleteMediaObjectsBestEffort,
} from "@/platform/storage";

export async function deleteGalleryObjectsBestEffort(
  env: PlatformEnv,
  keys: Array<string | null | undefined>,
): Promise<void> {
  await deleteMediaObjectsBestEffort(
    env,
    keys.map((key) => ({ visibility: "private" as const, key })),
    { requiredPrefix: "gallery/" },
  );
}

export function resolveMediaUrl(
  env: PlatformEnv,
  key: string | null,
  usePrivatePresigned: boolean,
): Promise<string | null> {
  if (!key) return Promise.resolve(null);
  if (key.startsWith("//")) {
    return Promise.resolve(null);
  }
  if (
    key.startsWith("http://") ||
    key.startsWith("https://") ||
    (key.startsWith("/") && !key.startsWith("//"))
  ) {
    return Promise.resolve(key);
  }
  if (usePrivatePresigned) {
    return createPresignedDownloadUrl(env, key, 900);
  }
  return Promise.resolve(buildPublicMediaUrl(env, key));
}

export function slugifyGalleryTitle(title: string): string {
  const normalized = title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
  return normalized || "album";
}
