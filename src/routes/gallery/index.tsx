import { createFileRoute, getRouteApi, Link, notFound, useNavigate } from "@tanstack/react-router";
import { Images } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { parseSafeGalleryRedirectUrl } from "@/features/gallery/policy";
import { listGalleryAlbumsFn } from "@/features/gallery/server-fns";
import type { PublicGalleryAlbumItem } from "@/features/gallery/service";
import { m } from "@/paraglide/messages";
import { getActiveLocale, pickLocalizedText } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

const rootRouteApi = getRouteApi("__root__");

export const Route = createFileRoute("/gallery/")({
  validateSearch: (search: Record<string, unknown>): { year?: number } => {
    if (
      typeof search.year === "number" &&
      Number.isInteger(search.year) &&
      search.year >= 1900 &&
      search.year <= 3000
    ) {
      return { year: search.year };
    }
    if (typeof search.year === "string" && /^\d{4}$/.test(search.year)) {
      const parsedYear = Number.parseInt(search.year, 10);
      if (parsedYear >= 1900 && parsedYear <= 3000) {
        return { year: parsedYear };
      }
    }
    return {};
  },
  loaderDeps: ({ search }) => ({ year: search.year }),
  loader: async ({ deps }) => {
    return listGalleryAlbumsFn({
      data: { year: deps.year, page: 1 },
    }).catch(() => ({
      albums: [],
      years: [],
      totalCount: 0,
      page: 1,
      pageSize: 24,
      totalPages: 1,
      hasPrev: false,
      hasNext: false,
      selectedYear: deps.year ?? null,
      canUpload: false,
    }));
  },
  head: ({ matches }) =>
    buildLocalizedRouteHead({ sv: "Bildgalleri", en: "Gallery", fi: "Kuvagalleria" }, matches),
  component: GalleryIndexPage,
});

function formatAlbumDate(value: Date | string | null, year: number, locale: string): string {
  if (!value) return String(year);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(year);
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Europe/Helsinki",
  }).format(date);
}

function formatPhotoCount(count: number, locale: ReturnType<typeof getActiveLocale>): string {
  if (locale === "en") {
    return count === 1 ? "1 Photo" : `${count} Photos`;
  }
  if (locale === "fi") {
    return count === 1 ? "1 kuva" : `${count} kuvaa`;
  }
  return count === 1 ? "1 Bild" : `${count} Bilder`;
}

