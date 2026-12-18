/**
 * Client-side image normalization, resizing, JPEG compression, and thumbnail
 * generation, plus pure magic-byte validation shared with server upload routes.
 *
 * Keeps the Workers SSR bundle lightweight by running all canvas/bitmap work
 * strictly in the browser while sharing only pure byte-inspection helpers on
 * the server.
 */

export interface ScaledDimensions {
  width: number;
  height: number;
}

export interface PreparedGalleryImage {
  displayFile: File;
  thumbnailFile: File | null;
  width: number | null;
  height: number | null;
}

export interface PreparedCoverImage {
  file: File;
  width: number | null;
  height: number | null;
}

const GALLERY_DISPLAY_MAX_WIDTH = 1600;
const GALLERY_THUMBNAIL_MAX_EDGE = 480;
const LARGE_PIXEL_THRESHOLD = 1_500_000;
const LARGE_FILE_BYTES_THRESHOLD = 4 * 1024 * 1024;

function normalizeContentType(contentType: string): string {
  return contentType.split(";")[0]?.trim().toLowerCase() ?? "";
}

function matchesPrefix(bytes: Uint8Array, expected: readonly number[], offset = 0): boolean {
  if (bytes.length < offset + expected.length) return false;
  for (let i = 0; i < expected.length; i++) {
    if (bytes[offset + i] !== expected[i]) return false;
  }
  return true;
}

const ZIP_MIME_TYPES = new Set([
  "application/zip",
  "application/x-zip-compressed",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-word.document.macroenabled.12",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.oasis.opendocument.text",
  "application/vnd.oasis.opendocument.spreadsheet",
  "application/vnd.oasis.opendocument.presentation",
]);

const OLE2_MIME_TYPES = new Set([
  "application/msword",
  "application/vnd.ms-excel",
  "application/vnd.ms-powerpoint",
]);

const GZIP_MIME_TYPES = new Set(["application/gzip", "application/x-gzip"]);
const RAR_MIME_TYPES = new Set(["application/vnd.rar", "application/x-rar-compressed"]);
const UNCHECKED_TEXT_OR_STREAM_TYPES = new Set(["text/plain", "text/csv", "application/x-tar"]);

/**
 * Verifies that the leading file bytes (up to 16 bytes) match the expected
 * binary signature for the declared MIME type. Fails closed on unrecognized
 * MIME types or truncated binary headers.
 */
export function detectFileMagicBytes(bytes: Uint8Array, contentType: string): boolean {
  const mime = normalizeContentType(contentType);
  if (!mime) return false;

  if (UNCHECKED_TEXT_OR_STREAM_TYPES.has(mime)) {
    return true;
  }

  if (mime === "image/jpeg") {
    return matchesPrefix(bytes, [0xff, 0xd8, 0xff]);
  }
  if (mime === "image/png") {
    return matchesPrefix(bytes, [0x89, 0x50, 0x4e, 0x47]);
  }
  if (mime === "image/gif") {
    return matchesPrefix(bytes, [0x47, 0x49, 0x46, 0x38]);
  }
  if (mime === "image/webp") {
    return (
      matchesPrefix(bytes, [0x52, 0x49, 0x46, 0x46], 0) &&
      matchesPrefix(bytes, [0x57, 0x45, 0x42, 0x50], 8)
    );
  }
  if (mime === "image/heic" || mime === "image/heif") {
    // ISO Base Media File Format: bytes 4..7 are ASCII "ftyp"
    return matchesPrefix(bytes, [0x66, 0x74, 0x79, 0x70], 4);
  }
  if (mime === "application/pdf") {
    // ASCII "%PDF-"
    return matchesPrefix(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d]);
  }
  if (ZIP_MIME_TYPES.has(mime)) {
    return (
      matchesPrefix(bytes, [0x50, 0x4b, 0x03, 0x04]) ||
      matchesPrefix(bytes, [0x50, 0x4b, 0x05, 0x06]) ||
      matchesPrefix(bytes, [0x50, 0x4b, 0x07, 0x08])
    );
  }
  if (OLE2_MIME_TYPES.has(mime)) {
    return matchesPrefix(bytes, [0xd0, 0xcf, 0x11, 0xe0]);
  }
  if (GZIP_MIME_TYPES.has(mime)) {
    return matchesPrefix(bytes, [0x1f, 0x8b]);
  }
  if (mime === "application/x-7z-compressed") {
    return matchesPrefix(bytes, [0x37, 0x7a, 0xbc, 0xaf]);
  }
  if (RAR_MIME_TYPES.has(mime)) {
    return matchesPrefix(bytes, [0x52, 0x61, 0x72, 0x21]);
  }

  return false;
}

