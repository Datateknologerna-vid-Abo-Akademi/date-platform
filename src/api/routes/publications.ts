import { Hono } from "hono";
import {
  type ParsedByteRange,
  parseSingleByteRange,
  resolveByteRange,
} from "@/features/publications/range";
import {
  publicationCookieNameForSlug,
  resolvePublicationIssueFileAccess,
} from "@/features/publications/service";
import {
  isSafePublicationFileKey,
  publicationFileExtensionForMime,
} from "@/features/publications/validation";
import { getCurrentActor } from "@/platform/auth/session";
import { applyPublicCacheHeaders, PUBLIC_CACHE_TAGS } from "@/platform/cache";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { readCookieValue } from "@/platform/security/cookies";
import { verifyAccessGrantToken } from "@/platform/security/grants";
import {
  buildPublicMediaUrl,
  createPresignedDownloadUrl,
  getMediaObject,
  headMediaObject,
} from "@/platform/storage";

const SAFE_INLINE_PUBLICATION_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
]);

function buildPublicationFileHeaders(params: {
  upstreamContentType: string | null | undefined;
  storageKey: string;
  issueSlug: string;
  isRestricted: boolean;
  contentLength?: string | null;
  contentRange?: string | null;
  etag?: string | null;
}): Headers {
  const rawUpstreamType = (params.upstreamContentType ?? "application/pdf")
    .split(";")[0]
    ?.trim()
    .toLowerCase();
  const isSafeInline = Boolean(
    rawUpstreamType && SAFE_INLINE_PUBLICATION_TYPES.has(rawUpstreamType),
  );
  const servedContentType = isSafeInline ? (rawUpstreamType as string) : "application/octet-stream";
  const extension = publicationFileExtensionForMime(
    isSafeInline ? servedContentType : null,
    params.storageKey,
  );
  const safeFilename = `${params.issueSlug.replace(/[^a-zA-Z0-9._-]/g, "_")}.${extension}`;
  const headers = new Headers();
  headers.set("Content-Type", servedContentType);
  headers.set(
    "Content-Disposition",
    `${isSafeInline ? "inline" : "attachment"}; filename="${safeFilename}"`,
  );
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Accept-Ranges", "bytes");
  if (params.isRestricted) {
    headers.set("Cache-Control", "private, no-store");
  } else {
    applyPublicCacheHeaders(headers, { ttlSeconds: 300, staleWhileRevalidateSeconds: 600 }, [
      PUBLIC_CACHE_TAGS.publications,
    ]);
  }
  if (params.contentRange) {
    headers.set("Content-Range", params.contentRange);
  }
  if (params.contentLength) {
    headers.set("Content-Length", params.contentLength);
  }
  if (params.etag) {
    headers.set("ETag", params.etag);
  }
  return headers;
}

async function fetchStorageRangeUpstream(
  env: PlatformEnv,
  storageKey: string,
  rangeHeader: string,
): Promise<Response | null> {
  // Stream byte ranges directly from Backblaze B2 via a short-lived signed URL so
  // multi-megabyte PDFs are never buffered in Worker memory.
  try {
    const privateUrl = await createPresignedDownloadUrl(env, storageKey, 60);
    const privateRes = await fetch(privateUrl, {
      method: "GET",
      headers: { Range: rangeHeader },
    });
    if (privateRes.status === 206 || privateRes.status === 200 || privateRes.status === 416) {
      return privateRes;
    }
    await privateRes.body?.cancel().catch(() => undefined);
    if (privateRes.status !== 404) {
      return null;
    }
  } catch {
    return null;
  }

  // Legacy Django fallback: object may live in the public bucket.
  try {
    const publicUrl = buildPublicMediaUrl(env, storageKey);
    const publicRes = await fetch(publicUrl, {
      method: "GET",
      headers: { Range: rangeHeader },
    });
    if (publicRes.status === 206 || publicRes.status === 200 || publicRes.status === 416) {
      return publicRes;
    }
    await publicRes.body?.cancel().catch(() => undefined);
    return null;
  } catch {
    return null;
  }
}

const MAX_IN_MEMORY_RANGE_FALLBACK_BYTES = 10 * 1024 * 1024;

