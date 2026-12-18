import { afterEach, describe, expect, it, vi } from "vitest";
import {
  computeScaledDimensions,
  detectFileMagicBytes,
  prepareCoverOrBackgroundImage,
  prepareGalleryImageUpload,
  replaceFileExtensionWithJpg,
  runWithConcurrency,
} from "@/lib/image-processing";

function asciiBytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

describe("detectFileMagicBytes", () => {
  it("validates supported image magic bytes and rejects spoofed headers", () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const gif89 = asciiBytes("GIF89a\x01\x00");
    const gif87 = asciiBytes("GIF87a\x01\x00");
    const webp = asciiBytes("RIFF\x24\x00\x00\x00WEBPVP8 ");
    const wavRiff = asciiBytes("RIFF\x24\x00\x00\x00WAVEfmt ");
    const heic = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63,
    ]);
    const html = asciiBytes("<!DOCTYPE html><html>");

    expect(detectFileMagicBytes(jpeg, "image/jpeg")).toBe(true);
    expect(detectFileMagicBytes(jpeg, "Image/JPEG; charset=binary")).toBe(true);
    expect(detectFileMagicBytes(jpeg, "image/png")).toBe(false);

    expect(detectFileMagicBytes(png, "image/png")).toBe(true);
    expect(detectFileMagicBytes(png, "image/jpeg")).toBe(false);

    expect(detectFileMagicBytes(gif89, "image/gif")).toBe(true);
    expect(detectFileMagicBytes(gif87, "image/gif")).toBe(true);
    expect(detectFileMagicBytes(gif89, "image/webp")).toBe(false);

    expect(detectFileMagicBytes(webp, "image/webp")).toBe(true);
    expect(detectFileMagicBytes(wavRiff, "image/webp")).toBe(false);

    expect(detectFileMagicBytes(heic, "image/heic")).toBe(true);
    expect(detectFileMagicBytes(heic, "image/heif")).toBe(true);
    expect(detectFileMagicBytes(html, "image/heic")).toBe(false);
    expect(detectFileMagicBytes(html, "image/png")).toBe(false);
  });

  it("validates PDF, Office, and archive signatures while allowing plain text and CSV", () => {
    const pdf = asciiBytes("%PDF-1.7\n%\xe2\xe3");
    const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
    const ole2 = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    const gzip = new Uint8Array([0x1f, 0x8b, 0x08, 0x00]);
    const sevenZip = new Uint8Array([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]);
    const rar = new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00]);
    const script = asciiBytes("<script>alert(1)</script>");

    expect(detectFileMagicBytes(pdf, "application/pdf")).toBe(true);
    expect(detectFileMagicBytes(script, "application/pdf")).toBe(false);

    expect(detectFileMagicBytes(zip, "application/zip")).toBe(true);
    expect(
      detectFileMagicBytes(
        zip,
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ),
    ).toBe(true);
    expect(
      detectFileMagicBytes(
        zip,
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      ),
    ).toBe(true);
    expect(detectFileMagicBytes(zip, "application/vnd.oasis.opendocument.text")).toBe(true);
    expect(detectFileMagicBytes(script, "application/zip")).toBe(false);

    expect(detectFileMagicBytes(ole2, "application/msword")).toBe(true);
    expect(detectFileMagicBytes(ole2, "application/vnd.ms-excel")).toBe(true);
    expect(detectFileMagicBytes(ole2, "application/vnd.ms-powerpoint")).toBe(true);
    expect(detectFileMagicBytes(zip, "application/msword")).toBe(false);

    expect(detectFileMagicBytes(gzip, "application/gzip")).toBe(true);
    expect(detectFileMagicBytes(gzip, "application/x-gzip")).toBe(true);
    expect(detectFileMagicBytes(sevenZip, "application/x-7z-compressed")).toBe(true);
    expect(detectFileMagicBytes(rar, "application/vnd.rar")).toBe(true);
    expect(detectFileMagicBytes(rar, "application/x-rar-compressed")).toBe(true);

    expect(detectFileMagicBytes(asciiBytes("hello,world\n1,2"), "text/csv")).toBe(true);
    expect(detectFileMagicBytes(asciiBytes("plain text notes"), "text/plain")).toBe(true);
    expect(detectFileMagicBytes(new Uint8Array(0), "text/plain")).toBe(true);

    // Fails closed on unknown types and truncated binary headers
    expect(detectFileMagicBytes(script, "text/html")).toBe(false);
    expect(detectFileMagicBytes(new Uint8Array([0xff, 0xd8]), "image/jpeg")).toBe(false);
    expect(detectFileMagicBytes(new Uint8Array(0), "application/pdf")).toBe(false);
  });
});