/**
 * Computes aspect-ratio-preserving target dimensions bounded by optional
 * maxWidth and maxHeight without ever upscaling.
 */
export function computeScaledDimensions(
  srcWidth: number,
  srcHeight: number,
  bounds: { maxWidth?: number; maxHeight?: number },
): ScaledDimensions {
  if (
    !Number.isFinite(srcWidth) ||
    !Number.isFinite(srcHeight) ||
    srcWidth <= 0 ||
    srcHeight <= 0
  ) {
    return { width: 0, height: 0 };
  }
  let scale = 1;
  if (bounds.maxWidth && bounds.maxWidth > 0 && srcWidth > bounds.maxWidth) {
    scale = Math.min(scale, bounds.maxWidth / srcWidth);
  }
  if (bounds.maxHeight && bounds.maxHeight > 0 && srcHeight > bounds.maxHeight) {
    scale = Math.min(scale, bounds.maxHeight / srcHeight);
  }
  return {
    width: Math.max(1, Math.round(srcWidth * scale)),
    height: Math.max(1, Math.round(srcHeight * scale)),
  };
}

/**
 * Replaces a filename's extension with `.jpg` after client-side JPEG encoding.
 */
export function replaceFileExtensionWithJpg(fileName: string, suffix = ""): string {
  const trimmed = fileName.trim() || "photo";
  const lastDot = trimmed.lastIndexOf(".");
  const base = lastDot > 0 ? trimmed.slice(0, lastDot) : trimmed;
  return `${base}${suffix}.jpg`;
}

/**
 * Runs an async worker over an ordered array with bounded concurrency,
 * returning per-item settled results so individual failures never abort the
 * remaining items.
 */
export async function runWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<
  Array<
    | { status: "fulfilled"; value: R; index: number }
    | { status: "rejected"; reason: unknown; index: number }
  >
> {
  const results = new Array<
    | { status: "fulfilled"; value: R; index: number }
    | { status: "rejected"; reason: unknown; index: number }
  >(items.length);
  if (items.length === 0) return results;

  const limit = Math.max(1, Math.min(Math.trunc(concurrency), items.length));
  let nextIndex = 0;

  async function runWorker() {
    while (true) {
      const current = nextIndex;
      if (current >= items.length) return;
      nextIndex += 1;
      const item = items[current];
      if (item === undefined) continue;
      try {
        const value = await worker(item, current);
        results[current] = { status: "fulfilled", value, index: current };
      } catch (reason) {
        results[current] = { status: "rejected", reason, index: current };
      }
    }
  }

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  return results;
}

function canProcessImagesInBrowser(): boolean {
  return (
    typeof createImageBitmap === "function" &&
    (typeof document !== "undefined" || typeof OffscreenCanvas !== "undefined")
  );
}

async function encodeBitmapToJpegBlob(
  bitmap: ImageBitmap,
  width: number,
  height: number,
  quality: number,
): Promise<Blob | null> {
  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    return new Promise<Blob | null>((resolve) => {
      canvas.toBlob((blob) => resolve(blob), "image/jpeg", quality);
    });
  }
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    return canvas.convertToBlob({ type: "image/jpeg", quality });
  }
  return null;
}

async function decodeImageBitmap(file: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return createImageBitmap(file);
  }
}

/**
 * Browser-side image preparation for gallery uploads:
 * - Decodes with EXIF orientation normalization (and strips EXIF/GPS metadata
 *   when redrawn onto canvas).
 * - Scales down the display image to max 1600px wide (never upscaling) and
 *   encodes as JPEG (quality 0.80, or 0.72 for large photos).
 * - Generates a 480px-max-edge JPEG thumbnail.
 * - Falls back cleanly to the raw file when browser bitmap/canvas APIs are
 *   unavailable or cannot decode the source format.
 */
