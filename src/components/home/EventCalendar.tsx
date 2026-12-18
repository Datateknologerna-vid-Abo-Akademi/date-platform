import type { SupportedLocale } from "@associations/schema";
import { Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { pickLocalizedText } from "@/platform/i18n";
import { helsinkiDateKey } from "@/platform/i18n/helsinki-time";
import { isInternalPath, toSafeLinkHref } from "./PartnerCarousel";

export interface CalendarEventItem {
  id: string;
  slug: string;
  titleSv: string;
  titleEn: string | null;
  titleFi: string | null;
  eventDateStart: Date | string | number;
  titleShine?: boolean;
  redirectLink?: string | null;
}

const WEEKDAYS: Record<SupportedLocale, string[]> = {
  sv: ["Mån", "Tis", "Ons", "Tor", "Fre", "Lör", "Sön"],
  en: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
  fi: ["Ma", "Ti", "Ke", "To", "Pe", "La", "Su"],
};

function formatDateKey(year: number, monthIndex: number, day: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function formatHelsinkiTime(value: Date | string | number, locale: SupportedLocale): string {
  return new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "Europe/Helsinki",
  }).format(new Date(value));
}

interface CalendarCell {
  key: string;
  day: number;
  inCurrentMonth: boolean;
  colIndex: number;
}

