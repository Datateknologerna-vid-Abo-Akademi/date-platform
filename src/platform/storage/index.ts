import { AwsClient } from "aws4fetch";
import { hasControlChar } from "@/platform/security/safe-input";

export type StorageVisibility = "public" | "private";

export interface B2StorageConfig {
  B2_ENDPOINT_URL: string;
  B2_REGION: string;
  B2_PUBLIC_BUCKET: string;
  B2_PRIVATE_BUCKET: string;
  B2_PUBLIC_PREFIX: string;
  B2_PRIVATE_PREFIX: string;
  B2_PUBLIC_CUSTOM_DOMAIN?: string;
  B2_PRIVATE_CUSTOM_DOMAIN?: string;
  B2_ACCESS_KEY_ID?: string;
  B2_SECRET_ACCESS_KEY?: string;
}

export interface StoredObjectMeta {
  bucket: string;
  key: string;
  etag: string | null;
  contentType: string;
}

export interface HeadObjectMeta {
  bucket: string;
  key: string;
  etag: string | null;
  contentType: string | null;
  contentLength: number | null;
}

function trimSlashes(value: string): string {
  return value.replace(/^\/+|\/+$/g, "");
}

/**
 * Normalizes a Backblaze B2 custom domain binding whether configured as a bare
 * host (`media.example.org`) or with an explicit scheme (`https://media.example.org/`).
 */
export function normalizeCustomDomain(raw: string | undefined): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return "";
  try {
    const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(candidate);
    return parsed.host;
  } catch {
    return trimSlashes(trimmed.replace(/^https?:\/\//i, ""));
  }
}

function getBucketAndPrefix(
  env: B2StorageConfig,
  visibility: StorageVisibility,
): { bucket: string; prefix: string; customDomain: string } {
  if (visibility === "public") {
    return {
      bucket: env.B2_PUBLIC_BUCKET,
      prefix: trimSlashes(env.B2_PUBLIC_PREFIX),
      customDomain: normalizeCustomDomain(env.B2_PUBLIC_CUSTOM_DOMAIN),
    };
  }
  return {
    bucket: env.B2_PRIVATE_BUCKET,
    prefix: trimSlashes(env.B2_PRIVATE_PREFIX),
    customDomain: normalizeCustomDomain(env.B2_PRIVATE_CUSTOM_DOMAIN),
  };
}

const UNSAFE_ENCODED_SEGMENT_RE = /%(?:2e|2f|5c|00)/i;

/**
 * Validates that a logical Backblaze B2 object key cannot traverse directories
 * (`..`, `.`), inject backslashes/query/fragment delimiters, or escape a required prefix.
 */
export function isSafeStorageKey(key: string, requiredPrefix?: string): boolean {
  const trimmed = key.trim();
  if (
    !trimmed ||
    trimmed.length > 500 ||
    trimmed.startsWith("/") ||
    trimmed.includes("\\") ||
    trimmed.includes("\0") ||
    trimmed.includes("?") ||
    trimmed.includes("#") ||
    hasControlChar(trimmed) ||
    UNSAFE_ENCODED_SEGMENT_RE.test(trimmed)
  ) {
    return false;
  }
  const segments = trimmed.split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    return false;
  }
  if (requiredPrefix && !trimmed.startsWith(requiredPrefix)) {
    return false;
  }
  return true;
}

export function assertSafeStorageKey(key: string, requiredPrefix?: string): string {
  const trimmed = key.trim();
  if (!isSafeStorageKey(trimmed, requiredPrefix)) {
    throw new Error("Invalid storage object key");
  }
  return trimmed;
}

/**
 * Resolves a logical storage key against the association's Backblaze B2 prefix
 * (`<assoc>/public/...` or `<assoc>/media/...`), preserving compatibility with
 * existing DaTe 2.0 object keys without double-prefixing.
 */
export function resolveB2ObjectKey(
  env: B2StorageConfig,
  visibility: StorageVisibility,
  relativeKey: string,
): string {
  const cleanKey = assertSafeStorageKey(trimSlashes(relativeKey));
  const { prefix } = getBucketAndPrefix(env, visibility);
  if (!prefix || cleanKey.startsWith(`${prefix}/`)) {
    return cleanKey;
  }
  return `${prefix}/${cleanKey}`;
}

function buildPathStyleS3Url(env: B2StorageConfig, bucket: string, objectKey: string): URL {
  const safeKey = assertSafeStorageKey(objectKey);
  const base = env.B2_ENDPOINT_URL.replace(/\/+$/, "");
  const encodedKey = safeKey
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return new URL(`${base}/${encodeURIComponent(bucket)}/${encodedKey}`);
}

export function hasB2Credentials(
  env: Pick<B2StorageConfig, "B2_ACCESS_KEY_ID" | "B2_SECRET_ACCESS_KEY">,
): boolean {
  return Boolean(env.B2_ACCESS_KEY_ID && env.B2_SECRET_ACCESS_KEY);
}

/**
 * Extracts a safe relative B2 object key from either a stored logical key (e.g. `pages/...`)
 * or a public media URL belonging to this association's B2 bucket or custom domain.
 */