async function sliceResponseForByteRange(params: {
  upstream: Response;
  parsedRange: Extract<ParsedByteRange, { kind: "range" | "suffix" }>;
  storageKey: string;
  issueSlug: string;
  isRestricted: boolean;
}): Promise<Response> {
  // Never buffer large PDFs (up to 50 MB) in a 128 MB Worker isolate; stream 200 directly instead.
  const declaredLength = Number.parseInt(params.upstream.headers.get("content-length") ?? "", 10);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_IN_MEMORY_RANGE_FALLBACK_BYTES) {
    const headers = buildPublicationFileHeaders({
      upstreamContentType: params.upstream.headers.get("content-type"),
      storageKey: params.storageKey,
      issueSlug: params.issueSlug,
      isRestricted: params.isRestricted,
      contentLength: String(declaredLength),
      etag: params.upstream.headers.get("etag"),
    });
    return new Response(params.upstream.body, {
      status: 200,
      headers,
    });
  }
  const bytes = new Uint8Array(await params.upstream.arrayBuffer());
  const resolved = resolveByteRange(params.parsedRange, bytes.byteLength);
  if (!resolved.satisfiable) {
    return new Response(null, {
      status: 416,
      headers: {
        "Content-Range": resolved.contentRange,
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, no-store",
      },
    });
  }
  const slice = bytes.subarray(resolved.start, resolved.end + 1);
  const headers = buildPublicationFileHeaders({
    upstreamContentType: params.upstream.headers.get("content-type"),
    storageKey: params.storageKey,
    issueSlug: params.issueSlug,
    isRestricted: params.isRestricted,
    contentLength: String(resolved.contentLength),
    contentRange: resolved.contentRange,
    etag: params.upstream.headers.get("etag"),
  });
  return new Response(slice, {
    status: 206,
    headers,
  });
}

/**
 * Access-controlled publication file delivery (`/api/v1/publications/:collectionSlug/:issueSlug/file`).
 * Evaluates collection visibility, active state, membership allowlists, password unlock grants,
 * and issue-level `is_public` / `requires_login` flags before streaming bytes from Backblaze B2.
 * Supports `HEAD` metadata probes and HTTP `Range` (`206 Partial Content`) so PDF.js can stream
 * byte ranges without downloading an entire magazine upfront.
 * Never exposes underlying B2 object URLs for restricted publications.
 */
