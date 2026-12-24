import type { AssociationConfig, SupportedLocale } from "@associations/schema";
import { getD1CacheJson, setD1CacheJson } from "@/platform/cache/d1-cache";
import type { PlatformEnv } from "@/platform/env";

const LUNCHMENU_ORIGIN = "https://lunchmenu.fi";
export const LUNCH_CACHE_TTL_SECONDS = 300;
export const LUNCH_ERROR_CACHE_TTL_SECONDS = 60;
export const LUNCH_RETENTION_TTL_SECONDS = 60 * 60;
export const LUNCH_MAX_STALE_AGE_MS = LUNCH_RETENTION_TTL_SECONDS * 1000;
export const LUNCH_COLD_MISS_TIMEOUT_MS = 1200;
export const LUNCH_BACKGROUND_REFRESH_TIMEOUT_MS = 3000;
const MAX_UPSTREAM_COUNT = 10;
const MAX_RESTAURANTS = 12;
const MAX_ROWS_PER_LIST = 40;
const MAX_DIETS_PER_ROW = 16;

const nativeFetchReference = globalThis.fetch;
// biome-ignore lint/suspicious/noControlCharactersInRegex: intentional check to reject control characters in URLs
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;

export type LunchWidgetRowType = "meal" | "offer" | "sides";
export type LunchRestaurantMatcher = number | string;

export interface LunchWidgetRow {
  id: string;
  type: LunchWidgetRowType;
  food: string;
  details: string | null;
  price: string | null;
  inOffer: boolean;
  lateLunch: boolean;
  diets: Array<{ shorthand: string; description: string }>;
}

export interface LunchWidgetRestaurant {
  id: string;
  name: string;
  url: string | null;
  distance: string | null;
  hours: string | null;
  price: string | null;
  rows: LunchWidgetRow[];
  moreRows: LunchWidgetRow[];
  moreCount: number;
  moreText: string | null;
}

export interface LunchWidgetData {
  dayLabel: string | null;
  date: string | null;
  title: string | null;
  creditText: string | null;
  creditUrl: string | null;
  lateLunchLabel: string | null;
  emptyMessage: string | null;
  moreText: string | null;
  moreUrl: string | null;
  restaurants: LunchWidgetRestaurant[];
}

export interface LunchRestaurantFilterOptions {
  includeRestaurants?: readonly LunchRestaurantMatcher[];
  excludeRestaurants?: readonly LunchRestaurantMatcher[];
  count?: number;
}

export interface LoadAssociationLunchMenuOptions {
  waitUntil?: ((promise: Promise<unknown>) => void) | null;
  now?: number;
}

interface CachedLunchEnvelope {
  data: LunchWidgetData | null;
  dataFetchedAt: number | null;
  failedAt: number | null;
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const clampText = (raw: unknown, maxLength: number): string | null => {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed ? trimmed.slice(0, maxLength) : null;
};

/**
 * Ensures every link rendered by the lunch widget points strictly to `https://lunchmenu.fi`.
 * Rejects any other origin, scheme, credentials, control characters, or malformed URL.
 */
export function toSafeLunchMenuUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 1024 || CONTROL_CHAR_PATTERN.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.origin === LUNCHMENU_ORIGIN && !parsed.username && !parsed.password
      ? parsed.href
      : null;
  } catch {
    return null;
  }
}

const safeLunchUrl = (value: unknown): string | null =>
  typeof value === "string" ? toSafeLunchMenuUrl(value) : null;

function normalizeRows(rawRows: unknown, prefix: string): LunchWidgetRow[] {
  if (!Array.isArray(rawRows) || rawRows.length === 0) return [];
  const normalized: LunchWidgetRow[] = [];
  for (let i = 0; i < rawRows.length && normalized.length < MAX_ROWS_PER_LIST; i++) {
    const row = asRecord(rawRows[i]);
    if (!row) continue;
    const type = typeof row.type === "string" ? row.type.trim().toLowerCase() : "meal";
    if (type !== "meal" && type !== "offer" && type !== "sides") continue;

    const food = clampText(
      type === "offer"
        ? (row.name ?? row.food)
        : type === "sides"
          ? (row.text ?? row.food)
          : row.food,
      type === "offer" ? 240 : 600,
    );
    if (!food) continue;

    const diets: Array<{ shorthand: string; description: string }> = [];
    if (type === "meal" && Array.isArray(row.diets)) {
      for (const item of row.diets.slice(0, MAX_DIETS_PER_ROW)) {
        const diet = asRecord(item);
        const shorthand = clampText(diet?.shorthand, 24);
        if (shorthand)
          diets.push({ shorthand, description: clampText(diet?.description, 160) ?? "" });
      }
    }
    normalized.push({
      id: `${prefix}:${i}:${type}:${food.slice(0, 24)}`,
      type,
      food,
      details: type === "offer" ? clampText(row.details, 240) : null,
      price: type === "sides" ? null : clampText(row.price, 80),
      inOffer: type === "meal" && Boolean(row.in_offer),
      lateLunch: type === "meal" && Boolean(row.late_lunch),
      diets,
    });
  }
  return normalized;
}

