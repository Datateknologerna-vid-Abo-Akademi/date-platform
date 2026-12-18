import type {
  AssociationConfig,
  HomepageSectionPlacement,
  InstagramDisplayStyle,
  SupportedLocale,
} from "@associations/schema";
import type * as React from "react";
import { toSafeLinkHref } from "./PartnerCarousel";

export interface HomepageInstagramItem {
  id: string;
  embedUrl: string;
  imageUrl?: string;
  caption: string;
}

function instagramHeading(locale: SupportedLocale): string {
  if (locale === "fi") return "Uusimmat Instagram-julkaisut";
  if (locale === "en") return "Latest Instagram posts";
  return "Senaste Instagram-inlägg";
}

function renderInstagramCard(
  item: HomepageInstagramItem,
  shortName: string,
  options: {
    conveyor: boolean;
    duplicate?: boolean;
    keySuffix?: string;
  },
) {
  const safeHref = toSafeLinkHref(item.embedUrl);
  if (!safeHref) return null;
  const safeImg = toSafeLinkHref(item.imageUrl);
  const key = options.keySuffix ? `${item.id}-${options.keySuffix}` : item.id;
  const duplicateClass = options.duplicate ? "home-ig-conveyor__duplicate" : "";

  if (options.conveyor) {
    if (safeImg) {
      return (
        <a
          key={key}
          href={safeHref}
          target="_blank"
          rel="noopener noreferrer"
          className={`block shrink-0 overflow-hidden rounded-md bg-white shadow-xs transition-transform hover:scale-[1.02] ${duplicateClass}`}
          aria-label={item.caption || `@${shortName}`}
          tabIndex={options.duplicate ? -1 : undefined}
        >
          <img
            src={safeImg}
            alt={options.duplicate ? "" : item.caption || `@${shortName}`}
            loading="lazy"
            className="h-[150px] w-auto max-w-[260px] object-cover"
          />
        </a>
      );
    }
    return (
      <a
        key={key}
        href={safeHref}
        target="_blank"
        rel="noopener noreferrer"
        className={`flex h-[150px] w-[200px] shrink-0 flex-col justify-between rounded-md bg-white p-3.5 text-xs text-zinc-700 shadow-xs transition-transform hover:scale-[1.02] ${duplicateClass}`}
        tabIndex={options.duplicate ? -1 : undefined}
      >
        <p className="font-semibold text-zinc-900">@{shortName}</p>
        <p className="line-clamp-4 leading-relaxed">{item.caption || safeHref}</p>
      </a>
    );
  }

  return (
    <a
      key={key}
      href={safeHref}
      target="_blank"
      rel="noopener noreferrer"
      className="group overflow-hidden rounded-md bg-white text-xs text-zinc-700 shadow-xs transition-transform hover:scale-[1.01]"
    >
      {safeImg ? (
        <div className="aspect-square w-full overflow-hidden bg-zinc-100">
          <img
            src={safeImg}
            alt={item.caption || `@${shortName}`}
            loading="lazy"
            className="h-full w-full object-cover transition-transform group-hover:scale-[1.03]"
          />
        </div>
      ) : null}
      <div className="p-3">
        <p className="font-semibold text-zinc-900">@{shortName}</p>
        {item.caption ? <p className="mt-1 line-clamp-2">{item.caption}</p> : null}
      </div>
    </a>
  );
}

/**
 * Modular homepage Instagram section.
 * Supports `style: "conveyor"` (smooth horizontal photo scroll matching legacy `.ig-scroll`)
 * and `style: "grid"`, in either `"bottom"` or `"sidebar"` placement, with optional title.
 */
export function InstagramSection({
  association,
  items,
  locale,
  placement = "bottom",
  style = "conveyor",
  showTitle = true,
  appearance = "standard",
}: {
  association: AssociationConfig;
  items: HomepageInstagramItem[];
  locale: SupportedLocale;
  placement?: Exclude<HomepageSectionPlacement, "none">;
  style?: InstagramDisplayStyle;
  showTitle?: boolean;
  appearance?: "standard" | "editorial";
}) {
  const validItems = items.filter((item) => Boolean(toSafeLinkHref(item.embedUrl)));
  if (validItems.length === 0) return null;

  const isSidebar = placement === "sidebar";
  const heading = instagramHeading(locale);
  // Ensure the seamless conveyor track always has enough items to fill wide viewports cleanly.
  const minTrackItems = isSidebar ? 4 : 8;
  const repeatFactor =
    style === "conveyor" ? Math.max(1, Math.ceil(minTrackItems / validItems.length)) : 1;
  const baseTrack = Array.from({ length: repeatFactor }, (_, pass) =>
    validItems.map((item) => ({ item, pass })),
  ).flat();
  const durationSeconds = Math.max(18, baseTrack.length * 4.5);

  const sectionClass =
    appearance === "editorial"
      ? "assoc-home__instagram"
      : isSidebar
        ? "space-y-3"
        : "mt-8 border-t border-zinc-200 pt-6";

  const headingEl = !showTitle ? null : appearance === "editorial" ? (
    <h2 className="assoc-home__section-title">{heading}</h2>
  ) : isSidebar ? (
    <h2 className="border-b-2 border-zinc-300 pb-1.5 text-lg font-semibold text-zinc-900">
      {heading}
    </h2>
  ) : (
    <h2 className="mb-4 text-center text-sm font-semibold uppercase tracking-widest text-zinc-500">
      {heading}
    </h2>
  );

  return (
    <section className={sectionClass} aria-label={heading}>
      {headingEl}
      {style === "conveyor" ? (
        <div
          className="home-ig-conveyor"
          style={
            {
              "--home-ig-duration": `${durationSeconds}s`,
            } as React.CSSProperties
          }
          data-instagram-layout={`${placement}-conveyor`}
        >
          <div className="home-ig-conveyor__track">
            {baseTrack.map(({ item, pass }) =>
              pass === 0 ? (
                renderInstagramCard(item, association.shortName, {
                  conveyor: true,
                  duplicate: false,
                  keySuffix: `a-${pass}`,
                })
              ) : (
                <div key={`${item.id}-wrap-a-${pass}`} className="contents" aria-hidden="true">
                  {renderInstagramCard(item, association.shortName, {
                    conveyor: true,
                    duplicate: true,
                    keySuffix: `a-${pass}`,
                  })}
                </div>
              ),
            )}
            <div className="contents home-ig-conveyor__duplicate" aria-hidden="true">
              {baseTrack.map(({ item, pass }) =>
                renderInstagramCard(item, association.shortName, {
                  conveyor: true,
                  duplicate: true,
                  keySuffix: `b-${pass}`,
                }),
              )}
            </div>
          </div>
        </div>
      ) : (
        <div
          className={
            isSidebar ? "grid grid-cols-2 gap-3" : "grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
          }
          data-instagram-layout={`${placement}-grid`}
        >
          {validItems.map((item) =>
            renderInstagramCard(item, association.shortName, { conveyor: false }),
          )}
        </div>
      )}
    </section>
  );
}