export function EventCalendar({
  events,
  nowMs,
  locale,
  titleShineEnabled,
}: {
  events: CalendarEventItem[];
  nowMs: number;
  locale: SupportedLocale;
  titleShineEnabled: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const todayKey = useMemo(() => helsinkiDateKey(nowMs), [nowMs]);
  const [cursor, setCursor] = useState(() => {
    const [y, m] = todayKey.split("-").map(Number);
    return new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, 15));
  });
  const [pinnedKey, setPinnedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!pinnedKey) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setPinnedKey(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPinnedKey(null);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [pinnedKey]);

  const year = cursor.getUTCFullYear();
  const month = cursor.getUTCMonth();

  const eventsByDay = useMemo(() => {
    const map = new Map<string, CalendarEventItem[]>();
    for (const ev of events) {
      const key = helsinkiDateKey(new Date(ev.eventDateStart));
      const existing = map.get(key) ?? [];
      existing.push(ev);
      map.set(key, existing);
    }
    return map;
  }, [events]);

  const monthLabel = new Intl.DateTimeFormat(locale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(cursor);

  const cells = useMemo<CalendarCell[]>(() => {
    const firstDayOffset = (new Date(Date.UTC(year, month, 1)).getUTCDay() + 6) % 7; // Monday = 0
    const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const prevMonthDate = new Date(Date.UTC(year, month, 0));
    const prevYear = prevMonthDate.getUTCFullYear();
    const prevMonth = prevMonthDate.getUTCMonth();
    const daysInPrevMonth = prevMonthDate.getUTCDate();
    const nextMonthDate = new Date(Date.UTC(year, month + 1, 1));
    const nextYear = nextMonthDate.getUTCFullYear();
    const nextMonth = nextMonthDate.getUTCMonth();

    const list: CalendarCell[] = [];
    for (let i = firstDayOffset - 1; i >= 0; i--) {
      const d = daysInPrevMonth - i;
      list.push({
        key: formatDateKey(prevYear, prevMonth, d),
        day: d,
        inCurrentMonth: false,
        colIndex: list.length % 7,
      });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      list.push({
        key: formatDateKey(year, month, d),
        day: d,
        inCurrentMonth: true,
        colIndex: list.length % 7,
      });
    }
    const trailingCount = (7 - (list.length % 7)) % 7;
    for (let d = 1; d <= trailingCount; d++) {
      list.push({
        key: formatDateKey(nextYear, nextMonth, d),
        day: d,
        inCurrentMonth: false,
        colIndex: list.length % 7,
      });
    }
    return list;
  }, [year, month]);

  const handlePrevMonth = () => {
    setPinnedKey(null);
    setCursor(new Date(Date.UTC(year, month - 1, 15)));
  };

  const handleNextMonth = () => {
    setPinnedKey(null);
    setCursor(new Date(Date.UTC(year, month + 1, 15)));
  };

  return (
    <div ref={containerRef} className="assoc-home__calendar legacy-calendar">
      <div className="legacy-calendar__header">
        <button
          type="button"
          onClick={handlePrevMonth}
          className="legacy-calendar__arrow legacy-calendar__arrow--prev"
          aria-label={
            locale === "en"
              ? "Previous month"
              : locale === "fi"
                ? "Edellinen kuukausi"
                : "Föregående månad"
          }
        />
        <div className="legacy-calendar__title">{monthLabel}</div>
        <button
          type="button"
          onClick={handleNextMonth}
          className="legacy-calendar__arrow"
          aria-label={
            locale === "en" ? "Next month" : locale === "fi" ? "Seuraava kuukausi" : "Nästa månad"
          }
        />
      </div>

      <div>
        <div className="legacy-calendar__week">
          {WEEKDAYS[locale].map((wd) => (
            <div key={wd} className="legacy-calendar__weekday">
              {wd}
            </div>
          ))}
        </div>

        <div className="legacy-calendar__days">
          {cells.map((cell) => {
            const dayEvents = eventsByDay.get(cell.key) ?? [];
            const hasEvents = dayEvents.length > 0;
            const hasShine = titleShineEnabled && dayEvents.some((ev) => Boolean(ev.titleShine));
            const isToday = cell.key === todayKey;
            const isPinned = cell.key === pinnedKey;

            let btnClass = "legacy-calendar__day-btn";
            if (!cell.inCurrentMonth) {
              btnClass += " legacy-calendar__day-btn--muted";
            }
            if (isToday) {
              btnClass += " legacy-calendar__day-btn--today";
            }
            if (hasShine) {
              btnClass += " legacy-calendar__day-btn--event calendar-eventday-shine";
            } else if (hasEvents) {
              btnClass += " legacy-calendar__day-btn--event";
            }

            const popupAlignClass =
              cell.colIndex === 0
                ? "legacy-calendar__popup--left"
                : cell.colIndex === 6
                  ? "legacy-calendar__popup--right"
                  : "";

            const singleEvent = dayEvents.length === 1 ? dayEvents[0] : null;
            const singleSafeRedirect = singleEvent
              ? toSafeLinkHref(singleEvent.redirectLink)
              : null;

            return (
              <div key={cell.key} className={`legacy-calendar__day${isPinned ? " is-open" : ""}`}>
                {singleEvent ? (
                  singleSafeRedirect ? (
                    isInternalPath(singleSafeRedirect) ? (
                      <Link
                        to={singleSafeRedirect as string}
                        className={btnClass}
                        aria-current={isToday ? "date" : undefined}
                      >
                        {cell.day}
                      </Link>
                    ) : (
                      <a
                        href={singleSafeRedirect}
                        className={btnClass}
                        aria-current={isToday ? "date" : undefined}
                      >
                        {cell.day}
                      </a>
                    )
                  ) : (
                    <Link
                      to="/events/$slug"
                      params={{ slug: singleEvent.slug }}
                      className={btnClass}
                      aria-current={isToday ? "date" : undefined}
                    >
                      {cell.day}
                    </Link>
                  )
                ) : hasEvents ? (
                  <button
                    type="button"
                    onClick={() => setPinnedKey(isPinned ? null : cell.key)}
                    className={btnClass}
                    aria-current={isToday ? "date" : undefined}
                    aria-expanded={isPinned}
                  >
                    {cell.day}
                  </button>
                ) : (
                  <span className={btnClass} aria-current={isToday ? "date" : undefined}>
                    {cell.day}
                  </span>
                )}

                {hasEvents ? (
                  <div className={`legacy-calendar__popup ${popupAlignClass}`}>
                    <div className="legacy-calendar__popup-inner">
                      {dayEvents.map((ev) => {
                        const title = pickLocalizedText(
                          { sv: ev.titleSv, en: ev.titleEn, fi: ev.titleFi },
                          locale,
                        );
                        const time = formatHelsinkiTime(ev.eventDateStart, locale);
                        const linkContent = (
                          <>
                            <span className="block">{time}</span>
                            <span
                              className={
                                ev.titleShine && titleShineEnabled
                                  ? "title-shine font-semibold"
                                  : ""
                              }
                            >
                              {title}
                            </span>
                          </>
                        );
                        const safeRedirect = toSafeLinkHref(ev.redirectLink);
                        return safeRedirect ? (
                          isInternalPath(safeRedirect) ? (
                            <Link
                              key={ev.id}
                              to={safeRedirect as string}
                              className="legacy-calendar__popup-link"
                            >
                              {linkContent}
                            </Link>
                          ) : (
                            <a
                              key={ev.id}
                              href={safeRedirect}
                              className="legacy-calendar__popup-link"
                            >
                              {linkContent}
                            </a>
                          )
                        ) : (
                          <Link
                            key={ev.id}
                            to="/events/$slug"
                            params={{ slug: ev.slug }}
                            className="legacy-calendar__popup-link"
                          >
                            {linkContent}
                          </Link>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
