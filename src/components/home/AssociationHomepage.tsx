import {
  type AssociationConfig,
  type HomepageBottomSectionKey,
  type HomepagePartnerCta,
  type HomepageSidebarSectionKey,
  type PartnersDisplayStyle,
  resolveHomepageVisibility,
  type SupportedLocale,
} from "@associations/schema";
import { Link } from "@tanstack/react-router";
import type * as React from "react";
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";
import { RichHtmlContent } from "@/components/content/RichHtmlContent";
import { AssociationHero } from "@/components/heroes/AssociationHero";
import type { getHomepageDataFn } from "@/features/events/server-fns";
import { pickLocalizedText } from "@/platform/i18n";
import { buildRichHtmlExcerpt } from "@/platform/security/rich-excerpt";
import { EventCalendar } from "./EventCalendar";
import { InstagramSection } from "./InstagramSection";
import { LunchWidget } from "./LunchWidget";
import { isInternalPath, PartnersSection, toSafeLinkHref } from "./PartnerCarousel";

export type HomepageData = Awaited<ReturnType<typeof getHomepageDataFn>>;

export interface HomepageQuickLink {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

export interface HomepageLayoutProps {
  association: AssociationConfig;
  locale: SupportedLocale;
  data: HomepageData;
  aboutParagraphs: readonly string[];
  quickLinks: readonly HomepageQuickLink[];
}

const HOME_COPY: Record<
  SupportedLocale,
  {
    aboutUs: string;
    news: string;
    noNews: string;
    readMore: string;
    moreNews: string;
    events: string;
    noEvents: string;
    moreEvents: string;
    bookings: string;
    viewAvailability: string;
    bookableRooms: string;
    other: string;
    harassmentContact: string;
    partners: string;
  }
> = {
  sv: {
    aboutUs: "Om oss",
    news: "Nyheter",
    noNews: "Inga nyheter hittades...",
    readMore: "Läs mera",
    moreNews: "Mera nyheter",
    events: "Evenemang",
    noEvents: "Inga aktiva evenemang hittades...",
    moreEvents: "Mera evenemang",
    bookings: "Bokningar",
    viewAvailability: "Se tillgänglighet och boka",
    bookableRooms: "bokningsbara rum",
    other: "Annat",
    harassmentContact: "Trakasseriombud",
    partners: "Samarbetspartners",
  },
  en: {
    aboutUs: "About us",
    news: "News",
    noNews: "No news found...",
    readMore: "Read more",
    moreNews: "More news",
    events: "Events",
    noEvents: "No upcoming events found...",
    moreEvents: "More events",
    bookings: "Bookings",
    viewAvailability: "View availability and book",
    bookableRooms: "bookable rooms",
    other: "Other",
    harassmentContact: "Harassment contact",
    partners: "Partners",
  },
  fi: {
    aboutUs: "Meistä",
    news: "Uutiset",
    noNews: "Uutisia ei löytynyt...",
    readMore: "Lue lisää",
    moreNews: "Lisää uutisia",
    events: "Tapahtumat",
    noEvents: "Aktiivisia tapahtumia ei löytynyt...",
    moreEvents: "Lisää tapahtumia",
    bookings: "Varaukset",
    viewAvailability: "Katso saatavuus ja varaa",
    bookableRooms: "varattavaa tilaa",
    other: "Muuta",
    harassmentContact: "Häirintäyhdyshenkilö",
    partners: "Yhteistyökumppanit",
  },
};

function capitalizeFirst(value: string): string {
  if (!value) return value;
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function HomepageNews({
  news,
  locale,
  titleShine,
  limit,
}: {
  news: HomepageData["news"];
  locale: SupportedLocale;
  titleShine: boolean;
  limit: number;
}) {
  const copy = HOME_COPY[locale];
  return (
    <section className="assoc-home__news">
      <h2 className="assoc-home__section-title">
        <Link to="/news">{copy.news}</Link>
      </h2>
      {news.length > 0 ? (
        <div className="assoc-home__posts">
          {news.slice(0, limit).map((post) => {
            const title = pickLocalizedText(
              { sv: post.titleSv, en: post.titleEn, fi: post.titleFi },
              locale,
            );
            const body = pickLocalizedText(
              { sv: post.bodySv, en: post.bodyEn, fi: post.bodyFi },
              locale,
            );
            const { html: excerptHtml } = buildRichHtmlExcerpt(body, 50);
            const published = new Date(post.publishedAt ?? post.createdAt);
            return (
              <article className="assoc-home__post" key={post.id}>
                <h3 className="assoc-home__post-title">
                  <Link to="/news/$slug" params={{ slug: post.slug }}>
                    <span className={post.titleShine && titleShine ? "title-shine" : undefined}>
                      {title}
                    </span>
                  </Link>
                </h3>
                <time dateTime={published.toISOString()}>
                  {published.toLocaleDateString(locale, {
                    dateStyle: "medium",
                    timeZone: "Europe/Helsinki",
                  })}
                </time>
                <RichHtmlContent
                  html={excerptHtml}
                  alreadySanitized
                  className="mb-3 space-y-2 text-base leading-relaxed [&_a]:text-[var(--assoc-link)] [&_a:hover]:underline"
                />
                <Link
                  className="assoc-home__text-link"
                  to="/news/$slug"
                  params={{ slug: post.slug }}
                >
                  <i className="fas fa-book-open mr-1" aria-hidden="true" />
                  {copy.readMore}...
                </Link>
              </article>
            );
          })}
        </div>
      ) : (
        <p className="assoc-home__news-empty">{copy.noNews}</p>
      )}
      <Link to="/news" className="assoc-home__text-link">
        <i className="far fa-newspaper mr-1" aria-hidden="true" />
        {copy.moreNews}...
      </Link>
    </section>
  );
}

function HomepageEvents({
  events,
  nowMs,
  locale,
  titleShine,
  limit,
  showCalendar,
}: {
  events: HomepageData["events"];
  nowMs: number;
  locale: SupportedLocale;
  titleShine: boolean;
  limit: number;
  showCalendar: boolean;
}) {
  const copy = HOME_COPY[locale];
  const upcomingEvents = events.filter((event) => new Date(event.eventDateEnd).getTime() >= nowMs);
  return (
    <section className="assoc-home__events">
      <h2 className="assoc-home__section-title">
        <Link to="/events">{copy.events}</Link>
      </h2>
      {showCalendar ? (
        <EventCalendar
          events={events}
          nowMs={nowMs}
          locale={locale}
          titleShineEnabled={titleShine}
        />
      ) : null}
      {upcomingEvents.length > 0 ? (
        <div className="assoc-home__event-list">
          {upcomingEvents.slice(0, limit).map((event) => {
            const date = new Date(event.eventDateStart);
            const day = new Intl.DateTimeFormat(locale, {
              day: "2-digit",
              timeZone: "Europe/Helsinki",
            }).format(date);
            const month = capitalizeFirst(
              new Intl.DateTimeFormat(locale, {
                month: "short",
                timeZone: "Europe/Helsinki",
              })
                .format(date)
                .replace(/\.$/, ""),
            );
            const weekday = new Intl.DateTimeFormat(locale, {
              weekday: "short",
              timeZone: "Europe/Helsinki",
            })
              .format(date)
              .replace(/\.$/, "")
              .toLowerCase();
            const time = new Intl.DateTimeFormat(locale, {
              hour: "2-digit",
              minute: "2-digit",
              hourCycle: "h23",
              timeZone: "Europe/Helsinki",
            }).format(date);
            const title = pickLocalizedText(
              { sv: event.titleSv, en: event.titleEn, fi: event.titleFi },
              locale,
            );
            const content = (
              <>
                <time className="assoc-home__event-date" dateTime={date.toISOString()}>
                  <strong>{day}</strong>
                  <span>{month}</span>
                </time>
                <div>
                  <span className="assoc-home__event-time">
                    <i className="fas fa-calendar-check mr-1" aria-hidden="true" />
                    {weekday} <i className="far fa-clock ml-1 mr-1" aria-hidden="true" />
                    {time}
                  </span>
                  <p className="assoc-home__event-title">
                    <span className={event.titleShine && titleShine ? "title-shine" : undefined}>
                      {title}
                    </span>
                  </p>
                </div>
                <i className="fas fa-chevron-right fa-lg" aria-hidden="true" />
              </>
            );
            const safeRedirect = toSafeLinkHref(event.redirectLink);
            return safeRedirect ? (
              isInternalPath(safeRedirect) ? (
                <Link key={event.id} to={safeRedirect as string} className="assoc-home__event">
                  {content}
                </Link>
              ) : (
                <a key={event.id} href={safeRedirect} className="assoc-home__event">
                  {content}
                </a>
              )
            ) : (
              <Link
                key={event.id}
                to="/events/$slug"
                params={{ slug: event.slug }}
                className="assoc-home__event"
              >
                {content}
              </Link>
            );
          })}
        </div>
      ) : (
        <p className="assoc-home__event-list">{copy.noEvents}</p>
      )}
      {upcomingEvents.length >= limit ? (
        <Link to="/events" className="assoc-home__text-link">
          <i className="far fa-calendar-alt mr-1" aria-hidden="true" />
          {copy.moreEvents}...
        </Link>
      ) : null}
    </section>
  );
}

const CAROUSEL_VISIBLE_SLOTS = 4;
const CAROUSEL_SLOT_HEIGHT_PX = 116;
const CAROUSEL_STEP_MS = 3000;

function PartnerLogoItem({
  ad,
  eager = false,
  hidden = false,
}: {
  ad: HomepageData["ads"][number];
  eager?: boolean;
  hidden?: boolean;
}) {
  const safeHref = toSafeLinkHref(ad.targetUrl);
  const safeImageUrl = toSafeLinkHref(ad.imageUrl);
  const img = safeImageUrl ? (
    <img
      src={safeImageUrl}
      alt={hidden ? "" : ad.name}
      loading={eager ? "eager" : "lazy"}
      decoding="async"
    />
  ) : (
    ad.name
  );
  if (!safeHref) {
    return <span className="assoc-home__logo">{img}</span>;
  }
  return (
    <a
      href={safeHref}
      target="_blank"
      rel="noopener noreferrer"
      className="assoc-home__logo"
      tabIndex={hidden ? -1 : undefined}
    >
      {img}
    </a>
  );
}

/**
 * Port of legacy `templates/common/date/partials/partner_carousel.html`
 * (`jCarouselLite({ circular: true, vertical: true, auto: 1500, speed: 1500, pause: true, visible: 4 })`).
 */
function SidebarPartnerCarousel({ ads }: { ads: HomepageData["ads"] }) {
  const visibleCount = Math.min(ads.length, CAROUSEL_VISIBLE_SLOTS);
  const canLoop = ads.length > 1;
  const containerRef = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const [animate, setAnimate] = useState(true);
  const [paused, setPaused] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const onChange = (event: MediaQueryListEvent) => setReducedMotion(event.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    const node = containerRef.current;
    if (!node) return;
    const pause = () => setPaused(true);
    const resume = () => setPaused(false);
    const onFocusOut = (event: FocusEvent) => {
      if (!node.contains(event.relatedTarget as Node | null)) {
        setPaused(false);
      }
    };
    node.addEventListener("mouseenter", pause);
    node.addEventListener("mouseleave", resume);
    node.addEventListener("focusin", pause);
    node.addEventListener("focusout", onFocusOut);
    return () => {
      node.removeEventListener("mouseenter", pause);
      node.removeEventListener("mouseleave", resume);
      node.removeEventListener("focusin", pause);
      node.removeEventListener("focusout", onFocusOut);
    };
  }, []);

  useEffect(() => {
    if (!canLoop || paused || reducedMotion) return;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      setAnimate(true);
      setIndex((current) => (current >= ads.length ? 0 : current + 1));
    }, CAROUSEL_STEP_MS);
    return () => window.clearInterval(timer);
  }, [ads.length, canLoop, paused, reducedMotion]);

  const items = canLoop
    ? [
        ...ads.map((ad) => ({ ad, key: ad.id, clone: false })),
        ...ads
          .slice(0, visibleCount)
          .map((ad, idx) => ({ ad, key: `${ad.id}-clone-${idx}`, clone: true })),
      ]
    : ads.map((ad) => ({ ad, key: ad.id, clone: false }));

  return (
    <div
      ref={containerRef}
      className="assoc-home__partner-carousel"
      style={
        {
          "--carousel-height": `${visibleCount * CAROUSEL_SLOT_HEIGHT_PX}px`,
        } as CSSProperties
      }
    >
      <ul
        className="assoc-home__carousel-track"
        style={{
          transform: reducedMotion ? "none" : `translateY(-${index * CAROUSEL_SLOT_HEIGHT_PX}px)`,
          transition: animate && !reducedMotion ? "transform 1500ms ease-in-out" : "none",
        }}
        onTransitionEnd={() => {
          if (index >= ads.length) {
            setAnimate(false);
            setIndex(0);
          }
        }}
      >
        {items.map((item) => (
          <li
            key={item.key}
            className={
              item.clone
                ? "assoc-home__carousel-slide assoc-home__carousel-clone"
                : "assoc-home__carousel-slide"
            }
            aria-hidden={item.clone || undefined}
          >
            <PartnerLogoItem ad={item.ad} eager hidden={item.clone} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function HomepagePartners({
  ads,
  locale,
  placement,
  style,
  cta,
}: {
  ads: HomepageData["ads"];
  locale: SupportedLocale;
  placement: "sidebar" | "bottom";
  style: PartnersDisplayStyle;
  cta?: HomepagePartnerCta;
}) {
  const copy = HOME_COPY[locale];
  if (ads.length === 0 && !cta) {
    return null;
  }
  const isSidebar = placement === "sidebar";
  const isSidebarCarousel = isSidebar && style === "carousel";
  if (!isSidebar && style === "carousel" && ads.length > 1) {
    return (
      <div className="assoc-home__partners assoc-home__partners--full">
        <PartnersSection ads={ads} locale={locale} placement="bottom" style="carousel" cta={cta} />
      </div>
    );
  }

  const safeCtaHref = cta ? toSafeLinkHref(cta.href) : null;
  const ctaLabel = cta
    ? pickLocalizedText(
        {
          sv: cta.labelSv,
          en: cta.labelEn ?? cta.labelSv,
          fi: cta.labelFi ?? cta.labelSv,
        },
        locale,
      )
    : null;

  return (
    <section
      className={
        isSidebar
          ? "assoc-home__partners assoc-home__partners--sidebar"
          : "assoc-home__partners assoc-home__partners--full"
      }
      aria-label={copy.partners}
    >
      <h2
        className={
          isSidebarCarousel
            ? "assoc-home__section-title assoc-home__section-title--plain"
            : "assoc-home__section-title"
        }
      >
        {copy.partners}
      </h2>
      {ads.length > 0 ? (
        isSidebarCarousel ? (
          <SidebarPartnerCarousel ads={ads} />
        ) : (
          <div
            className="assoc-home__logos"
            data-partner-layout={isSidebar ? "sidebar-grid" : "bottom-grid"}
          >
            {ads.map((ad) => (
              <PartnerLogoItem key={ad.id} ad={ad} />
            ))}
          </div>
        )
      ) : null}
      {safeCtaHref && ctaLabel ? (
        <p className="assoc-home__partners-cta">
          {isInternalPath(safeCtaHref) ? (
            <Link className="assoc-home__text-link" to={safeCtaHref as string}>
              {ctaLabel}
            </Link>
          ) : (
            <a
              className="assoc-home__text-link"
              href={safeCtaHref}
              target="_blank"
              rel="noopener noreferrer"
            >
              {ctaLabel}
            </a>
          )}
        </p>
      ) : null}
    </section>
  );
}

function HarassmentNotice({
  associationName,
  locale,
}: {
  associationName: string;
  locale: SupportedLocale;
}) {
  if (locale === "en") {
    return (
      <p>
        If you experience harassment during {associationName} activities, please{" "}
        <Link className="assoc-home__text-link" to="/social/harassment">
          report it
        </Link>{" "}
        through the website. We take all forms of harassment seriously and work to maintain a safe
        and respectful environment for all members.
      </p>
    );
  }
  if (locale === "fi") {
    return (
      <p>
        Jos koet häirintää yhdistyksen ({associationName}) toiminnassa, voit{" "}
        <Link className="assoc-home__text-link" to="/social/harassment">
          ilmoittaa siitä
        </Link>{" "}
        verkkosivujen kautta. Suhtaudumme kaikkiin häirintätapauksiin vakavasti ja huolehdimme
        turvallisesta ympäristöstä kaikille jäsenille.
      </p>
    );
  }
  return (
    <p>
      Om du upplever trakasserier i samband med föreningens ({associationName}) verksamhet, vänligen{" "}
      <Link className="assoc-home__text-link" to="/social/harassment">
        rapportera
      </Link>{" "}
      detta via hemsidan. Vi tar alla former av trakasserier på allvar och kommer att vidta åtgärder
      för att upprätthålla en trygg och respektfull miljö för alla medlemmar.
    </p>
  );
}

export function AssociationHomepage({
  association,
  locale,
  data,
  aboutParagraphs,
  quickLinks,
}: HomepageLayoutProps) {
  const copy = HOME_COPY[locale];
  const { news, events, rooms, ads, instagram } = data;
  const { features, homepage } = association;
  const visibility = resolveHomepageVisibility(association);
  const otherLinks = quickLinks.filter((item) => item.to !== "/social/harassment");

  const renderExtras = () =>
    features.harassment || otherLinks.length > 0 ? (
      <section className="assoc-home__extras">
        <h2 className="assoc-home__section-title">{copy.other}</h2>
        {features.harassment ? (
          <>
            <h3>
              <Link to="/social/harassment">{copy.harassmentContact}</Link>
            </h3>
            <HarassmentNotice associationName={association.name} locale={locale} />
          </>
        ) : null}
        {otherLinks.length > 0 ? (
          <ul className="assoc-home__quick-links">
            {otherLinks.map((item) => (
              <li key={item.to}>
                <Link className="assoc-home__text-link" to={item.to}>
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    ) : null;

  const sidebarSections: Record<HomepageSidebarSectionKey, ReactNode> = {
    events: visibility.showEvents ? (
      <HomepageEvents
        events={events}
        nowMs={data.nowMs}
        locale={locale}
        titleShine={features.titleShine}
        limit={homepage.eventsCount}
        showCalendar={visibility.showCalendar}
      />
    ) : null,
    bookings: visibility.showBookings ? (
      <section className="assoc-home__booking">
        <h2 className="assoc-home__section-title">
          <Link to="/booking">{copy.bookings}</Link>
        </h2>
        <Link to="/booking" className="assoc-home__text-link">
          {copy.viewAvailability}
        </Link>
        {rooms.length > 0 ? (
          <p>
            {rooms.length} {copy.bookableRooms}
          </p>
        ) : null}
      </section>
    ) : null,
    lunch:
      visibility.lunchPlacement === "sidebar" ? (
        <LunchWidget association={association} locale={locale} lunchMenu={data.lunchMenu} />
      ) : null,
    extras: visibility.extrasPlacement === "sidebar" ? renderExtras() : null,
    partners:
      visibility.partnersPlacement === "sidebar" ? (
        <HomepagePartners
          ads={ads}
          locale={locale}
          placement="sidebar"
          style={homepage.partners.style}
          cta={homepage.partners.cta}
        />
      ) : null,
    instagram:
      visibility.instagramPlacement === "sidebar" ? (
        <InstagramSection
          association={association}
          items={instagram}
          locale={locale}
          placement="sidebar"
          style={homepage.instagram.style}
          showTitle={homepage.instagram.showTitle}
          appearance="editorial"
        />
      ) : null,
  };

  const bottomSections: Record<HomepageBottomSectionKey, ReactNode> = {
    lunch:
      visibility.lunchPlacement === "bottom" ? (
        <LunchWidget association={association} locale={locale} lunchMenu={data.lunchMenu} />
      ) : null,
    extras: visibility.extrasPlacement === "bottom" ? renderExtras() : null,
    instagram:
      visibility.instagramPlacement === "bottom" ? (
        <InstagramSection
          association={association}
          items={instagram}
          locale={locale}
          placement="bottom"
          style={homepage.instagram.style}
          showTitle={homepage.instagram.showTitle}
          appearance="editorial"
        />
      ) : null,
    partners:
      visibility.partnersPlacement === "bottom" ? (
        <HomepagePartners
          ads={ads}
          locale={locale}
          placement="bottom"
          style={homepage.partners.style}
          cta={homepage.partners.cta}
        />
      ) : null,
  };

  const renderedSidebar = visibility.showSidebar
    ? homepage.sidebarOrder
        .map((key) => ({ key, node: sidebarSections[key] }))
        .filter((entry) => entry.node !== null)
    : [];

  const renderedBottom = homepage.bottomOrder
    .map((key) => ({ key, node: bottomSections[key] }))
    .filter((entry) => entry.node !== null);

  const hasSidebar = renderedSidebar.length > 0;
  const hasFeedContent = visibility.showNews || hasSidebar || renderedBottom.length > 0;
  const isSingleColumn = !visibility.showNews || !hasSidebar;

  return (
    <div className="assoc-home">
      {visibility.showHero ? <AssociationHero association={association} /> : null}

      <div className="assoc-home__body">
        {visibility.showAbout && aboutParagraphs.length > 0 ? (
          <section className="assoc-home__about assoc-light-panel">
            <div>
              <h2>{copy.aboutUs}</h2>
              {aboutParagraphs.map((paragraph) => (
                <p key={paragraph}>{paragraph}</p>
              ))}
            </div>
          </section>
        ) : null}

        {hasFeedContent ? (
          <section className="assoc-home__feed assoc-light-panel assoc-news-panel">
            <div
              className={
                isSingleColumn ? "assoc-home__grid assoc-home__grid--single" : "assoc-home__grid"
              }
            >
              {visibility.showNews ? (
                <HomepageNews
                  news={news}
                  locale={locale}
                  titleShine={features.titleShine}
                  limit={homepage.newsCount}
                />
              ) : null}

              {hasSidebar ? (
                <div className="assoc-home__sidebar">
                  {renderedSidebar.map(({ key, node }) => (
                    <div key={key} className="min-w-0">
                      {node}
                    </div>
                  ))}
                </div>
              ) : null}

              {renderedBottom.length > 0 ? (
                <div className="assoc-home__bottom">
                  {renderedBottom.map(({ key, node }) => (
                    <div key={key} className="min-w-0">
                      {node}
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
