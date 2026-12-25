import type { SupportedLocale } from "@associations/schema";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { PdfPage } from "@/features/publications/PdfPage";
import {
  type FlipDirection,
  getNextPagePosition,
  getPreviousPagePosition,
  getSpreadLayout,
  getSpreadProgressPercent,
  normalizeTargetPage,
  type PagesPerView,
} from "@/features/publications/spread-layout";
import { m } from "@/paraglide/messages";
import { pickLocalizedText } from "@/platform/i18n";
import type { PublicationItem } from "./PublicationCollectionViews";
import { PublicationPdfToolbar } from "./PublicationPdfToolbar";

const DESKTOP_SPREAD_QUERY = "(min-width: 1024px)";

function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return tag === "input" || tag === "textarea" || tag === "select" || target.isContentEditable;
}

/**
 * Port of `templates/common/publications/viewer.html` + `publications.css`:
 * Dedicated PDF stage with pill navigation/zoom toolbar, desktop two-page magazine
 * flipbook layout with 1-page toggle, reading progress bar, touch swipe navigation,
 * full keyboard shortcuts, fullscreen toggle, and light-vs-dark chrome.
 */
export function PublicationPdfViewer({
  slug,
  collectionTitle,
  publication,
  currentPage,
  isLight,
  locale,
}: {
  slug: string;
  collectionTitle: string;
  publication: PublicationItem;
  currentPage: number;
  isLight: boolean;
  locale: SupportedLocale;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [pageCount, setPageCount] = useState(0);
  const [pageNumber, setPageNumber] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const [zoom, setZoom] = useState(100);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [pagesPerView, setPagesPerView] = useState<PagesPerView>(1);
  const [manualViewMode, setManualViewMode] = useState<PagesPerView | null>(null);
  const [flipDirection, setFlipDirection] = useState<FlipDirection>("none");

  // Detect desktop viewport (>= 1024px) for default two-page spread mode unless user toggled manually.
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mediaQuery = window.matchMedia(DESKTOP_SPREAD_QUERY);
    const applyAutoMode = (matches: boolean) => {
      if (manualViewMode !== null) return;
      const nextMode: PagesPerView = matches ? 2 : 1;
      setPagesPerView(nextMode);
      setFlipDirection("none");
      setPageNumber((current) => {
        const normalized = pageCount ? normalizeTargetPage(current, pageCount, nextMode) : current;
        setPageInput(String(normalized));
        return normalized;
      });
    };

    applyAutoMode(mediaQuery.matches);
    const onChange = (event: MediaQueryListEvent) => applyAutoMode(event.matches);
    mediaQuery.addEventListener("change", onChange);
    return () => mediaQuery.removeEventListener("change", onChange);
  }, [manualViewMode, pageCount]);

  const handleLoaded = useCallback((pages: number) => {
    setPageCount(pages);
    setPageNumber(1);
    setPageInput("1");
    setFlipDirection("none");
  }, []);

  const goToPage = useCallback(
    (target: number, explicitDirection?: FlipDirection) => {
      if (!pageCount) return;
      setPageNumber((current) => {
        const normalized = normalizeTargetPage(target, pageCount, pagesPerView);
        if (normalized === current) {
          setPageInput(String(current));
          return current;
        }
        const nextDir: FlipDirection =
          explicitDirection ?? (normalized > current ? "next" : "prev");
        setFlipDirection(nextDir);
        setPageInput(String(normalized));
        return normalized;
      });
    },
    [pageCount, pagesPerView],
  );

  const goPrev = useCallback(() => {
    if (!pageCount) return;
    setPageNumber((current) => {
      const next = getPreviousPagePosition(current, pageCount, pagesPerView);
      if (next === current) return current;
      setFlipDirection("prev");
      setPageInput(String(next));
      return next;
    });
  }, [pageCount, pagesPerView]);

  const goNext = useCallback(() => {
    if (!pageCount) return;
    setPageNumber((current) => {
      const next = getNextPagePosition(current, pageCount, pagesPerView);
      if (next === current) return current;
      setFlipDirection("next");
      setPageInput(String(next));
      return next;
    });
  }, [pageCount, pagesPerView]);

  const stepZoom = useCallback((delta: number) => {
    setFlipDirection("none");
    setZoom((z) => Math.max(50, Math.min(200, z + delta)));
  }, []);

  const toggleSpreadMode = useCallback(() => {
    const nextMode: PagesPerView = pagesPerView === 2 ? 1 : 2;
    setManualViewMode(nextMode);
    setPagesPerView(nextMode);
    setFlipDirection("none");
    if (pageCount) {
      setPageNumber((current) => {
        const normalized = normalizeTargetPage(current, pageCount, nextMode);
        setPageInput(String(normalized));
        return normalized;
      });
    }
  }, [pagesPerView, pageCount]);

  const toggleFullscreen = useCallback(async () => {
    const el = stageRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      await el.requestFullscreen?.();
      setIsFullscreen(true);
    } else {
      await document.exitFullscreen?.();
      setIsFullscreen(false);
    }
  }, []);

  useEffect(() => {
    function keyDown(event: KeyboardEvent) {
      if (!pageCount) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isEditableEventTarget(event.target)) return;

      switch (event.key) {
        case "ArrowLeft":
        case "PageUp":
          event.preventDefault();
          goPrev();
          break;
        case "ArrowRight":
        case "PageDown":
        case " ":
          event.preventDefault();
          goNext();
          break;
        case "Home":
          event.preventDefault();
          goToPage(1, "prev");
          break;
        case "End":
          event.preventDefault();
          goToPage(pageCount, "next");
          break;
        case "f":
        case "F":
          event.preventDefault();
          void toggleFullscreen();
          break;
        case "+":
        case "=":
          event.preventDefault();
          stepZoom(25);
          break;
        case "-":
        case "_":
          event.preventDefault();
          stepZoom(-25);
          break;
      }
    }

    function fullscreen() {
      setIsFullscreen(Boolean(document.fullscreenElement));
    }

    window.addEventListener("keydown", keyDown);
    document.addEventListener("fullscreenchange", fullscreen);
    return () => {
      window.removeEventListener("keydown", keyDown);
      document.removeEventListener("fullscreenchange", fullscreen);
    };
  }, [pageCount, goPrev, goNext, goToPage, stepZoom, toggleFullscreen]);

  const pubTitle = pickLocalizedText(
    { sv: publication.titleSv, en: publication.titleEn, fi: publication.titleFi },
    locale,
  );
  const pdfUrl = publication.pdfUrl;
  const spreadLayout = pageCount ? getSpreadLayout(pageNumber, pageCount, pagesPerView) : null;
  const isFirstSpread = !spreadLayout || spreadLayout.isFirstSpread;
  const isLastSpread = !spreadLayout || spreadLayout.isLastSpread;
  const progressPercent = pageCount
    ? getSpreadProgressPercent(pageNumber, pageCount, pagesPerView)
    : 0;
  const spreadToggleLabel =
    pagesPerView === 2
      ? pickLocalizedText(
          {
            sv: "Växla till ensidig vy",
            en: "Switch to single-page view",
            fi: "Vaihda yksisivuiseen näkymään",
          },
          locale,
        )
      : pickLocalizedText(
          {
            sv: "Växla till uppslagsvy",
            en: "Switch to two-page spread",
            fi: "Vaihda aukeamanäkymään",
          },
          locale,
        );

  return (
    <div
      ref={stageRef}
      className={`min-h-[82vh] w-full px-3 py-6 sm:px-6 ${
        isLight ? "bg-[#d0d0ce] text-zinc-900" : "bg-[var(--assoc-primary)] text-zinc-100"
      }`}
    >
      <div className="mx-auto max-w-[1360px]">
        {/* Balanced 3-column header */}
        <header className="mb-4 grid grid-cols-1 items-center gap-3 sm:grid-cols-[1fr_auto_1fr]">
          <Link
            to="/publications/$slug"
            params={{ slug }}
            search={{ page: currentPage }}
            className={`inline-flex items-center gap-1.5 justify-self-start rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors ${
              isLight
                ? "text-zinc-700 hover:bg-black/10 hover:text-black"
                : "text-zinc-300 hover:bg-white/10 hover:text-white"
            }`}
          >
            <ArrowLeft className="h-4 w-4" />
            <span>{collectionTitle}</span>
          </Link>

          <div className="text-center">
            <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{pubTitle}</h1>
            {publication.publishedAt ? (
              <p className="mt-0.5 text-xs opacity-70">
                {new Date(publication.publishedAt).toLocaleDateString(locale, {
                  year: "numeric",
                  month: "long",
                  day: "numeric",
                  timeZone: "Europe/Helsinki",
                })}
              </p>
            ) : null}
          </div>

          <div className="hidden sm:block" aria-hidden="true" />
        </header>

        <PublicationPdfToolbar
          isLight={isLight}
          pageNumber={pageNumber}
          pageInput={pageInput}
          pageCount={pageCount}
          zoom={zoom}
          pagesPerView={pagesPerView}
          isFullscreen={isFullscreen}
          pdfUrl={pdfUrl}
          spreadLayout={spreadLayout}
          isFirstSpread={isFirstSpread}
          isLastSpread={isLastSpread}
          progressPercent={progressPercent}
          spreadToggleLabel={spreadToggleLabel}
          onPageInputChange={setPageInput}
          onGoToPage={(target) => goToPage(target)}
          onGoPrev={goPrev}
          onGoNext={goNext}
          onStepZoom={stepZoom}
          onToggleSpreadMode={toggleSpreadMode}
          onToggleFullscreen={() => void toggleFullscreen()}
        />

        {/* PDF Stage */}
        <div
          className={`mx-auto flex min-h-[64vh] max-w-6xl flex-col items-center justify-center overflow-auto rounded-lg p-4 shadow-inner ${
            isLight ? "bg-[#c8c8c5]" : "bg-[var(--assoc-primary-light)]"
          }`}
        >
          {pdfUrl ? (
            <div className="w-full min-w-0">
              <PdfPage
                key={pdfUrl}
                url={pdfUrl}
                page={pageNumber}
                zoom={zoom}
                pagesPerView={pagesPerView}
                direction={flipDirection}
                title={pubTitle}
                onLoaded={handleLoaded}
                onSwipePrev={goPrev}
                onSwipeNext={goNext}
              />
              <div className="mt-3 text-center">
                <a
                  href={pdfUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold underline opacity-80 hover:opacity-100"
                >
                  <span>{m.pdf_open()}</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>
          ) : (
            <div className="py-16 text-center text-sm opacity-75">{m.pdf_missing()}</div>
          )}
        </div>

        <p className="mt-3 text-center text-xs opacity-65">{m.pdf_keys()}</p>
      </div>
    </div>
  );
}
