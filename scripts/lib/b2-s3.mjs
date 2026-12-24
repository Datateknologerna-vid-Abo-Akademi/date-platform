/**
 * Minimal S3-compatible Backblaze B2 client for CLI backup and restore scripts,
 * signed with `aws4fetch` (SigV4). Never logs credentials or secret headers.
 */

import fs from "node:fs";
import path from "node:path";
import { AwsClient } from "aws4fetch";

export const DEFAULT_B2_ENDPOINT = "https://s3.eu-central-003.backblazeb2.com";
export const DEFAULT_B2_REGION = "eu-central-003";

export function resolveB2Credentials(env = process.env) {
  const accessKeyId =
    (typeof env?.B2_ACCESS_KEY_ID === "string" && env.B2_ACCESS_KEY_ID.trim()) ||
    (typeof env?.B2_APPLICATION_KEY_ID === "string" && env.B2_APPLICATION_KEY_ID.trim()) ||
    "";
  const secretAccessKey =
    (typeof env?.B2_SECRET_ACCESS_KEY === "string" && env.B2_SECRET_ACCESS_KEY.trim()) ||
    (typeof env?.B2_APPLICATION_KEY === "string" && env.B2_APPLICATION_KEY.trim()) ||
    "";

  if (!accessKeyId || !secretAccessKey) {
    throw new Error(
      "Missing Backblaze B2 credentials. Set B2_ACCESS_KEY_ID/B2_SECRET_ACCESS_KEY (or B2_APPLICATION_KEY_ID/B2_APPLICATION_KEY).",
    );
  }
  return { accessKeyId, secretAccessKey };
}

export function readConfigDefaults(configPath) {
  if (!configPath) return {};
  const resolved = path.resolve(configPath);
  if (!fs.existsSync(resolved)) {
    return {};
  }
  const parsed = JSON.parse(fs.readFileSync(resolved, "utf8"));
  const association =
    typeof parsed?.associationId === "string" && parsed.associationId.trim()
      ? parsed.associationId.trim()
      : typeof parsed?.env?.ASSOCIATION_ID === "string" && parsed.env.ASSOCIATION_ID.trim()
        ? parsed.env.ASSOCIATION_ID.trim()
        : undefined;
  const endpoint =
    typeof parsed?.b2?.endpointUrl === "string" && parsed.b2.endpointUrl.trim()
      ? parsed.b2.endpointUrl.trim()
      : typeof parsed?.env?.B2_ENDPOINT_URL === "string" && parsed.env.B2_ENDPOINT_URL.trim()
        ? parsed.env.B2_ENDPOINT_URL.trim()
        : undefined;
  const region =
    typeof parsed?.b2?.region === "string" && parsed.b2.region.trim()
      ? parsed.b2.region.trim()
      : typeof parsed?.env?.B2_REGION === "string" && parsed.env.B2_REGION.trim()
        ? parsed.env.B2_REGION.trim()
        : undefined;
  const privateBucket =
    typeof parsed?.b2?.privateBucket === "string" && parsed.b2.privateBucket.trim()
      ? parsed.b2.privateBucket.trim()
      : typeof parsed?.env?.B2_PRIVATE_BUCKET === "string" && parsed.env.B2_PRIVATE_BUCKET.trim()
        ? parsed.env.B2_PRIVATE_BUCKET.trim()
        : undefined;

  return { association, endpoint, region, privateBucket };
}

function buildObjectUrl(endpoint, bucket, key) {
  const base = endpoint.replace(/\/+$/, "");
  const encodedKey = key
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `${base}/${encodeURIComponent(bucket)}/${encodedKey}`;
}

function buildBucketUrl(endpoint, bucket) {
  const base = endpoint.replace(/\/+$/, "");
  return `${base}/${encodeURIComponent(bucket)}`;
}

function createClient(credentials, region) {
  return new AwsClient({
    accessKeyId: credentials.accessKeyId,
    secretAccessKey: credentials.secretAccessKey,
    service: "s3",
    region,
  });
}

