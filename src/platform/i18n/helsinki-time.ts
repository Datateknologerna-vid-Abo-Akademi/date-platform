export const HELSINKI_TIME_ZONE = "Europe/Helsinki";

export interface HelsinkiDateTimeParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const HELSINKI_PARTS_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  timeZone: HELSINKI_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export function helsinkiParts(value: Date): HelsinkiDateTimeParts {
  const parts = HELSINKI_PARTS_FORMATTER.formatToParts(value);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);
  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: read("hour"),
    minute: read("minute"),
    second: read("second"),
  };
}

function toValidDate(value: Date | string | number): Date | null {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Formats a timestamp in Europe/Helsinki as `DD.MM.YYYY` (default) or `D.M.YYYY`. */
export function formatHelsinkiDateDot(
  value: Date | string | number,
  options?: { pad?: boolean },
): string {
  const date = toValidDate(value);
  if (!date) return "";
  const parts = helsinkiParts(date);
  const usePad = options?.pad ?? true;
  const day = usePad ? pad(parts.day) : String(parts.day);
  const month = usePad ? pad(parts.month) : String(parts.month);
  return `${day}.${month}.${parts.year}`;
}

/**
 * Formats a timestamp in Europe/Helsinki with dotted day/month:
 * - default: `DD.MM.YYYY HH:MM`
 * - `{ pad: false }`: `D.M.YYYY HH:MM`
 * - `{ pad: false, includeYear: false }`: `D.M HH:MM`
 * - `{ pad: false, includeSeconds: true }`: `D.M.YYYY HH:MM:SS`
 */
export function formatHelsinkiDateTimeDot(
  value: Date | string | number,
  options?: { pad?: boolean; includeYear?: boolean; includeSeconds?: boolean },
): string {
  const date = toValidDate(value);
  if (!date) return "";
  const parts = helsinkiParts(date);
  const usePad = options?.pad ?? true;
  const includeYear = options?.includeYear ?? true;
  const includeSeconds = options?.includeSeconds ?? false;
  const day = usePad ? pad(parts.day) : String(parts.day);
  const month = usePad ? pad(parts.month) : String(parts.month);
  const datePart = includeYear ? `${day}.${month}.${parts.year}` : `${day}.${month}`;
  const timePart = includeSeconds
    ? `${pad(parts.hour)}:${pad(parts.minute)}:${pad(parts.second)}`
    : `${pad(parts.hour)}:${pad(parts.minute)}`;
  return `${datePart} ${timePart}`;
}

/** Formats a timestamp in Europe/Helsinki as `YYYY-MM-DD HH:MM`. */
export function formatHelsinkiIsoDateTime(value: Date | string | number): string {
  const date = toValidDate(value);
  if (!date) return "";
  const parts = helsinkiParts(date);
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)} ${pad(parts.hour)}:${pad(parts.minute)}`;
}

/** Formats a timestamp's 24-hour clock time in Europe/Helsinki for the given locale. */
export function formatHelsinkiTime(value: Date | string | number, locale: string): string {
  const date = toValidDate(value);
  if (!date) return "";
  return new Intl.DateTimeFormat(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: HELSINKI_TIME_ZONE,
  }).format(date);
}

/** Formats a calendar date in Europe/Helsinki using locale-appropriate numeric conventions. */
export function formatHelsinkiLocaleDate(
  value: Date | string | number,
  locale: "sv" | "en" | "fi",
): string {
  const date = toValidDate(value);
  if (!date) return "";
  const bcp47 = locale === "en" ? "en-GB" : locale === "fi" ? "fi-FI" : "sv-FI";
  return date.toLocaleDateString(bcp47, { timeZone: HELSINKI_TIME_ZONE });
}

export function helsinkiDateKey(value: Date | string | number): string {
  const parts = helsinkiParts(new Date(value));
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
}

export function helsinkiDateAndMinutes(value: Date): { dayKey: string; minutes: number } {
  const parts = helsinkiParts(value);
  return {
    dayKey: `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`,
    minutes: parts.hour * 60 + parts.minute,
  };
}

/** Converts a Helsinki wall-clock `datetime-local` value to the UTC ISO string the server stores. */
export function helsinkiLocalToIso(local: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(local.trim());
  if (!match) return "";
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] !== undefined ? Number(match[6]) : 0;
  if (
    !Number.isFinite(year) ||
    !Number.isFinite(month) ||
    !Number.isFinite(day) ||
    !Number.isFinite(hour) ||
    !Number.isFinite(minute) ||
    !Number.isFinite(second) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    return "";
  }
  const target = Date.UTC(year, month - 1, day, hour, minute, second);
  const check = new Date(target);
  if (
    !Number.isFinite(target) ||
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return "";
  }
  let guess = target;
  for (let attempt = 0; attempt < 2; attempt++) {
    const parts = helsinkiParts(new Date(guess));
    const localAsUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      second,
    );
    guess += target - localAsUtc;
  }
  const resolved = new Date(guess);
  return Number.isFinite(resolved.getTime()) ? resolved.toISOString() : "";
}

/**
 * Parses a Helsinki wall-clock `datetime-local` value into a validated UTC ISO
 * string, returning `null` for empty or malformed inputs.
 */
export function parseHelsinkiLocalToIso(value: string): string | null {
  try {
    const iso = helsinkiLocalToIso(value);
    if (!iso) return null;
    return Number.isNaN(new Date(iso).getTime()) ? null : iso;
  } catch {
    return null;
  }
}
