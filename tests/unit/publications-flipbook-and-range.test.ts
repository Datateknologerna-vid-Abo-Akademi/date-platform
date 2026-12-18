import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createConcurrencyQueue } from "@/features/publications/PdfThumbnail";
import { parseSingleByteRange, resolveByteRange } from "@/features/publications/range";
import {
  getNeighborPagesToPreload,
  getNextPagePosition,
  getPreviousPagePosition,
  getSpreadLayout,
  getSpreadProgressPercent,
  normalizeTargetPage,
} from "@/features/publications/spread-layout";

const ROOT = path.resolve(import.meta.dirname, "../..");

describe("Publications byte-range parser and resolver", () => {
  it("parses bounded, open-ended, and suffix byte ranges", () => {
    expect(parseSingleByteRange(null)).toEqual({ kind: "none" });
    expect(parseSingleByteRange("   ")).toEqual({ kind: "none" });
    expect(parseSingleByteRange("bytes=0-1023")).toEqual({
      kind: "range",
      start: 0,
      end: 1023,
      header: "bytes=0-1023",
    });
    expect(parseSingleByteRange("BYTES=65536-")).toEqual({
      kind: "range",
      start: 65536,
      end: null,
      header: "bytes=65536-",
    });
    expect(parseSingleByteRange("bytes=-512")).toEqual({
      kind: "suffix",
      suffixLength: 512,
      header: "bytes=-512",
    });
  });

  it("rejects malformed, inverted, multi-range, and non-bytes Range headers", () => {
    expect(parseSingleByteRange("items=0-5")).toEqual({ kind: "invalid" });
    expect(parseSingleByteRange("bytes=0-10, 20-30")).toEqual({ kind: "invalid" });
    expect(parseSingleByteRange("bytes=10-5")).toEqual({ kind: "invalid" });
    expect(parseSingleByteRange("bytes=-0")).toEqual({ kind: "invalid" });
    expect(parseSingleByteRange("bytes=abc-def")).toEqual({ kind: "invalid" });
    expect(parseSingleByteRange("bytes=-")).toEqual({ kind: "invalid" });
  });

  it("resolves valid ranges, clamps oversized ends, and rejects unsatisfiable ranges", () => {
    const bounded = parseSingleByteRange("bytes=0-9");
    expect(bounded.kind).toBe("range");
    if (bounded.kind === "range") {
      expect(resolveByteRange(bounded, 100)).toEqual({
        satisfiable: true,
        start: 0,
        end: 9,
        contentLength: 10,
        contentRange: "bytes 0-9/100",
      });
      expect(resolveByteRange(bounded, 5)).toEqual({
        satisfiable: true,
        start: 0,
        end: 4,
        contentLength: 5,
        contentRange: "bytes 0-4/5",
      });
    }

    const openEnded = parseSingleByteRange("bytes=90-");
    if (openEnded.kind === "range") {
      expect(resolveByteRange(openEnded, 100)).toEqual({
        satisfiable: true,
        start: 90,
        end: 99,
        contentLength: 10,
        contentRange: "bytes 90-99/100",
      });
      expect(resolveByteRange(openEnded, 90)).toEqual({
        satisfiable: false,
        contentRange: "bytes */90",
      });
    }

    const suffix = parseSingleByteRange("bytes=-25");
    if (suffix.kind === "suffix") {
      expect(resolveByteRange(suffix, 100)).toEqual({
        satisfiable: true,
        start: 75,
        end: 99,
        contentLength: 25,
        contentRange: "bytes 75-99/100",
      });
      expect(resolveByteRange(suffix, 10)).toEqual({
        satisfiable: true,
        start: 0,
        end: 9,
        contentLength: 10,
        contentRange: "bytes 0-9/10",
      });
      expect(resolveByteRange(suffix, 0)).toEqual({
        satisfiable: false,
        contentRange: "bytes */0",
      });
    }
  });
});

