import type { AssociationConfig, SupportedLocale } from "@associations/schema";
import { z } from "zod";
import { getOrSetKvJson } from "@/platform/cache";
import type { PlatformEnv } from "@/platform/env";

const LUNCHMENU_ORIGIN = "https://lunchmenu.fi";
const LUNCH_CACHE_TTL_SECONDS = 300;
const LUNCH_FETCH_TIMEOUT_MS = 2500;

const nativeFetchReference = globalThis.fetch;

/**
 * Ensures every link rendered by the lunch widget points strictly to `https://lunchmenu.fi`.
 * Rejects any other origin, scheme, or malformed URL so upstream data cannot inject unsafe links.
 */
export function toSafeLunchMenuUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 1024) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.origin !== LUNCHMENU_ORIGIN) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

const LunchDietSchema = z.object({
  shorthand: z.string().max(24),
  description: z.string().max(120).optional().default(""),
});

const LunchRowSchema = z.object({
  type: z.string().max(32).default("meal"),
  food: z.string().max(400),
  price: z.string().max(40).nullable().optional().default(null),
  in_offer: z.boolean().optional().default(false),
  late_lunch: z.boolean().optional().default(false),
  diets: z.array(LunchDietSchema).max(12).optional().default([]),
});

const LunchRestaurantSchema = z.object({
  id: z.union([z.number(), z.string()]).transform((v) => String(v)),
  name: z.string().max(160),
  url: z.string().nullable().optional(),
  distance: z.string().max(40).nullable().optional().default(null),
  hours: z.string().max(60).nullable().optional().default(null),
  price: z.string().max(40).nullable().optional().default(null),
  rows: z.array(LunchRowSchema).max(30).optional().default([]),
  more_rows: z.array(LunchRowSchema).max(30).optional().default([]),
  more_count: z.number().int().nonnegative().optional().default(0),
  more_text: z.string().max(120).nullable().optional().default(null),
});

const RawLunchWidgetResponseSchema = z.object({
  day_label: z.string().max(60).nullable().optional().default(null),
  date: z.string().max(80).nullable().optional().default(null),
  restaurants: z.array(LunchRestaurantSchema).max(10).optional().default([]),
  more: z
    .object({
      url: z.string().nullable().optional(),
      link_url: z.string().nullable().optional(),
      text: z.string().max(160).nullable().optional(),
      snippet_url: z.string().nullable().optional(),
      snippet_text: z.string().max(160).nullable().optional(),
    })
    .nullable()
    .optional()
    .default(null),
  credit_url: z.string().nullable().optional().default(null),
  messages: z
    .object({
      title: z.string().max(120).optional(),
      credit: z.string().max(160).optional(),
      late_lunch: z.string().max(60).optional(),
      none: z.string().max(240).optional(),
    })
    .optional()
    .default({}),
});

export interface LunchWidgetRow {
  id: string;
  type: string;
  food: string;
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

function mapRow(
  row: z.infer<typeof LunchRowSchema>,
  prefix: string,
  ordinal: number,
): LunchWidgetRow {
  return {
    id: `${prefix}:${ordinal}:${row.type}:${row.food.slice(0, 24)}`,
    type: row.type,
    food: row.food,
    price: row.price ?? null,
    inOffer: Boolean(row.in_offer),
    lateLunch: Boolean(row.late_lunch),
    diets: row.diets.map((d) => ({ shorthand: d.shorthand, description: d.description })),
  };
}

/**
 * Validates and normalizes a raw JSON payload from `lunchmenu.fi/api/v1/student-widget/`.
 * Returns null if the payload does not match the expected structure.
 */
export function parseLunchWidgetPayload(raw: unknown): LunchWidgetData | null {
  const parsed = RawLunchWidgetResponseSchema.safeParse(raw);
  if (!parsed.success) return null;
  const data = parsed.data;
  return {
    dayLabel: data.day_label ?? null,
    date: data.date ?? null,
    title: data.messages.title ?? null,
    creditText: data.messages.credit ?? null,
    creditUrl: toSafeLunchMenuUrl(data.credit_url ?? data.more?.snippet_url),
    lateLunchLabel: data.messages.late_lunch ?? null,
    emptyMessage: data.messages.none ?? null,
    moreText: data.more?.text ?? null,
    moreUrl: toSafeLunchMenuUrl(data.more?.link_url ?? data.more?.url),
    restaurants: data.restaurants.map((restaurant) => ({
      id: restaurant.id,
      name: restaurant.name,
      url: toSafeLunchMenuUrl(restaurant.url),
      distance: restaurant.distance ?? null,
      hours: restaurant.hours ?? null,
      price: restaurant.price ?? null,
      rows: restaurant.rows.map((row, ordinal) => mapRow(row, `${restaurant.id}:main`, ordinal)),
      moreRows: restaurant.more_rows.map((row, ordinal) =>
        mapRow(row, `${restaurant.id}:more`, ordinal),
      ),
      moreCount: restaurant.more_count,
      moreText: restaurant.more_text ?? null,
    })),
  };
}

/**
 * Loads student lunch menus from `lunchmenu.fi`'s public JSON API server-side,
 * cached in Cloudflare KV for 5 minutes so homepage renders remain fast and
 * free of third-party JavaScript while keeping visible crawlable SSR links on `/`.
 */
export async function loadAssociationLunchMenu(
  env: Pick<PlatformEnv, "CACHE">,
  association: AssociationConfig,
  locale: SupportedLocale,
): Promise<LunchWidgetData | null> {
  if (!association.features.lunchWidget || !association.lunch) {
    return null;
  }
  if (import.meta.env.MODE === "test" && globalThis.fetch === nativeFetchReference) {
    return null;
  }

  const { lat, lng, count } = association.lunch;
  const cacheKey = `lunch:student:v1:${association.id}:${locale}:${lat}:${lng}:${count}`;
  try {
    const cached = await getOrSetKvJson<{ ok: boolean; data: LunchWidgetData | null }>(
      env,
      cacheKey,
      LUNCH_CACHE_TTL_SECONDS,
      async () => {
        const endpoint = new URL("/api/v1/student-widget/", LUNCHMENU_ORIGIN);
        endpoint.searchParams.set("lat", String(lat));
        endpoint.searchParams.set("lng", String(lng));
        endpoint.searchParams.set("lang", locale);
        endpoint.searchParams.set("count", String(count));
        const response = await fetch(endpoint.toString(), {
          method: "GET",
          headers: { Accept: "application/json" },
          redirect: "error",
          signal: AbortSignal.timeout(LUNCH_FETCH_TIMEOUT_MS),
        });
        if (!response.ok) {
          throw new Error(`lunchmenu.fi returned ${response.status}`);
        }
        const json: unknown = await response.json();
        const normalized = parseLunchWidgetPayload(json);
        if (!normalized) {
          throw new Error("lunchmenu.fi returned unexpected payload");
        }
        return { ok: true, data: normalized };
      },
    );
    return cached.data;
  } catch {
    return null;
  }
}
