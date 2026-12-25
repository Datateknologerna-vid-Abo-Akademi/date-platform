import {
  ChevronLeft,
  ChevronRight,
  Columns2,
  Download,
  FileText,
  Maximize2,
  Minimize2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { PagesPerView, SpreadLayout } from "@/features/publications/spread-layout";
import { m } from "@/paraglide/messages";

export function PublicationPdfToolbar({
  isLight,
  pageNumber,
  pageInput,
  pageCount,
  zoom,
  pagesPerView,
  isFullscreen,
  pdfUrl,
  spreadLayout,
  isFirstSpread,
  isLastSpread,
  progressPercent,
  spreadToggleLabel,
  onPageInputChange,
  onGoToPage,
  onGoPrev,
  onGoNext,
  onStepZoom,
  onToggleSpreadMode,
  onToggleFullscreen,
}: {
  isLight: boolean;
  pageNumber: number;
  pageInput: string;
  pageCount: number;
  zoom: number;
  pagesPerView: PagesPerView;
  isFullscreen: boolean;
  pdfUrl: string | null;
  spreadLayout: SpreadLayout | null;
  isFirstSpread: boolean;
  isLastSpread: boolean;
  progressPercent: number;
  spreadToggleLabel: string;
  onPageInputChange: (value: string) => void;
  onGoToPage: (target: number) => void;
  onGoPrev: () => void;
  onGoNext: () => void;
  onStepZoom: (delta: number) => void;
  onToggleSpreadMode: () => void;
  onToggleFullscreen: () => void;
}) {
  return (
    <>
      {/* Sticky rounded-pill PDF toolbar matching publications.css */}
      <div
        role="toolbar"
        aria-label={m.pdf_controls()}
        className={`sticky top-20 z-10 mx-auto mb-3 flex w-fit flex-wrap items-center justify-center gap-3 rounded-full px-3 py-2 shadow-lg ${
          isLight ? "bg-white text-zinc-900" : "bg-[var(--assoc-primary-light)] text-zinc-100"
        }`}
      >
        {/* Page navigation pill */}
        <div
          className={`inline-flex items-center gap-1 rounded-full p-0.5 ${
            isLight ? "bg-[#d0d0ce]" : "bg-[var(--assoc-primary-mid)]"
          }`}
        >
          <button
            type="button"
            onClick={onGoPrev}
            disabled={isFirstSpread}
            aria-label={m.pdf_prev()}
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-black/15 disabled:opacity-40"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = Number.parseInt(pageInput, 10);
              if (Number.isFinite(parsed) && parsed >= 1 && parsed <= pageCount) {
                onGoToPage(parsed);
              } else {
                onPageInputChange(String(pageNumber));
              }
            }}
            className="flex items-center gap-1 px-1.5 text-xs font-semibold tabular-nums"
          >
            <input
              type="text"
              inputMode="numeric"
              data-dark-input="true"
              value={pageInput}
              onChange={(e) => onPageInputChange(e.target.value)}
              onFocus={(e) => e.currentTarget.select()}
              onKeyDown={(e) => {
                if (e.key === "Enter" && e.nativeEvent.isComposing) {
                  e.preventDefault();
                } else if (e.key === "Escape") {
                  onPageInputChange(String(pageNumber));
                  e.currentTarget.blur();
                }
              }}
              disabled={!pageCount}
              aria-label={m.pdf_go()}
              className="w-10 rounded bg-black/10 px-1 py-0.5 text-center text-xs outline-none"
            />
            {spreadLayout?.type === "spread" && spreadLayout.rightPage ? (
              <span className="opacity-70">-{spreadLayout.rightPage}</span>
            ) : null}
            <span>/ {pageCount || "..."}</span>
          </form>
          <button
            type="button"
            onClick={onGoNext}
            disabled={isLastSpread}
            aria-label={m.pdf_next()}
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-black/15 disabled:opacity-40"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        {/* Zoom, Spread Toggle, Fullscreen & Download group */}
        <div className="inline-flex items-center gap-1">
          <button
            type="button"
            onClick={() => onStepZoom(-25)}
            disabled={zoom <= 50}
            aria-label={m.pdf_out()}
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-black/15 disabled:opacity-40"
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <span className="min-w-[3rem] text-center text-xs font-semibold tabular-nums">
            {zoom}%
          </span>
          <button
            type="button"
            onClick={() => onStepZoom(25)}
            disabled={zoom >= 200}
            aria-label={m.pdf_in()}
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-black/15 disabled:opacity-40"
          >
            <ZoomIn className="h-4 w-4" />
          </button>
          {pageCount > 1 ? (
            <button
              type="button"
              onClick={onToggleSpreadMode}
              aria-label={spreadToggleLabel}
              aria-pressed={pagesPerView === 2}
              title={spreadToggleLabel}
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-black/15"
            >
              {pagesPerView === 2 ? (
                <Columns2 className="h-4 w-4" />
              ) : (
                <FileText className="h-4 w-4" />
              )}
            </button>
          ) : null}
          <button
            type="button"
            onClick={onToggleFullscreen}
            aria-label={m.pdf_full()}
            className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-black/15"
          >
            {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
          {pdfUrl ? (
            <a
              href={pdfUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={m.pdf_download()}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full transition-colors hover:bg-black/15"
            >
              <Download className="h-4 w-4" />
            </a>
          ) : null}
        </div>
      </div>

      {/* Reading progress hairline */}
      <div className="mx-auto mb-4 h-1 max-w-5xl overflow-hidden rounded-full bg-black/15">
        <div
          className="h-full bg-[var(--assoc-accent)] transition-all"
          style={{ width: `${progressPercent}%` }}
        />
      </div>
    </>
  );
}
