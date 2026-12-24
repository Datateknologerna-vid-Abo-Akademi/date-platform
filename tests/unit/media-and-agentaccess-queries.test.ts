import { describe, expect, it, vi } from "vitest";

vi.mock("cloudflare:workers", () => ({ env: {} }));

import { parseSafeGalleryRedirectUrl } from "@/features/gallery/policy";
import { resolveMediaUrl } from "@/features/gallery/service";
import type { PlatformEnv } from "@/platform/env";

const mockEnv = {
  B2_ENDPOINT_URL: "https://s3.eu-central-003.backblazeb2.com",
  B2_REGION: "eu-central-003",
  B2_PUBLIC_BUCKET: "date-public",
  B2_PRIVATE_BUCKET: "date-private",
  B2_PUBLIC_PREFIX: "date/public",
  B2_PRIVATE_PREFIX: "date/media",
  B2_PUBLIC_CUSTOM_DOMAIN: "media.example.org",
} as unknown as PlatformEnv;

describe("Gallery media URL and redirect safety", () => {
  it("rejects protocol-relative paths in resolveMediaUrl while allowing safe URLs and storage keys", async () => {
    expect(await resolveMediaUrl(mockEnv, null, false)).toBeNull();
    expect(await resolveMediaUrl(mockEnv, "//evil.example/payload.jpg", false)).toBeNull();
    expect(await resolveMediaUrl(mockEnv, "//evil.example/payload.jpg", true)).toBeNull();
    expect(await resolveMediaUrl(mockEnv, "/assets/local.jpg", false)).toBe("/assets/local.jpg");
    expect(await resolveMediaUrl(mockEnv, "https://cdn.example.org/a.jpg", false)).toBe(
      "https://cdn.example.org/a.jpg",
    );
    expect(await resolveMediaUrl(mockEnv, "http://cdn.example.org/a.jpg", false)).toBe(
      "http://cdn.example.org/a.jpg",
    );
    expect(await resolveMediaUrl(mockEnv, "gallery/2026/photo.jpg", false)).toBe(
      "https://media.example.org/date/public/gallery/2026/photo.jpg",
    );
  });

  it("validates gallery redirect URLs strictly to http:// and https://", () => {
    expect(parseSafeGalleryRedirectUrl("https://photos.example.org/album?id=1")).toBe(
      "https://photos.example.org/album?id=1",
    );
    expect(parseSafeGalleryRedirectUrl("http://photos.example.org/album")).toBe(
      "http://photos.example.org/album",
    );
    expect(parseSafeGalleryRedirectUrl("javascript:alert(1)")).toBeNull();
    expect(parseSafeGalleryRedirectUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(parseSafeGalleryRedirectUrl("//evil.example/album")).toBeNull();
    expect(parseSafeGalleryRedirectUrl("/gallery/other")).toBeNull();
    expect(parseSafeGalleryRedirectUrl("")).toBeNull();
    expect(parseSafeGalleryRedirectUrl(null)).toBeNull();
  });
});
