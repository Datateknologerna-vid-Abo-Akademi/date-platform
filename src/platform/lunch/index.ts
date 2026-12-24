import type { AssociationConfig, SupportedLocale } from "@associations/schema";
import { z } from "zod";
import type { PlatformEnv } from "@/platform/env";

const LUNCHMENU_ORIGIN = "https://lunchmenu.fi";
export const LUNCH_CACHE_TTL_SECONDS = 300;
export const LUNCH_ERROR_CACHE_TTL_SECONDS = 60;
export const LUNCH_KV_RETENTION_TTL_SECONDS = 60 * 60;
export const LUNCH_MAX_STALE_AGE_MS = LUNCH_KV_RETENTION_TTL_SECONDS * 1000;
export const LUNCH_COLD_MISS_TIMEOUT_MS = 1200;
export const LUNCH_BACKGROUND_REFRESH_TIMEOUT_MS = 3000;
const MAX_UPSTREAM_COUNT = 10;
const MAX_RESTAURANTS = 12;
const MAX_ROWS_PER_LIST = 40;
const MAX_DIETS_PER_ROW = 16;

const nativeFetchReference = globalThis.fetch;

// biome-ignore lint/suspicious/noControlCharactersInRegex: intentional check to reject control characters in URLs
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;

function clampText(raw: string | null | undefined, maxLength: number): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return trimmed.length > maxLength ? trimmed.slice(0, maxLength) : trimmed;
}

/**
 * Ensures every link rendered by the lunch widget points strictly to `https://lunchmenu.fi`.
 * Rejects any other origin, scheme, credentials, control characters, or malformed URL so
 * upstream data cannot inject unsafe links.
 */
export function toSafeLunchMenuUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 1024 || CONTROL_CHAR_PATTERN.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.origin !== LUNCHMENU_ORIGIN) return null;
    if (parsed.username || parsed.password) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function toSafeSourceParam(siteUrl: string | undefined): string | null {
  if (!siteUrl) return null;
  try {
    const parsed = new URL(siteUrl);
    if (parsed.protocol !== "https:" || !parsed.host) return null;
    return `${parsed.host}/`;
  } catch {
    return null;
  }
}

const LunchDietSchema = z.object({
  shorthand: z.string(),
  description: z.string().nullable().optional(),
});

/**
 * Permissive per-row schema matching `lunchmenu.fi/api/v1/student-widget/`:
 * - `type: "meal"` carries `food`, optional `price`, `in_offer`, `late_lunch`, `diets`
 * - `type: "offer"` carries `name` (not `food`), optional `price`, optional `details`
 * - `type: "sides"` carries `text` (not `food`)
 */
const RawLunchRowSchema = z.object({
  type: z.string().optional().default("meal"),
  food: z.string().nullable().optional(),
  name: z.string().nullable().optional(),
  text: z.string().nullable().optional(),
  details: z.string().nullable().optional(),
  price: z.string().nullable().optional(),
  in_offer: z.boolean().nullable().optional(),
  late_lunch: z.boolean().nullable().optional(),
  diets: z.array(LunchDietSchema).nullable().optional(),
});

const RawLunchRestaurantSchema = z.object({
  id: z.union([z.number(), z.string()]).transform((v) => String(v)),
  name: z.string(),
  url: z.string().nullable().optional(),
  distance: z.string().nullable().optional(),
  hours: z.string().nullable().optional(),
  price: z.string().nullable().optional(),
  rows: z.array(z.unknown()).nullable().optional().default([]),
  more_rows: z.array(z.unknown()).nullable().optional().default([]),
  more_count: z.number().int().nonnegative().nullable().optional(),
  more_text: z.string().nullable().optional(),
});

