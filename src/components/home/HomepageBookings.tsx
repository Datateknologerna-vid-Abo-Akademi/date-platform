import type { SupportedLocale } from "@associations/schema";
import { Link } from "@tanstack/react-router";
import { LineAwesomeIcon } from "@/components/icons/line-awesome";
import type { PublicBookingSummary } from "@/features/booking/homepage-bookings";
import { m } from "@/paraglide/messages";
import { pickLocalizedText } from "@/platform/i18n";
import {
  formatHelsinkiTime,
  HELSINKI_TIME_ZONE,
  helsinkiDateKey,
  helsinkiParts,
} from "@/platform/i18n/helsinki-time";

function capitalizeFirst(value: string): string {
  if (!value) return value;
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function formatShortDate(date: Date, nowYear: number, locale: SupportedLocale): string {
  const parts = helsinkiParts(date);
  const weekday = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    timeZone: HELSINKI_TIME_ZONE,
  })
    .format(date)
    .replace(/\.$/, "")
    .toLowerCase();
  const yearPart = parts.year === nowYear ? "" : ` ${parts.year}`;
  return `${weekday} ${parts.day}.${parts.month}${yearPart}`;
}

export function formatHomepageBookingTimeRange(
  start: Date,
  end: Date,
  nowMs: number,
  locale: SupportedLocale,
): string {
  const startTime = formatHelsinkiTime(start, locale);
  const endTime = formatHelsinkiTime(end, locale);
  if (helsinkiDateKey(start) === helsinkiDateKey(end)) {
    return `${startTime}-${endTime}`;
  }
  const nowYear = helsinkiParts(new Date(nowMs)).year;
  return `${startTime}-${formatShortDate(end, nowYear, locale)} ${endTime}`;
}

export function HomepageBookings({
  bookings,
  nowMs,
  locale,
}: {
  bookings: readonly PublicBookingSummary[];
  nowMs: number;
  locale: SupportedLocale;
}) {
  const opts = { locale };
  const nowYear = helsinkiParts(new Date(nowMs)).year;

  return (
    <section className="assoc-home__booking">
      <h2 className="assoc-home__section-title">
        <Link to="/booking">{m.home_room_booking({}, opts)}</Link>
      </h2>
      {bookings.length > 0 ? (
        <div className="assoc-home__event-list">
          {bookings.map((booking) => {
            const start = new Date(booking.startsAt);
            const end = new Date(booking.endsAt);
            const startParts = helsinkiParts(start);
            const day = String(startParts.day).padStart(2, "0");
            const month = capitalizeFirst(
              new Intl.DateTimeFormat(locale, {
                month: "short",
                timeZone: HELSINKI_TIME_ZONE,
              })
                .format(start)
                .replace(/\.$/, ""),
            );
            const yearSuffix = startParts.year === nowYear ? "" : ` ${startParts.year}`;
            const roomName = pickLocalizedText(
              {
                sv: booking.roomNameSv,
                en: booking.roomNameEn,
                fi: booking.roomNameFi,
              },
              locale,
            );
            const timeRange = formatHomepageBookingTimeRange(start, end, nowMs, locale);
            return (
              <Link
                key={booking.id}
                to="/booking/$roomId"
                params={{ roomId: booking.roomSlug || booking.roomId }}
                className="assoc-home__event"
              >
                <time className="assoc-home__event-date" dateTime={start.toISOString()}>
                  <strong>{day}</strong>
                  <span>
                    {month}
                    {yearSuffix}
                  </span>
                </time>
                <div className="min-w-0">
                  <span className="assoc-home__event-time">
                    <LineAwesomeIcon name="clock" className="mr-1" />
                    {timeRange}
                  </span>
                  <p className="assoc-home__event-title">{roomName}</p>
                  {booking.title ? (
                    <p className="truncate text-sm text-[#202020]">{booking.title}</p>
                  ) : null}
                </div>
                <LineAwesomeIcon
                  name="chevron-right-solid"
                  className="assoc-home__event-chevron h-[1.333em] w-[1.333em]"
                />
              </Link>
            );
          })}
        </div>
      ) : (
        <p className="assoc-home__event-list">{m.home_no_bookings_active({}, opts)}</p>
      )}
      <Link to="/booking" className="assoc-home__text-link">
        <LineAwesomeIcon name="calendar-alt" className="mr-1" />
        {m.home_room_booking_fallback({}, opts)}
      </Link>
    </section>
  );
}
