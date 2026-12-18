import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
  PDFPageProxy,
  RenderTask,
} from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";
import { m } from "@/paraglide/messages";
import "./flipbook.css";
import {
  type FlipDirection,
  getNeighborPagesToPreload,
  getSpreadLayout,
  type PagesPerView,
} from "./spread-layout";

const MAX_CANVAS_PIXELS = 12_000_000;
const SWIPE_THRESHOLD_PX = 50;
const SWIPE_AXIS_RATIO = 1.4;
const SWIPE_MAX_DURATION_MS = 600;

interface RenderedCanvas {
  canvas: HTMLCanvasElement;
  cssWidth: number;
  cssHeight: number;
}

function isCancelledRenderError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name?: unknown }).name === "RenderingCancelledException"
  );
}

async function renderSheetToCanvas(params: {
  sheet: PDFPageProxy;
  targetCssWidth: number;
  title: string;
  pageNum: number;
  registerTask: (task: RenderTask) => void;
}): Promise<RenderedCanvas> {
  const { sheet, targetCssWidth, title, pageNum, registerTask } = params;
  const base = sheet.getViewport({ scale: 1 });
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cssScale = Math.max(0.1, targetCssWidth / base.width);
  const cssViewport = sheet.getViewport({ scale: cssScale });
  const renderScale = Math.min(
    cssScale * dpr,
    Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, base.width * base.height)),
  );
  const renderViewport = sheet.getViewport({ scale: renderScale });

  const canvas = document.createElement("canvas");
  canvas.className = "pub-spread-canvas";
  canvas.width = Math.max(1, Math.ceil(renderViewport.width));
  canvas.height = Math.max(1, Math.ceil(renderViewport.height));
  canvas.style.width = `${cssViewport.width}px`;
  canvas.style.height = `${cssViewport.height}px`;
  canvas.style.maxWidth = "none";
  canvas.setAttribute("aria-label", `${title} (${pageNum})`);

  const task = sheet.render({ canvas, viewport: renderViewport });
  registerTask(task);
  await task.promise;

  return {
    canvas,
    cssWidth: cssViewport.width,
    cssHeight: cssViewport.height,
  };
}

function buildEmptySlot(width: number, height: number): HTMLDivElement {
  const slot = document.createElement("div");
  slot.className = "pub-empty-slot";
  slot.setAttribute("aria-hidden", "true");
  slot.style.width = `${width}px`;
  slot.style.height = `${height}px`;
  return slot;
}

