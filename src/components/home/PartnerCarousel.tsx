import type {
  HomepagePartnerCta,
  HomepageSectionPlacement,
  PartnersDisplayStyle,
  SupportedLocale,
} from "@associations/schema";
import { Link } from "@tanstack/react-router";
import type * as React from "react";
import { m } from "@/paraglide/messages";
import { pickLocalizedText } from "@/platform/i18n";

export interface PartnerBannerItem {
  id: string;
  name: string;
  targetUrl: string;
  imageUrl: string;
}

/**
 * Validates that a rendered link target uses http(s) or a safe root-relative path
 * (rejecting protocol-relative `//`, `/\`, backslashes, and control characters).
 */
export function toSafeLinkHref(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return null;
  }
  if (trimmed.startsWith("/")) {
    if (trimmed.startsWith("//") || trimmed.startsWith("/\\") || trimmed.includes("\\")) {
      return null;
    }
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

export function isInternalPath(href: string): boolean {
  return href.startsWith("/") && !href.startsWith("//");
}

function renderPartnerLogoTile(
  ad: PartnerBannerItem,
  options: {
    compact: boolean;
    editorial?: boolean;
    duplicate?: boolean;
    keySuffix?: string;
  },
) {
  const safeHref = toSafeLinkHref(ad.targetUrl);
  const safeImageUrl = toSafeLinkHref(ad.imageUrl);
  const duplicateClass = options.duplicate ? "home-partner-carousel__duplicate" : "";
  const imgClass = options.editorial
    ? undefined
    : options.compact
      ? "max-h-12 w-auto max-w-[180px] object-contain"
      : "max-h-12 w-auto max-w-[160px] object-contain";

  const inner = safeImageUrl ? (
    <img
      src={safeImageUrl}
      alt={options.duplicate ? "" : ad.name}
      loading="lazy"
      decoding="async"
      className={imgClass}
    />
  ) : options.editorial ? (
    ad.name
  ) : (
    <span className="text-sm font-semibold text-zinc-800">{ad.name}</span>
  );

  const tileClass = options.editorial
    ? `assoc-home__logo ${duplicateClass}`.trim()
    : options.compact
      ? `flex h-16 w-full items-center justify-center rounded-md bg-white px-4 py-2 shadow-xs transition-transform hover:scale-[1.02] ${duplicateClass}`
      : `flex h-16 shrink-0 items-center justify-center rounded-md bg-white px-4 py-2 shadow-xs transition-transform hover:scale-[1.03] ${duplicateClass}`;

  const key = options.keySuffix ? `${ad.id}-${options.keySuffix}` : ad.id;

  if (!safeHref) {
    return (
      <span key={key} className={tileClass} aria-hidden={options.duplicate || undefined}>
        {inner}
      </span>
    );
  }
  return (
    <a
      key={key}
      href={safeHref}
      target="_blank"
      rel="noopener noreferrer"
      className={tileClass}
      aria-label={options.duplicate ? undefined : ad.name}
      tabIndex={options.duplicate ? -1 : undefined}
    >
      {inner}
    </a>
  );
}

function PartnerCtaLink({
  cta,
  locale,
  editorial,
}: {
  cta: HomepagePartnerCta;
  locale: SupportedLocale;
  editorial: boolean;
}) {
  const safeHref = toSafeLinkHref(cta.href);
  if (!safeHref) return null;
  const label = pickLocalizedText(
    {
      sv: cta.labelSv,
      en: cta.labelEn ?? cta.labelSv,
      fi: cta.labelFi ?? cta.labelSv,
    },
    locale,
  );
  const className = editorial
    ? "assoc-home__text-link"
    : "inline-flex items-center text-sm font-semibold text-[var(--assoc-link)] transition-colors hover:text-[var(--assoc-link-hover)] hover:underline";

  return (
    <p className={editorial ? "assoc-home__partners-cta" : "mt-4 text-center"}>
      {isInternalPath(safeHref) ? (
        <Link to={safeHref as string} className={className}>
          {label}
        </Link>
      ) : (
        <a href={safeHref} target="_blank" rel="noopener noreferrer" className={className}>
          {label}
        </a>
      )}
    </p>
  );
}

/**
 * Modular homepage partners/ads section.
 * Supports `placement: "sidebar" | "bottom"`, `style: "grid" | "carousel"`,
 * `appearance: "standard" | "editorial"`, and an optional CTA link.
 */
export function PartnersSection({
  ads,
  locale,
  placement = "bottom",
  style = "grid",
  appearance = "standard",
  cta,
}: {
  ads: PartnerBannerItem[];
  locale: SupportedLocale;
  placement?: Exclude<HomepageSectionPlacement, "none">;
  style?: PartnersDisplayStyle;
  appearance?: "standard" | "editorial";
  cta?: HomepagePartnerCta;
}) {
  if (ads.length === 0 && !cta) return null;

  const isSidebar = placement === "sidebar";
  const isEditorial = appearance === "editorial";
  const shouldAnimateCarousel = style === "carousel" && ads.length > 1;
  const heading = m.home_partners({}, { locale });
  const durationSeconds = Math.max(14, ads.length * 4);

  const sectionClass = isEditorial
    ? isSidebar
      ? "assoc-home__partners assoc-home__partners--sidebar"
      : "assoc-home__partners assoc-home__partners--full"
    : isSidebar
      ? "space-y-3"
      : "mt-8 border-t border-zinc-200 pt-6";

  const headingEl = isEditorial ? (
    <h2
      className={
        isSidebar && style === "carousel"
          ? "assoc-home__section-title assoc-home__section-title--plain"
          : "assoc-home__section-title"
      }
    >
      {heading}
    </h2>
  ) : isSidebar ? (
    <h2 className="border-b-2 border-zinc-300 pb-1.5 text-lg font-semibold text-zinc-900">
      {heading}
    </h2>
  ) : (
    <h2 className="mb-4 text-center text-sm font-semibold uppercase tracking-widest text-zinc-500">
      {heading}
    </h2>
  );

  let body: React.ReactNode = null;
  if (ads.length > 0) {
    if (shouldAnimateCarousel && isSidebar) {
      body = (
        <div
          className="home-partner-carousel-y"
          style={
            {
              "--home-partner-duration": `${durationSeconds}s`,
            } as React.CSSProperties
          }
          data-partner-layout="sidebar-carousel"
        >
          <div className="home-partner-carousel-y__track">
            {ads.map((ad) => renderPartnerLogoTile(ad, { compact: true, keySuffix: "a" }))}
            <div className="contents home-partner-carousel__duplicate" aria-hidden="true">
              {ads.map((ad) =>
                renderPartnerLogoTile(ad, {
                  compact: true,
                  duplicate: true,
                  keySuffix: "b",
                }),
              )}
            </div>
          </div>
        </div>
      );
    } else if (shouldAnimateCarousel) {
      body = (
        <div
          className="home-partner-carousel-x"
          style={
            {
              "--home-partner-duration": `${durationSeconds}s`,
            } as React.CSSProperties
          }
          data-partner-layout="bottom-carousel"
        >
          <div className="home-partner-carousel-x__track">
            {ads.map((ad) => renderPartnerLogoTile(ad, { compact: false, keySuffix: "a" }))}
            <div className="contents home-partner-carousel__duplicate" aria-hidden="true">
              {ads.map((ad) =>
                renderPartnerLogoTile(ad, {
                  compact: false,
                  duplicate: true,
                  keySuffix: "b",
                }),
              )}
            </div>
          </div>
        </div>
      );
    } else if (isEditorial) {
      body = (
        <div
          className="assoc-home__logos"
          data-partner-layout={isSidebar ? "sidebar-grid" : "bottom-grid"}
        >
          {ads.map((ad) => renderPartnerLogoTile(ad, { compact: isSidebar, editorial: true }))}
        </div>
      );
    } else if (isSidebar) {
      body = (
        <div
          className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-2"
          data-partner-layout="sidebar-grid"
        >
          {ads.map((ad) => renderPartnerLogoTile(ad, { compact: true }))}
        </div>
      );
    } else {
      body = (
        <div
          className="flex flex-wrap items-center justify-center gap-6"
          data-partner-layout="bottom-grid"
        >
          {ads.map((ad) => renderPartnerLogoTile(ad, { compact: false }))}
        </div>
      );
    }
  }

  return (
    <section className={sectionClass} aria-label={heading}>
      {headingEl}
      {body}
      {cta ? <PartnerCtaLink cta={cta} locale={locale} editorial={isEditorial} /> : null}
    </section>
  );
}