export function extractPublicMediaStorageKey(
  env: B2StorageConfig,
  value: string | null | undefined,
  requiredPrefix?: string,
): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^https?:\/\//i.test(trimmed) && !trimmed.startsWith("/")) {
    return isSafeStorageKey(trimmed, requiredPrefix) ? trimmed : null;
  }
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    const publicPrefix = trimSlashes(env.B2_PUBLIC_PREFIX);
    const customDomain = normalizeCustomDomain(env.B2_PUBLIC_CUSTOM_DOMAIN);
    let candidatePath: string | null = null;
    if (customDomain && parsed.protocol === "https:" && parsed.host === customDomain) {
      candidatePath = parsed.pathname.replace(/^\/+/, "");
    } else if (env.B2_ENDPOINT_URL && env.B2_PUBLIC_BUCKET) {
      const endpoint = new URL(env.B2_ENDPOINT_URL);
      const bucketPrefix = `/${encodeURIComponent(env.B2_PUBLIC_BUCKET)}/`;
      if (parsed.origin === endpoint.origin && parsed.pathname.startsWith(bucketPrefix)) {
        candidatePath = parsed.pathname.slice(bucketPrefix.length);
      }
    }
    if (!candidatePath) return null;
    const decoded = candidatePath
      .split("/")
      .map((segment) => decodeURIComponent(segment))
      .join("/");
    const stripped =
      publicPrefix && decoded.startsWith(`${publicPrefix}/`)
        ? decoded.slice(publicPrefix.length + 1)
        : decoded;
    return isSafeStorageKey(stripped, requiredPrefix) ? stripped : null;
  } catch {
    return null;
  }
}

function createB2Client(env: B2StorageConfig): AwsClient {
  if (!hasB2Credentials(env)) {
    throw new Error(
      "B2_ACCESS_KEY_ID and B2_SECRET_ACCESS_KEY must be configured via wrangler secret or .dev.vars",
    );
  }
  return new AwsClient({
    accessKeyId: env.B2_ACCESS_KEY_ID as string,
    secretAccessKey: env.B2_SECRET_ACCESS_KEY as string,
    service: "s3",
    region: env.B2_REGION,
  });
}

/**
 * Builds an unsigned public URL for Backblaze B2 public media (events, gallery, publications).
 * Uses `B2_PUBLIC_CUSTOM_DOMAIN` when configured (e.g. a Cloudflare Bandwidth Alliance proxy),
 * otherwise falls back to path-style B2 S3 URLs.
 */
export function buildPublicMediaUrl(env: B2StorageConfig, relativeKey: string): string {
  const { bucket, customDomain } = getBucketAndPrefix(env, "public");
  const objectKey = resolveB2ObjectKey(env, "public", relativeKey);
  const encodedKey = objectKey
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");

  if (customDomain) {
    return `https://${customDomain}/${encodedKey}`;
  }
  return buildPathStyleS3Url(env, bucket, objectKey).toString();
}

/**
 * Generates a SigV4 presigned PUT URL so browsers (e.g. Uppy / direct upload widgets)
 * upload files directly to Backblaze B2 without routing request bodies through the Worker.
 */
export async function createPresignedUploadUrl(
  env: B2StorageConfig,
  visibility: StorageVisibility,
  relativeKey: string,
  options: { contentType: string; contentLength?: number; expiresSeconds?: number },
): Promise<{ url: string; key: string; bucket: string; expiresSeconds: number }> {
  const client = createB2Client(env);
  const { bucket } = getBucketAndPrefix(env, visibility);
  const key = resolveB2ObjectKey(env, visibility, relativeKey);
  const expiresSeconds = options.expiresSeconds ?? 900;

  const targetUrl = buildPathStyleS3Url(env, bucket, key);
  targetUrl.searchParams.set("X-Amz-Expires", String(expiresSeconds));

  const signedHeaders: Record<string, string> = {
    "Content-Type": options.contentType,
  };
  if (
    typeof options.contentLength === "number" &&
    Number.isInteger(options.contentLength) &&
    options.contentLength > 0
  ) {
    signedHeaders["Content-Length"] = String(options.contentLength);
  }

  const signed = await client.sign(
    new Request(targetUrl.toString(), {
      method: "PUT",
      headers: signedHeaders,
    }),
    // aws4fetch excludes content-type and content-length from the signature by
    // default. Include all request headers so a presigned PUT enforces the
    // declared Content-Length and Content-Type at B2.
    { aws: { signQuery: true, allHeaders: true } },
  );

  return {
    url: signed.url,
    key,
    bucket,
    expiresSeconds,
  };
}

/**
 * Generates a short-lived SigV4 presigned GET URL for private Backblaze B2 media
 * (expense receipts, member-gated archive documents, exam bank PDFs).
 * Rewrites the host to `B2_PRIVATE_CUSTOM_DOMAIN` when configured (matching DaTe 2.0's
 * Cloudflare reverse proxy pattern).
 */
