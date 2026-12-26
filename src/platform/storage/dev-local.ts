import type { B2StorageConfig, HeadObjectMeta, StorageVisibility, StoredObjectMeta } from "./index";

export const DEV_MEDIA_PREFIX = "/__dev/media/";

export type LocalDevMediaEnv = B2StorageConfig & {
  BETTER_AUTH_URL?: string;
  PUBLIC_SITE_URL?: string;
};

/**
 * Returns true only during `pnpm dev` when Backblaze B2 credentials are not configured,
 * allowing direct uploads and media previews to work against `.local/media/` via Vite.
 * Statically dead-code eliminated in production builds (`import.meta.env.DEV === false`).
 */
export function isLocalDevMediaFallback(
  env: Pick<B2StorageConfig, "B2_ACCESS_KEY_ID" | "B2_SECRET_ACCESS_KEY">,
): boolean {
  return (
    Boolean(import.meta.env?.DEV) &&
    import.meta.env?.MODE !== "test" &&
    !(env.B2_ACCESS_KEY_ID && env.B2_SECRET_ACCESS_KEY)
  );
}

export function encodeDevMediaObjectKey(objectKey: string): string {
  return objectKey
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

export function buildLocalDevMediaPath(visibility: StorageVisibility, objectKey: string): string {
  return `${DEV_MEDIA_PREFIX}${visibility}/${encodeDevMediaObjectKey(objectKey)}`;
}

export function resolveLocalDevMediaOrigin(env: LocalDevMediaEnv): string {
  for (const raw of [env.BETTER_AUTH_URL, env.PUBLIC_SITE_URL]) {
    if (!raw) continue;
    try {
      return new URL(raw).origin;
    } catch {
      // Try next candidate.
    }
  }
  return "http://localhost:5173";
}

export function buildLocalDevMediaFetchUrl(
  env: LocalDevMediaEnv,
  visibility: StorageVisibility,
  objectKey: string,
): string {
  return `${resolveLocalDevMediaOrigin(env)}${buildLocalDevMediaPath(visibility, objectKey)}`;
}

export async function putLocalDevMediaObject(
  env: LocalDevMediaEnv,
  visibility: StorageVisibility,
  objectKey: string,
  body: BodyInit,
  contentType: string,
): Promise<StoredObjectMeta> {
  const response = await fetch(buildLocalDevMediaFetchUrl(env, visibility, objectKey), {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body,
  });
  if (!response.ok) {
    throw new Error(
      `Local dev media PUT failed (${response.status}) for ${visibility}/${objectKey}`,
    );
  }
  return {
    bucket: `local-dev-${visibility}`,
    key: objectKey,
    etag: response.headers.get("etag"),
    contentType,
  };
}

export async function headLocalDevMediaObject(
  env: LocalDevMediaEnv,
  visibility: StorageVisibility,
  objectKey: string,
): Promise<HeadObjectMeta | null> {
  const response = await fetch(buildLocalDevMediaFetchUrl(env, visibility, objectKey), {
    method: "HEAD",
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(
      `Local dev media HEAD failed (${response.status}) for ${visibility}/${objectKey}`,
    );
  }
  const rawLength = response.headers.get("content-length")?.trim() ?? "";
  const contentLength =
    rawLength !== "" && /^\d+$/.test(rawLength) ? Number.parseInt(rawLength, 10) : null;
  return {
    bucket: `local-dev-${visibility}`,
    key: objectKey,
    etag: response.headers.get("etag"),
    contentType: response.headers.get("content-type"),
    contentLength:
      contentLength !== null && Number.isSafeInteger(contentLength) ? contentLength : null,
  };
}

export async function getLocalDevMediaObject(
  env: LocalDevMediaEnv,
  visibility: StorageVisibility,
  objectKey: string,
): Promise<Response | null> {
  const response = await fetch(buildLocalDevMediaFetchUrl(env, visibility, objectKey), {
    method: "GET",
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(
      `Local dev media GET failed (${response.status}) for ${visibility}/${objectKey}`,
    );
  }
  return response;
}

export async function deleteLocalDevMediaObject(
  env: LocalDevMediaEnv,
  visibility: StorageVisibility,
  objectKey: string,
): Promise<void> {
  const response = await fetch(buildLocalDevMediaFetchUrl(env, visibility, objectKey), {
    method: "DELETE",
  });
  if (!response.ok && response.status !== 404) {
    throw new Error(
      `Local dev media DELETE failed (${response.status}) for ${visibility}/${objectKey}`,
    );
  }
}
