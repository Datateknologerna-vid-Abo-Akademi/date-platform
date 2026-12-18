import type {
  HomepagePartnerCta,
  HomepageSectionPlacement,
  PartnersDisplayStyle,
  SupportedLocale,
} from "@associations/schema";
import { Link } from "@tanstack/react-router";
import type * as React from "react";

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

function partnersHeading(locale: SupportedLocale): string {
  if (locale === "fi") return "Yhteistyökumppanit";
  if (locale === "en") return "Partners";
  return "Samarbetspartners";
}

function resolvePartnerCtaLabel(cta: HomepagePartnerCta, locale: SupportedLocale): string {
  if (locale === "fi" && cta.labelFi) return cta.labelFi;
  if (locale === "en" && cta.labelEn) return cta.labelEn;
  return cta.labelSv;
}

function renderPartnerLogoTile(
  ad: PartnerBannerItem,
  options: {
    compact: boolean;
    duplicate?: boolean;
    keySuffix?: string;
    appearance: "standard" | "date";
  },
) {
  const safeHref = toSafeLinkHref(ad.targetUrl);
  const safeImageUrl = toSafeLinkHref(ad.imageUrl);
  const duplicateClass = options.duplicate ? "home-partner-carousel__duplicate" : "";
  const imgClass =
    options.appearance === "date"
      ? "max-h-[4.2rem] w-auto max-w-[175px] object-contain"
      : options.compact
        ? "max-h-12 w-auto max-w-[180px] object-contain"
        : "max-h-12 w-auto max-w-[160px] object-contain";

  const inner = safeImageUrl ? (
    <img
      src={safeImageUrl}
      alt={options.duplicate ? "" : ad.name}
      loading="lazy"
      className={imgClass}
    />
  ) : (
    <span className="text-sm font-semibold text-zinc-800">{ad.name}</span>
  );

  const tileClass =
    options.appearance === "date"
      ? `inline-flex items-center justify-center p-1 transition-transform hover:scale-[1.03] ${duplicateClass}`
      : options.compact
        ? `flex h-16 w-full items-center justify-center rounded-md bg-white px-4 py-2 shadow-xs transition-transform hover:scale-[1.02] ${duplicateClass}`
        : `flex h-16 shrink-0 items-center justify-center rounded-md bg-white px-4 py-2 shadow-xs transition-transform hover:scale-[1.03] ${duplicateClass}`;

  const key = options.keySuffix ? `${ad.id}-${options.keySuffix}` : ad.id;

  if (!safeHref) {
    return (
      <div key={key} className={tileClass} aria-hidden={options.duplicate || undefined}>
        {inner}
      </div>
    );
  }
  return (
    <a
      key={key}
      href={safeHref}
      target="_blank"
      rel="noopener noreferrer"
      className={tileClass}
      aria-label={ad.name}
      tabIndex={options.duplicate ? -1 : undefined}
    >
      {inner}
    </a>
  );
}

function PartnerCtaLink({
  cta,
  locale,
  appearance,
}: {
  cta: HomepagePartnerCta;
  locale: SupportedLocale;
  appearance: "standard" | "date";
}) {
  const safeHref = toSafeLinkHref(cta.href);
  if (!safeHref) return null;
  const label = resolvePartnerCtaLabel(cta, locale);
  const className =
    appearance === "date"
      ? "date-home__text-link"
      : "inline-flex items-center text-sm font-semibold text-[var(--assoc-link)] transition-colors hover:text-[var(--assoc-link-hover)] hover:underline";

  return (
    <p className="mt-4 text-center">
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
 * Supports `placement: "sidebar" | "bottom"`, `style: "grid" | "carousel"`, and an optional CTA link.
 */
export function PartnersSection({
  ads,
  locale,
  placement = "bottom",
  style = "grid",
  cta,
  appearance = "standard",
}: {
  ads: PartnerBannerItem[];
  locale: SupportedLocale;
  placement?: Exclude<HomepageSectionPlacement, "none">;
  style?: PartnersDisplayStyle;
  cta?: HomepagePartnerCta;
  appearance?: "standard" | "date";
}) {
  if (ads.length === 0 && !cta) return null;

  const isSidebar = placement === "sidebar";
  const shouldAnimateCarousel = style === "carousel" && ads.length > 1;
  const heading = partnersHeading(locale);
  const durationSeconds = Math.max(14, ads.length * 4);

  const sectionClass =
    appearance === "date"
      ? "date-home__partners"
      : isSidebar
        ? "space-y-3"
        : "mt-8 border-t border-zinc-200 pt-6";

  const headingEl =
    appearance === "date" ? (
      <h2 className="date-home__section-title">{heading}</h2>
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
            {ads.map((ad) =>
              renderPartnerLogoTile(ad, { compact: true, appearance, keySuffix: "a" }),
            )}
            <div className="contents home-partner-carousel__duplicate" aria-hidden="true">
              {ads.map((ad) =>
                renderPartnerLogoTile(ad, {
                  compact: true,
                  appearance,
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
            {ads.map((ad) =>
              renderPartnerLogoTile(ad, { compact: false, appearance, keySuffix: "a" }),
            )}
            <div className="contents home-partner-carousel__duplicate" aria-hidden="true">
              {ads.map((ad) =>
                renderPartnerLogoTile(ad, {
                  compact: false,
                  appearance,
                  duplicate: true,
                  keySuffix: "b",
                }),
              )}
            </div>
          </div>
        </div>
      );
    } else if (isSidebar) {
      body = (
        <div
          className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-2"
          data-partner-layout="sidebar-grid"
        >
          {ads.map((ad) => renderPartnerLogoTile(ad, { compact: true, appearance }))}
        </div>
      );
    } else if (appearance === "date") {
      body = (
        <div className="date-home__logos" data-partner-layout="bottom-grid">
          {ads.map((ad) => renderPartnerLogoTile(ad, { compact: false, appearance }))}
        </div>
      );
    } else {
      body = (
        <div
          className="flex flex-wrap items-center justify-center gap-6"
          data-partner-layout="bottom-grid"
        >
          {ads.map((ad) => renderPartnerLogoTile(ad, { compact: false, appearance }))}
        </div>
      );
    }
  }

  return (
    <section className={sectionClass} aria-label={heading}>
      {headingEl}
      {body}
      {cta ? <PartnerCtaLink cta={cta} locale={locale} appearance={appearance} /> : null}
    </section>
  );
}

/** Backwards-compatible alias for full-width bottom partner strip. */
export function PartnerCarousel({
  ads,
  locale,
}: {
  ads: PartnerBannerItem[];
  locale: SupportedLocale;
}) {
  return <PartnersSection ads={ads} locale={locale} placement="bottom" style="grid" />;
}
