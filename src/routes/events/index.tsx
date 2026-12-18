import { createFileRoute, getRouteApi, Link } from "@tanstack/react-router";
import { listPublishedEventsFn } from "@/features/events/server-fns";
import { m } from "@/paraglide/messages";
import { getActiveLocale, pickLocalizedText } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

const rootRouteApi = getRouteApi("__root__");

const MAX_PAST_EVENTS = 5;

export const Route = createFileRoute("/events/")({
  loader: async () => ({
    events: await listPublishedEventsFn().catch(() => []),
    nowMs: Date.now(),
  }),
  head: ({ matches }) =>
    buildLocalizedRouteHead({ sv: "Evenemang", en: "Events", fi: "Tapahtumat" }, matches),
  component: EventsListPage,
});

type EventListItem = Awaited<ReturnType<typeof listPublishedEventsFn>>[number];

function capitalizeFirst(value: string): string {
  if (!value) return value;
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function formatHelsinkiTime(date: Date, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "Europe/Helsinki",
  }).format(date);
}

function UpcomingEventCard({
  event,
  locale,
  titleShineEnabled,
  isDarkSurface,
}: {
  event: EventListItem;
  locale: ReturnType<typeof getActiveLocale>;
  titleShineEnabled: boolean;
  isDarkSurface: boolean;
}) {
  const title = pickLocalizedText(
    { sv: event.titleSv, en: event.titleEn, fi: event.titleFi },
    locale,
  );
  const excerpt = pickLocalizedText(
    { sv: event.excerptSv, en: event.excerptEn, fi: event.excerptFi },
    locale,
  );

  const start = new Date(event.eventDateStart);
  const end = new Date(event.eventDateEnd);

  const day = new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    timeZone: "Europe/Helsinki",
  }).format(start);
  const month = capitalizeFirst(
    new Intl.DateTimeFormat(locale, {
      month: "short",
      timeZone: "Europe/Helsinki",
    })
      .format(start)
      .replace(/\.$/, ""),
  );
  const weekday = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    timeZone: "Europe/Helsinki",
  })
    .format(start)
    .replace(/\.$/, "")
    .toLowerCase();
  const timeRange = `${formatHelsinkiTime(start, locale)} - ${formatHelsinkiTime(end, locale)}`;
  const participantsLabel =
    event.signUpMaxParticipants > 0
      ? `${event.attendeeCount} / ${event.signUpMaxParticipants}`
      : m.events_unlimited();

  const cardSurfaceClass = isDarkSurface
    ? "bg-[var(--assoc-primary-light)] text-[#f8f9fa] border border-black/20"
    : "bg-[var(--card)] text-[var(--card-foreground)] border border-black/15";

  const badgeStyleClass = isDarkSurface
    ? "bg-[#888888] text-white"
    : "bg-[var(--assoc-button-bg)] text-[var(--assoc-button-fg)]";

  const metaColorClass = isDarkSurface ? "text-[#888888]" : "text-[var(--muted-foreground)]";

  const cardClassName = `group block rounded-[5px] px-4 py-3 transition-colors ${cardSurfaceClass}`;

  const cardBody = (
    <div className="grid grid-cols-12 items-center gap-x-3 gap-y-3 sm:gap-x-4">
      {/* Left: Legacy Bootstrap .display-4 day badge + thin light month */}
      <time
        dateTime={start.toISOString()}
        className="col-span-4 flex flex-col items-center justify-center text-center sm:col-span-2"
      >
        <span
          className={`inline-block min-w-[2.4em] rounded-[0.25rem] px-[0.45em] py-[0.26em] text-[2.1rem] font-semibold leading-none sm:text-[2.45rem] ${badgeStyleClass}`}
        >
          {day}
        </span>
        <span className="mt-1 whitespace-nowrap text-[2.35rem] font-light leading-[1.1] sm:text-[3rem]">
          {month}
        </span>
      </time>

      {/* Center: Uppercase title + plain-text excerpt */}
      <div className="col-span-8 min-w-0 self-start sm:col-span-6">
        <h2 className="break-words text-[1.4rem] font-semibold uppercase leading-[1.2] sm:text-[1.75rem]">
          <span className={event.titleShine && titleShineEnabled ? "title-shine" : undefined}>
            {title}
          </span>
        </h2>
        {excerpt ? <p className="mt-1.5 text-base font-normal leading-[1.5]">{excerpt}</p> : null}
      </div>

      {/* Meta info: Line Awesome icons matching legacy */}
      <ul
        className={`col-span-6 space-y-1 text-[14px] leading-snug sm:col-span-2 ${metaColorClass}`}
      >
        <li className="flex items-baseline gap-1.5">
          <i className="far fa-clock shrink-0" aria-hidden="true" />
          <span>{timeRange}</span>
        </li>
        <li className="flex items-baseline gap-1.5">
          <i className="fas fa-calendar-check shrink-0" aria-hidden="true" />
          <span>{weekday}</span>
        </li>
        <li className="flex items-baseline gap-1.5">
          <i className="fas fa-users shrink-0" aria-hidden="true" />
          <span>{participantsLabel}</span>
        </li>
      </ul>

      {/* Right: Legacy outlined Line Awesome chevron button */}
      <div className="col-span-6 flex items-center justify-center sm:col-span-2">
        <span
          aria-hidden="true"
          className="inline-flex items-center justify-center rounded-[4px] border border-[var(--assoc-link)] px-3 py-1.5 text-[var(--assoc-link)] transition-colors group-hover:border-[var(--assoc-link-hover)] group-hover:text-[var(--assoc-link-hover)]"
        >
          <i className="fas fa-chevron-right fa-4x transition-transform duration-300 group-hover:translate-x-2" />
        </span>
      </div>
    </div>
  );

  if (event.redirectLink) {
    return (
      <a href={event.redirectLink} className={cardClassName}>
        {cardBody}
      </a>
    );
  }

  return (
    <Link to="/events/$slug" params={{ slug: event.slug }} className={cardClassName}>
      {cardBody}
    </Link>
  );
}