function GalleryIndexPage() {
  const { association, currentUser } = rootRouteApi.useLoaderData();
  const { albums, years, page, hasNext, selectedYear, totalCount, canUpload } =
    Route.useLoaderData();
  const navigate = useNavigate();
  const locale = getActiveLocale();
  const isDarkSurface = Boolean(association.palette.isDarkSurface);

  if (!association.features.gallery) {
    throw notFound();
  }

  const allYearsLabel =
    locale === "en" ? "All years" : locale === "fi" ? "Kaikki vuodet" : "Alla år";

  const gridResetKey = `${selectedYear ?? "all"}:${totalCount}:${albums[0]?.id ?? "empty"}`;

  return (
    <div className="mx-auto max-w-6xl py-2 sm:py-4">
      <div className="mb-6 text-center">
        <h1 className="text-[2rem] font-normal leading-tight text-[var(--assoc-canvas-foreground)] sm:text-[2.25rem]">
          {m.gallery_title()}
        </h1>
        {canUpload ? (
          <div className="mt-3">
            <Link
              to="/gallery/upload"
              className="inline-flex items-center gap-1.5 rounded-[5px] border border-current/30 px-3 py-1 text-sm font-semibold text-[var(--assoc-canvas-foreground)] hover:border-[var(--assoc-link)] hover:text-[var(--assoc-link)]"
            >
              {locale === "en"
                ? "Create new album"
                : locale === "fi"
                  ? "Luo uusi albumi"
                  : "Skapa nytt album"}
            </Link>
          </div>
        ) : null}

        {years.length > 1 || (selectedYear !== null && years.length > 0) ? (
          <nav
            aria-label={
              locale === "en"
                ? "Filter by year"
                : locale === "fi"
                  ? "Suodata vuoden mukaan"
                  : "Filtrera efter år"
            }
            className="mt-4 flex flex-wrap items-center justify-center gap-1.5"
          >
            <button
              type="button"
              onClick={() => void navigate({ to: "/gallery", search: {} })}
              className={`cursor-pointer rounded-[5px] border px-3 py-1 text-sm transition-colors ${
                selectedYear === null
                  ? "border-[var(--assoc-link)] bg-[var(--assoc-button-bg)] font-semibold text-[var(--assoc-button-fg)]"
                  : "border-current/25 bg-transparent text-[var(--assoc-canvas-foreground)] hover:border-[var(--assoc-link)]"
              }`}
            >
              {allYearsLabel}
            </button>
            {years.map((yr) => (
              <button
                key={yr}
                type="button"
                onClick={() => void navigate({ to: "/gallery", search: { year: yr } })}
                className={`cursor-pointer rounded-[5px] border px-3 py-1 text-sm tabular-nums transition-colors ${
                  selectedYear === yr
                    ? "border-[var(--assoc-link)] bg-[var(--assoc-button-bg)] font-semibold text-[var(--assoc-button-fg)]"
                    : "border-current/25 bg-transparent text-[var(--assoc-canvas-foreground)] hover:border-[var(--assoc-link)]"
                }`}
              >
                {yr}
              </button>
            ))}
          </nav>
        ) : null}
      </div>

      {albums.length === 0 ? (
        <div className="space-y-2 py-10 text-center text-base text-[var(--assoc-canvas-foreground)]/80">
          <p>{m.gallery_empty()}</p>
          {!currentUser ? (
            <p className="text-sm">
              <Link
                to="/login"
                search={{ redirect: "/gallery" }}
                className="font-semibold text-[var(--assoc-link)] hover:underline"
              >
                {locale === "en"
                  ? "Log in to view members-only albums"
                  : locale === "fi"
                    ? "Kirjaudu sisään nähdäksesi jäsenalbumit"
                    : "Logga in för att se medlemsalbum"}
              </Link>
            </p>
          ) : null}
        </div>
      ) : (
        <GalleryAlbumsGrid
          key={gridResetKey}
          initialAlbums={albums}
          initialPage={page}
          initialHasNext={hasNext}
          selectedYear={selectedYear}
          locale={locale}
          isDarkSurface={isDarkSurface}
          titleShine={Boolean(association.features.titleShine)}
        />
      )}
    </div>
  );
}

