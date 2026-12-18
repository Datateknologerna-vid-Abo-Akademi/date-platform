import { BookOpen } from "lucide-react";
import type { PDFDocumentLoadingTask, RenderTask } from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";

const MAX_THUMBNAIL_CONCURRENCY = 2;
const MAX_THUMBNAIL_PIXELS = 2_500_000;

export interface ConcurrencyQueue {
  enqueue: (task: () => Promise<void>) => () => void;
}

/**
 * Small FIFO concurrency-capped queue for browser-side thumbnail rendering.
 * Calling the returned disposer removes a pending task before it starts so
 * unmounted cards never consume a render slot.
 */
export function createConcurrencyQueue(maxConcurrent: number): ConcurrencyQueue {
  const limit = Math.max(1, Math.trunc(maxConcurrent));
  const queue: Array<{ run: () => Promise<void>; cancelled: boolean }> = [];
  let active = 0;

  function pump() {
    while (active < limit && queue.length > 0) {
      const next = queue.shift();
      if (!next || next.cancelled) continue;
      active += 1;
      void next
        .run()
        .catch(() => undefined)
        .finally(() => {
          active -= 1;
          pump();
        });
    }
  }

  return {
    enqueue(run: () => Promise<void>) {
      const entry = { run, cancelled: false };
      queue.push(entry);
      pump();
      return () => {
        entry.cancelled = true;
      };
    },
  };
}

let clientThumbnailQueue: ConcurrencyQueue | null = null;

function getClientThumbnailQueue(): ConcurrencyQueue {
  if (!clientThumbnailQueue) {
    clientThumbnailQueue = createConcurrencyQueue(MAX_THUMBNAIL_CONCURRENCY);
  }
  return clientThumbnailQueue;
}

export function PdfThumbnail({
  pdfUrl,
  title,
  fallbackCoverUrl,
}: {
  pdfUrl: string;
  title?: string;
  fallbackCoverUrl?: string | null;
}) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<"idle" | "loaded" | "failed">("idle");

  useEffect(() => {
    if (import.meta.env.SSR) return;
    const wrapper = wrapperRef.current;
    if (!wrapper) return;

    let cancelled = false;
    let cancelQueued: (() => void) | undefined;
    let loadingTask: PDFDocumentLoadingTask | undefined;
    let renderTask: RenderTask | undefined;

    function startRender() {
      cancelQueued = getClientThumbnailQueue().enqueue(async () => {
        if (cancelled) return;
        const canvas = canvasRef.current;
        const host = wrapperRef.current;
        if (!canvas || !host) return;

        try {
          const [lib, worker] = await Promise.all([
            import("pdfjs-dist"),
            import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
          ]);
          if (cancelled) return;
          lib.GlobalWorkerOptions.workerSrc = worker.default;

          loadingTask = lib.getDocument({
            url: pdfUrl,
            disableAutoFetch: true,
            disableStream: false,
          });
          const pdf = await loadingTask.promise;
          if (cancelled) {
            await loadingTask.destroy().catch(() => undefined);
            return;
          }

          try {
            const page = await pdf.getPage(1);
            if (cancelled) return;

            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const targetCssWidth = Math.max(160, host.clientWidth || 280);
            const base = page.getViewport({ scale: 1 });
            const scale = Math.min(
              (targetCssWidth * dpr) / Math.max(1, base.width),
              Math.sqrt(MAX_THUMBNAIL_PIXELS / Math.max(1, base.width * base.height)),
            );
            const viewport = page.getViewport({ scale });

            canvas.width = Math.max(1, Math.floor(viewport.width));
            canvas.height = Math.max(1, Math.floor(viewport.height));

            renderTask = page.render({ canvas, viewport });
            await renderTask.promise;
            page.cleanup();
            if (!cancelled) {
              setStatus("loaded");
            }
          } finally {
            await pdf.cleanup().catch(() => undefined);
            await loadingTask.destroy().catch(() => undefined);
          }
        } catch {
          if (!cancelled) {
            setStatus("failed");
          }
          if (loadingTask) {
            await loadingTask.destroy().catch(() => undefined);
          }
        }
      });
    }

    if (typeof IntersectionObserver === "undefined") {
      startRender();
      return () => {
        cancelled = true;
        cancelQueued?.();
        renderTask?.cancel();
        if (loadingTask) void loadingTask.destroy().catch(() => undefined);
      };
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            observer.disconnect();
            startRender();
            break;
          }
        }
      },
      { rootMargin: "300px 0px" },
    );
    observer.observe(wrapper);

    return () => {
      cancelled = true;
      observer.disconnect();
      cancelQueued?.();
      renderTask?.cancel();
      if (loadingTask) void loadingTask.destroy().catch(() => undefined);
    };
  }, [pdfUrl]);

  return (
    <div
      ref={wrapperRef}
      className="relative flex size-full items-center justify-center overflow-hidden"
    >
      {status !== "loaded" ? (
        fallbackCoverUrl ? (
          <img src={fallbackCoverUrl} loading="lazy" alt="" className="size-full object-contain" />
        ) : (
          <BookOpen className="size-12 opacity-50" aria-hidden="true" />
        )
      ) : null}
      <canvas
        ref={canvasRef}
        aria-label={title ?? ""}
        className={`size-full object-contain transition-opacity duration-200 ${
          status === "loaded" ? "opacity-100" : "pointer-events-none absolute inset-0 opacity-0"
        }`}
      />
    </div>
  );
}
