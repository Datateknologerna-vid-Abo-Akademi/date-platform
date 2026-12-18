import {
  type AssociationConfig,
  type HomepageBottomSectionKey,
  type HomepageSidebarSectionKey,
  resolveHomepageVisibility,
  type SupportedLocale,
} from "@associations/schema";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Calendar, ChevronRight, DoorOpen } from "lucide-react";
import type * as React from "react";
import { AssociationHero } from "@/components/heroes/AssociationHero";
import { EventCalendar } from "@/components/home/EventCalendar";
import { InstagramSection } from "@/components/home/InstagramSection";
import { LunchWidget } from "@/components/home/LunchWidget";
import { isInternalPath, PartnersSection, toSafeLinkHref } from "@/components/home/PartnerCarousel";
import type { getHomepageDataFn } from "@/features/events/server-fns";
import { buildEventExcerpt } from "@/features/events/validation";
import { m } from "@/paraglide/messages";
import { pickLocalizedText } from "@/platform/i18n";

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

function ExtrasSection({
  quickLinks,
  placement,
}: {
  quickLinks: readonly HomepageQuickLink[];
  placement: "sidebar" | "bottom";
}) {
  if (quickLinks.length === 0) return null;
  const isBottom = placement === "bottom";
  return (
    <section className={isBottom ? "mt-8 border-t border-zinc-200 pt-6 space-y-3" : "space-y-3"}>
      <h2 className="border-b-2 border-zinc-300 pb-1.5 text-lg font-semibold text-zinc-900">
        {m.home_extras()}
      </h2>
      <div
        className={
          isBottom
            ? "grid gap-2 rounded-md bg-white p-3 shadow-[2px_3px_8px_rgba(0,0,0,0.08)] sm:grid-cols-2 lg:grid-cols-3"
            : "grid gap-2 rounded-md bg-white p-3 shadow-[2px_3px_8px_rgba(0,0,0,0.08)]"
        }
      >
        {quickLinks.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.to}
              to={item.to}
              className="flex items-center justify-between rounded px-2.5 py-2 text-sm font-medium text-zinc-800 transition-colors hover:bg-zinc-100"
            >
              <span className="flex items-center gap-2.5">
                <Icon className="h-4 w-4 text-[var(--assoc-link)]" />
                <span>{item.label}</span>
              </span>
              <ChevronRight className="h-3.5 w-3.5 text-zinc-400" />
            </Link>
          );
        })}
      </div>
    </section>
  );
}

/**
 * Modular 2-column homepage layout driven by `association.homepage`.
 * Every section (hero, about, news, sidebar, events, calendar, bookings, lunch, extras,
 * partners, instagram) can be toggled on/off, moved between sidebar and bottom, or reordered
 * per association without code forks.
 */
