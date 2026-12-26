import { formatHelsinkiDateTimeDot, HELSINKI_TIME_ZONE } from "@/platform/i18n/helsinki-time";

type DurationUnit = "year" | "month" | "week" | "day" | "hour" | "minute";

const DURATION_UNITS: Array<{ unit: DurationUnit; ms: number }> = [
  { unit: "year", ms: 365 * 24 * 60 * 60 * 1000 },
  { unit: "month", ms: 30 * 24 * 60 * 60 * 1000 },
  { unit: "week", ms: 7 * 24 * 60 * 60 * 1000 },
  { unit: "day", ms: 24 * 60 * 60 * 1000 },
  { unit: "hour", ms: 60 * 60 * 1000 },
  { unit: "minute", ms: 60 * 1000 },
];

const DURATION_LABELS: Record<"sv" | "en" | "fi", Record<DurationUnit, [string, string]>> = {
  sv: {
    year: ["år", "år"],
    month: ["månad", "månader"],
    week: ["vecka", "veckor"],
    day: ["dag", "dagar"],
    hour: ["timme", "timmar"],
    minute: ["minut", "minuter"],
  },
  en: {
    year: ["year", "years"],
    month: ["month", "months"],
    week: ["week", "weeks"],
    day: ["day", "days"],
    hour: ["hour", "hours"],
    minute: ["minute", "minutes"],
  },
  fi: {
    year: ["vuosi", "vuotta"],
    month: ["kuukausi", "kuukautta"],
    week: ["viikko", "viikkoa"],
    day: ["päivä", "päivää"],
    hour: ["tunti", "tuntia"],
    minute: ["minuutti", "minuuttia"],
  },
};

/**
 * Formats a duration using the two largest non-zero units (matching Django's
 * `timesince` / `timeuntil` filters, e.g. "10 månader, 1 vecka").
 */
export function formatRelativeDuration(diffMs: number, locale: "sv" | "en" | "fi"): string {
  const absMs = Math.max(0, Math.abs(diffMs));
  const labels = DURATION_LABELS[locale] ?? DURATION_LABELS.sv;
  let remaining = absMs;
  const parts: string[] = [];

  for (const { unit, ms } of DURATION_UNITS) {
    if (remaining >= ms) {
      const value = Math.floor(remaining / ms);
      remaining -= value * ms;
      const [singular, plural] = labels[unit];
      parts.push(`${value} ${value === 1 ? singular : plural}`);
      if (parts.length === 2) {
        break;
      }
    }
  }

  if (parts.length === 0) {
    const [, plural] = labels.minute;
    return `0 ${plural}`;
  }
  return parts.join(", ");
}

/**
 * Parses a stored `preferences_json` value into primitive answers only. Unknown
 * keys are filtered later against the configured fields, and malformed values
 * fall back to an empty map so raw JSON can never be merged into saved answers.
 */
export function parseStoredPreferenceRecord(
  rawJson: string,
): Record<string, string | boolean | number> {
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const result: Record<string, string | boolean | number> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "string" || typeof value === "boolean" || typeof value === "number") {
        result[key] = value;
      }
    }
    return result;
  } catch {
    return {};
  }
}

const HTML_ENTITY_MAP: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  aring: "å",
  Aring: "Å",
  auml: "ä",
  Auml: "Ä",
  ouml: "ö",
  Ouml: "Ö",
  ndash: "-",
  mdash: "-",
};

/**
 * Produces a plain-text excerpt truncated by word count, matching legacy Django's
 * `content|safe|striptags|truncatewords_html:"20"` on the events list.
 */
export function buildEventExcerpt(raw: string | null | undefined, maxWords = 20): string {
  if (!raw) return "";
  const withoutBlocks = raw
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ");
  const stripped = withoutBlocks.replace(/<[^>]+>/g, " ");
  const decoded = stripped.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity: string) => {
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    if (entity.startsWith("#")) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    return HTML_ENTITY_MAP[entity] ?? match;
  });
  const words = decoded.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "";
  if (words.length <= maxWords) return words.join(" ");
  return `${words.slice(0, maxWords).join(" ")}...`;
}

/**
 * Formats an event registration deadline in Europe/Helsinki as `D.M.YYYY HH:MM`.
 */
export function formatRegistrationDeadline(value: Date | string): string {
  return formatHelsinkiDateTimeDot(value, { pad: false });
}

/**
 * Formats an event start date/time in Europe/Helsinki with weekday and dotted date
 * (parity with Django `event.event_date_start|date:"l j.n.Y H:i"`).
 */