describe("Publications two-page magazine spread layout", () => {
  it("places page 1 solo on right, pairs inner spreads (2,3), (4,5), and places even last page solo on left", () => {
    // 6-page magazine in 2-page spread mode
    expect(getSpreadLayout(1, 6, 2)).toEqual({
      type: "cover-right",
      currentPage: 1,
      leftPage: null,
      rightPage: 1,
      isFirstSpread: true,
      isLastSpread: false,
    });
    expect(getSpreadLayout(2, 6, 2)).toEqual({
      type: "spread",
      currentPage: 2,
      leftPage: 2,
      rightPage: 3,
      isFirstSpread: false,
      isLastSpread: false,
    });
    expect(getSpreadLayout(3, 6, 2)).toEqual({
      type: "spread",
      currentPage: 2,
      leftPage: 2,
      rightPage: 3,
      isFirstSpread: false,
      isLastSpread: false,
    });
    expect(getSpreadLayout(5, 6, 2)).toEqual({
      type: "spread",
      currentPage: 4,
      leftPage: 4,
      rightPage: 5,
      isFirstSpread: false,
      isLastSpread: false,
    });
    expect(getSpreadLayout(6, 6, 2)).toEqual({
      type: "cover-left",
      currentPage: 6,
      leftPage: 6,
      rightPage: null,
      isFirstSpread: false,
      isLastSpread: true,
    });

    // Odd total pages (5): final spread is paired (4,5)
    expect(getSpreadLayout(5, 5, 2)).toEqual({
      type: "spread",
      currentPage: 4,
      leftPage: 4,
      rightPage: 5,
      isFirstSpread: false,
      isLastSpread: true,
    });

    // 2-page PDF: cover on right (1) -> back cover on left (2)
    expect(getSpreadLayout(1, 2, 2)).toEqual({
      type: "cover-right",
      currentPage: 1,
      leftPage: null,
      rightPage: 1,
      isFirstSpread: true,
      isLastSpread: false,
    });
    expect(getSpreadLayout(2, 2, 2)).toEqual({
      type: "cover-left",
      currentPage: 2,
      leftPage: 2,
      rightPage: null,
      isFirstSpread: false,
      isLastSpread: true,
    });

    // Single-page PDF always renders as single
    expect(getSpreadLayout(1, 1, 2)).toEqual({
      type: "single",
      currentPage: 1,
      leftPage: 1,
      rightPage: null,
      isFirstSpread: true,
      isLastSpread: true,
    });
  });

  it("navigates forward, backward, normalizes targets, computes progress, and picks neighbor preload pages", () => {
    expect(normalizeTargetPage(99, 6, 2)).toBe(6);
    expect(normalizeTargetPage(0, 6, 2)).toBe(1);
    expect(normalizeTargetPage(3, 6, 2)).toBe(2);

    // Stepping through a 6-page magazine in 2-page mode: 1 -> 2 -> 4 -> 6 -> 4 -> 2 -> 1
    expect(getNextPagePosition(1, 6, 2)).toBe(2);
    expect(getNextPagePosition(2, 6, 2)).toBe(4);
    expect(getNextPagePosition(4, 6, 2)).toBe(6);
    expect(getNextPagePosition(6, 6, 2)).toBe(6);

    expect(getPreviousPagePosition(6, 6, 2)).toBe(4);
    expect(getPreviousPagePosition(4, 6, 2)).toBe(2);
    expect(getPreviousPagePosition(2, 6, 2)).toBe(1);
    expect(getPreviousPagePosition(1, 6, 2)).toBe(1);

    // Single-page stepping
    expect(getNextPagePosition(1, 3, 1)).toBe(2);
    expect(getPreviousPagePosition(2, 3, 1)).toBe(1);

    // Spread progress reaches 100% on last spread (4,5) of a 5-page PDF
    expect(getSpreadProgressPercent(1, 5, 2)).toBe(20);
    expect(getSpreadProgressPercent(2, 5, 2)).toBe(60);
    expect(getSpreadProgressPercent(4, 5, 2)).toBe(100);

    // Neighbor preloading excludes active spread pages
    expect(getNeighborPagesToPreload(2, 8, 2)).toEqual([1, 4, 5]);
  });
});

describe("PdfThumbnail client concurrency queue and SSR bundle guards", () => {
  it("caps concurrent thumbnail renders to 2 and skips cancelled queued entries", async () => {
    const queue = createConcurrencyQueue(2);
    let running = 0;
    let maxRunning = 0;
    const executed: string[] = [];
    const resolvers: Array<() => void> = [];

    const makeTask = (label: string) => () =>
      new Promise<void>((resolve) => {
        running += 1;
        maxRunning = Math.max(maxRunning, running);
        executed.push(label);
        resolvers.push(() => {
          running -= 1;
          resolve();
        });
      });

    queue.enqueue(makeTask("a"));
    queue.enqueue(makeTask("b"));
    const cancelC = queue.enqueue(makeTask("c"));
    queue.enqueue(makeTask("d"));

    expect(running).toBe(2);
    expect(maxRunning).toBe(2);
    expect(executed).toEqual(["a", "b"]);

    // Cancel "c" before a slot frees up
    cancelC();

    // Release "a" and "b"
    resolvers.shift()?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(maxRunning).toBe(2);
    expect(executed).toEqual(["a", "b", "d"]);

    while (resolvers.length > 0) {
      resolvers.shift()?.();
      await Promise.resolve();
    }
    expect(running).toBe(0);
  });

  it("keeps pdfjs-dist guarded behind import.meta.env.SSR with no static runtime imports", () => {
    for (const relPath of [
      "src/features/publications/PdfPage.tsx",
      "src/features/publications/PdfThumbnail.tsx",
    ]) {
      const source = fs.readFileSync(path.join(ROOT, relPath), "utf8");
      expect(source).not.toMatch(/^\s*import\s+(?!type\b).*["']pdfjs-dist/m);
      const ssrGuardIdx = source.indexOf("import.meta.env.SSR");
      const dynamicImportIdx = source.indexOf('import("pdfjs-dist")');
      expect(ssrGuardIdx, `${relPath} missing import.meta.env.SSR guard`).toBeGreaterThan(-1);
      expect(dynamicImportIdx, `${relPath} missing dynamic import("pdfjs-dist")`).toBeGreaterThan(
        -1,
      );
      expect(ssrGuardIdx).toBeLessThan(dynamicImportIdx);
    }
  });
});
