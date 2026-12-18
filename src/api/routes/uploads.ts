import { AwsClient } from "aws4fetch";
import { and, eq, gt, lt, or } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { archiveDocuments } from "@/features/archive/schema";
import { events } from "@/features/events/schema";
import { examFiles } from "@/features/exambank/schema";
import { resolveExamBankRequestAccess } from "@/features/exambank/service";
import { EXAM_BANK_GRANT_COOKIE } from "@/features/exambank/validation";
import { expenseReceipts, expenseSignatures } from "@/features/expenses/schema";
import { galleryAlbums, galleryPhotos } from "@/features/gallery/schema";
import { luciaCandidates } from "@/features/lucia/schema";
import { adBanners, instagramEmbeds, staticPages } from "@/features/pages/schema";
import { publicationCollections, publications } from "@/features/publications/schema";
import { detectFileMagicBytes } from "@/lib/image-processing";
import { consumeD1RateLimit } from "@/platform/auth/rate-limit";
import { verification as verificationTable } from "@/platform/auth/schema";
import { getCurrentActor } from "@/platform/auth/session";
import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { type FeatureKey, getFeatureForPermissionKey } from "@/platform/features";
import {
  canAccessAdmin,
  hasAnyPermission,
  hasPermission,
  type PermissionKey,
} from "@/platform/permissions";
import { readCookieValue } from "@/platform/security/cookies";
import {
  buildPublicMediaUrl,
  createPresignedUploadUrl,
  deleteMediaObject,
  hasB2Credentials,
  headMediaObject,
  resolveB2ObjectKey,
} from "@/platform/storage";
import {
  recordVerifiedUpload,
  UPLOAD_SCOPE_POLICIES,
  type UploadScope,
  validateDirectUploadRequest,
  verifyUploadedObjectMetadata,
} from "@/platform/storage/uploads";

const UPLOAD_RATE_LIMIT_MAX = 250;
const UPLOAD_RATE_LIMIT_WINDOW_SECONDS = 10 * 60;

const UploadScopeSchema = z.enum([
  "gallery",
  "exambank",
  "archive",
  "archive_public",
  "editor",
  "staticpages",
  "instagram",
  "publications",
  "expenses",
  "expense_signatures",
]);

const PresignScopeCheckSchema = z.object({
  scope: UploadScopeSchema,
});

const PresignUploadRequestSchema = z.object({
  scope: UploadScopeSchema,
  relativeKey: z.string().trim().min(1).max(500),
  contentType: z.string().trim().min(1).max(150),
  sizeBytes: z.number().int().positive(),
});

const UPLOAD_SCOPE_FEATURES: Partial<Record<UploadScope, FeatureKey>> = {
  gallery: "gallery",
  exambank: "exambank",
  archive: "archive",
  archive_public: "archive",
  staticpages: "pages",
  instagram: "instagram",
  publications: "publications",
  expenses: "expenses",
  expense_signatures: "expenses",
};

const EDITOR_UPLOAD_PERMISSIONS: PermissionKey[] = [
  "pages.page.add",
  "pages.page.change",
  "news.post.add",
  "news.post.change",
  "events.event.add",
  "events.event.change",
  "gallery.photo.add",
  "ads.banner.change",
  "lucia.candidate.change",
  "publications.collection.add",
  "publications.collection.change",
  "publications.file.add",
  "publications.file.change",
];

function enabledEditorUploadPermissions(association: ReturnType<typeof getAssociationConfig>) {
  return EDITOR_UPLOAD_PERMISSIONS.filter((key) => {
    const feature = getFeatureForPermissionKey(key);
    return !feature || association.features[feature];
  });
}

function isUploadScopeEnabled(
  association: ReturnType<typeof getAssociationConfig>,
  scope: string,
): boolean {
  const feature = UPLOAD_SCOPE_FEATURES[scope as UploadScope];
  return !feature || association.features[feature];
}

function getClientIp(headers: Headers): string {
  const cfIp = headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || "unknown";
}

