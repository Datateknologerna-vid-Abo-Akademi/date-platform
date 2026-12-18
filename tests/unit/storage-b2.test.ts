import { describe, expect, it } from "vitest";
import {
  type B2StorageConfig,
  buildPublicMediaUrl,
  createPresignedDownloadUrl,
  createPresignedUploadUrl,
  resolveB2ObjectKey,
} from "@/platform/storage";

const baseConfig: B2StorageConfig = {
  B2_ENDPOINT_URL: "https://s3.eu-central-003.backblazeb2.com",
  B2_REGION: "eu-central-003",
  B2_PUBLIC_BUCKET: "date-media-public",
  B2_PRIVATE_BUCKET: "date-media-private",
  B2_PUBLIC_PREFIX: "date/public",
  B2_PRIVATE_PREFIX: "date/media",
  B2_ACCESS_KEY_ID: "003testkeyid000000000001",
  B2_SECRET_ACCESS_KEY: "K003testsecretkeyvalueforunitests000000",
};

describe("Backblaze B2 S3v4 storage adapter", () => {
  it("resolves public and private prefixes cleanly without double-prefixing", () => {
    expect(resolveB2ObjectKey(baseConfig, "public", "events/arsfest.jpg")).toBe(
      "date/public/events/arsfest.jpg",
    );
    expect(resolveB2ObjectKey(baseConfig, "public", "date/public/events/arsfest.jpg")).toBe(
      "date/public/events/arsfest.jpg",
    );
    expect(resolveB2ObjectKey(baseConfig, "private", "/expenses/receipt-1.pdf")).toBe(
      "date/media/expenses/receipt-1.pdf",
    );
  });

  it("builds public URLs using either path-style B2 endpoints or a custom Cloudflare CDN domain", () => {
    expect(buildPublicMediaUrl(baseConfig, "gallery/album-1/photo.webp")).toBe(
      "https://s3.eu-central-003.backblazeb2.com/date-media-public/date/public/gallery/album-1/photo.webp",
    );

    const withCustomDomain: B2StorageConfig = {
      ...baseConfig,
      B2_PUBLIC_CUSTOM_DOMAIN: "media.datateknologerna.org",
    };
    expect(buildPublicMediaUrl(withCustomDomain, "gallery/album-1/photo.webp")).toBe(
      "https://media.datateknologerna.org/date/public/gallery/album-1/photo.webp",
    );
  });

  it("generates SigV4 presigned PUT upload and private GET download URLs", async () => {
    const upload = await createPresignedUploadUrl(
      baseConfig,
      "public",
      "gallery/2026/hero image.webp",
      { contentType: "image/webp", expiresSeconds: 600 },
    );
    const uploadUrl = new URL(upload.url);
    expect(upload.bucket).toBe("date-media-public");
    expect(upload.key).toBe("date/public/gallery/2026/hero image.webp");
    expect(uploadUrl.host).toBe("s3.eu-central-003.backblazeb2.com");
    expect(uploadUrl.searchParams.get("X-Amz-Algorithm")).toBe("AWS4-HMAC-SHA256");
    expect(uploadUrl.searchParams.get("X-Amz-Expires")).toBe("600");
    expect(uploadUrl.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/);

    const privateDownload = await createPresignedDownloadUrl(
      { ...baseConfig, B2_PRIVATE_CUSTOM_DOMAIN: "private-media.datateknologerna.org" },
      "expenses/receipt.pdf",
      180,
    );
    const downloadUrl = new URL(privateDownload);
    expect(downloadUrl.host).toBe("private-media.datateknologerna.org");
    expect(downloadUrl.pathname).toBe("/date-media-private/date/media/expenses/receipt.pdf");
    expect(downloadUrl.searchParams.get("X-Amz-Algorithm")).toBe("AWS4-HMAC-SHA256");
    expect(downloadUrl.searchParams.get("X-Amz-Expires")).toBe("180");
  });
});