function decodeXmlEntities(text) {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function extractXmlTag(block, tagName) {
  const match = new RegExp(`<${tagName}>([\\s\\S]*?)</${tagName}>`).exec(block);
  return match ? decodeXmlEntities(match[1].trim()) : null;
}

/**
 * Parses an S3 `ListObjectsV2` XML response body into normalized entries.
 */
export function parseS3ListObjectsXml(xml) {
  const objects = [];
  for (const match of String(xml ?? "").matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
    const block = match[1];
    const key = extractXmlTag(block, "Key");
    if (!key) continue;
    const lastModified = extractXmlTag(block, "LastModified");
    const sizeRaw = extractXmlTag(block, "Size");
    const size = sizeRaw !== null && /^\d+$/.test(sizeRaw) ? Number.parseInt(sizeRaw, 10) : null;
    objects.push({ key, lastModified, size });
  }
  const isTruncatedRaw = extractXmlTag(xml, "IsTruncated");
  const isTruncated = isTruncatedRaw?.toLowerCase() === "true";
  const nextContinuationToken = extractXmlTag(xml, "NextContinuationToken");
  return { objects, isTruncated, nextContinuationToken };
}

export async function putB2Object({
  endpoint = DEFAULT_B2_ENDPOINT,
  region = DEFAULT_B2_REGION,
  bucket,
  key,
  body,
  contentType,
  credentials,
  metadata = {},
}) {
  const client = createClient(credentials, region);
  const url = buildObjectUrl(endpoint, bucket, key);
  const headers = {
    "Content-Type": contentType,
    "Cache-Control": "private, no-store",
  };
  for (const [k, v] of Object.entries(metadata)) {
    if (v !== undefined && v !== null) {
      headers[`x-amz-meta-${k.toLowerCase()}`] = String(v);
    }
  }
  const response = await client.fetch(url, {
    method: "PUT",
    headers,
    body,
  });
  if (!response.ok) {
    throw new Error(`Backblaze B2 PUT failed (HTTP ${response.status}) for ${bucket}/${key}.`);
  }
  return {
    bucket,
    key,
    etag: response.headers.get("etag"),
  };
}

export async function getB2Object({
  endpoint = DEFAULT_B2_ENDPOINT,
  region = DEFAULT_B2_REGION,
  bucket,
  key,
  credentials,
}) {
  const client = createClient(credentials, region);
  const url = buildObjectUrl(endpoint, bucket, key);
  const response = await client.fetch(url, { method: "GET" });
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(`Backblaze B2 GET failed (HTTP ${response.status}) for ${bucket}/${key}.`);
  }
  const arrayBuffer = await response.arrayBuffer();
  return {
    buffer: Buffer.from(arrayBuffer),
    contentType: response.headers.get("content-type"),
    etag: response.headers.get("etag"),
  };
}

export async function deleteB2Object({
  endpoint = DEFAULT_B2_ENDPOINT,
  region = DEFAULT_B2_REGION,
  bucket,
  key,
  credentials,
}) {
  const client = createClient(credentials, region);
  const url = buildObjectUrl(endpoint, bucket, key);
  const response = await client.fetch(url, { method: "DELETE" });
  if (!response.ok && response.status !== 404) {
    throw new Error(`Backblaze B2 DELETE failed (HTTP ${response.status}) for ${bucket}/${key}.`);
  }
}

export async function listB2Objects({
  endpoint = DEFAULT_B2_ENDPOINT,
  region = DEFAULT_B2_REGION,
  bucket,
  prefix = "",
  credentials,
}) {
  const client = createClient(credentials, region);
  const allObjects = [];
  let continuationToken = null;

  for (let page = 0; page < 100; page++) {
    const url = new URL(buildBucketUrl(endpoint, bucket));
    url.searchParams.set("list-type", "2");
    if (prefix) url.searchParams.set("prefix", prefix);
    if (continuationToken) url.searchParams.set("continuation-token", continuationToken);

    const response = await client.fetch(url.toString(), { method: "GET" });
    if (!response.ok) {
      throw new Error(
        `Backblaze B2 ListObjectsV2 failed (HTTP ${response.status}) for bucket ${bucket}.`,
      );
    }
    const xml = await response.text();
    const parsed = parseS3ListObjectsXml(xml);
    allObjects.push(...parsed.objects);
    if (!parsed.isTruncated || !parsed.nextContinuationToken) {
      break;
    }
    continuationToken = parsed.nextContinuationToken;
  }

  return allObjects;
}
