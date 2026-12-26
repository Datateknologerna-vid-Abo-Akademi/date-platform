import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const DEV_MEDIA_PREFIX = "/__dev/media/";
const MAX_LOCAL_UPLOAD_BYTES = 50 * 1024 * 1024;
const VALID_VISIBILITIES = new Set(["public", "private"]);

const EXT_MIME_TYPES = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".txt": "text/plain; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".json": "application/json",
  ".zip": "application/zip",
};

function safeDecodeSegments(rawPath) {
  if (!rawPath || rawPath.includes("\0")) return null;
  const parts = rawPath.split("/");
  const decoded = [];
  for (const part of parts) {
    if (!part) return null;
    let value;
    try {
      value = decodeURIComponent(part);
    } catch {
      return null;
    }
    if (!value || value === "." || value === ".." || value.includes("/") || value.includes("\\")) {
      return null;
    }
    decoded.push(value);
  }
  return decoded;
}

/**
 * Resolves a `/__dev/media/<public|private>/<key>` pathname to a safe file path
 * inside `<mediaRoot>/<visibility>/`, blocking path traversal and sidecar access.
 */
export function resolveDevMediaPaths(mediaRoot, urlPathname) {
  if (!urlPathname.startsWith(DEV_MEDIA_PREFIX)) return null;
  const rest = urlPathname.slice(DEV_MEDIA_PREFIX.length);
  const segments = safeDecodeSegments(rest);
  if (!segments || segments.length < 2) return null;

  const [visibility, ...keySegments] = segments;
  if (!VALID_VISIBILITIES.has(visibility)) return null;

  const lastSegment = keySegments[keySegments.length - 1];
  if (!lastSegment || lastSegment.endsWith(".meta.json")) return null;

  const visRoot = path.resolve(mediaRoot, visibility);
  const filePath = path.resolve(visRoot, ...keySegments);
  if (filePath !== visRoot && !filePath.startsWith(`${visRoot}${path.sep}`)) {
    return null;
  }
  return {
    visibility,
    filePath,
    metaPath: `${filePath}.meta.json`,
  };
}

function readSidecarMeta(metaPath, filePath) {
  if (fs.existsSync(metaPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(metaPath, "utf8"));
      if (parsed && typeof parsed === "object") {
        return {
          contentType:
            typeof parsed.contentType === "string" && parsed.contentType
              ? parsed.contentType
              : undefined,
          etag: typeof parsed.etag === "string" && parsed.etag ? parsed.etag : undefined,
        };
      }
    } catch {
      // Fall back to extension inference.
    }
  }
  const ext = path.extname(filePath).toLowerCase();
  return {
    contentType: EXT_MIME_TYPES[ext] ?? "application/octet-stream",
    etag: undefined,
  };
}

function parseByteRange(rangeHeader, totalBytes) {
  if (!rangeHeader || totalBytes <= 0) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) return null;
  const startRaw = match[1];
  const endRaw = match[2];
  if (!startRaw && !endRaw) return null;

  let start;
  let end;
  if (startRaw && endRaw) {
    start = Number.parseInt(startRaw, 10);
    end = Math.min(Number.parseInt(endRaw, 10), totalBytes - 1);
  } else if (startRaw) {
    start = Number.parseInt(startRaw, 10);
    end = totalBytes - 1;
  } else {
    const suffix = Number.parseInt(endRaw, 10);
    start = Math.max(0, totalBytes - suffix);
    end = totalBytes - 1;
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end) {
    return null;
  }
  return { start, end };
}

/**
 * Vite dev-server middleware backing local uploads and media reads under `.local/media/`
 * when Backblaze B2 credentials are not configured in `.dev.vars`.
 */
export function handleDevMediaRequest({ req, res, mediaRoot }) {
  const reqUrl = req.url ?? "";
  if (!reqUrl.startsWith(DEV_MEDIA_PREFIX)) return false;

  const parsed = new URL(reqUrl, "http://localhost");
  const resolved = resolveDevMediaPaths(mediaRoot, parsed.pathname);
  if (!resolved) {
    res.statusCode = 400;
    res.end("Invalid dev media path");
    return true;
  }

  const method = (req.method ?? "GET").toUpperCase();
  if (method === "PUT") {
    const chunks = [];
    let total = 0;
    let aborted = false;
    req.on("data", (chunk) => {
      if (aborted) return;
      total += chunk.length;
      if (total > MAX_LOCAL_UPLOAD_BYTES) {
        aborted = true;
        res.statusCode = 413;
        res.end("Payload too large");
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (aborted) return;
      const body = Buffer.concat(chunks);
      const etag = `"${crypto.createHash("sha256").update(body).digest("hex").slice(0, 32)}"`;
      const rawContentType = req.headers["content-type"];
      const contentType =
        typeof rawContentType === "string" && rawContentType.trim()
          ? rawContentType.trim()
          : "application/octet-stream";

      fs.mkdirSync(path.dirname(resolved.filePath), { recursive: true });
      fs.writeFileSync(resolved.filePath, body);
      fs.writeFileSync(
        resolved.metaPath,
        JSON.stringify({ contentType, etag, size: body.length }),
        "utf8",
      );

      res.statusCode = 200;
      res.setHeader("ETag", etag);
      res.setHeader("Content-Length", "0");
      res.end();
    });
    req.on("error", () => {
      if (!aborted && !res.writableEnded) {
        res.statusCode = 500;
        res.end("Upload failed");
      }
    });
    return true;
  }

  if (method === "DELETE") {
    fs.rmSync(resolved.filePath, { force: true });
    fs.rmSync(resolved.metaPath, { force: true });
    res.statusCode = 204;
    res.end();
    return true;
  }

  if (method === "HEAD" || method === "GET") {
    if (!fs.existsSync(resolved.filePath) || !fs.statSync(resolved.filePath).isFile()) {
      res.statusCode = 404;
      res.end(method === "HEAD" ? undefined : "Not Found");
      return true;
    }

    const stat = fs.statSync(resolved.filePath);
    const meta = readSidecarMeta(resolved.metaPath, resolved.filePath);
    res.setHeader("Content-Type", meta.contentType ?? "application/octet-stream");
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Cache-Control", "no-cache");
    if (meta.etag) {
      res.setHeader("ETag", meta.etag);
    }

    if (method === "HEAD") {
      res.statusCode = 200;
      res.setHeader("Content-Length", String(stat.size));
      res.end();
      return true;
    }

    const rangeHeader = typeof req.headers.range === "string" ? req.headers.range : undefined;
    const range = parseByteRange(rangeHeader, stat.size);
    if (range) {
      res.statusCode = 206;
      res.setHeader("Content-Range", `bytes ${range.start}-${range.end}/${stat.size}`);
      res.setHeader("Content-Length", String(range.end - range.start + 1));
      fs.createReadStream(resolved.filePath, { start: range.start, end: range.end }).pipe(res);
      return true;
    }

    res.statusCode = 200;
    res.setHeader("Content-Length", String(stat.size));
    fs.createReadStream(resolved.filePath).pipe(res);
    return true;
  }

  res.statusCode = 405;
  res.end("Method Not Allowed");
  return true;
}