const RawLunchWidgetResponseSchema = z.object({
  day_label: z.string().nullable().optional(),
  date: z.string().nullable().optional(),
  restaurants: z.array(RawLunchRestaurantSchema).nullable().optional().default([]),
  more: z
    .object({
      url: z.string().nullable().optional(),
      link_url: z.string().nullable().optional(),
      text: z.string().nullable().optional(),
      snippet_url: z.string().nullable().optional(),
      snippet_text: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
  credit_url: z.string().nullable().optional(),
  messages: z
    .object({
      title: z.string().nullable().optional(),
      credit: z.string().nullable().optional(),
      late_lunch: z.string().nullable().optional(),
      none: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
});

export type LunchWidgetRowType = "meal" | "offer" | "sides";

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

function normalizeRows(
  rawRows: readonly unknown[] | null | undefined,
  prefix: string,
): LunchWidgetRow[] {
  if (!rawRows || rawRows.length === 0) return [];
  const normalized: LunchWidgetRow[] = [];
  for (
    let ordinal = 0;
    ordinal < rawRows.length && normalized.length < MAX_ROWS_PER_LIST;
    ordinal++
  ) {
    const parsed = RawLunchRowSchema.safeParse(rawRows[ordinal]);
    if (!parsed.success) continue;
    const row = parsed.data;
    const rawType = row.type.trim().toLowerCase();

    if (rawType === "offer") {
      const label = clampText(row.name ?? row.food, 240);
      if (!label) continue;
      normalized.push({
        id: `${prefix}:${ordinal}:offer:${label.slice(0, 24)}`,
        type: "offer",
        food: label,
        details: clampText(row.details, 240),
        price: clampText(row.price, 80),
        inOffer: false,
        lateLunch: false,
        diets: [],
      });
      continue;
    }

    if (rawType === "sides") {
      const text = clampText(row.text ?? row.food, 600);
      if (!text) continue;
      normalized.push({
        id: `${prefix}:${ordinal}:sides:${text.slice(0, 24)}`,
        type: "sides",
        food: text,
        details: null,
        price: null,
        inOffer: false,
        lateLunch: false,
        diets: [],
      });
      continue;
    }

    if (rawType !== "meal") continue;

    const food = clampText(row.food, 600);
    if (!food) continue;
    const diets: Array<{ shorthand: string; description: string }> = [];
    for (const diet of (row.diets ?? []).slice(0, MAX_DIETS_PER_ROW)) {
      const shorthand = clampText(diet.shorthand, 24);
      if (!shorthand) continue;
      diets.push({
        shorthand,
        description: clampText(diet.description, 160) ?? "",
      });
    }
    normalized.push({
      id: `${prefix}:${ordinal}:meal:${food.slice(0, 24)}`,
      type: "meal",
      food,
      details: null,
      price: clampText(row.price, 80),
      inOffer: Boolean(row.in_offer),
      lateLunch: Boolean(row.late_lunch),
      diets,
    });
  }
  return normalized;
}

/**
 * Validates and normalizes a raw JSON payload from `lunchmenu.fi/api/v1/student-widget/`.
 * Returns null if the payload does not match the expected structure.
 */
export function parseLunchWidgetPayload(raw: unknown): LunchWidgetData | null {
  const parsed = RawLunchWidgetResponseSchema.safeParse(raw);
  if (!parsed.success) return null;
  const data = parsed.data;
  const messages = data.messages ?? {};
  const restaurants: LunchWidgetRestaurant[] = [];

  for (const restaurant of (data.restaurants ?? []).slice(0, MAX_RESTAURANTS)) {
    const name = clampText(restaurant.name, 160);
    if (!name) continue;
    restaurants.push({
      id: restaurant.id.slice(0, 64),
      name,
      url: toSafeLunchMenuUrl(restaurant.url),
      distance: clampText(restaurant.distance, 80),
      hours: clampText(restaurant.hours, 120),
      price: clampText(restaurant.price, 80),
      rows: normalizeRows(restaurant.rows, `${restaurant.id}:main`),
      moreRows: normalizeRows(restaurant.more_rows, `${restaurant.id}:more`),
      moreCount: restaurant.more_count ?? 0,
      moreText: clampText(restaurant.more_text, 160),
    });
  }

  return {
    dayLabel: clampText(data.day_label, 80),
    date: clampText(data.date, 120),
    title: clampText(messages.title, 120),
    creditText: clampText(messages.credit, 160),
    creditUrl: toSafeLunchMenuUrl(data.credit_url) ?? toSafeLunchMenuUrl(data.more?.snippet_url),
    lateLunchLabel: clampText(messages.late_lunch, 80),
    emptyMessage: clampText(messages.none, 320),
    moreText: clampText(data.more?.text, 160),
    moreUrl: toSafeLunchMenuUrl(data.more?.link_url) ?? toSafeLunchMenuUrl(data.more?.url),
    restaurants,
  };
}

export type LunchRestaurantMatcher = number | string;

export interface LunchRestaurantFilterOptions {
  includeRestaurants?: readonly LunchRestaurantMatcher[];
  excludeRestaurants?: readonly LunchRestaurantMatcher[];
  count?: number;
}

function normalizeRestaurantMatchers(
  entries: readonly LunchRestaurantMatcher[] | undefined,
): string[] {
  if (!entries || entries.length === 0) return [];
  const seen = new Set<string>();
  for (const entry of entries) {
    const normalized = String(entry).trim().toLowerCase();
    if (normalized) seen.add(normalized);
  }
  return Array.from(seen);
}

/**
 * Extracts the language-independent restaurant slug from a `lunchmenu.fi` restaurant URL
 * (for example, `https://lunchmenu.fi/sv/lunchlistor/abo/aurum` -> `"aurum"`).
 */
export function extractLunchRestaurantSlug(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname.split("/").filter(Boolean);
    const last = segments.at(-1)?.trim().toLowerCase();
    return last || null;
  } catch {
    return null;
  }
}

function matchesLunchRestaurant(
  restaurant: LunchWidgetRestaurant,
  matchers: ReadonlySet<string>,
): boolean {
  if (matchers.has(restaurant.id.trim().toLowerCase())) return true;
  const slug = extractLunchRestaurantSlug(restaurant.url);
  return slug !== null && matchers.has(slug);
}

/**
 * Applies per-association allowlist (`includeRestaurants`), denylist (`excludeRestaurants`),
 * and `count` cap to a normalized lunch widget payload. Matchers accept either a
 * `lunchmenu.fi` numeric restaurant ID or its URL slug (case-insensitive).
 */
export function filterLunchWidgetData(
  data: LunchWidgetData,
  options: LunchRestaurantFilterOptions,
): LunchWidgetData {
  const includeList = normalizeRestaurantMatchers(options.includeRestaurants);
  const excludeList = normalizeRestaurantMatchers(options.excludeRestaurants);
  const includeSet = includeList.length > 0 ? new Set(includeList) : null;
  const excludeSet = excludeList.length > 0 ? new Set(excludeList) : null;

  let restaurants = data.restaurants;
  if (includeSet) {
    restaurants = restaurants.filter((restaurant) =>
      matchesLunchRestaurant(restaurant, includeSet),
    );
  }
  if (excludeSet) {
    restaurants = restaurants.filter(
      (restaurant) => !matchesLunchRestaurant(restaurant, excludeSet),
    );
  }
  if (options.count !== undefined && options.count > 0) {
    restaurants = restaurants.slice(0, options.count);
  }
  return { ...data, restaurants };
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

interface CachedLunchFallback {
  data: LunchWidgetData | null;
  dataFetchedAt: number | null;
}

function isCachedLunchEnvelope(raw: unknown): raw is CachedLunchEnvelope {
  if (!raw || typeof raw !== "object") return false;
  const candidate = raw as {
    data?: unknown;
    dataFetchedAt?: unknown;
    failedAt?: unknown;
  };
  if (!("data" in candidate)) return false;
  if (
    candidate.data !== null &&
    (typeof candidate.data !== "object" || Array.isArray(candidate.data))
  ) {
    return false;
  }
  if (
    candidate.dataFetchedAt !== null &&
    (typeof candidate.dataFetchedAt !== "number" || !Number.isFinite(candidate.dataFetchedAt))
  ) {
    return false;
  }
  if (
    candidate.failedAt !== null &&
    (typeof candidate.failedAt !== "number" || !Number.isFinite(candidate.failedAt))
  ) {
    return false;
  }
  return true;
}

async function writeLunchCacheEnvelope(
  env: Pick<PlatformEnv, "CACHE">,
  cacheKey: string,
  envelope: CachedLunchEnvelope,
  ttlSeconds: number,
): Promise<void> {
  try {
    await env.CACHE.put(cacheKey, JSON.stringify(envelope), {
      expirationTtl: Math.max(LUNCH_ERROR_CACHE_TTL_SECONDS, Math.ceil(ttlSeconds)),
    });
  } catch {
    // Cache writes are best-effort so KV errors never break homepage rendering.
  }
}

async function fetchAssociationLunchMenuFromUpstream(
  association: AssociationConfig,
  locale: SupportedLocale,
  timeoutMs: number,
): Promise<LunchWidgetData> {
  const lunch = association.lunch;
  if (!lunch) {
    throw new Error("Lunch configuration missing");
  }
  const { lat, lng, count, includeRestaurants, excludeRestaurants } = lunch;
  const hasFilter =
    normalizeRestaurantMatchers(includeRestaurants).length > 0 ||
    normalizeRestaurantMatchers(excludeRestaurants).length > 0;
  const endpoint = new URL("/api/v1/student-widget/", LUNCHMENU_ORIGIN);
  endpoint.searchParams.set("lat", String(lat));
  endpoint.searchParams.set("lng", String(lng));
  endpoint.searchParams.set("lang", locale);
  // Fetch up to the upstream max when filtering so allowlists/denylists still
  // yield up to `count` matching restaurants.
  const upstreamCount = hasFilter ? MAX_UPSTREAM_COUNT : Math.min(MAX_UPSTREAM_COUNT, count);
  endpoint.searchParams.set("count", String(upstreamCount));
  const source = toSafeSourceParam(association.siteUrl);
  if (source) {
    endpoint.searchParams.set("source", source);
  }
  const response = await fetch(endpoint.toString(), {
    method: "GET",
    headers: { Accept: "application/json" },
    // Cloudflare Workers rejects `redirect: "error"` unless `fetch_redirect_error` is enabled.
    // Using `redirect: "manual"` plus rejecting any non-2xx status enforces the same
    // no-redirect SSRF guardrail across all Workers runtimes.
    redirect: "manual",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (response.status < 200 || response.status >= 300) {
    throw new Error(`lunchmenu.fi returned ${response.status}`);
  }
  const json: unknown = await response.json();
  const normalized = parseLunchWidgetPayload(json);
  if (!normalized) {
    throw new Error("lunchmenu.fi returned unexpected payload");
  }
  return filterLunchWidgetData(normalized, {
    includeRestaurants,
    excludeRestaurants,
    count,
  });
}

async function refreshLunchMenuCache(
  env: Pick<PlatformEnv, "CACHE">,
  cacheKey: string,
  association: AssociationConfig,
  locale: SupportedLocale,
  fallback: CachedLunchFallback,
  timeoutMs: number,
  getNow: () => number,
): Promise<LunchWidgetData | null> {
  try {
    const fresh = await fetchAssociationLunchMenuFromUpstream(association, locale, timeoutMs);
    await writeLunchCacheEnvelope(
      env,
      cacheKey,
      { data: fresh, dataFetchedAt: getNow(), failedAt: null },
      LUNCH_KV_RETENTION_TTL_SECONDS,
    );
    return fresh;
  } catch {
    const now = getNow();
    if (
      fallback.data !== null &&
      fallback.dataFetchedAt !== null &&
      now - fallback.dataFetchedAt < LUNCH_MAX_STALE_AGE_MS
    ) {
      const remainingStaleSec = Math.ceil(
        (fallback.dataFetchedAt + LUNCH_MAX_STALE_AGE_MS - now) / 1000,
      );
      const boundedTtl = Math.max(
        LUNCH_ERROR_CACHE_TTL_SECONDS,
        Math.min(LUNCH_KV_RETENTION_TTL_SECONDS, remainingStaleSec),
      );
      await writeLunchCacheEnvelope(
        env,
        cacheKey,
        { data: fallback.data, dataFetchedAt: fallback.dataFetchedAt, failedAt: now },
        boundedTtl,
      );
      return fallback.data;
    }

    await writeLunchCacheEnvelope(
      env,
      cacheKey,
      { data: null, dataFetchedAt: null, failedAt: now },
      LUNCH_ERROR_CACHE_TTL_SECONDS,
    );
    return null;
  }
}

/**
 * Loads student lunch menus from `lunchmenu.fi`'s public JSON API server-side
 * with stale-while-revalidate KV caching, a hard 1-hour stale ceiling, 60-second
 * negative caching on upstream errors, and a bounded cold-miss timeout so homepage
 * SSR remains fast and available while keeping visible crawlable links on `/`.
 */
export async function loadAssociationLunchMenu(
  env: Pick<PlatformEnv, "CACHE">,
  association: AssociationConfig,
  locale: SupportedLocale,
  options?: LoadAssociationLunchMenuOptions,
): Promise<LunchWidgetData | null> {
  if (!association.features.lunchWidget || !association.lunch) {
    return null;
  }
  if (import.meta.env.MODE === "test" && globalThis.fetch === nativeFetchReference) {
    return null;
  }

  const fixedNow = options?.now;
  const getNow = fixedNow !== undefined ? () => fixedNow : () => Date.now();
  const now = getNow();

  const { lat, lng, count, includeRestaurants, excludeRestaurants } = association.lunch;
  const normalizedInclude = normalizeRestaurantMatchers(includeRestaurants).sort();
  const normalizedExclude = normalizeRestaurantMatchers(excludeRestaurants).sort();
  const hasFilter = normalizedInclude.length > 0 || normalizedExclude.length > 0;
  const filterKey = hasFilter
    ? `:in=${normalizedInclude.join(",")}:ex=${normalizedExclude.join(",")}`
    : "";
  const cacheKey = `lunch:student:v4:${association.id}:${locale}:${lat}:${lng}:${count}${filterKey}`;

  let cached: CachedLunchEnvelope | null = null;
  try {
    const raw = await env.CACHE.get<unknown>(cacheKey, "json");
    if (isCachedLunchEnvelope(raw)) {
      cached = raw;
    }
  } catch {
    cached = null;
  }

  if (cached !== null) {
    const usableData =
      cached.data !== null &&
      cached.dataFetchedAt !== null &&
      now - cached.dataFetchedAt < LUNCH_MAX_STALE_AGE_MS
        ? { data: cached.data, dataFetchedAt: cached.dataFetchedAt }
        : null;
    const inErrorBackoff =
      cached.failedAt !== null && now - cached.failedAt < LUNCH_ERROR_CACHE_TTL_SECONDS * 1000;

    if (usableData !== null) {
      if (now - usableData.dataFetchedAt < LUNCH_CACHE_TTL_SECONDS * 1000) {
        return usableData.data;
      }
      if (inErrorBackoff) {
        return usableData.data;
      }
      if (options?.waitUntil) {
        options.waitUntil(
          refreshLunchMenuCache(
            env,
            cacheKey,
            association,
            locale,
            usableData,
            LUNCH_BACKGROUND_REFRESH_TIMEOUT_MS,
            getNow,
          ),
        );
        return usableData.data;
      }
      return refreshLunchMenuCache(
        env,
        cacheKey,
        association,
        locale,
        usableData,
        LUNCH_COLD_MISS_TIMEOUT_MS,
        getNow,
      );
    }

    if (inErrorBackoff) {
      return null;
    }
  }

  return refreshLunchMenuCache(
    env,
    cacheKey,
    association,
    locale,
    { data: null, dataFetchedAt: null },
    LUNCH_COLD_MISS_TIMEOUT_MS,
    getNow,
  );
}
