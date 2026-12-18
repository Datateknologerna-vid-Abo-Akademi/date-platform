import {
  createFileRoute,
  getRouteApi,
  Link,
  notFound,
  redirect,
  useRouter,
} from "@tanstack/react-router";
import {
  ArrowLeft,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Download,
  ExternalLink,
  FileText,
  Lock,
  Maximize2,
  Minimize2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { PdfPage } from "@/features/publications/PdfPage";
import { PdfThumbnail } from "@/features/publications/PdfThumbnail";
import {
  getPublicationCollectionFn,
  unlockPublicationCollectionFn,
} from "@/features/publications/server-fns";
import {
  type FlipDirection,
  getNextPagePosition,
  getPreviousPagePosition,
  getSpreadLayout,
  getSpreadProgressPercent,
  normalizeTargetPage,
  type PagesPerView,
} from "@/features/publications/spread-layout";
import { publicationPreview } from "@/features/publications/validation";
import { m } from "@/paraglide/messages";
import { getActiveLocale, pickLocalizedText } from "@/platform/i18n";

const rootRouteApi = getRouteApi("__root__");
const DESKTOP_SPREAD_QUERY = "(min-width: 1024px)";

function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return tag === "input" || tag === "textarea" || tag === "select" || target.isContentEditable;
}

export const Route = createFileRoute("/publications/$slug")({
  validateSearch: (search): { issue?: string; page?: number } => ({
    issue:
      typeof search.issue === "string" || typeof search.issue === "number"
        ? String(search.issue)
        : undefined,
    page:
      typeof search.page === "number" && Number.isSafeInteger(search.page) && search.page > 0
        ? search.page
        : undefined,
  }),
  loaderDeps: ({ search }) => ({ issue: search.issue }),
  remountDeps: ({ params, search }) => [params.slug, search.issue],
  loader: async ({ params, deps }) => {
    const result = await getPublicationCollectionFn({
      data: { slug: params.slug, issue: deps.issue },
    });
    const { slug, detail, issue } = result;
    if (detail.status === "not_found") throw notFound();
    if (slug !== params.slug)
      throw redirect({
        to: "/publications/$slug",
        params: { slug },
        search: { issue },
        replace: true,
      });
    const item = detail.items.find((row) => row.slug === issue);
    if (item?.redirectUrl) {
      const target = URL.parse(item.redirectUrl);
      if (!target || !["https:", "http:"].includes(target.protocol)) throw notFound();
      throw redirect({ href: target.href, reloadDocument: true });
    }
    return result;
  },
  head: ({ loaderData }) => {
    const detail = loaderData?.detail;
    const source =
      detail?.items.find((row) => row.slug === loaderData?.issue) ?? detail?.collection;
    if (!source) return {};
    const title = pickLocalizedText(
      { sv: source.titleSv, en: source.titleEn, fi: source.titleFi },
      getActiveLocale(),
    );
    const description = Array.from(source.description.trim().replace(/\s+/g, " "))
      .slice(0, 160)
      .join("");
    return {
      meta: [
        { title },
        ...(description
          ? [
              { name: "description", content: description },
              { property: "og:description", content: description },
              { name: "twitter:description", content: description },
            ]
          : []),
        { property: "og:title", content: title },
        { name: "twitter:title", content: title },
        { name: "twitter:card", content: source.coverUrl ? "summary_large_image" : "summary" },
        ...(source.coverUrl
          ? [
              { property: "og:image", content: source.coverUrl },
              { name: "twitter:image", content: source.coverUrl },
            ]
          : []),
      ],
    };
  },
  component: PublicationCollectionViewerPage,
});

/**
 * Port of `templates/common/publications/viewer.html` + `publications.css`:
 * Dedicated PDF stage with pill navigation/zoom toolbar, desktop two-page magazine
 * flipbook layout with 1-page toggle, reading progress bar, touch swipe navigation,
 * full keyboard shortcuts, fullscreen toggle, and light-vs-dark chrome.
 */