function GalleryAlbumsGrid({
  initialAlbums,
  initialPage,
  initialHasNext,
  selectedYear,
  locale,
  isDarkSurface,
  titleShine,
}: {
  initialAlbums: PublicGalleryAlbumItem[];
  initialPage: number;
  initialHasNext: boolean;
  selectedYear: number | null;
  locale: ReturnType<typeof getActiveLocale>;
  isDarkSurface: boolean;
  titleShine: boolean;
}) {
  const [albums, setAlbums] = useState(initialAlbums);
  const [page, setPage] = useState(initialPage);
  const [hasNext, setHasNext] = useState(initialHasNext);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);

  const albumsRef = useRef(albums);
  albumsRef.current = albums;
  const pageRef = useRef(page);
  pageRef.current = page;
  const hasNextRef = useRef(hasNext);
  hasNextRef.current = hasNext;
  const loadMorePromiseRef = useRef<Promise<void> | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadMore = useCallback(async () => {
    if (!hasNextRef.current) return;
    if (loadMorePromiseRef.current) {
      await loadMorePromiseRef.current;
      return;
    }
    const targetPage = pageRef.current + 1;
    const promise = (async () => {
      setLoadingMore(true);
      setLoadMoreError(null);
      try {
        const next = await listGalleryAlbumsFn({
          data: {
            ...(selectedYear !== null ? { year: selectedYear } : {}),
            page: targetPage,
          },
        });
        if (!mountedRef.current) return;
        const existingIds = new Set(albumsRef.current.map((item) => item.id));
        const uniqueNext = next.albums.filter((item) => !existingIds.has(item.id));
        if (uniqueNext.length > 0) {
          const merged = [...albumsRef.current, ...uniqueNext];
          albumsRef.current = merged;
          setAlbums(merged);
        }
        pageRef.current = next.page;
        hasNextRef.current = next.hasNext;
        setPage(next.page);
        setHasNext(next.hasNext);
      } catch {
        if (!mountedRef.current) return;
        setLoadMoreError(
          locale === "en"
            ? "Could not load more albums."
            : locale === "fi"
              ? "Lisää albumeita ei voitu ladata."
              : "Kunde inte ladda fler album.",
        );
      } finally {
        if (mountedRef.current) {
          setLoadingMore(false);
        }
        loadMorePromiseRef.current = null;
      }
    })();
    loadMorePromiseRef.current = promise;
    await promise;
  }, [locale, selectedYear]);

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
      { rootMargin: "300px" },
    );
    observer.observe(sentinel);
    return () => {
      observer.disconnect();
    };
  }, [hasNext, loadMore, loadMoreError, loadingMore]);

  const cardSurfaceClass = isDarkSurface
    ? "bg-[var(--assoc-primary-light)] text-[#eaeaea]"
    : "bg-white text-zinc-900 shadow-xs";

  const loadMoreLabel =
    locale === "en" ? "Load more" : locale === "fi" ? "Lataa lisää" : "Ladda fler";
  const loadingLabel =
    locale === "en" ? "Loading..." : locale === "fi" ? "Ladataan..." : "Laddar...";

  return (
    <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
        {albums.map((album) => {
          const title = pickLocalizedText(
            { sv: album.titleSv, en: album.titleEn, fi: album.titleFi },
            locale,
          );
          const dateLabel = formatAlbumDate(album.publishedAt, album.year, locale);
          const cardClass = `group flex h-full flex-col overflow-hidden rounded-[5px] transition-transform duration-300 hover:scale-[1.01] ${cardSurfaceClass}`;
          const cardContent = (
            <>
              <div className="relative aspect-[4/3] w-full overflow-hidden bg-[var(--assoc-primary-lighter)]">
                {album.coverUrl ? (
                  <img
                    src={album.coverUrl}
                    alt={title}
                    loading="lazy"
                    decoding="async"
                    className="block h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-white/35">
                    <Images className="h-10 w-10" aria-hidden="true" />
                  </div>
                )}
              </div>

              <div className="flex flex-1 flex-col justify-between p-2.5">
                <h2
                  title={title}
                  className={`truncate text-[1.15rem] font-normal leading-snug ${
                    titleShine
                      ? "title-shine"
                      : isDarkSurface
                        ? "text-[#eaeaea] group-hover:text-[var(--assoc-link)]"
                        : "text-zinc-900 group-hover:text-[var(--assoc-link)]"
                  }`}
                >
                  {title}
                </h2>
                <div
                  className={`mt-1 space-y-0.5 text-xs ${
                    isDarkSurface ? "text-white/70" : "text-zinc-600"
                  }`}
                >
                  <p className="flex items-center gap-1.5">
                    <i className="far fa-calendar-alt shrink-0" aria-hidden="true" />
                    <span>{dateLabel}</span>
                  </p>
                  <p className="flex items-center gap-1.5">
                    <i className="far fa-images shrink-0" aria-hidden="true" />
                    <span>{formatPhotoCount(album.photoCount, locale)}</span>
                  </p>
                </div>
              </div>
            </>
          );
          const safeRedirectUrl = parseSafeGalleryRedirectUrl(album.redirectUrl);
          return safeRedirectUrl ? (
            <a
              key={album.id}
              href={safeRedirectUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={cardClass}
            >
              {cardContent}
            </a>
          ) : (
            <Link
              key={album.id}
              to="/gallery/$slug"
              params={{ slug: album.slug }}
              className={cardClass}
            >
              {cardContent}
            </Link>
          );
        })}
      </div>

      {hasNext ? (
        <div ref={sentinelRef} className="mt-6 flex flex-col items-center gap-2">
          {loadMoreError ? (
            <p role="alert" className="text-sm font-medium text-[var(--destructive)]">
              {loadMoreError}
            </p>
          ) : null}
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => void loadMore()}
            className={`cursor-pointer rounded-[5px] border px-4 py-2 text-sm font-semibold transition-colors disabled:cursor-default disabled:opacity-60 ${
              isDarkSurface
                ? "border-[var(--assoc-primary-lighter)] text-[#eaeaea] hover:bg-[var(--assoc-primary-light)]"
                : "border-current/30 text-[var(--assoc-canvas-foreground)] hover:bg-black/10"
            }`}
          >
            {loadingMore ? loadingLabel : loadMoreLabel}
          </button>
        </div>
      ) : null}
    </>
  );
}
