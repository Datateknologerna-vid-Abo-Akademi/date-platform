export const HELSINKI_TIME_ZONE = "Europe/Helsinki";

export interface HelsinkiDateTimeParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

const HELSINKI_PARTS_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  timeZone: HELSINKI_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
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
  };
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