/** Validates and normalizes a JSON payload from `lunchmenu.fi/api/v1/student-widget/`. */
export function parseLunchWidgetPayload(raw: unknown): LunchWidgetData | null {
  const data = asRecord(raw);
  if (!data) return null;
  if (data.restaurants != null && !Array.isArray(data.restaurants)) return null;

  const restaurants: LunchWidgetRestaurant[] = [];
  for (const item of (Array.isArray(data.restaurants) ? data.restaurants : []).slice(
    0,
    MAX_RESTAURANTS,
  )) {
    const r = asRecord(item);
    if (!r || (typeof r.id !== "number" && typeof r.id !== "string")) return null;
    const name = clampText(r.name, 160);
    if (!name) continue;
    const id = String(r.id).slice(0, 64);
    restaurants.push({
      id,
      name,
      url: safeLunchUrl(r.url),
      distance: clampText(r.distance, 80),
      hours: clampText(r.hours, 120),
      price: clampText(r.price, 80),
      rows: normalizeRows(r.rows, `${id}:main`),
      moreRows: normalizeRows(r.more_rows, `${id}:more`),
      moreCount:
        typeof r.more_count === "number" && Number.isInteger(r.more_count) && r.more_count >= 0
          ? r.more_count
          : 0,
      moreText: clampText(r.more_text, 160),
    });
  }

  const messages = asRecord(data.messages) ?? {};
  const more = asRecord(data.more) ?? {};
  return {
    dayLabel: clampText(data.day_label, 80),
    date: clampText(data.date, 120),
    title: clampText(messages.title, 120),
    creditText: clampText(messages.credit, 160),
    creditUrl: safeLunchUrl(data.credit_url) ?? safeLunchUrl(more.snippet_url),
    lateLunchLabel: clampText(messages.late_lunch, 80),
    emptyMessage: clampText(messages.none, 320),
    moreText: clampText(more.text, 160),
    moreUrl: safeLunchUrl(more.link_url) ?? safeLunchUrl(more.url),
    restaurants,
  };
}

const normalizeMatchers = (entries?: readonly LunchRestaurantMatcher[]): string[] =>
  entries?.length
    ? Array.from(new Set(entries.map((e) => String(e).trim().toLowerCase()).filter(Boolean)))
    : [];

/** Extracts the language-independent restaurant slug from a `lunchmenu.fi` URL. */
export function extractLunchRestaurantSlug(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).pathname.split("/").filter(Boolean).at(-1)?.trim().toLowerCase() || null;
  } catch {
    return null;
  }
}

/** Applies per-association include/exclude matchers (ID or URL slug) and count cap. */
export function filterLunchWidgetData(
  data: LunchWidgetData,
  options: LunchRestaurantFilterOptions,
): LunchWidgetData {
  const include = new Set(normalizeMatchers(options.includeRestaurants));
  const exclude = new Set(normalizeMatchers(options.excludeRestaurants));
  const matches = (r: LunchWidgetRestaurant, set: ReadonlySet<string>) =>
    set.has(r.id.trim().toLowerCase()) ||
    ((slug) => slug !== null && set.has(slug))(extractLunchRestaurantSlug(r.url));

  let restaurants = data.restaurants;
  if (include.size > 0) restaurants = restaurants.filter((r) => matches(r, include));
  if (exclude.size > 0) restaurants = restaurants.filter((r) => !matches(r, exclude));
  if (options.count !== undefined && options.count > 0)
    restaurants = restaurants.slice(0, options.count);
  return { ...data, restaurants };
}

function isCachedLunchEnvelope(raw: unknown): raw is CachedLunchEnvelope {
  const c = asRecord(raw);
  const validTs = (v: unknown) => v === null || (typeof v === "number" && Number.isFinite(v));
  return Boolean(
    c &&
      "data" in c &&
      (c.data === null || asRecord(c.data)) &&
      validTs(c.dataFetchedAt) &&
      validTs(c.failedAt),
  );
}

async function fetchLunchFromUpstream(
  association: AssociationConfig,
  locale: SupportedLocale,
  timeoutMs: number,
): Promise<LunchWidgetData> {
  const lunch = association.lunch;
  if (!lunch) throw new Error("Lunch configuration missing");
  const { lat, lng, count, includeRestaurants, excludeRestaurants } = lunch;
  const hasFilter =
    normalizeMatchers(includeRestaurants).length > 0 ||
    normalizeMatchers(excludeRestaurants).length > 0;

  const endpoint = new URL("/api/v1/student-widget/", LUNCHMENU_ORIGIN);
  endpoint.searchParams.set("lat", String(lat));
  endpoint.searchParams.set("lng", String(lng));
  endpoint.searchParams.set("lang", locale);
  endpoint.searchParams.set(
    "count",
    String(hasFilter ? MAX_UPSTREAM_COUNT : Math.min(MAX_UPSTREAM_COUNT, count)),
  );
  if (association.siteUrl) {
    try {
      const parsed = new URL(association.siteUrl);
      if (parsed.protocol === "https:" && parsed.host)
        endpoint.searchParams.set("source", `${parsed.host}/`);
    } catch {
      // Ignore malformed siteUrl.
    }
  }

  // Workers rejects `redirect: "error"` unless `fetch_redirect_error` is enabled;
  // `redirect: "manual"` plus rejecting any non-2xx enforces the same no-redirect guardrail.
  const response = await fetch(endpoint.toString(), {
    method: "GET",
    headers: { Accept: "application/json" },
    redirect: "manual",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`lunchmenu.fi returned ${response.status}`);
  }
  const normalized = parseLunchWidgetPayload(await response.json());
  if (!normalized) throw new Error("lunchmenu.fi returned unexpected payload");
  return filterLunchWidgetData(normalized, { includeRestaurants, excludeRestaurants, count });
}