async function storageKeyExistsInD1(
  env: PlatformEnv,
  scope: UploadScope,
  normalizedKey: string,
): Promise<boolean> {
  const db = createDb(env.DB);
  switch (scope) {
    case "expenses": {
      const existing = await db
        .select({ id: expenseReceipts.id })
        .from(expenseReceipts)
        .where(eq(expenseReceipts.storageKey, normalizedKey))
        .limit(1);
      return existing.length > 0;
    }
    case "expense_signatures": {
      const existing = await db
        .select({ id: expenseSignatures.id })
        .from(expenseSignatures)
        .where(eq(expenseSignatures.storageKey, normalizedKey))
        .limit(1);
      return existing.length > 0;
    }
    case "exambank": {
      const existing = await db
        .select({ id: examFiles.id })
        .from(examFiles)
        .where(eq(examFiles.storageKey, normalizedKey))
        .limit(1);
      return existing.length > 0;
    }
    case "gallery": {
      const [photoHit, albumHit] = await Promise.all([
        db
          .select({ id: galleryPhotos.id })
          .from(galleryPhotos)
          .where(
            or(
              eq(galleryPhotos.storageKey, normalizedKey),
              eq(galleryPhotos.thumbnailKey, normalizedKey),
            ),
          )
          .limit(1),
        db
          .select({ id: galleryAlbums.id })
          .from(galleryAlbums)
          .where(eq(galleryAlbums.coverPhotoKey, normalizedKey))
          .limit(1),
      ]);
      return photoHit.length > 0 || albumHit.length > 0;
    }
    case "archive":
    case "archive_public": {
      const existing = await db
        .select({ id: archiveDocuments.id })
        .from(archiveDocuments)
        .where(eq(archiveDocuments.storageKey, normalizedKey))
        .limit(1);
      return existing.length > 0;
    }
    case "publications": {
      const existing = await db
        .select({ id: publications.id })
        .from(publications)
        .where(eq(publications.storageKey, normalizedKey))
        .limit(1);
      return existing.length > 0;
    }
    case "staticpages": {
      const existing = await db
        .select({ id: staticPages.id })
        .from(staticPages)
        .where(eq(staticPages.backgroundImageKey, normalizedKey))
        .limit(1);
      return existing.length > 0;
    }
    case "instagram": {
      const existing = await db
        .select({ id: instagramEmbeds.id })
        .from(instagramEmbeds)
        .where(eq(instagramEmbeds.imageUrl, normalizedKey))
        .limit(1);
      return existing.length > 0;
    }
    case "editor": {
      const publicUrl = buildPublicMediaUrl(env, normalizedKey);
      const [colHit, pubHit, eventHit, adHit, luciaHit, pageHit] = await Promise.all([
        db
          .select({ id: publicationCollections.id })
          .from(publicationCollections)
          .where(eq(publicationCollections.coverImageKey, normalizedKey))
          .limit(1),
        db
          .select({ id: publications.id })
          .from(publications)
          .where(eq(publications.coverImageKey, normalizedKey))
          .limit(1),
        db
          .select({ id: events.id })
          .from(events)
          .where(eq(events.backgroundImageKey, normalizedKey))
          .limit(1),
        db
          .select({ id: adBanners.id })
          .from(adBanners)
          .where(or(eq(adBanners.imageUrl, normalizedKey), eq(adBanners.imageUrl, publicUrl)))
          .limit(1),
        db
          .select({ id: luciaCandidates.id })
          .from(luciaCandidates)
          .where(
            or(eq(luciaCandidates.imgUrl, normalizedKey), eq(luciaCandidates.imgUrl, publicUrl)),
          )
          .limit(1),
        db
          .select({ id: staticPages.id })
          .from(staticPages)
          .where(eq(staticPages.backgroundImageKey, normalizedKey))
          .limit(1),
      ]);
      return (
        colHit.length > 0 ||
        pubHit.length > 0 ||
        eventHit.length > 0 ||
        adHit.length > 0 ||
        luciaHit.length > 0 ||
        pageHit.length > 0
      );
    }
  }
}

const FinalizeUploadRequestSchema = z.object({
  uploadToken: z.string().uuid(),
});

// Captured before any test replaces globalThis.fetch so Vitest suites that stub
// the B2 endpoint still exercise HEAD and Range GET verification while
// placeholder-credential suites without a stub keep the previous finalize behavior.
const nativeFetchReference = globalThis.fetch;