function PublicationCollectionViewerPage() {
  const { association } = rootRouteApi.useLoaderData();
  const { slug, detail } = Route.useLoaderData();
  const { issue: requestedIssue, page = 1 } = Route.useSearch();
  const router = useRouter();
  const locale = getActiveLocale();
  const stageRef = useRef<HTMLDivElement>(null);

  const [password, setPassword] = useState("");
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlockBusy, setUnlockBusy] = useState(false);

  const items = detail.items;
  const [pageCount, setPageCount] = useState(0);
  const [pageNumber, setPageNumber] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const [zoom, setZoom] = useState(100);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [pagesPerView, setPagesPerView] = useState<PagesPerView>(1);
  const [manualViewMode, setManualViewMode] = useState<PagesPerView | null>(null);
  const [flipDirection, setFlipDirection] = useState<FlipDirection>("none");

  const activePub = items.find((item) => item.slug === requestedIssue);
  const isLight = association.palette.isLightCanvas;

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

  async function handleUnlock(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!password) return;
    setUnlockBusy(true);
    setUnlockError(null);
    try {
      const result = await unlockPublicationCollectionFn({
        data: { slug, password },
      });
      if (!result.ok) {
        setUnlockError(result.code === "rate_limited" ? m.pdf_limited() : m.pdf_incorrect());
        return;
      }
      setPassword("");
      await router.invalidate();
    } catch {
      setUnlockError(m.pdf_incorrect());
    } finally {
      setUnlockBusy(false);
    }
  }

  useEffect(() => {
    function keyDown(event: KeyboardEvent) {
      if (!pageCount || !activePub) return;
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
  }, [pageCount, activePub, goPrev, goNext, goToPage, stepZoom, toggleFullscreen]);

  if (detail.status === "login_required") {
    return (
      <div className="mx-auto max-w-md px-4 py-20 text-center">
        <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-8 text-[var(--card-foreground)] shadow-sm">
          <Lock className="mx-auto h-10 w-10 text-[var(--muted-foreground)]" />
          <h1 className="mt-4 text-2xl font-bold">{m.pdf_login()}</h1>
          <p className="mt-2 text-sm text-[var(--muted-foreground)]">{m.pdf_login_help()}</p>
          <Link
            to="/login"
            search={{
              redirect: `/publications/${slug}${requestedIssue ? `?issue=${encodeURIComponent(requestedIssue)}` : ""}`,
            }}
            className="mt-6 inline-flex items-center justify-center rounded-md bg-[var(--assoc-button-bg)] px-5 py-2.5 text-sm font-semibold text-[var(--assoc-button-fg)]"
          >
            {m.nav_login()}
          </Link>
        </div>
      </div>
    );
  }

  if (detail.status === "password_required" || !detail.collection) {
    return (
      <div className="mx-auto max-w-md px-4 py-20">
        <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-6 text-[var(--card-foreground)] shadow-sm">
          <Lock className="h-7 w-7 text-[var(--muted-foreground)]" />
          <h1 className="mt-3 text-xl font-bold text-[var(--card-foreground)]">
            {"passwordTitle" in detail && detail.passwordTitle && (
              <>{pickLocalizedText(detail.passwordTitle, locale)} · </>
            )}
            {m.pdf_password()}
          </h1>
          {detail.passwordTitle?.description && (
            <p className="mt-2 whitespace-pre-line break-words">
              {detail.passwordTitle.description}
            </p>
          )}
          <p className="mt-1 text-sm text-[var(--muted-foreground)]">{m.pdf_password_help()}</p>
          <form onSubmit={handleUnlock} className="mt-4 space-y-3">
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder={m.auth_password_label()}
              className="w-full rounded-md border border-[var(--border)] bg-[var(--input-bg)] px-3 py-2 text-sm text-[var(--foreground)]"
              required
            />
            {unlockError ? (
              <p className="text-xs font-medium text-[var(--destructive)]">{unlockError}</p>
            ) : null}
            <button
              type="submit"
              disabled={unlockBusy}
              className="w-full cursor-pointer rounded-md bg-[var(--assoc-button-bg)] px-4 py-2 text-sm font-semibold text-[var(--assoc-button-fg)] disabled:opacity-50"
            >
              {unlockBusy ? m.pdf_checking() : m.pdf_unlock()}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const colTitle = pickLocalizedText(
    {
      sv: detail.collection.titleSv,
      en: detail.collection.titleEn,
      fi: detail.collection.titleFi,
    },
    locale,
  );

  const pages = Math.max(1, Math.ceil(items.length / 12));
  const currentPage = Math.min(page, pages);
  if (!activePub) {
    return (
      <div className="mx-auto max-w-6xl space-y-6 px-3 py-6 sm:px-6 sm:py-8">
        <Link to="/publications" className="text-sm underline">
          {m.publications_title()}
        </Link>
        <h1 className="text-3xl font-bold">{colTitle}</h1>
        {detail.collection.description && (
          <p className="whitespace-pre-line break-words">{detail.collection.description}</p>
        )}
        {items.length === 0 && <p>{m.pdf_none()}</p>}
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4">
          {items.slice((currentPage - 1) * 12, currentPage * 12).map((item) => {
            const title = pickLocalizedText(
              { sv: item.titleSv, en: item.titleEn, fi: item.titleFi },
              locale,
            );
            return (
              <Link
                key={item.id}
                to="/publications/$slug"
                params={{ slug }}
                search={{ issue: item.slug, page: currentPage }}
                preload={false}
                className="group min-w-0 space-y-3 rounded-lg border bg-[var(--card)] p-3 text-[var(--card-foreground)] hover:border-[var(--assoc-link)]"
              >
                <div className="flex aspect-[3/4] items-center justify-center overflow-hidden rounded bg-[var(--muted)]">
                  {item.coverUrl ? (
                    <img
                      src={item.coverUrl}
                      loading="lazy"
                      alt=""
                      className="size-full object-contain"
                    />
                  ) : item.pdfUrl && !item.redirectUrl ? (
                    <PdfThumbnail
                      pdfUrl={item.pdfUrl}
                      title={title}
                      fallbackCoverUrl={detail.collection?.coverUrl ?? null}
                    />
                  ) : detail.collection?.coverUrl ? (
                    <img
                      src={detail.collection.coverUrl}
                      loading="lazy"
                      alt=""
                      className="size-full object-contain"
                    />
                  ) : (
                    <BookOpen className="size-12 opacity-50" />
                  )}
                </div>
                <h2 className="break-words font-semibold group-hover:underline">
                  {title}
                  {item.redirectUrl && <ExternalLink className="ml-1 inline size-4" />}
                </h2>
                {item.description && (
                  <p className="break-words text-sm opacity-75">
                    {publicationPreview(item.description, 18)}
                  </p>
                )}
                <p className="text-xs opacity-75">
                  {new Date(item.publishedAt).toLocaleDateString(locale, {
                    timeZone: "Europe/Helsinki",
                  })}
                </p>
              </Link>
            );
          })}
        </div>
        {pages > 1 && (
          <nav className="flex justify-center gap-4">
            {currentPage > 1 && (
              <Link to="/publications/$slug" params={{ slug }} search={{ page: currentPage - 1 }}>
                {m.common_previous()}
              </Link>
            )}
            <span>
              {currentPage} / {pages}
            </span>
            {currentPage < pages && (
              <Link to="/publications/$slug" params={{ slug }} search={{ page: currentPage + 1 }}>
                {m.common_next()}
              </Link>
            )}
          </nav>
        )}
      </div>
    );
  }

  const pubTitle = pickLocalizedText(
    { sv: activePub.titleSv, en: activePub.titleEn, fi: activePub.titleFi },
    locale,
  );
  const pdfUrl = activePub.pdfUrl;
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
            <span>{colTitle}</span>
          </Link>

          <div className="text-center">
            <h1 className="text-xl font-bold tracking-tight sm:text-2xl">{pubTitle}</h1>
            {activePub?.publishedAt ? (
              <p className="mt-0.5 text-xs opacity-70">
                {new Date(activePub.publishedAt).toLocaleDateString(locale, {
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
              onClick={goPrev}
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
                  goToPage(parsed);
                } else {
                  setPageInput(String(pageNumber));
                }
              }}
              className="flex items-center gap-1 px-1.5 text-xs font-semibold tabular-nums"
            >
              <input
                type="text"
                inputMode="numeric"
                data-dark-input="true"
                value={pageInput}
                onChange={(e) => setPageInput(e.target.value)}
                onFocus={(e) => e.currentTarget.select()}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && e.nativeEvent.isComposing) {
                    e.preventDefault();
                  } else if (e.key === "Escape") {
                    setPageInput(String(pageNumber));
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
              onClick={goNext}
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
              onClick={() => stepZoom(-25)}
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
              onClick={() => stepZoom(25)}
              disabled={zoom >= 200}
              aria-label={m.pdf_in()}
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-black/15 disabled:opacity-40"
            >
              <ZoomIn className="h-4 w-4" />
            </button>
            {pageCount > 1 ? (
              <button
                type="button"
                onClick={toggleSpreadMode}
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
              onClick={() => void toggleFullscreen()}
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