export function PdfPage({
  url,
  page,
  zoom,
  pagesPerView = 1,
  direction = "none",
  onLoaded,
  onSwipePrev,
  onSwipeNext,
  title,
}: {
  url: string;
  page: number;
  zoom: number;
  pagesPerView?: PagesPerView;
  direction?: FlipDirection;
  onLoaded: (pages: number) => void;
  onSwipePrev?: () => void;
  onSwipeNext?: () => void;
  title: string;
}) {
  const container = useRef<HTMLDivElement>(null);
  const touchStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [width, setWidth] = useState(0);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(0);

  useEffect(() => {
    let stopped = false;
    let task: PDFDocumentLoadingTask | undefined;
    setPdf(null);
    setFailed(false);
    setLoading(true);
    setDownloadProgress(0);

    async function load() {
      if (import.meta.env.SSR) return;
      try {
        const [lib, worker] = await Promise.all([
          import("pdfjs-dist"),
          import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
        ]);
        if (stopped) return;
        lib.GlobalWorkerOptions.workerSrc = worker.default;
        task = lib.getDocument({ url });
        task.onProgress = ({ loaded, total }: { loaded: number; total: number }) => {
          if (stopped) return;
          if (total > 0) {
            setDownloadProgress(Math.min(100, Math.round((loaded / total) * 100)));
          } else {
            setDownloadProgress(null);
          }
        };
        const doc = await task.promise;
        if (stopped) return;
        setDownloadProgress(100);
        setPdf(doc);
        onLoaded(doc.numPages);
      } catch {
        if (!stopped) {
          setLoading(false);
          setFailed(true);
        }
      }
    }

    const frame = requestAnimationFrame(() => {
      void load();
    });
    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      if (task) {
        void task.destroy().catch(() => undefined);
      }
    };
  }, [url, onLoaded]);

  useEffect(() => {
    const el = container.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.floor(entry.contentRect.width));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const el = container.current;
    if (!pdf || !width || !el) return;
    let stopped = false;
    const activeTasks: RenderTask[] = [];
    const registerTask = (task: RenderTask) => {
      activeTasks.push(task);
    };

    setFailed(false);
    const frame = requestAnimationFrame(() => {
      void (async () => {
        try {
          const layout = getSpreadLayout(page, pdf.numPages, pagesPerView);
          const isTwoPage = layout.type !== "single";
          const gap = isTwoPage ? 2 : 0;
          const cols = isTwoPage ? 2 : 1;
          const baseSlotWidth = Math.max(120, (width - gap) / cols);
          const targetCssWidth = (baseSlotWidth * zoom) / 100;

          const spread = document.createElement("div");
          spread.className = "pub-spread";
          if (direction === "next") {
            spread.classList.add("flip-next");
          } else if (direction === "prev") {
            spread.classList.add("flip-prev");
          }

          if (layout.type === "single" && layout.leftPage !== null) {
            const sheet = await pdf.getPage(layout.leftPage);
            if (stopped) return;
            const rendered = await renderSheetToCanvas({
              sheet,
              targetCssWidth,
              title,
              pageNum: layout.leftPage,
              registerTask,
            });
            if (stopped) return;
            spread.appendChild(rendered.canvas);
          } else if (layout.type === "cover-right" && layout.rightPage !== null) {
            const sheet = await pdf.getPage(layout.rightPage);
            if (stopped) return;
            const rendered = await renderSheetToCanvas({
              sheet,
              targetCssWidth,
              title,
              pageNum: layout.rightPage,
              registerTask,
            });
            if (stopped) return;
            spread.appendChild(buildEmptySlot(rendered.cssWidth, rendered.cssHeight));
            spread.appendChild(rendered.canvas);
          } else if (layout.type === "cover-left" && layout.leftPage !== null) {
            const sheet = await pdf.getPage(layout.leftPage);
            if (stopped) return;
            const rendered = await renderSheetToCanvas({
              sheet,
              targetCssWidth,
              title,
              pageNum: layout.leftPage,
              registerTask,
            });
            if (stopped) return;
            spread.appendChild(rendered.canvas);
            spread.appendChild(buildEmptySlot(rendered.cssWidth, rendered.cssHeight));
          } else if (layout.leftPage !== null && layout.rightPage !== null) {
            const [leftSheet, rightSheet] = await Promise.all([
              pdf.getPage(layout.leftPage),
              pdf.getPage(layout.rightPage),
            ]);
            if (stopped) return;
            const [leftRendered, rightRendered] = await Promise.all([
              renderSheetToCanvas({
                sheet: leftSheet,
                targetCssWidth,
                title,
                pageNum: layout.leftPage,
                registerTask,
              }),
              renderSheetToCanvas({
                sheet: rightSheet,
                targetCssWidth,
                title,
                pageNum: layout.rightPage,
                registerTask,
              }),
            ]);
            if (stopped) return;
            spread.appendChild(leftRendered.canvas);
            spread.appendChild(rightRendered.canvas);
          }

          if (!stopped) {
            el.replaceChildren(spread);
            setLoading(false);

            // Warm neighboring spreads in PDF.js cache so page turns feel instant.
            const neighbors = getNeighborPagesToPreload(page, pdf.numPages, pagesPerView);
            for (const neighborPage of neighbors) {
              void pdf.getPage(neighborPage).catch(() => undefined);
            }
          }
        } catch (error) {
          if (!stopped && !isCancelledRenderError(error)) {
            el.replaceChildren();
            setLoading(false);
            setFailed(true);
          }
        }
      })();
    });

    return () => {
      stopped = true;
      cancelAnimationFrame(frame);
      for (const task of activeTasks) {
        task.cancel();
      }
    };
  }, [pdf, page, zoom, pagesPerView, direction, width, title]);

  function handleTouchStart(event: React.TouchEvent<HTMLDivElement>) {
    if (event.touches.length !== 1) {
      touchStartRef.current = null;
      return;
    }
    const touch = event.touches[0];
    if (!touch) return;
    touchStartRef.current = {
      x: touch.clientX,
      y: touch.clientY,
      time: Date.now(),
    };
  }

  function handleTouchEnd(event: React.TouchEvent<HTMLDivElement>) {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start) return;
    const touch = event.changedTouches[0];
    if (!touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    const elapsed = Date.now() - start.time;
    if (elapsed > SWIPE_MAX_DURATION_MS) return;
    if (Math.abs(dx) < SWIPE_THRESHOLD_PX) return;
    if (Math.abs(dx) < Math.abs(dy) * SWIPE_AXIS_RATIO) return;
    if (dx < 0) {
      onSwipeNext?.();
    } else {
      onSwipePrev?.();
    }
  }

  function handleTouchCancel() {
    touchStartRef.current = null;
  }

  return (
    <div
      className={`pub-stage-perspective relative w-full min-w-0 ${
        pagesPerView === 1 ? "pub-single-view" : "pub-two-page-view"
      }`}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchCancel}
    >
      {failed ? (
        <p role="alert" className="py-10 text-center text-sm">
          {m.pdf_error()}
        </p>
      ) : loading ? (
        <div
          role="status"
          aria-live="polite"
          className="flex min-h-[260px] flex-col items-center justify-center gap-3 py-10"
        >
          <div className="pub-loading-spinner" aria-hidden="true" />
          <p className="text-center text-sm opacity-80">
            {m.pdf_loading()}
            {downloadProgress !== null && downloadProgress > 0 && downloadProgress < 100
              ? ` (${downloadProgress}%)`
              : ""}
          </p>
          <div
            className="h-1.5 w-52 max-w-[70%] overflow-hidden rounded-full bg-black/20"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={downloadProgress ?? undefined}
          >
            <div
              className="h-full bg-[var(--assoc-accent)] transition-[width] duration-200"
              style={{ width: `${downloadProgress ?? 20}%` }}
            />
          </div>
        </div>
      ) : null}
      <div ref={container} className="w-full overflow-x-auto py-1" />
    </div>
  );
}