/**
 * Fetches the leading 16 bytes of an uploaded B2 object via signed S3v4 Range
 * GET so finalize can verify file magic bytes without downloading full objects.
 */
async function readMediaObjectHeaderBytes(
  env: PlatformEnv,
  visibility: "public" | "private",
  relativeKey: string,
): Promise<Uint8Array | null> {
  const client = new AwsClient({
    accessKeyId: env.B2_ACCESS_KEY_ID as string,
    secretAccessKey: env.B2_SECRET_ACCESS_KEY as string,
    service: "s3",
    region: env.B2_REGION,
  });
  const bucket = visibility === "public" ? env.B2_PUBLIC_BUCKET : env.B2_PRIVATE_BUCKET;
  const objectKey = resolveB2ObjectKey(env, visibility, relativeKey);
  const base = env.B2_ENDPOINT_URL.replace(/\/+$/, "");
  const encodedKey = objectKey
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  const targetUrl = `${base}/${encodeURIComponent(bucket)}/${encodedKey}`;

  const response = await client.fetch(targetUrl, {
    method: "GET",
    headers: { Range: "bytes=0-15" },
  });
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(
      `Backblaze B2 Range GET failed (${response.status}) for ${bucket}/${objectKey}`,
    );
  }
  const buffer = await response.arrayBuffer();
  return new Uint8Array(buffer).slice(0, 16);
}

interface PendingUploadRecord {
  userId: string;
  scope: UploadScope;
  relativeKey: string;
  contentType: string;
  sizeBytes?: number;
  visibility: "public" | "private";
  createdAt: number;
}

/**
 * Direct browser-to-Backblaze-B2 presigned PUT URL signer + KV finalize handshake
 * (parity with DaTe 2.0 `core.uploads` signing & finalize endpoints).
 */
