import { createFileRoute, getRouteApi, Link, notFound, useNavigate } from "@tanstack/react-router";
import { Images } from "lucide-react";
import { parseSafeGalleryRedirectUrl } from "@/features/gallery/policy";
import { listGalleryAlbumsFn } from "@/features/gallery/server-fns";
import { m } from "@/paraglide/messages";
import { getActiveLocale, pickLocalizedText } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

const rootRouteApi = getRouteApi("__root__");

export const Route = createFileRoute("/gallery/")({
  validateSearch: (search: Record<string, unknown>): { year?: number } => {
    if (typeof search.year === "number" && Number.isInteger(search.year)) {
      return { year: search.year };
    }
    if (typeof search.year === "string" && /^\d{4}$/.test(search.year)) {
      return { year: Number.parseInt(search.year, 10) };
    }
    return {};
  },
  loader: async () => {
    return listGalleryAlbumsFn().catch(() => ({ albums: [], canUpload: false }));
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
  const { albums, canUpload } = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate();
  const locale = getActiveLocale();
  const isDarkSurface = Boolean(association.palette.isDarkSurface);

  if (!association.features.gallery) {
    throw notFound();
  }

  const years = Array.from(new Set(albums.map((album) => album.year))).sort((a, b) => b - a);
  const selectedYear = search.year && years.includes(search.year) ? search.year : null;
  const filteredAlbums = selectedYear
    ? albums.filter((album) => album.year === selectedYear)
    : albums;

  const allYearsLabel =
    locale === "en" ? "All years" : locale === "fi" ? "Kaikki vuodet" : "Alla år";

  const cardSurfaceClass = isDarkSurface
    ? "bg-[var(--assoc-primary-light)] text-[#eaeaea]"
    : "bg-white text-zinc-900 shadow-xs";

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

        {years.length > 1 ? (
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

      {filteredAlbums.length === 0 ? (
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
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
          {filteredAlbums.map((album) => {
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
                      association.features.titleShine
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
      )}
    </div>
  );
}
