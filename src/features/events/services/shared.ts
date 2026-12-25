import { and, desc, eq, inArray, isNotNull, lte } from "drizzle-orm";
import { eventBillingConfigurations } from "@/features/billing/schema";
import { clearD1RateLimit, consumeD1RateLimit } from "@/platform/auth/rate-limit";
import { eventCacheTag, PUBLIC_CACHE_TAGS, purgePublicCache } from "@/platform/cache";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { constantTimeEqualHashedStrings, sha256Hex } from "@/platform/security/encoding";
import { deleteMediaObject, isSafeStorageKey } from "@/platform/storage";
import {
  isEventPastIndexingGracePeriod,
  PAST_EVENTS_INDEXABLE_COUNT,
  shouldExcludeEventFromIndexing,
} from "../display";
import { type eventRegistrationFields, events } from "../schema";
import type { DynamicAnswersValidationResult } from "../validation";

export const EVENT_IN_CHUNK_SIZE = 45;

export const EVENT_PASSCODE_ATTEMPT_LIMIT = 5;
export const EVENT_PASSCODE_LOCKOUT_SECONDS = 15 * 60;

export async function notifyEventRoomInvalidated(
  env: PlatformEnv,
  storageEventId: string,
  eventSlugs?: Array<string | null | undefined>,
  waitUntil?: ((promise: Promise<unknown>) => void) | null,
): Promise<void> {
  const work = (async () => {
    try {
      const roomStub = env.EVENT_ROOM.getByName(storageEventId);
      if (typeof roomStub.broadcastRoomInvalidate === "function") {
        await roomStub.broadcastRoomInvalidate(eventSlugs);
      }
    } catch (error) {
      console.warn(
        JSON.stringify({
          level: "warn",
          event: "events.do_invalidate_broadcast_failed",
          storageEventId,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  })();

  if (waitUntil) {
    waitUntil(work);
    return;
  }
  await work;
}

export async function deleteEventBackgroundBestEffort(
  env: PlatformEnv,
  key: string | null | undefined,
): Promise<void> {
  if (!key || !env.B2_ACCESS_KEY_ID || !env.B2_SECRET_ACCESS_KEY) return;
  if (!isSafeStorageKey(key, "editor/event-") && !isSafeStorageKey(key, "events/")) return;
  try {
    await deleteMediaObject(env, "public", key);
  } catch (error) {
    console.warn(
      JSON.stringify({
        level: "warn",
        event: "events.background_delete_failed",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}

export async function resolveEventBillingSummary(
  db: ReturnType<typeof createDb>,
  eventId: string,
  parentEventId: string | null,
): Promise<{ hasInvoiceBilling: boolean; priceSelector: string | null }> {
  const lookupIds = parentEventId ? [eventId, parentEventId] : [eventId];
  const rows = await db
    .select({
      eventId: eventBillingConfigurations.eventId,
      integrationType: eventBillingConfigurations.integrationType,
      priceSelector: eventBillingConfigurations.priceSelector,
    })
    .from(eventBillingConfigurations)
    .where(inArray(eventBillingConfigurations.eventId, lookupIds));
  const config =
    rows.find((row) => row.eventId === eventId) ??
    (parentEventId ? rows.find((row) => row.eventId === parentEventId) : undefined);
  if (!config) {
    return { hasInvoiceBilling: false, priceSelector: null };
  }
  const selector = config.priceSelector?.trim();
  return {
    hasInvoiceBilling: config.integrationType === "invoice",
    priceSelector: selector ? selector : null,
  };
}

export async function resolveEventBillingPriceSelector(
  db: ReturnType<typeof createDb>,
  eventId: string,
  parentEventId: string | null,
): Promise<string | null> {
  const summary = await resolveEventBillingSummary(db, eventId, parentEventId);
  return summary.priceSelector;
}

export async function getEventSlugById(env: PlatformEnv, eventId: string): Promise<string | null> {
  const db = createDb(env.DB);
  const rows = await db
    .select({ slug: events.slug })
    .from(events)
    .where(eq(events.id, eventId))
    .limit(1);
  return rows[0]?.slug ?? null;
}

export async function getEventSlugsByIds(env: PlatformEnv, eventIds: string[]): Promise<string[]> {
  const uniqueIds = Array.from(new Set(eventIds));
  if (uniqueIds.length === 0) return [];
  const db = createDb(env.DB);
  const slugs: string[] = [];
  for (let i = 0; i < uniqueIds.length; i += EVENT_IN_CHUNK_SIZE) {
    const chunk = uniqueIds.slice(i, i + EVENT_IN_CHUNK_SIZE);
    const rows = await db
      .select({ slug: events.slug })
      .from(events)
      .where(inArray(events.id, chunk));
    for (const row of rows) {
      slugs.push(row.slug);
    }
  }
  return slugs;
}

export async function purgeEventPublicCache(
  _env: PlatformEnv,
  slugs: Array<string | null | undefined>,
  includeList = true,
): Promise<void> {
  const tags = new Set<string>();
  if (includeList) tags.add(PUBLIC_CACHE_TAGS.events);
  for (const slug of slugs) {
    if (slug) tags.add(eventCacheTag(slug));
  }
  if (tags.size > 0) {
    await purgePublicCache([...tags]);
  }
}

export function eventPasscodeCookieName(slug: string): string {
  return `event_passcode_${slug.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
}

export async function hashEventPasscode(passcode: string): Promise<string> {
  return sha256Hex(passcode);
}

export function eventPasscodeAttemptKey(
  slug: string,
  clientKey: string | null | undefined,
): string {
  const normalizedSlug = slug.trim().toLowerCase();
  const normalizedClient = (clientKey ?? "").trim().toLowerCase() || "unknown";
  return `event:passcode:attempts:${normalizedSlug}:${normalizedClient}`;
}

async function consumeEventPasscodeAttempt(
  env: PlatformEnv,
  slug: string,
  clientKey: string | null | undefined,
  nowMs: number,
): Promise<{ allowed: boolean; count: number }> {
  const result = await consumeD1RateLimit(env, {
    key: eventPasscodeAttemptKey(slug, clientKey),
    limit: EVENT_PASSCODE_ATTEMPT_LIMIT,
    windowSeconds: EVENT_PASSCODE_LOCKOUT_SECONDS,
    now: nowMs,
  });
  return { allowed: result.allowed, count: result.count };
}

export type EventPasscodeAttemptOutcome =
  { ok: true } | { ok: false; code: "invalid_passcode" | "rate_limited" };

export async function attemptEventPasscode(
  env: PlatformEnv,
  slug: string,
  candidatePasscode: string,
  clientKey: string | null | undefined,
  expectedPasscode: string,
  nowMs: number,
): Promise<EventPasscodeAttemptOutcome> {
  const attempt = await consumeEventPasscodeAttempt(env, slug, clientKey, nowMs);
  if (!attempt.allowed) {
    return { ok: false, code: "rate_limited" };
  }
  const valid = await constantTimeEqualHashedStrings(candidatePasscode.trim(), expectedPasscode);
  if (!valid) {
    return {
      ok: false,
      code: attempt.count >= EVENT_PASSCODE_ATTEMPT_LIMIT ? "rate_limited" : "invalid_passcode",
    };
  }
  await clearD1RateLimit(env, eventPasscodeAttemptKey(slug, clientKey));
  return { ok: true };
}

export function toDynamicFieldSpecs(
  fields: Array<typeof eventRegistrationFields.$inferSelect>,
  options?: { enforceRequired?: boolean },
) {
  const enforceRequired = options?.enforceRequired ?? true;
  return fields.map((field) => ({
    name: field.name,
    fieldType: field.fieldType,
    required: enforceRequired && field.required,
    choices: field.choiceList
      ? field.choiceList
          .split(",")
          .map((choice) => choice.trim())
          .filter(Boolean)
      : null,
  }));
}

export function formatDynamicValidationError(
  error: Extract<DynamicAnswersValidationResult, { ok: false }>,
  fields: ReadonlyArray<{ name: string; labelSv: string }>,
): string {
  const label = fields.find((field) => field.name === error.field)?.labelSv ?? error.field;
  switch (error.code) {
    case "missing_required_field":
      return `Missing required field: ${label}`;
    case "invalid_choice":
      return `Invalid choice for field: ${label}`;
    case "invalid_number":
      return `Invalid number for field: ${label}`;
    case "field_too_long":
      return `Value is too long for field: ${label}`;
  }
}

/**
 * Evaluates whether a published event detail page should emit
 * `<meta name="robots" content="noindex">`, matching legacy Django
 * `Event.exclude_indexing() and not Event.in_past_event_list()`.
 * Skips the D1 query completely when the event is still within the 7-day grace period.
 */
export async function resolveEventExcludeIndexing(
  db: ReturnType<typeof createDb>,
  event: { id: string; eventDateEnd: Date },
  now: Date,
): Promise<boolean> {
  if (!isEventPastIndexingGracePeriod(event.eventDateEnd, now)) {
    return false;
  }
  const recentPast = await db
    .select({ id: events.id })
    .from(events)
    .where(
      and(
        isNotNull(events.publishedAt),
        lte(events.publishedAt, now),
        lte(events.eventDateEnd, now),
      ),
    )
    .orderBy(desc(events.eventDateEnd), desc(events.id))
    .limit(PAST_EVENTS_INDEXABLE_COUNT);
  return shouldExcludeEventFromIndexing(event.eventDateEnd, {
    inPastEventList: recentPast.some((row) => row.id === event.id),
    now,
  });
}
