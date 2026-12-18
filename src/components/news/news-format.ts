import type { SupportedLocale } from "@associations/schema";

const NEWS_DATE_TIME_FORMATTERS: Record<SupportedLocale, Intl.DateTimeFormat> = {
  sv: new Intl.DateTimeFormat("sv-FI", {
    timeZone: "Europe/Helsinki",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }),
  fi: new Intl.DateTimeFormat("fi-FI", {
    timeZone: "Europe/Helsinki",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }),
  en: new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Helsinki",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }),
};

const EN_SHORT_MONTH_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "short",
  timeZone: "Europe/Helsinki",
});

const EN_TIME_12H_FORMATTER = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
  timeZone: "Europe/Helsinki",
});

function readPart(parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): string {
  return parts.find((item) => item.type === type)?.value ?? "";
}

/**
 * Formats publication timestamps with the legacy Django locale formats:
 * Swedish `j F Y H:i`, English `N j, Y, P`, Finnish `j. E Y kello G.i`.
 */
export function formatNewsPublishedAt(value: Date | string, locale: SupportedLocale): string {
  const date = value instanceof Date ? value : new Date(value);
  const parts = NEWS_DATE_TIME_FORMATTERS[locale].formatToParts(date);
  const day = readPart(parts, "day");
  const year = readPart(parts, "year");

  if (locale === "en") {
    const monthShort = EN_SHORT_MONTH_FORMATTER.format(date).replace(/\.$/, "");
    const hourParts = EN_TIME_12H_FORMATTER.formatToParts(date);
    const hour12 = readPart(hourParts, "hour");
    const minute12 = readPart(hourParts, "minute");
    const dayPeriod = readPart(hourParts, "dayPeriod");
    const period =
      dayPeriod === "PM" ? "p.m." : dayPeriod === "AM" ? "a.m." : dayPeriod.toLowerCase();
    return `${monthShort}. ${day}, ${year}, ${hour12}:${minute12} ${period}`;
  }

  const monthName = readPart(parts, "month").toLowerCase();
  const hour = readPart(parts, "hour");
  const minute = readPart(parts, "minute");

  if (locale === "fi") {
    return `${day}. ${monthName} ${year} kello ${hour}.${minute}`;
  }
  return `${day} ${monthName} ${year} ${hour}:${minute}`;
}

export function getNewsSurfaceClass(isDarkSurface: boolean): string {
  return isDarkSurface
    ? "bg-[var(--assoc-primary-light)] text-[var(--assoc-surface-fg)]"
    : "assoc-light-panel bg-white text-[#202020]";
}