/**
 * Loads student lunch menus from `lunchmenu.fi` server-side with D1-backed
 * stale-while-revalidate caching, a hard 1-hour stale ceiling, 60-second error
 * backoff, and a bounded cold-miss timeout so `/` stays fast and crawlable.
 */
export async function loadAssociationLunchMenu(
  env: Pick<PlatformEnv, "DB">,
  association: AssociationConfig,
  locale: SupportedLocale,
  options?: LoadAssociationLunchMenuOptions,
): Promise<LunchWidgetData | null> {
  if (!association.features.lunchWidget || !association.lunch) return null;
  if (import.meta.env.MODE === "test" && globalThis.fetch === nativeFetchReference) return null;

  const getNow = options?.now !== undefined ? () => options.now as number : () => Date.now();
  const now = getNow();
  const { lat, lng, count, includeRestaurants, excludeRestaurants } = association.lunch;
  const inc = normalizeMatchers(includeRestaurants).sort();
  const exc = normalizeMatchers(excludeRestaurants).sort();
  const filterKey =
    inc.length > 0 || exc.length > 0 ? `:in=${inc.join(",")}:ex=${exc.join(",")}` : "";
  const cacheKey = `lunch:student:v4:${association.id}:${locale}:${lat}:${lng}:${count}${filterKey}`;

  const writeEnvelope = (envelope: CachedLunchEnvelope, ttlSeconds: number, atMs: number) =>
    setD1CacheJson(
      env,
      cacheKey,
      envelope,
      Math.max(LUNCH_ERROR_CACHE_TTL_SECONDS, Math.ceil(ttlSeconds)),
      atMs,
    ).catch(() => undefined);

  const refresh = async (
    fallback: { data: LunchWidgetData | null; dataFetchedAt: number | null },
    timeoutMs: number,
  ): Promise<LunchWidgetData | null> => {
    try {
      const fresh = await fetchLunchFromUpstream(association, locale, timeoutMs);
      const fetchedAt = getNow();
      await writeEnvelope(
        { data: fresh, dataFetchedAt: fetchedAt, failedAt: null },
        LUNCH_RETENTION_TTL_SECONDS,
        fetchedAt,
      );
      return fresh;
    } catch {
      const failedAt = getNow();
      if (
        fallback.data &&
        fallback.dataFetchedAt !== null &&
        failedAt - fallback.dataFetchedAt < LUNCH_MAX_STALE_AGE_MS
      ) {
        const remainingSec = Math.ceil(
          (fallback.dataFetchedAt + LUNCH_MAX_STALE_AGE_MS - failedAt) / 1000,
        );
        await writeEnvelope(
          { data: fallback.data, dataFetchedAt: fallback.dataFetchedAt, failedAt },
          Math.min(LUNCH_RETENTION_TTL_SECONDS, remainingSec),
          failedAt,
        );
        return fallback.data;
      }
      await writeEnvelope(
        { data: null, dataFetchedAt: null, failedAt },
        LUNCH_ERROR_CACHE_TTL_SECONDS,
        failedAt,
      );
      return null;
    }
  };

  const rawCached = await getD1CacheJson<unknown>(env, cacheKey, now).catch(() => null);
  const cached = isCachedLunchEnvelope(rawCached) ? rawCached : null;
  if (cached) {
    const usable =
      cached.data &&
      cached.dataFetchedAt !== null &&
      now - cached.dataFetchedAt < LUNCH_MAX_STALE_AGE_MS
        ? { data: cached.data, dataFetchedAt: cached.dataFetchedAt }
        : null;
    const inErrorBackoff =
      cached.failedAt !== null && now - cached.failedAt < LUNCH_ERROR_CACHE_TTL_SECONDS * 1000;

    if (usable) {
      if (now - usable.dataFetchedAt < LUNCH_CACHE_TTL_SECONDS * 1000 || inErrorBackoff) {
        return usable.data;
      }
      if (options?.waitUntil) {
        options.waitUntil(refresh(usable, LUNCH_BACKGROUND_REFRESH_TIMEOUT_MS));
        return usable.data;
      }
      return refresh(usable, LUNCH_COLD_MISS_TIMEOUT_MS);
    }
    if (inErrorBackoff) return null;
  }

  return refresh({ data: null, dataFetchedAt: null }, LUNCH_COLD_MISS_TIMEOUT_MS);
}