export function formatEventStartDateTime(value: Date | string, locale: "sv" | "en" | "fi"): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const bcp47 = locale === "en" ? "en-GB" : locale === "fi" ? "fi-FI" : "sv-FI";
  const weekday = new Intl.DateTimeFormat(bcp47, {
    weekday: "long",
    timeZone: HELSINKI_TIME_ZONE,
  }).format(date);
  return `${weekday} ${formatHelsinkiDateTimeDot(date, { pad: false })}`;
}

/**
 * Legacy Django parity (`events/models.py::Event.exclude_indexing` & `in_past_event_list`):
 * event detail pages emit `<meta name="robots" content="noindex">` once they ended strictly
 * more than 7 days ago, except for the 5 newest published past events which remain linked
 * from the past-events list on `/events`.
 */
export const EVENT_INDEXING_GRACE_PERIOD_DAYS = 7;
export const EVENT_INDEXING_GRACE_PERIOD_MS =
  EVENT_INDEXING_GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000;
export const PAST_EVENTS_INDEXABLE_COUNT = 5;

function toEpochMs(value: Date | string | number): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return value;
  return new Date(value).getTime();
}

/**
 * Returns true when an event ended strictly more than the 7-day grace period ago
 * (matching legacy Django `self.event_date_end + timedelta(days=7) < now()`).
 */
export function isEventPastIndexingGracePeriod(
  eventDateEnd: Date | string | number,
  now: Date | number = Date.now(),
): boolean {
  const endMs = toEpochMs(eventDateEnd);
  const nowMs = now instanceof Date ? now.getTime() : now;
  if (!Number.isFinite(endMs) || !Number.isFinite(nowMs)) return false;
  return endMs + EVENT_INDEXING_GRACE_PERIOD_MS < nowMs;
}

/**
 * Determines whether an event detail page should emit `<meta name="robots" content="noindex">`.
 * Returns true only when the event ended more than 7 days ago and is not among the 5 newest
 * published past events.
 */
export function shouldExcludeEventFromIndexing(
  eventDateEnd: Date | string | number,
  options: {
    inPastEventList: boolean;
    now?: Date | number;
  },
): boolean {
  if (options.inPastEventList) return false;
  return isEventPastIndexingGracePeriod(eventDateEnd, options.now);
}

export const AUTO_OPEN_MAX_DELAY_MS = 10 * 60 * 1000;
export const AUTO_OPEN_SAFETY_BUFFER_MS = 150;

/**
 * Computes the delay (in ms) before auto-refreshing an event page when
 * registration opens within the next 10 minutes. Accounts for bounded edge
 * cache age (`cacheMaxAgeMs`) using `clientNowMs - state.nowMs` clamped to
 * `[0, cacheMaxAgeMs]` so cached responses open on time while skewed client
 * clocks cannot trigger premature refresh loops.
 */
export function computeRegistrationAutoOpenDelayMs(
  state: {
    canRegisterNow: boolean;
    nextSignupTime: Date | string | null;
    nowMs: number;
    cacheMaxAgeMs?: number;
  },
  clientNowMs: number = Date.now(),
): number | null {
  if (state.canRegisterNow || !state.nextSignupTime) {
    return null;
  }
  const openMs = toEpochMs(state.nextSignupTime);
  if (!Number.isFinite(openMs) || !Number.isFinite(state.nowMs)) {
    return null;
  }
  const serverRemainingMs = openMs - state.nowMs;
  if (serverRemainingMs <= 0) {
    return null;
  }
  const maxCacheAgeMs =
    typeof state.cacheMaxAgeMs === "number" && Number.isFinite(state.cacheMaxAgeMs)
      ? Math.max(0, state.cacheMaxAgeMs)
      : 0;
  const estimatedCacheAgeMs =
    maxCacheAgeMs > 0 && Number.isFinite(clientNowMs)
      ? Math.max(0, Math.min(maxCacheAgeMs, clientNowMs - state.nowMs))
      : 0;
  const remainingMs = openMs - (state.nowMs + estimatedCacheAgeMs);
  if (remainingMs <= 0) {
    return serverRemainingMs <= AUTO_OPEN_MAX_DELAY_MS ? AUTO_OPEN_SAFETY_BUFFER_MS : null;
  }
  if (remainingMs > AUTO_OPEN_MAX_DELAY_MS) {
    return null;
  }
  return remainingMs + AUTO_OPEN_SAFETY_BUFFER_MS;
}