describe("image scaling, filename, and concurrency helpers", () => {
  it("scales dimensions down without upscaling and handles edge cases", () => {
    expect(computeScaledDimensions(4000, 3000, { maxWidth: 1600 })).toEqual({
      width: 1600,
      height: 1200,
    });
    expect(computeScaledDimensions(1200, 900, { maxWidth: 1600 })).toEqual({
      width: 1200,
      height: 900,
    });
    expect(computeScaledDimensions(1600, 900, { maxWidth: 480, maxHeight: 480 })).toEqual({
      width: 480,
      height: 270,
    });
    expect(computeScaledDimensions(900, 1600, { maxWidth: 480, maxHeight: 480 })).toEqual({
      width: 270,
      height: 480,
    });
    expect(computeScaledDimensions(0, 100, { maxWidth: 480 })).toEqual({ width: 0, height: 0 });
  });

  it("replaces file extensions cleanly with .jpg", () => {
    expect(replaceFileExtensionWithJpg("IMG_1234.HEIC")).toBe("IMG_1234.jpg");
    expect(replaceFileExtensionWithJpg("banner.png", "-thumb")).toBe("banner-thumb.jpg");
    expect(replaceFileExtensionWithJpg("photo")).toBe("photo.jpg");
  });

  it("runs tasks with bounded concurrency and isolates per-item failures", async () => {
    let active = 0;
    let peakActive = 0;
    const items = [1, 2, 3, 4, 5, 6, 7];

    const settled = await runWithConcurrency(items, 3, async (item) => {
      active += 1;
      peakActive = Math.max(peakActive, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
      if (item === 3 || item === 6) {
        throw new Error(`failed-${item}`);
      }
      return item * 10;
    });

    expect(peakActive).toBeLessThanOrEqual(3);
    expect(peakActive).toBeGreaterThan(1);
    expect(settled).toHaveLength(items.length);
    expect(settled.map((entry) => entry.status)).toEqual([
      "fulfilled",
      "fulfilled",
      "rejected",
      "fulfilled",
      "fulfilled",
      "rejected",
      "fulfilled",
    ]);
    expect(settled[0]).toEqual({ status: "fulfilled", value: 10, index: 0 });
    expect(settled[6]).toEqual({ status: "fulfilled", value: 70, index: 6 });
  });
});

describe("prepareGalleryImageUpload and prepareCoverOrBackgroundImage", () => {
  const originalCreateImageBitmap = globalThis.createImageBitmap;
  const originalOffscreenCanvas = globalThis.OffscreenCanvas;

  afterEach(() => {
    globalThis.createImageBitmap = originalCreateImageBitmap;
    globalThis.OffscreenCanvas = originalOffscreenCanvas;
  });

  it("falls back safely to the raw file when browser bitmap APIs are unavailable", async () => {
    globalThis.createImageBitmap = undefined as unknown as typeof createImageBitmap;
    const raw = new File([new Uint8Array([0xff, 0xd8, 0xff])], "raw.jpg", { type: "image/jpeg" });

    const galleryPrepared = await prepareGalleryImageUpload(raw);
    expect(galleryPrepared).toEqual({
      displayFile: raw,
      thumbnailFile: null,
      width: null,
      height: null,
    });

    const coverPrepared = await prepareCoverOrBackgroundImage(raw, 1920);
    expect(coverPrepared).toEqual({
      file: raw,
      width: null,
      height: null,
    });
  });

  it("resizes display and thumbnail images via OffscreenCanvas and closes ImageBitmap", async () => {
    const closeSpy = vi.fn();
    const createBitmapSpy = vi.fn(async () => ({
      width: 3200,
      height: 2400,
      close: closeSpy,
    }));
    const renderedSizes: Array<{ width: number; height: number }> = [];

    class MockOffscreenCanvas {
      width: number;
      height: number;
      constructor(width: number, height: number) {
        this.width = width;
        this.height = height;
        renderedSizes.push({ width, height });
      }
      getContext() {
        return {
          fillStyle: "",
          fillRect: vi.fn(),
          drawImage: vi.fn(),
        };
      }
      async convertToBlob(options?: { type?: string }) {
        return new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], {
          type: options?.type ?? "image/jpeg",
        });
      }
    }

    globalThis.createImageBitmap = createBitmapSpy as unknown as typeof createImageBitmap;
    globalThis.OffscreenCanvas = MockOffscreenCanvas as unknown as typeof OffscreenCanvas;

    const input = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "party.PNG", {
      type: "image/png",
    });
    const prepared = await prepareGalleryImageUpload(input);

    expect(createBitmapSpy).toHaveBeenCalledWith(input, { imageOrientation: "from-image" });
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(prepared.width).toBe(1600);
    expect(prepared.height).toBe(1200);
    expect(prepared.displayFile.type).toBe("image/jpeg");
    expect(prepared.displayFile.name).toBe("party.jpg");
    expect(prepared.thumbnailFile?.type).toBe("image/jpeg");
    expect(prepared.thumbnailFile?.name).toBe("party-thumb.jpg");
    expect(renderedSizes).toEqual([
      { width: 1600, height: 1200 },
      { width: 480, height: 360 },
    ]);

    renderedSizes.length = 0;
    const cover = await prepareCoverOrBackgroundImage(input, 1920);
    expect(cover.width).toBe(1920);
    expect(cover.height).toBe(1440);
    expect(cover.file.type).toBe("image/jpeg");
    expect(renderedSizes).toEqual([{ width: 1920, height: 1440 }]);
  });
});
