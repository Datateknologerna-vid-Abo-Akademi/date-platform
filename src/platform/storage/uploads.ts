import { and, eq, gt } from "drizzle-orm";
import { verification as verificationTable } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { isSafeStorageKey } from "./index";

export type UploadScope =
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

export interface UploadScopePolicy {
  prefix: string;
  visibility: "public" | "private";
  maxBytes: number;
  allowedContentTypes: ReadonlySet<string>;
}

const DOCUMENT_AND_ARCHIVE_CONTENT_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "text/plain",
  "text/csv",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-word.document.macroenabled.12",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.oasis.opendocument.text",
  "application/vnd.oasis.opendocument.spreadsheet",
  "application/vnd.oasis.opendocument.presentation",
  "application/zip",
  "application/x-zip-compressed",
  "application/x-7z-compressed",
  "application/vnd.rar",
  "application/x-rar-compressed",
  "application/gzip",
  "application/x-gzip",
  "application/x-tar",
] as const;

export const UPLOAD_SCOPE_POLICIES: Record<UploadScope, UploadScopePolicy> = {
  gallery: {
    prefix: "gallery/",
    visibility: "private",
    maxBytes: 25 * 1024 * 1024,
    allowedContentTypes: new Set([
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/gif",
      "image/heic",
      "image/heif",
    ]),
  },
  exambank: {
    prefix: "exambank/",
    visibility: "private",
    maxBytes: 200 * 1024 * 1024,
    allowedContentTypes: new Set(DOCUMENT_AND_ARCHIVE_CONTENT_TYPES),
  },
  archive: {
    prefix: "archive/",
    visibility: "private",
    maxBytes: 512 * 1024 * 1024,
    allowedContentTypes: new Set(DOCUMENT_AND_ARCHIVE_CONTENT_TYPES),
  },
  archive_public: {
    prefix: "archive/",
    visibility: "public",
    maxBytes: 512 * 1024 * 1024,
    allowedContentTypes: new Set(DOCUMENT_AND_ARCHIVE_CONTENT_TYPES),
  },
  editor: {
    prefix: "editor/",
    visibility: "public",
    maxBytes: 25 * 1024 * 1024,
    allowedContentTypes: new Set([
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/gif",
      "image/heic",
      "image/heif",
    ]),
  },
  staticpages: {
    prefix: "pages/",
    visibility: "public",
    maxBytes: 25 * 1024 * 1024,
    allowedContentTypes: new Set([
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/gif",
      "image/heic",
      "image/heif",
    ]),
  },
  instagram: {
    prefix: "instagram/",
    visibility: "public",
    maxBytes: 10 * 1024 * 1024,
    allowedContentTypes: new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]),
  },
  publications: {
    prefix: "publications/",
    visibility: "private",
    maxBytes: 50 * 1024 * 1024,
    allowedContentTypes: new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]),
  },
  expenses: {
    prefix: "expenses/receipts/",
    visibility: "private",
    maxBytes: 10 * 1024 * 1024,
    allowedContentTypes: new Set([
      "application/pdf",
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/gif",
    ]),
  },
  expense_signatures: {
    prefix: "expenses/signatures/",
    visibility: "private",
    maxBytes: 2 * 1024 * 1024,
    allowedContentTypes: new Set(["image/png", "image/jpeg", "image/webp"]),
  },
};

export type UploadValidationResult =
  | { ok: true; normalizedKey: string; policy: UploadScopePolicy }
  | {
      ok: false;
      code: "invalid_key" | "prefix_mismatch" | "unsupported_content_type" | "file_too_large";
    };

export function normalizeMimeType(value: string): string {
  return value.split(";")[0]?.trim().toLowerCase() ?? "";
}

export type UploadObjectVerificationResult =
  | { ok: true }
  | {
      ok: false;
      code: "object_not_found" | "size_mismatch" | "content_type_mismatch";
    };

/**
 * Validates the metadata returned by a storage HEAD against the pending upload
 * record. Missing headers are treated conservatively as mismatches.
 */