function EventsListPage() {
  const { association } = rootRouteApi.useLoaderData();
  const { events, nowMs } = Route.useLoaderData();
  const locale = getActiveLocale();
  const isDarkSurface = Boolean(association.palette.isDarkSurface);

  const upcoming = events.filter((event) => new Date(event.eventDateEnd).getTime() >= nowMs);
  const recentPast = events
    .filter((event) => new Date(event.eventDateEnd).getTime() < nowMs)
    .slice(0, MAX_PAST_EVENTS);

  const pastLinkClassName = isDarkSurface
    ? "inline-block text-[1.5rem] font-normal leading-snug text-[var(--assoc-link)] transition-colors hover:text-[var(--assoc-link-hover)]"
    : "inline-block text-[1.5rem] font-normal leading-snug text-[var(--assoc-canvas-foreground)] transition-opacity hover:opacity-80";

  return (
    <div className="mx-auto max-w-[800px] pt-4 pb-8 sm:pt-8">
      <section>
        <h1 className="mb-4 text-center text-[2rem] font-normal leading-tight text-[var(--assoc-canvas-foreground)]">
          {m.events_upcoming_heading()}
        </h1>

        {upcoming.length === 0 ? (
          <p className="py-4 text-center text-lg font-normal text-[var(--assoc-canvas-foreground)]/85">
            {m.events_no_upcoming()}
          </p>
        ) : (
          <div className="space-y-2">
            {upcoming.map((event) => (
              <UpcomingEventCard
                key={event.id}
                event={event}
                locale={locale}
                titleShineEnabled={association.features.titleShine}
                isDarkSurface={isDarkSurface}
              />
            ))}
          </div>
        )}
      </section>

      <section className="mt-12 text-center">
        <h2 className="mb-3 text-[2rem] font-normal leading-tight text-[var(--assoc-canvas-foreground)]">
          {m.events_past_heading()}
        </h2>

        {recentPast.length === 0 ? (
          <p className="text-lg font-normal text-[var(--assoc-canvas-foreground)]/80">
            {m.events_no_past()}
          </p>
        ) : (
          <ul className="space-y-2">
            {recentPast.map((event) => {
              const title = pickLocalizedText(
                { sv: event.titleSv, en: event.titleEn, fi: event.titleFi },
                locale,
              );
              return (
                <li key={event.id}>
                  <Link
                    to="/events/$slug"
                    params={{ slug: event.slug }}
                    className={pastLinkClassName}
                  >
                    {title}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
