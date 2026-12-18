type RgbTuple = [number, number, number];

const HEX_COLOR_PATTERN = /^#[0-9a-f]{6}$/i;

export function normalizeHexColor(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed || !HEX_COLOR_PATTERN.test(trimmed)) {
    return null;
  }
  return trimmed.toLowerCase();
}

/**
 * Computes the dominant color from RGBA pixel bytes using 5-bucket median cut,
 * mirroring Django's `events.images._dominant_color_of`: transparent pixels
 * (alpha < 128) are skipped, and the largest quantized cluster wins.
 */
export function computeDominantHexColorFromRgba(rgba: Uint8ClampedArray): string | null {
  const pixels: RgbTuple[] = [];
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    if ((rgba[i + 3] ?? 0) >= 128) {
      pixels.push([rgba[i] ?? 0, rgba[i + 1] ?? 0, rgba[i + 2] ?? 0]);
    }
  }
  if (pixels.length === 0) {
    return null;
  }

  const buckets: RgbTuple[][] = [pixels];
  while (buckets.length < 5) {
    let splitIndex = -1;
    let bestScore = -1;
    let bestChannel: 0 | 1 | 2 = 0;

    for (let i = 0; i < buckets.length; i++) {
      const bucket = buckets[i];
      if (!bucket || bucket.length < 2) continue;
      let minR = 255;
      let maxR = 0;
      let minG = 255;
      let maxG = 0;
      let minB = 255;
      let maxB = 0;
      for (const [r, g, b] of bucket) {
        if (r < minR) minR = r;
        if (r > maxR) maxR = r;
        if (g < minG) minG = g;
        if (g > maxG) maxG = g;
        if (b < minB) minB = b;
        if (b > maxB) maxB = b;
      }
      const rangeR = maxR - minR;
      const rangeG = maxG - minG;
      const rangeB = maxB - minB;
      const maxRange = Math.max(rangeR, rangeG, rangeB);
      if (maxRange === 0) continue;
      const score = maxRange * bucket.length;
      if (score > bestScore) {
        bestScore = score;
        splitIndex = i;
        bestChannel = rangeR >= rangeG && rangeR >= rangeB ? 0 : rangeG >= rangeB ? 1 : 2;
      }
    }

    if (splitIndex === -1) break;
    const target = buckets[splitIndex];
    if (!target) break;
    target.sort((a, b) => a[bestChannel] - b[bestChannel]);
    const mid = Math.floor(target.length / 2);
    buckets.splice(splitIndex, 1, target.slice(0, mid), target.slice(mid));
  }

  let winner = buckets[0] ?? pixels;
  for (const bucket of buckets) {
    if (bucket.length > winner.length) {
      winner = bucket;
    }
  }

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  for (const [r, g, b] of winner) {
    sumR += r;
    sumG += g;
    sumB += b;
  }
  const toHex = (value: number) =>
    Math.round(value / winner.length)
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(sumR)}${toHex(sumG)}${toHex(sumB)}`;
}

/**
 * Extracts a `#rrggbb` dominant color from a browser `File` by downscaling it
 * to at most 64x64 on an offscreen canvas. Returns `null` if unavailable.
 */
export async function extractDominantColorFromImageFile(file: File): Promise<string | null> {
  if (typeof document === "undefined" || typeof createImageBitmap !== "function") {
    return null;
  }
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 64 / Math.max(bitmap.width, bitmap.height, 1));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, width, height);
    const imageData = ctx.getImageData(0, 0, width, height);
    return computeDominantHexColorFromRgba(imageData.data);
  } catch {
    return null;
  } finally {
    bitmap?.close();
  }
}
