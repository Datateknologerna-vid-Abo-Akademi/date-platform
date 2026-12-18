import type { SupportedLocale } from "@associations/schema";
import { getActiveLocale } from "@/platform/i18n";
import { HELSINKI_TIME_ZONE, helsinkiLocalToIso } from "@/platform/i18n/helsinki-time";

const DATE_TIME_FORMATTERS: Record<SupportedLocale, Intl.DateTimeFormat> = {
  sv: new Intl.DateTimeFormat("sv-SE", {
    timeZone: HELSINKI_TIME_ZONE,
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }),
  en: new Intl.DateTimeFormat("en-GB", {
    timeZone: HELSINKI_TIME_ZONE,
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }),
  fi: new Intl.DateTimeFormat("fi-FI", {
    timeZone: HELSINKI_TIME_ZONE,
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }),
};

const DATE_FORMATTERS: Record<SupportedLocale, Intl.DateTimeFormat> = {
  sv: new Intl.DateTimeFormat("sv-SE", {
    timeZone: HELSINKI_TIME_ZONE,
    year: "numeric",
    month: "short",
    day: "numeric",
  }),
  en: new Intl.DateTimeFormat("en-GB", {
    timeZone: HELSINKI_TIME_ZONE,
    year: "numeric",
    month: "short",
    day: "numeric",
  }),
  fi: new Intl.DateTimeFormat("fi-FI", {
    timeZone: HELSINKI_TIME_ZONE,
    year: "numeric",
    month: "short",
    day: "numeric",
  }),
};

/**
 * Formatting helpers shared by admin list and change views. Always render in
 * Europe/Helsinki using the active admin locale so server and client output match.
 */
export function formatAdminDateTime(
  value: Date | string,
  withTime = true,
  locale: SupportedLocale = getActiveLocale(),
): string {
  return (withTime ? DATE_TIME_FORMATTERS[locale] : DATE_FORMATTERS[locale]).format(
    new Date(value),
  );
}

export function formatAdminDate(
  value: Date | string,
  locale: SupportedLocale = getActiveLocale(),
): string {
  return DATE_FORMATTERS[locale].format(new Date(value));
}

/** Value accepted by the native date/time picker and datetime-local inputs. */
export function toAdminDateTimeInput(value: Date | string): string {
  return new Date(value)
    .toLocaleString("sv-SE", { timeZone: HELSINKI_TIME_ZONE })
    .replace(" ", "T")
    .slice(0, 16);
}

const DATE_INPUT_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function helsinkiDayBoundaryMs(date: string, nextDayStart: boolean): number | null {
  const match = DATE_INPUT_RE.exec(date);
  if (!match) return null;
  let year = Number(match[1]);
  let month = Number(match[2]);
  let day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  if (nextDayStart) {
    const next = new Date(Date.UTC(year, month - 1, day + 1));
    year = next.getUTCFullYear();
    month = next.getUTCMonth() + 1;
    day = next.getUTCDate();
  }
  const pad = (n: number) => String(n).padStart(2, "0");
  const iso = helsinkiLocalToIso(`${year}-${pad(month)}-${pad(day)}T00:00:00`);
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

/** Start of a Helsinki calendar day as a UTC ISO string. */
export function helsinkiDayStartIso(date: string): string | undefined {
  const ms = helsinkiDayBoundaryMs(date, false);
  return ms === null ? undefined : new Date(ms).toISOString();
}

/** Inclusive end of a Helsinki calendar day as a UTC ISO string. */
export function helsinkiDayEndIso(date: string): string | undefined {
  const nextStart = helsinkiDayBoundaryMs(date, true);
  return nextStart === null ? undefined : new Date(nextStart - 1).toISOString();
}
