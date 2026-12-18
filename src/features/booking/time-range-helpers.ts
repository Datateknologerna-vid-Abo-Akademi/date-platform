import { HELSINKI_TIME_ZONE, helsinkiDateKey, helsinkiParts } from "@/platform/i18n/helsinki-time";

export interface BookingTimeRangeValue {
  /** Local Helsinki date, `YYYY-MM-DD`. */
  date: string;
  /** Local Helsinki time, `HH:mm`. */
  startTime: string;
  /** Local Helsinki time, `HH:mm`. */
  endTime: string;
  overnight: boolean;
  multiDay: boolean;
  /** Local Helsinki end date when `multiDay` is set. */
  endDate: string;
}

export const EMPTY_BOOKING_RANGE: BookingTimeRangeValue = {
  date: "",
  startTime: "",
  endTime: "",
  overnight: false,
  multiDay: false,
  endDate: "",
};

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export function addDays(date: string, days: number): string {
  const [year = 0, month = 0, day = 0] = date.split("-").map(Number);
  if (!year || !month || !day) return "";
  const next = new Date(Date.UTC(year, month - 1, day + days));
  return `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`;
}

export function bookingRangeLocals(value: BookingTimeRangeValue): {
  startsAtLocal: string;
  endsAtLocal: string;
} {
  const isEndOfDay = value.endTime === "24:00";
  const normalizedEndTime = isEndOfDay ? "00:00" : value.endTime;
  const endDay = value.multiDay
    ? isEndOfDay
      ? addDays(value.endDate || value.date, 1)
      : value.endDate || value.date
    : value.overnight || isEndOfDay
      ? addDays(value.date, 1)
      : value.date;
  return {
    startsAtLocal: value.date && value.startTime ? `${value.date}T${value.startTime}` : "",
    endsAtLocal: endDay && normalizedEndTime ? `${endDay}T${normalizedEndTime}` : "",
  };
}

/** Rebuilds the form state from stored UTC timestamps. */
export function bookingRangeFromIso(
  startsAt: Date | string,
  endsAt: Date | string,
): BookingTimeRangeValue {
  const start = helsinkiParts(new Date(startsAt));
  const end = helsinkiParts(new Date(endsAt));
  const date = helsinkiDateKey(new Date(startsAt));
  const endDate = helsinkiDateKey(new Date(endsAt));
  const sameDay = endDate === date;
  const nextDay = Boolean(date) && endDate === addDays(date, 1);
  return {
    date,
    startTime: `${pad(start.hour)}:${pad(start.minute)}`,
    endTime: `${pad(end.hour)}:${pad(end.minute)}`,
    overnight: nextDay,
    multiDay: !sameDay && !nextDay,
    endDate: sameDay ? date : endDate,
  };
}

export function formatBookingRange(start: Date, end: Date, locale: string, showStartDate = true) {
  const date = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    month: "numeric",
    year: "numeric",
    timeZone: HELSINKI_TIME_ZONE,
  });
  const time = new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: HELSINKI_TIME_ZONE,
  });
  const from = date.format(start);
  const to = date.format(end);
  return `${showStartDate ? `${from} ` : ""}${time.format(start)} - ${from === to ? "" : `${to} `}${time.format(end)}`;
}
