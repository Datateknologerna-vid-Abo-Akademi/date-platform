import { createFileRoute, getRouteApi, Link, notFound, redirect } from "@tanstack/react-router";
import { Check, ChevronLeft, ChevronRight, Download, Link2, Share2, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { parseSafeGalleryRedirectUrl } from "@/features/gallery/policy";
import { getGalleryAlbumFn } from "@/features/gallery/server-fns";
import type { GalleryAlbumAccessResult } from "@/features/gallery/service";
import { getActiveLocale, pickLocalizedText } from "@/platform/i18n";
import {
  buildLocalizedRouteHead,
  buildOgMetaTags,
  siteNameFromMatches,
} from "@/platform/seo/og-meta";

const rootRouteApi = getRouteApi("__root__");

const MASONRY_GAP = 6;
const MAX_DEEP_LINK_PAGES = 20;
const SWIPE_THRESHOLD_PX = 50;

function getMasonryColumns(containerWidth: number): number {
  if (containerWidth >= 992) return 4;
  if (containerWidth >= 576) return 3;
  return 2;
}

function buildLightboxUrl(index: number | null): string {
  const url = new URL(window.location.href);
  if (index === null) {
    url.searchParams.delete("lightbox");
  } else {
    url.searchParams.set("lightbox", String(index + 1));
  }
  return url.toString();
}

export const Route = createFileRoute("/gallery/$slug")({
  validateSearch: (search: Record<string, unknown>): { lightbox?: number; page?: number } => {
    const raw =
      typeof search.lightbox === "number"
        ? search.lightbox
        : typeof search.lightbox === "string"
          ? Number.parseInt(search.lightbox, 10)
          : Number.NaN;
    const rawPage =
      typeof search.page === "number"
        ? search.page
        : typeof search.page === "string"
          ? Number.parseInt(search.page, 10)
          : Number.NaN;
    return {
      ...(Number.isInteger(raw) && raw >= 1 ? { lightbox: raw } : {}),
      ...(Number.isInteger(rawPage) && rawPage >= 1 ? { page: rawPage } : {}),
    };
  },
  loaderDeps: ({ search }) => ({ page: search.page ?? 1 }),
  loader: async ({ params, location, deps }) => {
    const detail = await getGalleryAlbumFn({
      data: { slug: params.slug, page: deps.page },
    });
    if (detail.status === "disabled" || detail.status === "not_found") {
      throw notFound();
    }
    if (detail.status === "login_required") {
      throw redirect({ to: "/login", search: { redirect: location.pathname } });
    }
    if (detail.status === "ok" && detail.album.redirectUrl) {
      const safeRedirect = parseSafeGalleryRedirectUrl(detail.album.redirectUrl);
      if (safeRedirect) {
        throw redirect({ href: safeRedirect, reloadDocument: true });
      }
    }
    return detail;
  },
  head: ({ loaderData, matches }) => {
    if (loaderData?.status !== "ok") {
      return buildLocalizedRouteHead(
        { sv: "Bildgalleri", en: "Gallery", fi: "Kuvagalleria" },
        matches,
      );
    }
    const title = pickLocalizedText(
      {
        sv: loaderData.album.titleSv,
        en: loaderData.album.titleEn,
        fi: loaderData.album.titleFi,
      },
      getActiveLocale(),
    );
    return {
      meta: buildOgMetaTags({
        title,
        siteName: siteNameFromMatches(matches),
        type: "website",
      }),
    };
  },
  component: GalleryAlbumDetailPage,
});

interface MasonryPosition {
  left: number;
  top: number;
  width: number;
}

/**
 * Dynamic shortest-column Masonry photo grid matching legacy `archive/detail.html`
 * (`detailed.css` + `detail-gallery.js`): preserves natural aspect ratios with zero
 * cropping, reflows as images decode and on resize, auto-loads pages via
 * IntersectionObserver, and provides a full-screen lightbox with keyboard, swipe,
 * zoom, cross-page navigation, history sync, download (`D`), and native/clipboard share.
 */
function GalleryAlbumDetailPage() {
  const { association } = rootRouteApi.useLoaderData();
  const detail = Route.useLoaderData();
  const locale = getActiveLocale();

  if (detail.status !== "ok") {
    return (
      <div className="mx-auto max-w-xl rounded-md border border-[var(--border)] bg-[var(--card)] p-6 text-center text-[var(--card-foreground)]">
        <p className="text-base font-semibold">
          {detail.status === "gulis_hidden"
            ? locale === "en"
              ? "Freshmen do not have access to this album."
              : locale === "fi"
                ? "Fuksit eivät pääse tähän albumiin."
                : "Gulisar har inte tillgång till detta album!"
            : locale === "en"
              ? "You do not have permission to view this album."
              : locale === "fi"
                ? "Sinulla ei ole oikeutta nähdä tätä albumia."
                : "Du har inte behörighet att se detta album."}
        </p>
        <Link
          to="/gallery"
          className="mt-4 inline-block text-sm font-semibold text-[var(--assoc-link)] hover:underline"
        >
          {locale === "en"
            ? "Back to gallery"
            : locale === "fi"
              ? "Takaisin galleriaan"
              : "Tillbaka till bildgalleriet"}
        </Link>
      </div>
    );
  }

  return (
    <GalleryAlbumPhotosView
      key={`${detail.album.id}-${detail.page}`}
      association={association}
      album={detail.album}
      initialPhotos={detail.photos}
      totalCount={detail.totalCount}
      initialPage={detail.page}
      initialHasNext={detail.hasNext}
    />
  );
}

function GalleryAlbumPhotosView({
  association,
  album,
  initialPhotos,
  totalCount,
  initialPage,
  initialHasNext,
}: {
  association: ReturnType<typeof rootRouteApi.useLoaderData>["association"];
  album: Extract<GalleryAlbumAccessResult, { status: "ok" }>["album"];
  initialPhotos: Extract<GalleryAlbumAccessResult, { status: "ok" }>["photos"];
  totalCount: number;
  initialPage: number;
  initialHasNext: boolean;
}) {
  const search = Route.useSearch();
  const locale = getActiveLocale();
  const isDarkSurface = Boolean(association.palette.isDarkSurface);
  const [photos, setPhotos] = useState(initialPhotos);
  const [page, setPage] = useState(initialPage);
  const [hasNext, setHasNext] = useState(initialHasNext);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [zoomed, setZoomed] = useState(false);
  const [canNativeShare, setCanNativeShare] = useState(false);

  const [lightboxIndex, setLightboxIndex] = useState<number | null>(() => {
    if (search.lightbox && search.lightbox >= 1 && search.lightbox <= initialPhotos.length) {
      return search.lightbox - 1;
    }
    return null;
  });
  const [copied, setCopied] = useState(false);

  const photosRef = useRef(photos);
  photosRef.current = photos;
  const pageRef = useRef(page);
  pageRef.current = page;
  const hasNextRef = useRef(hasNext);
  hasNextRef.current = hasNext;
  const lightboxIndexRef = useRef(lightboxIndex);
  lightboxIndexRef.current = lightboxIndex;
  const zoomedRef = useRef(zoomed);
  zoomedRef.current = zoomed;
  const loadMorePromiseRef = useRef<Promise<number> | null>(null);
  const pushedLightboxHistoryRef = useRef(false);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const lightboxCloseRef = useRef<HTMLButtonElement>(null);
  const lastFocusedRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setCanNativeShare(typeof navigator !== "undefined" && typeof navigator.share === "function");
  }, []);

  const loadMore = useCallback(async (): Promise<number> => {
    if (!hasNextRef.current) return 0;
    if (loadMorePromiseRef.current) {
      return loadMorePromiseRef.current;
    }
    const targetPage = pageRef.current + 1;
    const promise = (async () => {
      setLoadingMore(true);
      setLoadMoreError(null);
      try {
        const next = await getGalleryAlbumFn({
          data: { slug: album.slug, page: targetPage },
        });
        if (next.status === "ok") {
          let addedCount = 0;
          const existingIds = new Set(photosRef.current.map((item) => item.id));
          const uniqueNext = next.photos.filter((item) => !existingIds.has(item.id));
          addedCount = uniqueNext.length;
          if (uniqueNext.length > 0) {
            const merged = [...photosRef.current, ...uniqueNext];
            photosRef.current = merged;
            setPhotos(merged);
          }
          pageRef.current = next.page;
          hasNextRef.current = next.hasNext;
          setPage(next.page);
          setHasNext(next.hasNext);
          return addedCount;
        }
        return 0;
      } catch {
        setLoadMoreError(
          locale === "en"
            ? "Could not load more photos."
            : locale === "fi"
              ? "Lisää kuvia ei voitu ladata."
              : "Kunde inte ladda fler bilder.",
        );
        return 0;
      } finally {
        setLoadingMore(false);
        loadMorePromiseRef.current = null;
      }
    })();
    loadMorePromiseRef.current = promise;
    return promise;
  }, [album.slug, locale]);

  const selectLightboxIndex = useCallback(
    (nextIndex: number, historyMode: "push" | "replace" | "none") => {
      setZoomed(false);
      setLightboxIndex(nextIndex);
      if (typeof window === "undefined" || historyMode === "none") return;
      const nextUrl = buildLightboxUrl(nextIndex);
      if (historyMode === "push") {
        window.history.pushState({ galleryLightbox: nextIndex + 1 }, "", nextUrl);
        pushedLightboxHistoryRef.current = true;
      } else {
        window.history.replaceState({ galleryLightbox: nextIndex + 1 }, "", nextUrl);
      }
    },
    [],
  );

  const closeLightbox = useCallback((fromPopState = false) => {
    setZoomed(false);
    setLightboxIndex(null);
    if (fromPopState || typeof window === "undefined") {
      pushedLightboxHistoryRef.current = false;
      return;
    }
    if (pushedLightboxHistoryRef.current) {
      pushedLightboxHistoryRef.current = false;
      window.history.back();
      return;
    }
    window.history.replaceState(window.history.state, "", buildLightboxUrl(null));
  }, []);

  const goToNextPhoto = useCallback(async () => {
    const current = lightboxIndexRef.current;
    if (current === null) return;
    if (current + 1 < photosRef.current.length) {
      selectLightboxIndex(current + 1, "replace");
      return;
    }
    if (hasNextRef.current) {
      const added = await loadMore();
      if (lightboxIndexRef.current === null) return;
      if (added > 0 && current + 1 < photosRef.current.length) {
        selectLightboxIndex(current + 1, "replace");
        return;
      }
    }
    if (photosRef.current.length > 0) {
      selectLightboxIndex(0, "replace");
    }
  }, [loadMore, selectLightboxIndex]);

  const goToPrevPhoto = useCallback(() => {
    const current = lightboxIndexRef.current;
    if (current === null) return;
    const length = photosRef.current.length;
    if (length === 0) return;
    const prev = (current - 1 + length) % length;
    selectLightboxIndex(prev, "replace");
  }, [selectLightboxIndex]);

  // Auto-load pages when deep-linking directly to ?lightbox=N beyond page 1.
  useEffect(() => {
    const target = search.lightbox;
    if (!target || target < 1 || target > totalCount) return;
    if (target <= photosRef.current.length) return;
    let cancelled = false;
    void (async () => {
      let pagesLoaded = 0;
      while (
        !cancelled &&
        pagesLoaded < MAX_DEEP_LINK_PAGES &&
        photosRef.current.length < target &&
        hasNextRef.current
      ) {
        const added = await loadMore();
        pagesLoaded += 1;
        if (added === 0) break;
      }
      if (!cancelled && target <= photosRef.current.length && lightboxIndexRef.current === null) {
        selectLightboxIndex(target - 1, "replace");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadMore, search.lightbox, selectLightboxIndex, totalCount]);

  // Close or restore lightbox when browser Back/Forward fires popstate.
  useEffect(() => {
    if (typeof window === "undefined") return;
    function onPopState() {
      const rawParam = new URL(window.location.href).searchParams.get("lightbox");
      const parsed = rawParam ? Number.parseInt(rawParam, 10) : Number.NaN;
      if (!Number.isInteger(parsed) || parsed < 1) {
        if (lightboxIndexRef.current !== null) {
          closeLightbox(true);
        }
        return;
      }
      if (parsed <= photosRef.current.length) {
        setZoomed(false);
        setLightboxIndex(parsed - 1);
      }
    }
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("popstate", onPopState);
    };
  }, [closeLightbox]);

  // IntersectionObserver infinite scroll with the Load more button kept as fallback.
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || !hasNext || loadingMore || loadMoreError) return;
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void loadMore();
        }
      },
      { rootMargin: "400px 0px" },
    );
    observer.observe(sentinel);
    return () => {
      observer.disconnect();
    };
  }, [hasNext, loadMore, loadMoreError, loadingMore]);

  const gridRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [layout, setLayout] = useState<{
    positions: MasonryPosition[];
    height: number;
  } | null>(null);
  const layoutRaf = useRef<number | null>(null);

  const title = pickLocalizedText(
    { sv: album.titleSv, en: album.titleEn, fi: album.titleFi },
    locale,
  );

  const computeMasonry = useCallback(() => {
    const container = gridRef.current;
    const currentPhotos = photosRef.current;
    if (!container || currentPhotos.length === 0) return;

    const containerWidth = container.clientWidth;
    if (containerWidth <= 0) return;

    const cols = getMasonryColumns(containerWidth);
    const colWidth = (containerWidth - MASONRY_GAP * (cols - 1)) / cols;
    const colHeights = new Array<number>(cols).fill(0);
    const positions: MasonryPosition[] = [];

    for (let i = 0; i < currentPhotos.length; i++) {
      const photo = currentPhotos[i];
      const el = itemRefs.current[i];
      const img = el?.querySelector("img");
      let itemHeight = colWidth * 0.75; // sensible 4:3 placeholder before decode
      if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
        itemHeight = colWidth * (img.naturalHeight / img.naturalWidth);
      } else if (photo?.width && photo.height && photo.width > 0 && photo.height > 0) {
        itemHeight = colWidth * (photo.height / photo.width);
      } else if (el) {
        const measured = el.getBoundingClientRect().height;
        if (measured > 10) {
          itemHeight = measured;
        }
      }

      // Shortest column wins (left-to-right tie-break), identical to Masonry.js
      let targetCol = 0;
      for (let c = 1; c < cols; c++) {
        if ((colHeights[c] ?? 0) < (colHeights[targetCol] ?? 0)) {
          targetCol = c;
        }
      }

      const left = targetCol * (colWidth + MASONRY_GAP);
      const top = colHeights[targetCol] ?? 0;
      positions.push({ left, top, width: colWidth });
      colHeights[targetCol] = top + itemHeight + MASONRY_GAP;
    }

    const totalHeight = Math.max(0, ...colHeights) - MASONRY_GAP;
    setLayout({ positions, height: Math.max(totalHeight, 0) });
  }, []);

  const scheduleMasonry = useCallback(() => {
    if (layoutRaf.current !== null) {
      cancelAnimationFrame(layoutRaf.current);
    }
    layoutRaf.current = requestAnimationFrame(() => {
      layoutRaf.current = null;
      computeMasonry();
    });
  }, [computeMasonry]);

  useLayoutEffect(() => {
    void photos.length;
    scheduleMasonry();
    const container = gridRef.current;
    if (!container || typeof ResizeObserver === "undefined") {
      return () => {
        if (layoutRaf.current !== null) cancelAnimationFrame(layoutRaf.current);
      };
    }
    const ro = new ResizeObserver(() => scheduleMasonry());
    ro.observe(container);
    return () => {
      ro.disconnect();
      if (layoutRaf.current !== null) cancelAnimationFrame(layoutRaf.current);
    };
  }, [photos.length, scheduleMasonry]);

  const lightboxOpen = lightboxIndex !== null;

  useEffect(() => {
    if (!lightboxOpen) return;
    lastFocusedRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    lightboxCloseRef.current?.focus();
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        closeLightbox();
      } else if (e.key === "ArrowRight") {
        void goToNextPhoto();
      } else if (e.key === "ArrowLeft") {
        goToPrevPhoto();
      } else if (e.key === "d" || e.key === "D") {
        const current = photosRef.current[lightboxIndexRef.current ?? 0];
        if (current?.url) {
          const anchor = document.createElement("a");
          anchor.href = current.url;
          anchor.download = "";
          anchor.click();
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = prevOverflow;
      lastFocusedRef.current?.focus();
    };
  }, [closeLightbox, goToNextPhoto, goToPrevPhoto, lightboxOpen]);

  const activePhoto = lightboxIndex !== null ? photos[lightboxIndex] : null;
  const totalPhotoCount = Math.max(totalCount, photos.length);

  async function handleShare() {
    try {
      const shareUrl = buildLightboxUrl(lightboxIndex);
      if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
        try {
          await navigator.share({
            title,
            url: shareUrl,
          });
          return;
        } catch (shareError) {
          if (shareError instanceof DOMException && shareError.name === "AbortError") {
            return;
          }
        }
      }
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore share/clipboard failures in restricted contexts.
    }
  }

  function handleTouchStart(event: React.TouchEvent<HTMLDivElement>) {
    if (zoomedRef.current || event.touches.length !== 1) {
      touchStartRef.current = null;
      return;
    }
    const touch = event.touches[0];
    if (!touch) return;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
  }

  function handleTouchEnd(event: React.TouchEvent<HTMLDivElement>) {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || zoomedRef.current) return;
    const touch = event.changedTouches[0];
    if (!touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) >= SWIPE_THRESHOLD_PX && Math.abs(dx) > Math.abs(dy) * 1.2) {
      if (dx < 0) {
        void goToNextPhoto();
      } else {
        goToPrevPhoto();
      }
    }
  }

  const backLabel = locale === "en" ? "Back" : locale === "fi" ? "Takaisin" : "Tillbaka";
  const countLabel =
    locale === "en"
      ? `${totalCount} ${totalCount === 1 ? "photo" : "photos"}`
      : locale === "fi"
        ? `${totalCount} ${totalCount === 1 ? "kuva" : "kuvaa"}`
        : `${totalCount} ${totalCount === 1 ? "bild" : "bilder"}`;

  const closeLabel =
    locale === "en" ? "Close lightbox" : locale === "fi" ? "Sulje kuvaesitys" : "Stäng bildvisning";
  const shareLabel = canNativeShare
    ? locale === "en"
      ? "Share photo"
      : locale === "fi"
        ? "Jaa kuva"
        : "Dela bild"
    : locale === "en"
      ? "Copy link"
      : locale === "fi"
        ? "Kopioi linkki"
        : "Kopiera länk";
  const copiedLabel = locale === "en" ? "Copied" : locale === "fi" ? "Kopioitu" : "Kopierad";
  const downloadLabel =
    locale === "en" ? "Download photo" : locale === "fi" ? "Lataa kuva" : "Ladda ner bild";
  const previousLabel =
    locale === "en" ? "Previous photo" : locale === "fi" ? "Edellinen kuva" : "Föregående bild";
  const nextLabel =
    locale === "en" ? "Next photo" : locale === "fi" ? "Seuraava kuva" : "Nästa bild";
  const dialogLabel =
    locale === "en" ? "Photo lightbox" : locale === "fi" ? "Kuvakatselin" : "Bildvisning";
  const zoomLabel = zoomed
    ? locale === "en"
      ? "Zoom out"
      : locale === "fi"
        ? "Loitonna"
        : "Zooma ut"
    : locale === "en"
      ? "Zoom in"
      : locale === "fi"
        ? "Lähennä"
        : "Zooma in";
  const loadMoreLabel =
    locale === "en"
      ? "Load more photos"
      : locale === "fi"
        ? "Lataa lisää kuvia"
        : "Ladda fler bilder";

  return (
    <div className="mx-auto max-w-6xl py-2 sm:py-4">
      <div className="mb-5 text-center text-[var(--assoc-canvas-foreground)]">
        <h1 className="text-[2rem] font-normal leading-tight sm:text-[2.25rem]">{title}</h1>
        <p className="mt-1 text-sm opacity-75">
          {album.year} &middot; {countLabel}
        </p>
        <div className="mt-3">
          <Link
            to="/gallery"
            search={{ year: album.year }}
            className={`inline-flex items-center gap-1.5 rounded-[5px] border px-3 py-1 text-sm transition-colors ${
              isDarkSurface
                ? "border-[var(--assoc-primary-lighter)] text-[#eaeaea] hover:bg-[var(--assoc-primary-light)] hover:text-white"
                : "border-current/30 text-[var(--assoc-canvas-foreground)] hover:bg-black/10"
            }`}
          >
            <i className="fas fa-chevron-left text-xs" aria-hidden="true" />
            <span>{backLabel}</span>
          </Link>
        </div>
      </div>

      {photos.length === 0 ? (
        <p className="py-12 text-center text-base text-[var(--assoc-canvas-foreground)]/80">
          {locale === "en"
            ? "No photos in this album yet."
            : locale === "fi"
              ? "Tässä albumissa ei ole vielä kuvia."
              : "Inga bilder i detta album ännu."}
        </p>
      ) : (
        <div
          ref={gridRef}
          className={layout ? "relative w-full" : "columns-2 gap-[6px] sm:columns-3 lg:columns-4"}
          style={layout ? { height: `${layout.height}px` } : undefined}
        >
          {photos.map((photo, idx) => {
            const pos = layout?.positions[idx];
            const caption = pickLocalizedText(
              { sv: photo.captionSv ?? "", en: photo.captionEn, fi: photo.captionFi },
              locale,
            );
            return (
              <button
                key={photo.id}
                ref={(el) => {
                  itemRefs.current[idx] = el;
                }}
                type="button"
                onClick={() => selectLightboxIndex(idx, "push")}
                style={
                  pos
                    ? {
                        position: "absolute",
                        left: 0,
                        top: 0,
                        width: `${pos.width}px`,
                        transform: `translate3d(${pos.left}px, ${pos.top}px, 0)`,
                      }
                    : undefined
                }
                className={`group block cursor-pointer overflow-hidden rounded-[5px] bg-[var(--assoc-primary-light)] p-0 text-left focus-visible:outline-3 focus-visible:outline-[var(--assoc-link)] focus-visible:outline-offset-2 ${
                  pos ? "" : "mb-[6px] w-full break-inside-avoid"
                }`}
              >
                <img
                  src={photo.thumbnailUrl}
                  alt={caption || `${title} #${idx + 1}`}
                  width={photo.width ?? undefined}
                  height={photo.height ?? undefined}
                  loading={idx < 8 ? "eager" : "lazy"}
                  decoding="async"
                  onLoad={scheduleMasonry}
                  className="block h-auto w-full rounded-[5px] transition-transform duration-300 group-hover:scale-[1.01]"
                />
              </button>
            );
          })}
        </div>
      )}

      {hasNext ? (
        <div ref={sentinelRef} className="mt-5 flex flex-col items-center gap-2">
          {loadMoreError ? (
            <p role="alert" className="text-sm font-medium text-[var(--destructive)]">
              {loadMoreError}
            </p>
          ) : null}
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => void loadMore()}
            className={`rounded-[5px] border px-4 py-2 text-sm font-semibold transition-colors ${
              isDarkSurface
                ? "border-[var(--assoc-primary-lighter)] text-[#eaeaea] hover:bg-[var(--assoc-primary-light)]"
                : "border-current/30 text-[var(--assoc-canvas-foreground)] hover:bg-black/10"
            }`}
          >
            {loadingMore ? "..." : loadMoreLabel}
          </button>
        </div>
      ) : null}

      {/* Full-screen lightbox overlay (`z-[9100]` matching legacy gallery viewer) */}
      {activePhoto && lightboxIndex !== null ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={dialogLabel}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          className="fixed inset-0 z-[9100] flex flex-col items-center justify-center bg-black/92 p-4 text-white backdrop-blur-xs"
        >
          <button
            type="button"
            aria-label={closeLabel}
            tabIndex={-1}
            onClick={() => closeLightbox()}
            className="fixed inset-0 z-0 cursor-default bg-transparent"
          />
          {/* Close button top-right */}
          <button
            ref={lightboxCloseRef}
            type="button"
            onClick={() => closeLightbox()}
            aria-label={closeLabel}
            className="fixed right-4 top-4 z-[9200] inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-full bg-black/50 text-white transition-colors hover:bg-black/80"
          >
            <X className="h-5 w-5" />
          </button>

          {/* Bottom-right controls matching legacy (#lightbox-counter, #lightbox-share-btn, #lightbox-dl-btn) */}
          <div className="fixed bottom-5 right-5 z-[9200] flex items-center gap-2.5">
            <span className="inline-flex h-10 min-w-16 items-center justify-center rounded-full bg-black/50 px-3 text-sm font-semibold tabular-nums">
              {lightboxIndex + 1} / {totalPhotoCount}
            </span>
            <button
              type="button"
              onClick={() => void handleShare()}
              aria-label={shareLabel}
              title={copied ? copiedLabel : shareLabel}
              className={`inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-full transition-colors ${
                copied ? "bg-emerald-600/90" : "bg-black/50 hover:bg-black/80"
              }`}
            >
              {copied ? (
                <Check className="h-4 w-4" />
              ) : canNativeShare ? (
                <Share2 className="h-4 w-4" />
              ) : (
                <Link2 className="h-4 w-4" />
              )}
            </button>
            <a
              href={activePhoto.url}
              download
              aria-label={downloadLabel}
              className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-black/50 text-white transition-colors hover:bg-black/80"
            >
              <Download className="h-4 w-4" />
            </a>
          </div>

          {/* Prev / Next arrows */}
          {totalPhotoCount > 1 ? (
            <>
              <button
                type="button"
                onClick={goToPrevPhoto}
                aria-label={previousLabel}
                className="fixed left-4 top-1/2 z-[9200] -translate-y-1/2 cursor-pointer rounded-full bg-black/50 p-3 text-white transition-colors hover:bg-black/80"
              >
                <ChevronLeft className="h-6 w-6" />
              </button>
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => void goToNextPhoto()}
                aria-label={nextLabel}
                className="fixed right-4 top-1/2 z-[9200] -translate-y-1/2 cursor-pointer rounded-full bg-black/50 p-3 text-white transition-colors hover:bg-black/80 disabled:opacity-50"
              >
                <ChevronRight className="h-6 w-6" />
              </button>
            </>
          ) : null}

          <div
            className={
              zoomed
                ? "fixed inset-0 z-10 flex overflow-auto p-4 sm:p-8"
                : "relative z-10 flex flex-col items-center justify-center"
            }
          >
            <button
              type="button"
              onClick={() => setZoomed((current) => !current)}
              aria-pressed={zoomed}
              aria-label={zoomLabel}
              className={`border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-white ${
                zoomed ? "m-auto cursor-zoom-out" : "cursor-zoom-in"
              }`}
            >
              <img
                src={activePhoto.url}
                alt={
                  pickLocalizedText(
                    {
                      sv: activePhoto.captionSv ?? "",
                      en: activePhoto.captionEn,
                      fi: activePhoto.captionFi,
                    },
                    locale,
                  ) || `${title} #${lightboxIndex + 1}`
                }
                className={
                  zoomed
                    ? "block h-auto max-h-none max-w-none min-w-[140vw] object-contain shadow-2xl sm:min-w-[125vw]"
                    : "block max-h-[84vh] max-w-[92vw] object-contain shadow-2xl"
                }
              />
            </button>
            {!zoomed &&
            (activePhoto.captionSv || activePhoto.captionEn || activePhoto.captionFi) ? (
              <p className="relative z-10 mt-3 max-w-xl text-center text-sm text-zinc-200">
                {pickLocalizedText(
                  {
                    sv: activePhoto.captionSv ?? "",
                    en: activePhoto.captionEn,
                    fi: activePhoto.captionFi,
                  },
                  locale,
                )}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