export async function prepareGalleryImageUpload(file: File): Promise<PreparedGalleryImage> {
  if (!canProcessImagesInBrowser()) {
    return { displayFile: file, thumbnailFile: null, width: null, height: null };
  }

  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await decodeImageBitmap(file);
    const srcWidth = bitmap.width;
    const srcHeight = bitmap.height;
    if (srcWidth <= 0 || srcHeight <= 0) {
      return { displayFile: file, thumbnailFile: null, width: null, height: null };
    }

    const isGif = normalizeContentType(file.type) === "image/gif";
    const displayDims = isGif
      ? { width: srcWidth, height: srcHeight }
      : computeScaledDimensions(srcWidth, srcHeight, { maxWidth: GALLERY_DISPLAY_MAX_WIDTH });

    let displayFile = file;
    if (!isGif) {
      const displayQuality =
        displayDims.width * displayDims.height >= LARGE_PIXEL_THRESHOLD ||
        file.size >= LARGE_FILE_BYTES_THRESHOLD
          ? 0.72
          : 0.8;
      const displayBlob = await encodeBitmapToJpegBlob(
        bitmap,
        displayDims.width,
        displayDims.height,
        displayQuality,
      );
      if (displayBlob && displayBlob.size > 0) {
        displayFile = new File([displayBlob], replaceFileExtensionWithJpg(file.name), {
          type: "image/jpeg",
        });
      }
    }

    const thumbDims = computeScaledDimensions(srcWidth, srcHeight, {
      maxWidth: GALLERY_THUMBNAIL_MAX_EDGE,
      maxHeight: GALLERY_THUMBNAIL_MAX_EDGE,
    });
    const thumbnailBlob = await encodeBitmapToJpegBlob(
      bitmap,
      thumbDims.width,
      thumbDims.height,
      0.78,
    );
    const thumbnailFile =
      thumbnailBlob && thumbnailBlob.size > 0
        ? new File([thumbnailBlob], replaceFileExtensionWithJpg(file.name, "-thumb"), {
            type: "image/jpeg",
          })
        : null;

    return {
      displayFile,
      thumbnailFile,
      width: displayDims.width,
      height: displayDims.height,
    };
  } catch {
    return { displayFile: file, thumbnailFile: null, width: null, height: null };
  } finally {
    bitmap?.close();
  }
}

/**
 * Browser-side image preparation for standalone album covers and event
 * backgrounds: normalizes EXIF orientation, caps the longest edge to `maxEdge`
 * (default 1920px) without upscaling, and encodes as JPEG.
 */
export async function prepareCoverOrBackgroundImage(
  file: File,
  maxEdge = 1920,
): Promise<PreparedCoverImage> {
  if (!canProcessImagesInBrowser()) {
    return { file, width: null, height: null };
  }

  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await decodeImageBitmap(file);
    const srcWidth = bitmap.width;
    const srcHeight = bitmap.height;
    if (srcWidth <= 0 || srcHeight <= 0) {
      return { file, width: null, height: null };
    }

    const dims = computeScaledDimensions(srcWidth, srcHeight, {
      maxWidth: maxEdge,
      maxHeight: maxEdge,
    });
    const quality =
      dims.width * dims.height >= LARGE_PIXEL_THRESHOLD || file.size >= LARGE_FILE_BYTES_THRESHOLD
        ? 0.75
        : 0.82;
    const blob = await encodeBitmapToJpegBlob(bitmap, dims.width, dims.height, quality);
    if (!blob || blob.size === 0) {
      return { file, width: srcWidth, height: srcHeight };
    }

    return {
      file: new File([blob], replaceFileExtensionWithJpg(file.name), {
        type: "image/jpeg",
      }),
      width: dims.width,
      height: dims.height,
    };
  } catch {
    return { file, width: null, height: null };
  } finally {
    bitmap?.close();
  }
}