export function StandardHomepage({
  association,
  locale,
  data,
  aboutParagraphs,
  quickLinks,
}: HomepageLayoutProps) {
  const { events, news, ads, instagram, rooms, nowMs } = data;
  const { homepage, features } = association;
  const visibility = resolveHomepageVisibility(association);
  const upcomingEvents = events.filter((event) => new Date(event.eventDateEnd).getTime() >= nowMs);

  const sidebarRenderers: Record<HomepageSidebarSectionKey, () => React.ReactNode> = {
    events: () =>
      visibility.showEvents ? (
        <section key="sidebar-events" className="space-y-3">
          <div className="flex items-baseline justify-between border-b-2 border-zinc-300 pb-1.5">
            <h2 className="flex items-center gap-2 text-lg font-semibold text-zinc-900">
              <Calendar className="h-4 w-4" />
              <span>{m.home_upcoming_events()}</span>
            </h2>
          </div>

          {visibility.showCalendar ? (
            <EventCalendar
              events={events}
              nowMs={nowMs}
              locale={locale}
              titleShineEnabled={features.titleShine}
            />
          ) : null}

          {upcomingEvents.length === 0 ? (
            <div className="rounded-md bg-white p-4 text-center text-xs text-zinc-500 shadow-xs">
              {m.home_no_events()}
            </div>
          ) : (
            <div className="space-y-2.5">
              {upcomingEvents.slice(0, homepage.eventsCount).map((event) => {
                const title = pickLocalizedText(
                  { sv: event.titleSv, en: event.titleEn, fi: event.titleFi },
                  locale,
                );
                const startDate = new Date(event.eventDateStart);
                const safeRedirect = toSafeLinkHref(event.redirectLink);
                const cardClass =
                  "group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-md bg-white px-3.5 py-2.5 text-zinc-900 shadow-[2px_3px_6px_rgba(0,0,0,0.09)] transition-all hover:scale-[1.01] hover:bg-[var(--assoc-primary-lighter)] hover:text-white";
                const cardBody = (
                  <>
                    <div className="min-w-0">
                      <p
                        className={`truncate text-sm font-semibold ${
                          event.titleShine && features.titleShine
                            ? "title-shine group-hover:text-white"
                            : ""
                        }`}
                      >
                        {title}
                      </p>
                      <p className="text-[11px] text-zinc-500 group-hover:text-white/80">
                        {m.events_attendees_count({ count: String(event.attendeeCount) })}
                        {event.signUpMaxParticipants > 0 ? ` / ${event.signUpMaxParticipants}` : ""}
                      </p>
                    </div>
                    <div className="border-l border-zinc-300 pl-3 text-right text-xs font-semibold tabular-nums group-hover:border-white/30">
                      <div>
                        {startDate.toLocaleDateString(locale, {
                          day: "numeric",
                          month: "numeric",
                          timeZone: "Europe/Helsinki",
                        })}
                      </div>
                      <div className="text-[11px] font-normal opacity-80">
                        {startDate.toLocaleTimeString(locale, {
                          hour: "2-digit",
                          minute: "2-digit",
                          timeZone: "Europe/Helsinki",
                        })}
                      </div>
                    </div>
                  </>
                );
                return safeRedirect ? (
                  isInternalPath(safeRedirect) ? (
                    <Link key={event.id} to={safeRedirect as string} className={cardClass}>
                      {cardBody}
                    </Link>
                  ) : (
                    <a key={event.id} href={safeRedirect} className={cardClass}>
                      {cardBody}
                    </a>
                  )
                ) : (
                  <Link
                    key={event.id}
                    to="/events/$slug"
                    params={{ slug: event.slug }}
                    className={cardClass}
                  >
                    {cardBody}
                  </Link>
                );
              })}
            </div>
          )}

          <Link
            to="/events"
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-[var(--assoc-button-bg)] px-4 py-2.5 text-xs font-semibold text-[var(--assoc-button-fg)] shadow-xs transition-transform hover:scale-[1.01] hover:opacity-95"
          >
            <span>{m.home_view_all_events()}</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </Link>
        </section>
      ) : null,
    bookings: () =>
      visibility.showBookings ? (
        <section key="sidebar-bookings" className="space-y-3">
          <h2 className="border-b-2 border-zinc-300 pb-1.5 text-lg font-semibold text-zinc-900">
            {m.home_room_booking()}
          </h2>
          <Link
            to="/booking"
            className="flex items-center justify-between rounded-md bg-white p-4 text-zinc-900 shadow-[2px_3px_8px_rgba(0,0,0,0.08)] transition-transform hover:scale-[1.01]"
          >
            <div className="flex items-center gap-3">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-md bg-[var(--assoc-button-bg)] text-[var(--assoc-accent)]">
                <DoorOpen className="h-4 w-4" />
              </span>
              <div>
                <p className="text-sm font-semibold">{m.home_room_booking_title()}</p>
                <p className="text-xs text-zinc-500">
                  {rooms.length > 0
                    ? m.home_room_booking_count({ count: String(rooms.length) })
                    : m.home_room_booking_fallback()}
                </p>
              </div>
            </div>
            <ChevronRight className="h-4 w-4 text-zinc-400" />
          </Link>
        </section>
      ) : null,
    lunch: () =>
      visibility.lunchPlacement === "sidebar" ? (
        <LunchWidget
          key="sidebar-lunch"
          association={association}
          locale={locale}
          lunchMenu={data.lunchMenu}
        />
      ) : null,
    extras: () =>
      visibility.extrasPlacement === "sidebar" && quickLinks.length > 0 ? (
        <ExtrasSection key="sidebar-extras" quickLinks={quickLinks} placement="sidebar" />
      ) : null,
    partners: () =>
      visibility.partnersPlacement === "sidebar" ? (
        <PartnersSection
          key="sidebar-partners"
          ads={ads}
          locale={locale}
          placement="sidebar"
          style={homepage.partners.style}
          cta={homepage.partners.cta}
        />
      ) : null,
    instagram: () =>
      visibility.instagramPlacement === "sidebar" ? (
        <InstagramSection
          key="sidebar-instagram"
          association={association}
          items={instagram}
          locale={locale}
          placement="sidebar"
          style={homepage.instagram.style}
          showTitle={homepage.instagram.showTitle}
        />
      ) : null,
  };

  const bottomRenderers: Record<HomepageBottomSectionKey, () => React.ReactNode> = {
    lunch: () =>
      visibility.lunchPlacement === "bottom" ? (
        <div key="bottom-lunch" className="mt-8 border-t border-zinc-200 pt-6">
          <LunchWidget association={association} locale={locale} lunchMenu={data.lunchMenu} />
        </div>
      ) : null,
    extras: () =>
      visibility.extrasPlacement === "bottom" && quickLinks.length > 0 ? (
        <ExtrasSection key="bottom-extras" quickLinks={quickLinks} placement="bottom" />
      ) : null,
    instagram: () =>
      visibility.instagramPlacement === "bottom" ? (
        <InstagramSection
          key="bottom-instagram"
          association={association}
          items={instagram}
          locale={locale}
          placement="bottom"
          style={homepage.instagram.style}
          showTitle={homepage.instagram.showTitle}
        />
      ) : null,
    partners: () =>
      visibility.partnersPlacement === "bottom" ? (
        <PartnersSection
          key="bottom-partners"
          ads={ads}
          locale={locale}
          placement="bottom"
          style={homepage.partners.style}
          cta={homepage.partners.cta}
        />
      ) : null,
  };

  const sidebarItems = visibility.showSidebar
    ? homepage.sidebarOrder.map((key) => sidebarRenderers[key]()).filter(Boolean)
    : [];
  const bottomItems = homepage.bottomOrder.map((key) => bottomRenderers[key]()).filter(Boolean);
  const hasSidebar = sidebarItems.length > 0;
  const hasMainPanel = visibility.showNews || hasSidebar || bottomItems.length > 0;

  return (
    <div className="w-full pb-4">
      {visibility.showHero ? <AssociationHero association={association} /> : null}

      {visibility.showAbout && aboutParagraphs.length > 0 ? (
        <section className="assoc-light-panel mx-3 mb-4 rounded-md bg-white px-5 py-8 text-zinc-900 shadow-sm sm:mx-4 sm:py-10">
          <div className="mx-auto max-w-3xl space-y-3">
            <h2 className="text-2xl font-semibold tracking-tight text-zinc-900">
              {m.home_about_us()}
            </h2>
            {aboutParagraphs.map((para) => (
              <p key={para.slice(0, 32)} className="text-base leading-relaxed text-zinc-700">
                {para}
              </p>
            ))}
          </div>
        </section>
      ) : null}

      {hasMainPanel ? (
        <section className="assoc-light-panel assoc-news-panel mx-3 rounded-md px-4 py-8 shadow-sm sm:mx-4 sm:px-6 lg:px-10">
          <div className="mx-auto max-w-[1220px]">
            {visibility.showNews || hasSidebar ? (
              <div
                className={
                  visibility.showNews && hasSidebar
                    ? "grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_350px] lg:gap-10"
                    : "grid items-start gap-8"
                }
              >
                {visibility.showNews ? (
                  <div className="min-w-0 space-y-5">
                    <div className="flex items-baseline justify-between border-b-2 border-zinc-300 pb-2">
                      <h2 className="text-2xl font-semibold tracking-tight text-zinc-900">
                        {m.nav_news()}
                      </h2>
                      <Link
                        to="/news"
                        className="inline-flex items-center gap-1 text-sm font-semibold text-[var(--assoc-link)] transition-colors hover:text-[var(--assoc-link-hover)]"
                      >
                        <span>{m.home_more_news()}</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>

                    {news.length === 0 ? (
                      <article className="rounded-md bg-white p-6 text-sm text-zinc-600 shadow-[2px_3px_8px_rgba(0,0,0,0.06)]">
                        <p>{m.home_no_news()}</p>
                      </article>
                    ) : (
                      <div className="space-y-4">
                        {news.slice(0, homepage.newsCount).map((post) => {
                          const title = pickLocalizedText(
                            { sv: post.titleSv, en: post.titleEn, fi: post.titleFi },
                            locale,
                          );
                          const body = pickLocalizedText(
                            { sv: post.bodySv, en: post.bodyEn, fi: post.bodyFi },
                            locale,
                          );
                          const dateVal = post.publishedAt ?? post.createdAt;
                          return (
                            <article
                              key={post.id}
                              className="rounded-md bg-white p-5 shadow-[2px_3px_8px_rgba(0,0,0,0.08)] transition-shadow hover:shadow-md"
                            >
                              <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
                                <Link
                                  to="/news/$slug"
                                  params={{ slug: post.slug }}
                                  className="text-xl font-semibold text-zinc-900 hover:opacity-85"
                                >
                                  <span
                                    className={
                                      post.titleShine && features.titleShine
                                        ? "title-shine font-bold"
                                        : ""
                                    }
                                  >
                                    {title}
                                  </span>
                                </Link>
                                <time className="text-xs font-medium text-zinc-500">
                                  {new Date(dateVal).toLocaleDateString(locale, {
                                    year: "numeric",
                                    month: "short",
                                    day: "numeric",
                                    timeZone: "Europe/Helsinki",
                                  })}
                                </time>
                              </div>
                              <p className="text-sm leading-relaxed text-zinc-700">
                                {buildEventExcerpt(body, 45)}
                              </p>
                              <div className="mt-3">
                                <Link
                                  to="/news/$slug"
                                  params={{ slug: post.slug }}
                                  className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--assoc-link)] hover:text-[var(--assoc-link-hover)]"
                                >
                                  <span>{m.common_read_more()}</span>
                                  <ChevronRight className="h-3.5 w-3.5" />
                                </Link>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ) : null}

                {hasSidebar ? <aside className="space-y-6">{sidebarItems}</aside> : null}
              </div>
            ) : null}

            {bottomItems}
          </div>
        </section>
      ) : null}
    </div>
  );
}