export const publicationsApiRoutes = new Hono<{ Bindings: PlatformEnv }>().on(
  ["GET", "HEAD"],
  "/:collectionSlug/:issueSlug/file",
  async (c) => {
    if (!getAssociationConfig(c.env).features.publications) {
      return c.json({ error: "Not found" }, 404);
    }
    const collectionSlug = c.req.param("collectionSlug");
    const issueSlug = c.req.param("issueSlug");

    const current = await getCurrentActor(c.env, c.req.raw.headers).catch(() => null);
    const cookieToken = readCookieValue(
      c.req.header("cookie") ?? null,
      publicationCookieNameForSlug(collectionSlug),
    );
    const sessionPasswordHash = await verifyAccessGrantToken(c.env, cookieToken, {
      scope: "publication",
      resource: collectionSlug,
    });

    const access = await resolvePublicationIssueFileAccess(
      c.env,
      collectionSlug,
      issueSlug,
      current?.actor ?? null,
      sessionPasswordHash,
    );

    if (access.status !== "ok") {
      if (access.status === "not_found") {
        return c.json(
          { error: "Not found" },
          { status: 404, headers: { "Cache-Control": "private, no-store" } },
        );
      }
      if (access.status === "login_required") {
        return c.json(
          { error: "Authentication required" },
          { status: 401, headers: { "Cache-Control": "private, no-store" } },
        );
      }
      return c.json(
        { error: "Forbidden" },
        { status: 403, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    if (access.redirectUrl) {
      if (!/^https?:\/\//i.test(access.redirectUrl)) {
        return c.json(
          { error: "Invalid publication redirect URL" },
          { status: 400, headers: { "Cache-Control": "private, no-store" } },
        );
      }
      const headers = new Headers({ Location: access.redirectUrl });
      if (access.isRestricted) {
        headers.set("Cache-Control", "private, no-store");
      } else {
        applyPublicCacheHeaders(headers, { ttlSeconds: 300, staleWhileRevalidateSeconds: 600 }, [
          PUBLIC_CACHE_TAGS.publications,
        ]);
      }
      return new Response(null, { status: 302, headers });
    }

    if (!access.storageKey || !isSafePublicationFileKey(access.storageKey)) {
      return c.json(
        { error: "File not attached" },
        { status: 404, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    if (!c.env.B2_ACCESS_KEY_ID || !c.env.B2_SECRET_ACCESS_KEY) {
      return c.json(
        { error: "Storage backend not configured" },
        { status: 503, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    if (c.req.method === "HEAD") {
      const meta =
        (await headMediaObject(c.env, "private", access.storageKey)) ??
        (await headMediaObject(c.env, "public", access.storageKey));
      if (!meta) {
        return new Response(null, {
          status: 404,
          headers: { "Cache-Control": "private, no-store" },
        });
      }
      const headers = buildPublicationFileHeaders({
        upstreamContentType: meta.contentType,
        storageKey: access.storageKey,
        issueSlug: access.issueSlug,
        isRestricted: access.isRestricted,
        contentLength: meta.contentLength !== null ? String(meta.contentLength) : null,
        etag: meta.etag,
      });
      return new Response(null, { status: 200, headers });
    }

    const parsedRange = parseSingleByteRange(c.req.header("range"));
    if (parsedRange.kind === "range" || parsedRange.kind === "suffix") {
      const rangedUpstream = await fetchStorageRangeUpstream(
        c.env,
        access.storageKey,
        parsedRange.header,
      );
      if (rangedUpstream) {
        if (rangedUpstream.status === 416) {
          const contentRange = rangedUpstream.headers.get("content-range") ?? "bytes */*";
          await rangedUpstream.body?.cancel().catch(() => undefined);
          return new Response(null, {
            status: 416,
            headers: {
              "Content-Range": contentRange,
              "Accept-Ranges": "bytes",
              "Cache-Control": "private, no-store",
            },
          });
        }
        if (rangedUpstream.status === 206 && rangedUpstream.headers.get("content-range")) {
          const headers = buildPublicationFileHeaders({
            upstreamContentType: rangedUpstream.headers.get("content-type"),
            storageKey: access.storageKey,
            issueSlug: access.issueSlug,
            isRestricted: access.isRestricted,
            contentLength: rangedUpstream.headers.get("content-length"),
            contentRange: rangedUpstream.headers.get("content-range"),
            etag: rangedUpstream.headers.get("etag"),
          });
          return new Response(rangedUpstream.body, {
            status: 206,
            headers,
          });
        }
        if (rangedUpstream.status === 200) {
          return sliceResponseForByteRange({
            upstream: rangedUpstream,
            parsedRange,
            storageKey: access.storageKey,
            issueSlug: access.issueSlug,
            isRestricted: access.isRestricted,
          });
        }
        await rangedUpstream.body?.cancel().catch(() => undefined);
      }

      // Clean fallback if direct presigned range streaming was unavailable.
      const fallbackUpstream =
        (await getMediaObject(c.env, "private", access.storageKey)) ??
        (await getMediaObject(c.env, "public", access.storageKey));
      if (!fallbackUpstream) {
        return c.json(
          { error: "File not found in storage" },
          { status: 404, headers: { "Cache-Control": "private, no-store" } },
        );
      }
      return sliceResponseForByteRange({
        upstream: fallbackUpstream,
        parsedRange,
        storageKey: access.storageKey,
        issueSlug: access.issueSlug,
        isRestricted: access.isRestricted,
      });
    }

    // Prefer private bucket; fall back to public bucket only for legacy Django objects
    // without revealing the upstream B2 URL.
    const upstream =
      (await getMediaObject(c.env, "private", access.storageKey)) ??
      (await getMediaObject(c.env, "public", access.storageKey));

    if (!upstream) {
      return c.json(
        { error: "File not found in storage" },
        { status: 404, headers: { "Cache-Control": "private, no-store" } },
      );
    }

    const headers = buildPublicationFileHeaders({
      upstreamContentType: upstream.headers.get("content-type"),
      storageKey: access.storageKey,
      issueSlug: access.issueSlug,
      isRestricted: access.isRestricted,
      contentLength: upstream.headers.get("content-length"),
      etag: upstream.headers.get("etag"),
    });

    return new Response(upstream.body, {
      status: 200,
      headers,
    });
  },
);
