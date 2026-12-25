import type {
  AssociationConfig,
  HomepageBottomSectionKey,
  HomepageSidebarSectionKey,
  SupportedLocale,
} from "@associations/schema";
import { resolveHomepageVisibility } from "@associations/visibility";
import { Link } from "@tanstack/react-router";
import type * as React from "react";
import type { ReactNode } from "react";
import { RichHtmlContent } from "@/components/content/RichHtmlContent";
import { AssociationHero } from "@/components/heroes/AssociationHero";
import { LineAwesomeIcon } from "@/components/icons/line-awesome";
import type { getHomepageDataFn } from "@/features/events/server-fns";
import { m } from "@/paraglide/messages";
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
  const opts = { locale };
  return (
    <section className="assoc-home__news">
      <h2 className="assoc-home__section-title">
        <Link to="/news">{m.nav_news({}, opts)}</Link>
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
                  <LineAwesomeIcon name="book-open-solid" className="mr-1" />
                  {m.common_read_more({}, opts)}...
                </Link>
              </article>
            );
          })}
        </div>
      ) : (
        <p className="assoc-home__news-empty">{m.news_no_posts({}, opts)}</p>
      )}
      <Link to="/news" className="assoc-home__text-link">
        <LineAwesomeIcon name="newspaper" className="mr-1" />
        {m.home_more_news({}, opts)}...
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
  const opts = { locale };
  const upcomingEvents = events.filter((event) => new Date(event.eventDateEnd).getTime() >= nowMs);
  return (
    <section className="assoc-home__events">
      <h2 className="assoc-home__section-title">
        <Link to="/events">{m.nav_events({}, opts)}</Link>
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
                    <LineAwesomeIcon name="calendar-check-solid" className="mr-1" />
                    {weekday} <LineAwesomeIcon name="clock" className="ml-1 mr-1" />
                    {time}
                  </span>
                  <p className="assoc-home__event-title">
                    <span className={event.titleShine && titleShine ? "title-shine" : undefined}>
                      {title}
                    </span>
                  </p>
                </div>
                <LineAwesomeIcon
                  name="chevron-right-solid"
                  className="assoc-home__event-chevron h-[1.333em] w-[1.333em]"
                />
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
        <p className="assoc-home__event-list">{m.home_no_events_active({}, opts)}</p>
      )}
      {upcomingEvents.length >= limit ? (
        <Link to="/events" className="assoc-home__text-link">
          <LineAwesomeIcon name="calendar-alt" className="mr-1" />
          {m.home_more_events({}, opts)}...
        </Link>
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
  const opts = { locale };
  return (
    <p>
      {m.home_harassment_prefix({ association: associationName }, opts)}
      <Link className="assoc-home__text-link" to="/social/harassment">
        {m.home_harassment_link({}, opts)}
      </Link>
      {m.home_harassment_suffix({}, opts)}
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
  const opts = { locale };
  const { news, events, rooms, ads, instagram } = data;
  const { features, homepage } = association;
  const visibility = resolveHomepageVisibility(association);
  const otherLinks = quickLinks.filter((item) => item.to !== "/social/harassment");

  const renderExtras = () =>
    features.harassment || otherLinks.length > 0 ? (
      <section className="assoc-home__extras">
        <h2 className="assoc-home__section-title">{m.home_extras({}, opts)}</h2>
        {features.harassment ? (
          <>
            <h3>
              <Link to="/social/harassment">{m.nav_harassment({}, opts)}</Link>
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
          <Link to="/booking">{m.home_room_booking({}, opts)}</Link>
        </h2>
        <Link to="/booking" className="assoc-home__text-link">
          {m.home_room_booking_fallback({}, opts)}
        </Link>
        {rooms.length > 0 ? (
          <p>{m.home_room_booking_count({ count: String(rooms.length) }, opts)}</p>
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
        <PartnersSection
          ads={ads}
          locale={locale}
          placement="sidebar"
          style={homepage.partners.style}
          appearance="editorial"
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
        <PartnersSection
          ads={ads}
          locale={locale}
          placement="bottom"
          style={homepage.partners.style}
          appearance="editorial"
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
              <h2>{m.home_about_us({}, opts)}</h2>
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
