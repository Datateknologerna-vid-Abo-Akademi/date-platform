export type DirectUploadScope =
  | "gallery"
  | "exambank"
  | "archive"
  | "archive_public"
  | "editor"
  | "staticpages"
  | "instagram"
  | "publications"
  | "expenses"
  | "expense_signatures";

export type DirectUploadErrorMessages = {
  presign: string;
  put: string;
  finalize: string;
};

export type DirectUploadRequest = {
  scope: DirectUploadScope;
  relativeKey: string;
  contentType: string;
  file: File;
  errors: DirectUploadErrorMessages;
};

export type DirectUploadResult = {
  storageKey: string;
  url: string | null;
};

type PresignResponse = {
  url: string;
  uploadToken: string;
};

type FinalizeResponse = {
  storageKey: string;
  url?: string | null;
};

const SAFE_UPLOAD_EXTENSION_RE = /^[a-z0-9]{1,10}$/;

/**
 * Extracts a safe lowercase alphanumeric file extension for B2 object keys.
 * Falls back when the filename has no extension, ends with a trailing dot, or
 * contains whitespace, parentheses, or path separators.
 */
export function sanitizeUploadExtension(fileName: string, fallback: string): string {
  const normalizedFallback =
    fallback
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "") || "bin";
  const lastDot = fileName.lastIndexOf(".");
  if (lastDot < 0 || lastDot === fileName.length - 1) {
    return normalizedFallback;
  }
  const candidate = fileName
    .slice(lastDot + 1)
    .trim()
    .toLowerCase();
  return SAFE_UPLOAD_EXTENSION_RE.test(candidate) ? candidate : normalizedFallback;
}

/**
 * Uploads a browser file directly to storage through the presign, PUT, and
 * finalize handshake. Callers own key selection, content type defaults, and
 * feature-specific error messages.
 */
export async function uploadFileToStorage(
  request: DirectUploadRequest,
): Promise<DirectUploadResult> {
  const { scope, relativeKey, contentType, file, errors } = request;
  const presign = await fetch("/api/v1/uploads/presign", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      scope,
      relativeKey,
      contentType,
      sizeBytes: file.size,
    }),
  });
  if (!presign.ok) throw new Error(errors.presign);
  const signed = (await presign.json()) as PresignResponse;

  const put = await fetch(signed.url, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body: file,
  });
  if (!put.ok) throw new Error(errors.put);

  const finalize = await fetch("/api/v1/uploads/finalize", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ uploadToken: signed.uploadToken }),
  });
  if (!finalize.ok) throw new Error(errors.finalize);
  const finalized = (await finalize.json()) as FinalizeResponse;
  return {
    storageKey: finalized.storageKey,
    url: finalized.url ?? null,
  };
}

export type ScopedAssetUploadRequest = {
  scope: DirectUploadScope;
  /** Key prefix ending in a separator or filename prefix (e.g. `"editor/event-"` or `"pages/"`). */
  keyPrefix: string;
  file: File;
  fallbackExtension: string;
  fallbackContentType: string;
  errors: DirectUploadErrorMessages;
};

/**
 * Generates a UUID-based storage key with a sanitized extension under
 * `keyPrefix` and uploads the file through the presign/PUT/finalize handshake.
 */
export async function uploadScopedAsset(
  request: ScopedAssetUploadRequest,
): Promise<DirectUploadResult> {
  const ext = sanitizeUploadExtension(request.file.name, request.fallbackExtension);
  const relativeKey = `${request.keyPrefix}${crypto.randomUUID()}.${ext}`;
  return uploadFileToStorage({
    scope: request.scope,
    relativeKey,
    contentType: request.file.type || request.fallbackContentType,
    file: request.file,
    errors: request.errors,
  });
}