export const uploadsApiRoutes = new Hono<{ Bindings: PlatformEnv }>()
  .post("/presign", async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const scopeParsed = PresignScopeCheckSchema.safeParse(body);
    if (!scopeParsed.success) {
      return c.json({ error: "Invalid upload request", issues: scopeParsed.error.issues }, 400);
    }

    const scope = scopeParsed.data.scope;
    const association = getAssociationConfig(c.env);
    if (!isUploadScopeEnabled(association, scope)) {
      return c.json({ error: "Not found" }, 404);
    }
    const current = await getCurrentActor(c.env, c.req.raw.headers).catch(() => null);

    if (scope === "exambank") {
      const isExamStaff = Boolean(
        current &&
          canAccessAdmin(current.actor) &&
          hasPermission(current.actor, "exambank.file.add"),
      );
      if (!isExamStaff) {
        const grantToken = readCookieValue(c.req.raw.headers.get("cookie"), EXAM_BANK_GRANT_COOKIE);
        const { access } = await resolveExamBankRequestAccess(
          c.env,
          current?.actor ?? null,
          grantToken,
        );
        if (!access.allowed) {
          return c.json(
            {
              error: access.reason === "login_required" ? "Authentication required" : "Forbidden",
              code: access.reason,
            },
            access.reason === "login_required" ? 401 : 403,
          );
        }
      }
    } else {
      if (!current) {
        return c.json({ error: "Authentication required" }, 401);
      }

      // Expenses receipts can be uploaded by any active member; other scopes require
      // staff MFA satisfaction plus a matching content, gallery, archive, or publication permission.
      if (scope === "editor") {
        const allowed =
          canAccessAdmin(current.actor) &&
          hasAnyPermission(current.actor, enabledEditorUploadPermissions(association));
        if (!allowed) {
          return c.json({ error: "Forbidden" }, 403);
        }
      } else if (scope === "staticpages") {
        const allowed =
          canAccessAdmin(current.actor) &&
          hasAnyPermission(current.actor, ["pages.page.add", "pages.page.change"]);
        if (!allowed) {
          return c.json({ error: "Forbidden" }, 403);
        }
      } else if (scope === "instagram") {
        const allowed =
          canAccessAdmin(current.actor) && hasPermission(current.actor, "instagram.embed.change");
        if (!allowed) {
          return c.json({ error: "Forbidden" }, 403);
        }
      } else if (scope === "gallery") {
        const allowed =
          canAccessAdmin(current.actor) &&
          hasAnyPermission(current.actor, [
            "gallery.photo.add",
            "gallery.photo.change",
            "gallery.album.add",
            "gallery.album.change",
          ]);
        if (!allowed) {
          return c.json({ error: "Forbidden" }, 403);
        }
      } else if (scope === "publications") {
        const allowed =
          canAccessAdmin(current.actor) &&
          hasAnyPermission(current.actor, ["publications.file.add", "publications.file.change"]);
        if (!allowed) {
          return c.json({ error: "Forbidden" }, 403);
        }
      } else if (scope === "expense_signatures") {
        const allowed =
          canAccessAdmin(current.actor) &&
          hasPermission(current.actor, "expenses.signature.change");
        if (!allowed) {
          return c.json({ error: "Forbidden" }, 403);
        }
      } else if (scope === "archive" || scope === "archive_public") {
        const allowed =
          canAccessAdmin(current.actor) && hasPermission(current.actor, "archive.document.add");
        if (!allowed) {
          return c.json({ error: "Forbidden" }, 403);
        }
      } else if (!current.actor.isActive) {
        return c.json({ error: "Forbidden" }, 403);
      }
    }

    const rateSubject = current?.actor.id ?? getClientIp(c.req.raw.headers);
    const rate = await consumeD1RateLimit(c.env, {
      key: `upload:presign:${rateSubject}`,
      limit: UPLOAD_RATE_LIMIT_MAX,
      windowSeconds: UPLOAD_RATE_LIMIT_WINDOW_SECONDS,
    });
    if (!rate.allowed) {
      return c.json({ error: "Too many upload requests", code: "rate_limited" }, 429, {
        "Retry-After": String(Math.max(1, rate.retryAfterSeconds)),
      });
    }

    const parsed = PresignUploadRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "Invalid upload request", issues: parsed.error.issues }, 400);
    }

    const { relativeKey, contentType, sizeBytes } = parsed.data;
    const validation = validateDirectUploadRequest({
      scope,
      relativeKey,
      contentType,
      sizeBytes,
    });
    if (!validation.ok) {
      return c.json({ error: "Upload rejected by policy", code: validation.code }, 400);
    }

    // Prevent overwriting already-stored objects with client-chosen keys across all scopes.
    if (await storageKeyExistsInD1(c.env, scope, validation.normalizedKey)) {
      return c.json({ error: "Storage key already exists", code: "key_already_exists" }, 409);
    }

    // Atomically reserve the storage key in D1 so concurrent presign calls cannot
    // race on the same key, and so expired unfinalized uploads can be cleaned up by cron.
    const db = createDb(c.env.DB);
    const pendingKeyId = `upload_key:${validation.policy.visibility}:${validation.normalizedKey}`;
    const now = new Date();
    await db
      .delete(verificationTable)
      .where(and(eq(verificationTable.id, pendingKeyId), lt(verificationTable.expiresAt, now)));
    const reserved = await db
      .insert(verificationTable)
      .values({
        id: pendingKeyId,
        identifier: "upload_pending_key",
        value: JSON.stringify({
          visibility: validation.policy.visibility,
          key: validation.normalizedKey,
          scope,
          userId: current?.actor.id ?? "anonymous",
        }),
        expiresAt: new Date(now.getTime() + 660_000),
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: verificationTable.id });
    if (reserved.length === 0) {
      return c.json({ error: "Storage key already exists", code: "key_already_exists" }, 409);
    }

    // Also check B2 directly when configured (outside unstubbed unit tests) so objects
    // referenced only inside rich HTML (e.g. CKEditor images) cannot be overwritten.
    const skipB2HeadCheck =
      import.meta.env.MODE === "test" && globalThis.fetch === nativeFetchReference;
    if (hasB2Credentials(c.env) && !skipB2HeadCheck) {
      try {
        const existingInB2 = await headMediaObject(
          c.env,
          validation.policy.visibility,
          validation.normalizedKey,
        );
        if (existingInB2) {
          await db.delete(verificationTable).where(eq(verificationTable.id, pendingKeyId));
          return c.json({ error: "Storage key already exists", code: "key_already_exists" }, 409);
        }
      } catch {
        // Proceed if HEAD fails transiently; presign still requires auth and finalize verifies.
      }
    }

    const signed = await createPresignedUploadUrl(
      c.env,
      validation.policy.visibility,
      validation.normalizedKey,
      {
        contentType,
        contentLength: sizeBytes,
        expiresSeconds: 600,
      },
    );

    const uploadToken = crypto.randomUUID();
    const pendingUserId = current?.actor.id ?? "anonymous";
    const record: PendingUploadRecord = {
      userId: pendingUserId,
      scope,
      relativeKey: validation.normalizedKey,
      contentType,
      sizeBytes,
      visibility: validation.policy.visibility,
      createdAt: now.getTime(),
    };
    await db.insert(verificationTable).values({
      id: `upload:pending:${uploadToken}`,
      identifier: `upload_pending:${pendingUserId}`,
      value: JSON.stringify(record),
      expiresAt: new Date(now.getTime() + 660_000),
      createdAt: now,
      updatedAt: now,
    });

    return c.json({ ...signed, uploadToken });
  })
  .post("/finalize", async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = FinalizeUploadRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "Invalid finalize request" }, 400);
    }

    const db = createDb(c.env.DB);
    const now = new Date();
    const pendingTokenId = `upload:pending:${parsed.data.uploadToken}`;
    const pendingRows = await db
      .select({ value: verificationTable.value, expiresAt: verificationTable.expiresAt })
      .from(verificationTable)
      .where(and(eq(verificationTable.id, pendingTokenId), gt(verificationTable.expiresAt, now)))
      .limit(1);
    const raw = pendingRows[0]?.value;
    if (!raw) {
      return c.json({ error: "Upload token not found or expired" }, 404);
    }

    let record: PendingUploadRecord;
    try {
      record = JSON.parse(raw) as PendingUploadRecord;
    } catch {
      await db.delete(verificationTable).where(eq(verificationTable.id, pendingTokenId));
      return c.json({ error: "Corrupt upload token" }, 400);
    }
    if (!isUploadScopeEnabled(getAssociationConfig(c.env), record.scope)) {
      return c.json({ error: "Not found" }, 404);
    }

    const current = await getCurrentActor(c.env, c.req.raw.headers).catch(() => null);
    if (record.scope === "exambank") {
      const isExamStaff = Boolean(
        current &&
          canAccessAdmin(current.actor) &&
          hasPermission(current.actor, "exambank.file.add"),
      );
      if (!isExamStaff) {
        const grantToken = readCookieValue(c.req.raw.headers.get("cookie"), EXAM_BANK_GRANT_COOKIE);
        const { access } = await resolveExamBankRequestAccess(
          c.env,
          current?.actor ?? null,
          grantToken,
        );
        if (!access.allowed) {
          return c.json(
            {
              error: access.reason === "login_required" ? "Authentication required" : "Forbidden",
              code: access.reason,
            },
            access.reason === "login_required" ? 401 : 403,
          );
        }
      }
    } else if (!current) {
      return c.json({ error: "Authentication required" }, 401);
    }

    const ownerId = current?.actor.id ?? "anonymous";
    if (record.userId !== ownerId) {
      return c.json({ error: "Forbidden" }, 403);
    }

    const rateSubject = current?.actor.id ?? getClientIp(c.req.raw.headers);
    const rate = await consumeD1RateLimit(c.env, {
      key: `upload:finalize:${rateSubject}`,
      limit: UPLOAD_RATE_LIMIT_MAX,
      windowSeconds: UPLOAD_RATE_LIMIT_WINDOW_SECONDS,
    });
    if (!rate.allowed) {
      return c.json({ error: "Too many upload requests", code: "rate_limited" }, 429, {
        "Retry-After": String(Math.max(1, rate.retryAfterSeconds)),
      });
    }

    // Atomic single-use finalize via D1 DELETE ... RETURNING so concurrent replays fail cleanly.
    const consumed = await db
      .delete(verificationTable)
      .where(
        and(
          eq(verificationTable.id, pendingTokenId),
          eq(verificationTable.identifier, `upload_pending:${ownerId}`),
          gt(verificationTable.expiresAt, now),
        ),
      )
      .returning({ id: verificationTable.id });
    if (consumed.length === 0) {
      return c.json({ error: "Upload token not found or expired" }, 404);
    }

    const restorePendingToken = async () => {
      const remainingMs = Math.max(60_000, record.createdAt + 660_000 - Date.now());
      const restoreNow = new Date();
      await db
        .insert(verificationTable)
        .values({
          id: pendingTokenId,
          identifier: `upload_pending:${ownerId}`,
          value: raw,
          expiresAt: new Date(restoreNow.getTime() + remainingMs),
          createdAt: restoreNow,
          updatedAt: restoreNow,
        })
        .onConflictDoNothing()
        .catch(() => undefined);
    };

    // Verify the uploaded object with B2 HEAD before reporting success when B2
    // credentials are configured. Local and test environments without B2
    // credentials skip HEAD. Vitest runs with placeholder credentials and no
    // live B2 endpoint also skip HEAD unless the test stubs fetch.
    const b2CredsConfigured = hasB2Credentials(c.env);
    const skipB2Verification =
      import.meta.env.MODE === "test" && globalThis.fetch === nativeFetchReference;
    if (b2CredsConfigured && !skipB2Verification) {
      let head: Awaited<ReturnType<typeof headMediaObject>>;
      try {
        head = await headMediaObject(c.env, record.visibility, record.relativeKey);
      } catch {
        // Restore the pending token so the client can retry after a transient
        // B2 failure instead of treating the upload as finalized.
        await restorePendingToken();
        return c.json(
          {
            error: "Upload verification is temporarily unavailable",
            code: "verification_unavailable",
            retryable: true,
          },
          503,
          { "Retry-After": "5" },
        );
      }

      const policy = UPLOAD_SCOPE_POLICIES[record.scope];
      const verification = verifyUploadedObjectMetadata(
        {
          contentType: record.contentType,
          sizeBytes: record.sizeBytes,
          maxBytes: policy?.maxBytes,
        },
        head,
      );
      if (!verification.ok) {
        if (verification.code === "object_not_found") {
          return c.json({ error: "Uploaded object not found", code: verification.code }, 404);
        }
        // Best-effort cleanup of mismatched B2 objects so rejected uploads do not linger in storage.
        await deleteMediaObject(c.env, record.visibility, record.relativeKey).catch(
          () => undefined,
        );
        if (verification.code === "size_mismatch") {
          return c.json(
            {
              error: "Uploaded object size does not match the declared size",
              code: verification.code,
            },
            400,
          );
        }
        return c.json(
          {
            error: "Uploaded content type does not match the declared type",
            code: verification.code,
          },
          400,
        );
      }

      let headerBytes: Uint8Array | null;
      try {
        headerBytes = await readMediaObjectHeaderBytes(
          c.env,
          record.visibility,
          record.relativeKey,
        );
      } catch {
        await restorePendingToken();
        return c.json(
          {
            error: "Upload verification is temporarily unavailable",
            code: "verification_unavailable",
            retryable: true,
          },
          503,
          { "Retry-After": "5" },
        );
      }

      if (headerBytes === null) {
        return c.json({ error: "Uploaded object not found", code: "object_not_found" }, 404);
      }

      if (headerBytes.length > 0 && !detectFileMagicBytes(headerBytes, record.contentType)) {
        await deleteMediaObject(c.env, record.visibility, record.relativeKey).catch(
          () => undefined,
        );
        return c.json(
          {
            error: "Uploaded file contents do not match the declared file type",
            code: "magic_bytes_mismatch",
          },
          400,
        );
      }
    }

    await db
      .delete(verificationTable)
      .where(eq(verificationTable.id, `upload_key:${record.visibility}:${record.relativeKey}`))
      .catch(() => undefined);

    await recordVerifiedUpload(c.env, {
      userId: record.userId,
      scope: record.scope,
      storageKey: record.relativeKey,
      contentType: record.contentType,
      sizeBytes: record.sizeBytes,
    });

    return c.json({
      ok: true,
      scope: record.scope,
      storageKey: record.relativeKey,
      ...(record.visibility === "public"
        ? { url: buildPublicMediaUrl(c.env, record.relativeKey) }
        : {}),
      visibility: record.visibility,
      contentType: record.contentType,
    });
  });