export async function createPresignedDownloadUrl(
  env: B2StorageConfig,
  relativeKey: string,
  expiresSeconds = 300,
): Promise<string> {
  const client = createB2Client(env);
  const { bucket, customDomain } = getBucketAndPrefix(env, "private");
  const key = resolveB2ObjectKey(env, "private", relativeKey);

  const targetUrl = buildPathStyleS3Url(env, bucket, key);
  targetUrl.searchParams.set("X-Amz-Expires", String(expiresSeconds));

  const signed = await client.sign(new Request(targetUrl.toString(), { method: "GET" }), {
    aws: { signQuery: true },
  });

  if (!customDomain) {
    return signed.url;
  }

  const rewritten = new URL(signed.url);
  rewritten.host = customDomain;
  return rewritten.toString();
}

/**
 * Streams an object directly from the Worker into Backblaze B2 via S3v4 PUT.
 */
export async function putMediaObject(
  env: B2StorageConfig,
  visibility: StorageVisibility,
  relativeKey: string,
  body: BodyInit,
  contentType: string,
): Promise<StoredObjectMeta> {
  const client = createB2Client(env);
  const { bucket } = getBucketAndPrefix(env, visibility);
  const key = resolveB2ObjectKey(env, visibility, relativeKey);
  const targetUrl = buildPathStyleS3Url(env, bucket, key);

  const response = await client.fetch(targetUrl.toString(), {
    method: "PUT",
    headers: {
      "Content-Type": contentType,
      "Cache-Control":
        visibility === "public" ? "public, max-age=31536000, immutable" : "private, no-store",
    },
    body,
  });

  if (!response.ok) {
    throw new Error(`Backblaze B2 PUT failed (${response.status}) for ${bucket}/${key}`);
  }

  return {
    bucket,
    key,
    etag: response.headers.get("etag"),
    contentType,
  };
}

/**
 * Reads object metadata from Backblaze B2 via S3v4 HEAD. Returns null when the
 * object does not exist (404) and throws on other non-success responses.
 */
export async function headMediaObject(
  env: B2StorageConfig,
  visibility: StorageVisibility,
  relativeKey: string,
): Promise<HeadObjectMeta | null> {
  const client = createB2Client(env);
  const { bucket } = getBucketAndPrefix(env, visibility);
  const key = resolveB2ObjectKey(env, visibility, relativeKey);
  const targetUrl = buildPathStyleS3Url(env, bucket, key);

  const response = await client.fetch(targetUrl.toString(), { method: "HEAD" });
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(`Backblaze B2 HEAD failed (${response.status}) for ${bucket}/${key}`);
  }

  const rawLength = response.headers.get("content-length");
  const trimmedLength = rawLength?.trim() ?? "";
  const contentLength =
    trimmedLength !== "" && /^\d+$/.test(trimmedLength) ? Number.parseInt(trimmedLength, 10) : null;

  return {
    bucket,
    key,
    etag: response.headers.get("etag"),
    contentType: response.headers.get("content-type"),
    contentLength:
      contentLength !== null && Number.isSafeInteger(contentLength) ? contentLength : null,
  };
}

/**
 * Fetches an object stream from Backblaze B2 via S3v4 GET.
 */
export async function getMediaObject(
  env: B2StorageConfig,
  visibility: StorageVisibility,
  relativeKey: string,
): Promise<Response | null> {
  const client = createB2Client(env);
  const { bucket } = getBucketAndPrefix(env, visibility);
  const key = resolveB2ObjectKey(env, visibility, relativeKey);
  const targetUrl = buildPathStyleS3Url(env, bucket, key);

  const response = await client.fetch(targetUrl.toString(), { method: "GET" });
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(`Backblaze B2 GET failed (${response.status}) for ${bucket}/${key}`);
  }
  return response;
}

/**
 * Deletes an object from Backblaze B2 via S3v4 DELETE.
 */
export async function deleteMediaObject(
  env: B2StorageConfig,
  visibility: StorageVisibility,
  relativeKey: string,
): Promise<void> {
  const client = createB2Client(env);
  const { bucket } = getBucketAndPrefix(env, visibility);
  const key = resolveB2ObjectKey(env, visibility, relativeKey);
  const targetUrl = buildPathStyleS3Url(env, bucket, key);

  const response = await client.fetch(targetUrl.toString(), { method: "DELETE" });
  if (!response.ok && response.status !== 404) {
    throw new Error(`Backblaze B2 DELETE failed (${response.status}) for ${bucket}/${key}`);
  }
}

/**
 * Deletes a batch of Backblaze B2 objects on a best-effort basis with bounded
 * concurrency so container deletions never exceed Workers subrequest limits.
 * Skips silently when B2 credentials are absent or keys fail safety validation.
 */
export async function deleteMediaObjectsBestEffort(
  env: B2StorageConfig,
  objects: ReadonlyArray<{ visibility: StorageVisibility; key: string | null | undefined }>,
  options?: { concurrency?: number; requiredPrefix?: string },
): Promise<void> {
  if (!hasB2Credentials(env) || objects.length === 0) {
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
 * on a best-effort basis, validating the required prefix before calling B2.
 */
export async function deletePublicMediaBestEffort(
  env: B2StorageConfig,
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