export function verifyUploadedObjectMetadata(
  expected: { contentType: string; sizeBytes?: number; maxBytes?: number },
  actual: { contentType: string | null; contentLength: number | null } | null,
): UploadObjectVerificationResult {
  if (!actual) {
    return { ok: false, code: "object_not_found" };
  }
  const expectedMime = normalizeMimeType(expected.contentType);
  const actualMime = actual.contentType === null ? "" : normalizeMimeType(actual.contentType);
  if (!expectedMime || !actualMime || expectedMime !== actualMime) {
    return { ok: false, code: "content_type_mismatch" };
  }
  if (
    expected.sizeBytes !== undefined &&
    (actual.contentLength === null || actual.contentLength !== expected.sizeBytes)
  ) {
    return { ok: false, code: "size_mismatch" };
  }
  if (
    expected.maxBytes !== undefined &&
    (actual.contentLength === null ||
      actual.contentLength <= 0 ||
      actual.contentLength > expected.maxBytes)
  ) {
    return { ok: false, code: "size_mismatch" };
  }
  return { ok: true };
}

const EXTENSION_TO_ALLOWED_MIMES: Record<string, ReadonlySet<string>> = {
  pdf: new Set(["application/pdf"]),
  jpg: new Set(["image/jpeg"]),
  jpeg: new Set(["image/jpeg"]),
  jfif: new Set(["image/jpeg"]),
  png: new Set(["image/png"]),
  webp: new Set(["image/webp"]),
  gif: new Set(["image/gif"]),
  heic: new Set(["image/heic", "image/heif"]),
  heif: new Set(["image/heif", "image/heic"]),
  txt: new Set(["text/plain"]),
  md: new Set(["text/plain"]),
  csv: new Set(["text/csv", "text/plain"]),
  doc: new Set(["application/msword"]),
  docx: new Set(["application/vnd.openxmlformats-officedocument.wordprocessingml.document"]),
  docm: new Set(["application/vnd.ms-word.document.macroenabled.12"]),
  xls: new Set(["application/vnd.ms-excel"]),
  xlsx: new Set(["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]),
  ppt: new Set(["application/vnd.ms-powerpoint"]),
  pptx: new Set(["application/vnd.openxmlformats-officedocument.presentationml.presentation"]),
  odt: new Set(["application/vnd.oasis.opendocument.text"]),
  ods: new Set(["application/vnd.oasis.opendocument.spreadsheet"]),
  odp: new Set(["application/vnd.oasis.opendocument.presentation"]),
  zip: new Set(["application/zip", "application/x-zip-compressed"]),
  "7z": new Set(["application/x-7z-compressed"]),
  rar: new Set(["application/vnd.rar", "application/x-rar-compressed"]),
  gz: new Set(["application/gzip", "application/x-gzip"]),
  tgz: new Set(["application/gzip", "application/x-gzip"]),
  tar: new Set(["application/x-tar"]),
};

function isExtensionCompatibleWithMime(relativeKey: string, mime: string): boolean {
  const filename = relativeKey.split("/").pop() ?? "";
  const dotIdx = filename.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === filename.length - 1) {
    return true;
  }
  const ext = filename.slice(dotIdx + 1).toLowerCase();
  const allowedMimes = EXTENSION_TO_ALLOWED_MIMES[ext];
  if (!allowedMimes) {
    return false;
  }
  return allowedMimes.has(mime);
}

export interface VerifiedUploadRecord {
  userId: string;
  scope: UploadScope;
  storageKey: string;
  contentType: string;
  sizeBytes?: number;
  verifiedAt: number;
}

const VERIFIED_UPLOAD_TTL_SECONDS = 30 * 60;

function verifiedUploadRowId(scope: UploadScope, storageKey: string): string {
  return `upload:verified:${scope}:${storageKey}`;
}

function verifiedUploadOwnerIdentifier(userId: string): string {
  return `upload_verified:${userId}`;
}

export async function recordVerifiedUpload(
  env: Pick<PlatformEnv, "DB">,
  record: Omit<VerifiedUploadRecord, "verifiedAt">,
): Promise<void> {
  const now = new Date();
  const payload: VerifiedUploadRecord = {
    ...record,
    verifiedAt: now.getTime(),
  };
  const id = verifiedUploadRowId(record.scope, record.storageKey);
  const identifier = verifiedUploadOwnerIdentifier(record.userId);
  const expiresAt = new Date(now.getTime() + VERIFIED_UPLOAD_TTL_SECONDS * 1000);
  const db = createDb(env.DB);
  await db
    .insert(verificationTable)
    .values({
      id,
      identifier,
      value: JSON.stringify(payload),
      expiresAt,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: verificationTable.id,
      set: {
        identifier,
        value: JSON.stringify(payload),
        expiresAt,
        updatedAt: now,
      },
    });
}

/**
 * Atomically verifies and consumes a single-use finalize marker written by
 * `POST /api/v1/uploads/finalize` via D1 `DELETE ... RETURNING`, ensuring
 * concurrent replays cannot double-consume and downstream commit handlers
 * cannot attach unfinalized objects whose magic bytes were never checked.
 */
export async function consumeVerifiedUpload(
  env: Pick<PlatformEnv, "DB">,
  input: {
    scope: UploadScope;
    storageKey: string;
    expectedUserId?: string;
  },
): Promise<
  | { ok: true; record: VerifiedUploadRecord }
  | { ok: false; code: "not_finalized" | "owner_mismatch" }
> {
  const id = verifiedUploadRowId(input.scope, input.storageKey);
  const now = new Date();
  const db = createDb(env.DB);

  const whereClause =
    input.expectedUserId !== undefined
      ? and(
          eq(verificationTable.id, id),
          eq(verificationTable.identifier, verifiedUploadOwnerIdentifier(input.expectedUserId)),
          gt(verificationTable.expiresAt, now),
        )
      : and(eq(verificationTable.id, id), gt(verificationTable.expiresAt, now));

  const deleted = await db
    .delete(verificationTable)
    .where(whereClause)
    .returning({ value: verificationTable.value });

  const raw = deleted[0]?.value;
  if (!raw) {
    if (input.expectedUserId !== undefined) {
      const existing = await db
        .select({ identifier: verificationTable.identifier })
        .from(verificationTable)
        .where(and(eq(verificationTable.id, id), gt(verificationTable.expiresAt, now)))
        .limit(1);
      if (existing[0]) {
        return { ok: false, code: "owner_mismatch" };
      }
    }
    return { ok: false, code: "not_finalized" };
  }

  let parsed: VerifiedUploadRecord;
  try {
    parsed = JSON.parse(raw) as VerifiedUploadRecord;
  } catch {
    return { ok: false, code: "not_finalized" };
  }
  if (parsed.scope !== input.scope || parsed.storageKey !== input.storageKey) {
    return { ok: false, code: "not_finalized" };
  }
  if (input.expectedUserId !== undefined && parsed.userId !== input.expectedUserId) {
    return { ok: false, code: "owner_mismatch" };
  }
  return { ok: true, record: parsed };
}

/**
 * Validates direct browser-to-B2 upload requests (parity with `core/tests/test_uploads.py`):
 * enforces traversal guards, scope prefix pinning, MIME allowlists, extension/MIME consistency,
 * and byte-size limits.
 */
export function validateDirectUploadRequest(input: {
  scope: UploadScope;
  relativeKey: string;
  contentType: string;
  sizeBytes?: number;
}): UploadValidationResult {
  const policy = UPLOAD_SCOPE_POLICIES[input.scope];
  const key = input.relativeKey.trim();

  if (!isSafeStorageKey(key)) {
    return { ok: false, code: "invalid_key" };
  }

  if (!key.startsWith(policy.prefix)) {
    return { ok: false, code: "prefix_mismatch" };
  }

  const mime = normalizeMimeType(input.contentType);
  if (!policy.allowedContentTypes.has(mime) || !isExtensionCompatibleWithMime(key, mime)) {
    return { ok: false, code: "unsupported_content_type" };
  }

  if (input.sizeBytes !== undefined) {
    if (
      !Number.isFinite(input.sizeBytes) ||
      input.sizeBytes <= 0 ||
      input.sizeBytes > policy.maxBytes
    ) {
      return { ok: false, code: "file_too_large" };
    }
  }

  return { ok: true, normalizedKey: key, policy };
}
