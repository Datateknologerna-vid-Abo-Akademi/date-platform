import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { eventBillingConfigurations, eventInvoices } from "@/features/billing/schema";
import { clearD1RateLimit, consumeD1RateLimit } from "@/platform/auth/rate-limit";
import { eventCacheTag, PUBLIC_CACHE_TAGS, purgePublicCache } from "@/platform/cache";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import type { PlatformEnv } from "@/platform/env";
import { assertFeatureFlag, getFeatureFlags } from "@/platform/features";
import { enqueueJob } from "@/platform/jobs/producer";
import { adminAuditLog } from "@/platform/permissions/schema";
import { readCookieValue } from "@/platform/security/cookies";
import { resolveBackgroundImageUrlFromConfig } from "@/platform/security/css-url";
import { escapeCsvCell } from "@/platform/security/csv";
import {
  constantTimeEqualHashedStrings,
  fromBase64UrlSafe,
  sha256Hex,
  toBase64Url,
} from "@/platform/security/encoding";
import { buildPublicMediaUrl, deleteMediaObject, isSafeStorageKey } from "@/platform/storage";
import { normalizeHexColor } from "./dominant-color";
import { eventAttendees, eventRegistrationFields, events } from "./schema";
import {
  buildEventExcerpt,
  type DynamicAnswersValidationResult,
  type EventRegistrationInput,
  EventRegistrationInputSchema,
  evaluateRegistrationState,
  getRegistrationCancelDeadline,
  getRegistrationChangeDeadline,
  hasCommodoreGroup,
  isEventPublished,
  isRegistrationOpen,
  mergeDynamicRegistrationPreferences,
  normalizeSafeEventRedirectLink,
  parseStoredPreferenceRecord,
  type RegistrationWindowState,
  registrationTermsMissing,
  validateDynamicRegistrationAnswers,
  validateRegistrationFieldDefinition,
} from "./validation";

function isForeignKeyConstraintError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && !seen.has(current)) {
    seen.add(current);
    const message =
      current instanceof Error
        ? current.message.toLowerCase()
        : typeof current === "string"
          ? current.toLowerCase()
          : "";
    if (
      message.includes("foreign key constraint") ||
      message.includes("constraint failed: foreign key") ||
      message.includes("foreign key")
    ) {
      return true;
    }
    if (typeof current !== "object" || current === null) break;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

function isAttendeeNrUniqueError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && !seen.has(current)) {
    seen.add(current);
    const message =
      current instanceof Error
        ? current.message.toLowerCase()
        : typeof current === "string"
          ? current.toLowerCase()
          : "";
    if (message.includes("attendee_nr")) {
      return true;
    }
    if (typeof current !== "object" || current === null) break;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

async function deleteEventBackgroundBestEffort(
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

async function resolveEventBillingPriceSelector(
  db: ReturnType<typeof createDb>,
  eventId: string,
  parentEventId: string | null,
): Promise<string | null> {
  let config = await db.query.eventBillingConfigurations.findFirst({
    where: eq(eventBillingConfigurations.eventId, eventId),
    columns: { priceSelector: true },
  });
  if (!config && parentEventId) {
    config = await db.query.eventBillingConfigurations.findFirst({
      where: eq(eventBillingConfigurations.eventId, parentEventId),
      columns: { priceSelector: true },
    });
  }
  const selector = config?.priceSelector?.trim();
  return selector ? selector : null;
}

async function getEventSlugById(env: PlatformEnv, eventId: string): Promise<string | null> {
  const db = createDb(env.DB);
  const rows = await db
    .select({ slug: events.slug })
    .from(events)
    .where(eq(events.id, eventId))
    .limit(1);
  return rows[0]?.slug ?? null;
}

const EVENT_IN_CHUNK_SIZE = 45;

async function getEventSlugsByIds(env: PlatformEnv, eventIds: string[]): Promise<string[]> {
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

async function purgeEventPublicCache(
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

export interface PublicEventSummary {
  id: string;
  slug: string;
  titleSv: string;
  titleEn: string | null;
  titleFi: string | null;
  excerptSv: string;
  excerptEn: string | null;
  excerptFi: string | null;
  eventDateStart: Date;
  eventDateEnd: Date;
  signUpEnabled: boolean;
  signUpMembersOnly: boolean;
  signUpDeadline: Date | null;
  signUpMaxParticipants: number;
  titleShine: boolean;
  redirectLink: string | null;
  attendeeCount: number;
}

export interface PublicEventDetailRecord {
  id: string;
  slug: string;
  titleSv: string;
  titleEn: string | null;
  titleFi: string | null;
  contentSv: string;
  contentEn: string | null;
  contentFi: string | null;
  eventDateStart: Date;
  eventDateEnd: Date;
  signUpEnabled: boolean;
  requireRegistrationTerms: boolean;
  signUpMembersOnly: boolean;
  signUpOpenMembers: Date | null;
  signUpOpenOthers: Date | null;
  signUpDeadline: Date | null;
  signUpCancelling: boolean;
  signUpCancellingDeadline: Date | null;
  signUpMaxParticipants: number;
  avecAllowed: boolean;
  requiresPasscode: boolean;
  captchaRequired: boolean;
  titleShine: boolean;
  template: string | null;
  redirectLink: string | null;
  backgroundImageKey: string | null;
  backgroundImageUrl: string | null;
  backgroundImageLayout: string;
  backgroundImageColor: string | null;
  parentEventId: string | null;
  publishedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PasscodeLockedEventPreview {
  id: string;
  slug: string;
  titleSv: string;
  titleEn: string | null;
  titleFi: string | null;
  eventDateStart: Date;
  eventDateEnd: Date;
  titleShine: boolean;
  requiresPasscode: true;
}

export function eventPasscodeCookieName(slug: string): string {
  return `event_passcode_${slug.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
}

export async function hashEventPasscode(passcode: string): Promise<string> {
  return sha256Hex(passcode);
}

export const EVENT_PASSCODE_ATTEMPT_LIMIT = 5;
export const EVENT_PASSCODE_LOCKOUT_SECONDS = 15 * 60;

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

type EventPasscodeAttemptOutcome =
  { ok: true } | { ok: false; code: "invalid_passcode" | "rate_limited" };

async function attemptEventPasscode(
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

function resolveEventImageUrl(env: PlatformEnv, key: string | null): string | null {
  return resolveBackgroundImageUrlFromConfig(env, key);
}

function projectPublicEventDetail(
  env: PlatformEnv,
  row: typeof events.$inferSelect,
): PublicEventDetailRecord {
  return {
    id: row.id,
    slug: row.slug,
    titleSv: row.titleSv,
    titleEn: row.titleEn,
    titleFi: row.titleFi,
    contentSv: row.contentSv,
    contentEn: row.contentEn,
    contentFi: row.contentFi,
    eventDateStart: row.eventDateStart,
    eventDateEnd: row.eventDateEnd,
    signUpEnabled: row.signUpEnabled,
    requireRegistrationTerms: row.requireRegistrationTerms,
    signUpMembersOnly: row.signUpMembersOnly,
    signUpOpenMembers: row.signUpOpenMembers,
    signUpOpenOthers: row.signUpOpenOthers,
    signUpDeadline: row.signUpDeadline,
    signUpCancelling: row.signUpCancelling,
    signUpCancellingDeadline: row.signUpCancellingDeadline,
    signUpMaxParticipants: row.signUpMaxParticipants,
    avecAllowed: row.avecAllowed,
    requiresPasscode: Boolean(row.passcode && row.passcode.length > 0),
    captchaRequired: row.captchaRequired,
    titleShine: row.titleShine,
    template: row.template ?? null,
    redirectLink: normalizeSafeEventRedirectLink(row.redirectLink),
    backgroundImageKey: row.backgroundImageKey,
    backgroundImageUrl: resolveEventImageUrl(env, row.backgroundImageKey),
    backgroundImageLayout: row.backgroundImageLayout,
    backgroundImageColor: normalizeHexColor(row.backgroundImageColor),
    parentEventId: row.parentEventId,
    publishedAt: row.publishedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export const PUBLISHED_EVENTS_FEED_DEFAULT_LIMIT = 200;
export const PUBLISHED_EVENTS_FEED_MAX_LIMIT = 500;

export async function listPublishedEventsForFeed(
  env: PlatformEnv,
  limit = PUBLISHED_EVENTS_FEED_DEFAULT_LIMIT,
) {
  if (!getFeatureFlags(env).events) return [];
  const db = createDb(env.DB);
  const now = new Date();
  const requestedLimit = Number.isFinite(limit)
    ? Math.trunc(limit)
    : PUBLISHED_EVENTS_FEED_DEFAULT_LIMIT;
  const safeLimit = Math.min(Math.max(requestedLimit, 1), PUBLISHED_EVENTS_FEED_MAX_LIMIT);
  const rows = await db
    .select({
      id: events.id,
      slug: events.slug,
      titleSv: events.titleSv,
      contentSv: events.contentSv,
      eventDateStart: events.eventDateStart,
      eventDateEnd: events.eventDateEnd,
      createdAt: events.createdAt,
      updatedAt: events.updatedAt,
    })
    .from(events)
    .where(
      and(
        isNotNull(events.publishedAt),
        lte(events.publishedAt, now),
        eq(events.signUpMembersOnly, false),
        or(isNull(events.passcode), eq(events.passcode, "")),
      ),
    )
    .orderBy(desc(events.eventDateStart))
    .limit(safeLimit);

  return rows.map((row) => ({
    id: row.id,
    slug: row.slug,
    titleSv: row.titleSv,
    contentSv: row.contentSv,
    eventDateStart: row.eventDateStart,
    eventDateEnd: row.eventDateEnd,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }));
}

export async function listPublishedEvents(
  env: PlatformEnv,
  limit = 50,
): Promise<PublicEventSummary[]> {
  if (!getFeatureFlags(env).events) return [];
  const db = createDb(env.DB);
  const now = new Date();
  const baseSelect = {
    id: events.id,
    slug: events.slug,
    titleSv: events.titleSv,
    titleEn: events.titleEn,
    titleFi: events.titleFi,
    contentSv: events.contentSv,
    contentEn: events.contentEn,
    contentFi: events.contentFi,
    passcode: events.passcode,
    eventDateStart: events.eventDateStart,
    eventDateEnd: events.eventDateEnd,
    signUpEnabled: events.signUpEnabled,
    signUpMembersOnly: events.signUpMembersOnly,
    signUpDeadline: events.signUpDeadline,
    signUpMaxParticipants: events.signUpMaxParticipants,
    titleShine: events.titleShine,
    redirectLink: events.redirectLink,
    parentEventId: events.parentEventId,
  };
  const publishedFilter = and(isNotNull(events.publishedAt), lte(events.publishedAt, now));

  const upcomingRows = await db
    .select(baseSelect)
    .from(events)
    .where(and(publishedFilter, gte(events.eventDateEnd, now)))
    .orderBy(asc(events.eventDateStart))
    .limit(limit);

  const remaining = limit - upcomingRows.length;
  const recentPastRows =
    remaining > 0
      ? await db
          .select(baseSelect)
          .from(events)
          .where(and(publishedFilter, lt(events.eventDateEnd, now)))
          .orderBy(desc(events.eventDateStart))
          .limit(Math.min(24, remaining))
      : [];

  const rows = [...upcomingRows, ...recentPastRows].slice(0, limit);
  if (rows.length === 0) {
    return [];
  }

  const standaloneIds = rows.filter((row) => !row.parentEventId).map((row) => row.id);
  const childIds = rows.filter((row) => Boolean(row.parentEventId)).map((row) => row.id);
  const standaloneChunks: string[][] = [];
  for (let i = 0; i < standaloneIds.length; i += EVENT_IN_CHUNK_SIZE) {
    standaloneChunks.push(standaloneIds.slice(i, i + EVENT_IN_CHUNK_SIZE));
  }
  const childChunks: string[][] = [];
  for (let i = 0; i < childIds.length; i += EVENT_IN_CHUNK_SIZE) {
    childChunks.push(childIds.slice(i, i + EVENT_IN_CHUNK_SIZE));
  }
  const [standaloneBatches, childBatches] = await Promise.all([
    Promise.all(
      standaloneChunks.map((chunk) =>
        db
          .select({ eventId: eventAttendees.eventId, total: count() })
          .from(eventAttendees)
          .where(inArray(eventAttendees.eventId, chunk))
          .groupBy(eventAttendees.eventId),
      ),
    ),
    Promise.all(
      childChunks.map((chunk) =>
        db
          .select({ eventId: eventAttendees.originalEventId, total: count() })
          .from(eventAttendees)
          .where(inArray(eventAttendees.originalEventId, chunk))
          .groupBy(eventAttendees.originalEventId),
      ),
    ),
  ]);

  const countMap = new Map<string, number>();
  for (const batch of standaloneBatches) {
    for (const row of batch) {
      countMap.set(row.eventId, Number(row.total));
    }
  }
  for (const batch of childBatches) {
    for (const row of batch) {
      if (row.eventId) {
        countMap.set(row.eventId, Number(row.total));
      }
    }
  }

  return rows.map((row) => {
    const isRestricted = Boolean(row.passcode && row.passcode.length > 0) || row.signUpMembersOnly;
    return {
      id: row.id,
      slug: row.slug,
      titleSv: row.titleSv,
      titleEn: row.titleEn,
      titleFi: row.titleFi,
      excerptSv: isRestricted ? "" : buildEventExcerpt(row.contentSv, 20),
      excerptEn: isRestricted || !row.contentEn ? null : buildEventExcerpt(row.contentEn, 20),
      excerptFi: isRestricted || !row.contentFi ? null : buildEventExcerpt(row.contentFi, 20),
      eventDateStart: row.eventDateStart,
      eventDateEnd: row.eventDateEnd,
      signUpEnabled: row.signUpEnabled,
      signUpMembersOnly: row.signUpMembersOnly,
      signUpDeadline: row.signUpDeadline,
      signUpMaxParticipants: row.signUpMaxParticipants,
      titleShine: row.titleShine,
      redirectLink: isRestricted ? null : normalizeSafeEventRedirectLink(row.redirectLink),
      attendeeCount: countMap.get(row.id) ?? 0,
    };
  });
}

import {
  extractPublicPreferences,
  type PublicAttendeePreferences,
  parsePublicPreferences,
} from "./public-preferences";

export type { PublicAttendeePreferences } from "./public-preferences";

export async function getPublishedEventBySlug(
  env: PlatformEnv,
  slug: string,
  options?: {
    sessionPasscodeHash?: string | null;
    isMember?: boolean;
    isLoggedIn?: boolean;
    isAuthenticated?: boolean;
    actorGroups?: readonly string[];
    now?: Date;
  },
) {
  if (!getFeatureFlags(env).events) return null;
  const now = options?.now ?? new Date();
  const db = createDb(env.DB);
  const event = await db.query.events.findFirst({
    where: eq(events.slug, slug),
  });

  if (!event || !isEventPublished(event, now)) {
    return null;
  }

  const isAuthenticated = Boolean(options?.isAuthenticated ?? options?.isLoggedIn ?? false);

  // Parity with Django EventDetailView._requires_member_login: members-only events
  // require authentication before revealing content, fields, or attendees.
  if (event.signUpMembersOnly && !isAuthenticated) {
    return {
      status: "requires_auth" as const,
      slug: event.slug,
      titleSv: event.titleSv,
      titleEn: event.titleEn,
      titleFi: event.titleFi,
    };
  }

  // Parity with Django EventDetailView: a passcode-protected event hides its body,
  // registration form, and attendee list until the visitor unlocks it.
  if (event.passcode && event.passcode.length > 0) {
    const expectedHash = await hashEventPasscode(event.passcode);
    const unlocked = Boolean(
      options?.sessionPasscodeHash &&
        (await constantTimeEqualHashedStrings(options.sessionPasscodeHash, expectedHash)),
    );
    if (!unlocked) {
      const preview: PasscodeLockedEventPreview = {
        id: event.id,
        slug: event.slug,
        titleSv: event.titleSv,
        titleEn: event.titleEn,
        titleFi: event.titleFi,
        eventDateStart: event.eventDateStart,
        eventDateEnd: event.eventDateEnd,
        titleShine: event.titleShine,
        requiresPasscode: true,
      };
      return {
        status: "passcode_required" as const,
        event: preview,
        fields: [] as Array<typeof eventRegistrationFields.$inferSelect>,
        attendees: [] as Array<{
          id: string;
          attendeeNr: number;
          displayName: string;
          publicPreferences: PublicAttendeePreferences;
          createdAt: Date;
        }>,
      };
    }
  }

  const isCommodore = isAuthenticated && hasCommodoreGroup(options?.actorGroups);
  const registrationState: RegistrationWindowState = evaluateRegistrationState(event, {
    isMember: options?.isMember ?? false,
    isLoggedIn: isAuthenticated,
    isCommodore,
    now,
  });

  const storageEventId = event.parentEventId ?? event.id;
  const nowMs = now.getTime();
  // Exclude attendees from restricted (unpublished, passcode-gated, or members-only for
  // anonymous visitors) child events when rendering the public parent event attendee list.
  const parentChildVisibilityGuard = options?.isAuthenticated
    ? sql`(${eventAttendees.originalEventId} IS NULL OR ${eventAttendees.originalEventId} = ${event.id} OR EXISTS (SELECT 1 FROM ${events} AS child_ev WHERE child_ev.id = ${eventAttendees.originalEventId} AND child_ev.published_at IS NOT NULL AND child_ev.published_at <= ${nowMs} AND (child_ev.passcode IS NULL OR child_ev.passcode = '')))`
    : sql`(${eventAttendees.originalEventId} IS NULL OR ${eventAttendees.originalEventId} = ${event.id} OR EXISTS (SELECT 1 FROM ${events} AS child_ev WHERE child_ev.id = ${eventAttendees.originalEventId} AND child_ev.published_at IS NOT NULL AND child_ev.published_at <= ${nowMs} AND (child_ev.passcode IS NULL OR child_ev.passcode = '') AND child_ev.sign_up_members_only = 0))`;
  const attendeeWhere = event.parentEventId
    ? and(eq(eventAttendees.eventId, storageEventId), eq(eventAttendees.originalEventId, event.id))
    : and(eq(eventAttendees.eventId, storageEventId), parentChildVisibilityGuard);
  const [fields, attendees, hiddenAttendeeCount] = await Promise.all([
    db
      .select()
      .from(eventRegistrationFields)
      .where(eq(eventRegistrationFields.eventId, event.id))
      .orderBy(asc(eventRegistrationFields.choiceNumber)),
    registrationState.showAttendeeList
      ? db
          .select({
            id: eventAttendees.id,
            firstName: eventAttendees.firstName,
            lastName: eventAttendees.lastName,
            anonymous: eventAttendees.anonymous,
            attendeeNr: eventAttendees.attendeeNr,
            preferencesJson: eventAttendees.preferencesJson,
            createdAt: eventAttendees.createdAt,
          })
          .from(eventAttendees)
          .where(attendeeWhere)
          .orderBy(asc(eventAttendees.attendeeNr))
      : Promise.resolve([]),
    registrationState.showAttendeeList
      ? Promise.resolve(0)
      : db
          .select({ total: count() })
          .from(eventAttendees)
          .where(attendeeWhere)
          .then((rows) => Number(rows[0]?.total ?? 0)),
  ]);
  const publicNames = new Set(
    fields.filter((field) => field.publicInfo).map((field) => field.name),
  );

  const attendeeCount = registrationState.showAttendeeList ? attendees.length : hiddenAttendeeCount;

  return {
    status: "ok" as const,
    event: projectPublicEventDetail(env, event),
    fields,
    registrationState,
    attendeeCount,
    attendees: registrationState.showAttendeeList
      ? attendees.map((attendee) => ({
          id: attendee.id,
          attendeeNr: attendee.attendeeNr,
          anonymous: attendee.anonymous,
          displayName: attendee.anonymous ? "Anonym" : `${attendee.firstName} ${attendee.lastName}`,
          publicPreferences: parsePublicPreferences(attendee.preferencesJson, publicNames),
          createdAt: attendee.createdAt,
        }))
      : [],
  };
}

export async function verifyEventPasscode(
  env: PlatformEnv,
  slug: string,
  candidatePasscode: string,
  clientKey: string,
  now = new Date(),
  options?: { isAuthenticated?: boolean },
): Promise<
  | { ok: true; passcodeHash: string }
  | {
      ok: false;
      code:
        | "not_found"
        | "auth_required"
        | "passcode_not_required"
        | "invalid_passcode"
        | "rate_limited";
    }
> {
  if (!getFeatureFlags(env).events) return { ok: false, code: "not_found" };
  const db = createDb(env.DB);
  const event = await db.query.events.findFirst({
    where: eq(events.slug, slug),
  });
  if (!event || !isEventPublished(event, now)) {
    return { ok: false, code: "not_found" };
  }
  if (event.signUpMembersOnly && options?.isAuthenticated === false) {
    return { ok: false, code: "auth_required" };
  }
  if (!event.passcode || event.passcode.length === 0) {
    return { ok: false, code: "passcode_not_required" };
  }

  const attempt = await attemptEventPasscode(
    env,
    slug,
    candidatePasscode,
    clientKey,
    event.passcode,
    now.getTime(),
  );
  if (!attempt.ok) {
    return attempt;
  }
  return { ok: true, passcodeHash: await hashEventPasscode(event.passcode) };
}

async function verifyEventPasscodeCookie(
  env: PlatformEnv,
  event: { slug: string; passcode: string | null },
  cookieHeader: string | null,
): Promise<boolean> {
  if (!event.passcode || event.passcode.length === 0) {
    return true;
  }
  if (!cookieHeader) {
    return false;
  }
  const cookieName = eventPasscodeCookieName(event.slug);
  const token = readCookieValue(cookieHeader, cookieName);
  if (!token) return false;
  const storedHash = await env.CACHE.get(`event:passcode:grant:${event.slug}:${token}`);
  if (!storedHash) return false;
  const expectedHash = await hashEventPasscode(event.passcode);
  return constantTimeEqualHashedStrings(storedHash, expectedHash);
}

export async function resolveEventLiveSocketAccess(
  env: PlatformEnv,
  eventKey: string,
  cookieHeader: string | null,
  options?: { isAuthenticated?: boolean },
): Promise<
  | {
      allowed: true;
      storageEventId: string;
      eventId: string;
      eventSlug: string;
      requiresAuth: boolean;
      userId: string | null;
      sessionId: string | null;
      passcodeHash: string | null;
    }
  | { allowed: false }
> {
  if (!getFeatureFlags(env).events) return { allowed: false };
  const db = createDb(env.DB);
  const event = await db.query.events.findFirst({
    where: eq(events.id, eventKey),
  });
  if (!event || !isEventPublished(event)) {
    return { allowed: false };
  }
  let userId: string | null = null;
  let sessionId: string | null = null;
  if (event.signUpMembersOnly) {
    if (options?.isAuthenticated !== undefined) {
      if (!options.isAuthenticated) {
        return { allowed: false };
      }
    } else {
      if (!cookieHeader) {
        return { allowed: false };
      }
      const { getCurrentActor } = await import("@/platform/auth/session");
      const current = await getCurrentActor(env, new Headers({ cookie: cookieHeader })).catch(
        () => null,
      );
      if (!current) {
        return { allowed: false };
      }
      userId = current.actor.id;
      sessionId = current.sessionId ?? null;
    }
  }
  if (!(await verifyEventPasscodeCookie(env, event, cookieHeader))) {
    return { allowed: false };
  }
  const passcodeHash =
    event.passcode && event.passcode.length > 0 ? await hashEventPasscode(event.passcode) : null;
  const storageEventId = event.parentEventId ?? event.id;
  return {
    allowed: true,
    storageEventId,
    eventId: event.id,
    eventSlug: event.slug,
    requiresAuth: event.signUpMembersOnly,
    userId,
    sessionId,
    passcodeHash,
  };
}

export async function canAccessEventLiveSocket(
  env: PlatformEnv,
  storageEventKey: string,
  cookieHeader: string | null,
): Promise<boolean> {
  const result = await resolveEventLiveSocketAccess(env, storageEventKey, cookieHeader);
  return result.allowed;
}

export type RegisterEventResult =
  | {
      ok: true;
      attendeeId: string;
      attendeeNr: number;
      avecAttendeeId?: string;
      avecAttendeeNr?: number;
      isReserveOverflow: boolean;
      postCommitWarning?: "invoice_queue_failed";
    }
  | {
      ok: false;
      code:
        | "event_not_found"
        | "registration_closed"
        | "invalid_passcode"
        | "duplicate_email"
        | "child_event_full"
        | "avec_not_allowed"
        | "avec_same_email"
        | "invalid_field"
        | "terms_required"
        | "rate_limited";
    };

function toDynamicFieldSpecs(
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

function formatDynamicValidationError(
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
 * Registers an attendee (and optional avec) using the per-event Durable Object for
 * strongly consistent slot/number allocation followed by atomic D1 batch persistence.
 */
export async function registerEventSignup(
  env: PlatformEnv,
  rawInput: EventRegistrationInput,
  options: {
    isMember: boolean;
    isAuthenticated?: boolean;
    actorGroups?: readonly string[];
    userId?: string | null;
    locale?: "sv" | "en" | "fi";
    sessionPasscodeHash?: string | null;
    registrationTermsEnabled?: boolean;
    clientKey?: string | null;
    clientIp?: string | null;
    prefetchedEvent?: typeof events.$inferSelect | null;
    now?: Date;
  },
): Promise<RegisterEventResult> {
  if (!getFeatureFlags(env).events) return { ok: false, code: "event_not_found" };
  const input = EventRegistrationInputSchema.parse(rawInput);
  const db = createDb(env.DB);
  const evaluationNow = options.now ?? new Date();

  const event =
    options.prefetchedEvent !== undefined
      ? options.prefetchedEvent
      : await db.query.events.findFirst({
          where: eq(events.slug, input.eventSlug),
        });

  if (!event || !isEventPublished(event, evaluationNow)) {
    return { ok: false, code: "event_not_found" };
  }

  if (event.signUpMembersOnly && options.isAuthenticated === false) {
    return { ok: false, code: "registration_closed" };
  }

  const isCommodore = options.isAuthenticated !== false && hasCommodoreGroup(options.actorGroups);
  if (
    !isRegistrationOpen(event, {
      isMember: options.isMember,
      isCommodore,
      now: evaluationNow,
    })
  ) {
    return { ok: false, code: "registration_closed" };
  }

  if (event.passcode && event.passcode.length > 0) {
    const expectedHash = await hashEventPasscode(event.passcode);
    const sessionMatch = Boolean(
      options.sessionPasscodeHash &&
        (await constantTimeEqualHashedStrings(options.sessionPasscodeHash, expectedHash)),
    );
    if (!sessionMatch) {
      const candidatePasscode = typeof input.passcode === "string" ? input.passcode.trim() : "";
      if (!candidatePasscode) {
        return { ok: false, code: "invalid_passcode" };
      }
      const attempt = await attemptEventPasscode(
        env,
        event.slug,
        candidatePasscode,
        options.clientKey ?? options.clientIp ?? null,
        event.passcode,
        Date.now(),
      );
      if (!attempt.ok) {
        return { ok: false, code: attempt.code };
      }
    }
  }

  if (input.avec && !event.avecAllowed) {
    return { ok: false, code: "avec_not_allowed" };
  }
  if (input.avec && input.avec.email === input.email) {
    return { ok: false, code: "avec_same_email" };
  }

  if (
    registrationTermsMissing(
      event.requireRegistrationTerms,
      options.registrationTermsEnabled ?? false,
      input.termsAccepted,
    )
  ) {
    return { ok: false, code: "terms_required" };
  }

  const storageEventId = event.parentEventId ?? event.id;
  const storageEvent =
    storageEventId === event.id
      ? event
      : await db.query.events.findFirst({ where: eq(events.id, storageEventId) });

  if (!storageEvent) {
    return { ok: false, code: "event_not_found" };
  }

  // Indexed duplicate check in D1 before touching the DO (primary + optional avec).
  const candidateEmails = input.avec
    ? Array.from(new Set([input.email, input.avec.email]))
    : [input.email];
  const existingEmail = await db
    .select({ id: eventAttendees.id })
    .from(eventAttendees)
    .where(
      and(
        eq(eventAttendees.eventId, storageEventId),
        inArray(eventAttendees.email, candidateEmails),
      ),
    )
    .limit(1);

  if (existingEmail.length > 0) {
    return { ok: false, code: "duplicate_email" };
  }

  const [countRows, eventFields] = await Promise.all([
    event.parentEventId
      ? db
          .select({
            total: count(),
            childTotal: sql<number>`COALESCE(SUM(CASE WHEN ${eventAttendees.originalEventId} = ${event.id} THEN 1 ELSE 0 END), 0)`,
          })
          .from(eventAttendees)
          .where(eq(eventAttendees.eventId, storageEventId))
      : db
          .select({
            total: count(),
            childTotal: sql<number>`0`,
          })
          .from(eventAttendees)
          .where(eq(eventAttendees.eventId, storageEventId)),
    db
      .select()
      .from(eventRegistrationFields)
      .where(eq(eventRegistrationFields.eventId, event.id))
      .orderBy(asc(eventRegistrationFields.choiceNumber)),
  ]);
  const d1AttendeeCount = Number(countRows[0]?.total ?? 0);
  const d1ChildAttendeeCount = event.parentEventId
    ? Number(countRows[0]?.childTotal ?? 0)
    : undefined;

  let cleanedPrimaryPreferences: Record<string, string | boolean | number> = {};
  if (eventFields.length > 0) {
    const dynamicCheck = validateDynamicRegistrationAnswers(
      toDynamicFieldSpecs(eventFields),
      input.preferences,
    );
    if (!dynamicCheck.ok) {
      return { ok: false, code: "invalid_field" };
    }
    cleanedPrimaryPreferences = dynamicCheck.cleaned;
  }

  let avecPreferences: Record<string, string | boolean | number> = {};
  if (input.avec) {
    const avecFields = eventFields.filter((field) => !field.hideForAvec);
    if (avecFields.length > 0) {
      // Parity with Django events/models.py: custom registration questions are
      // generally optional for avecs, except the active billing price selector
      // which must be present so invoice calculation cannot be skipped.
      const billingPriceSelector = await resolveEventBillingPriceSelector(
        db,
        event.id,
        event.parentEventId,
      );
      const avecFieldSpecs = toDynamicFieldSpecs(avecFields, { enforceRequired: false }).map(
        (spec) =>
          billingPriceSelector && spec.name === billingPriceSelector
            ? { ...spec, required: true }
            : spec,
      );
      const avecCheck = validateDynamicRegistrationAnswers(
        avecFieldSpecs,
        input.avec.preferences ?? {},
      );
      if (!avecCheck.ok) {
        return { ok: false, code: "invalid_field" };
      }
      avecPreferences = avecCheck.cleaned;
    }
  }

  const seats: 1 | 2 = input.avec ? 2 : 1;
  const roomStub = env.EVENT_ROOM.getByName(storageEventId);
  const reservation = await roomStub.reserveSlot({
    email: input.email,
    extraEmails: input.avec ? [input.avec.email] : undefined,
    seats,
    maxParticipants: event.signUpMaxParticipants,
    isChildEvent: event.parentEventId !== null,
    eventId: event.id,
    d1AttendeeCount,
    d1ChildAttendeeCount,
    d1AttendeeNrCounter: storageEvent.attendeeNrCounter,
  });

  if (!reservation.ok) {
    return { ok: false, code: reservation.reason };
  }

  const now = new Date();
  const attendeeId = crypto.randomUUID();
  const primaryNr = reservation.assignedNumbers[0] ?? reservation.nextCounter;
  const avecId = input.avec ? crypto.randomUUID() : null;
  const avecNr = reservation.assignedNumbers[1];

  try {
    const updateCounterStmt = db
      .update(events)
      .set({
        attendeeNrCounter: sql`MAX(${events.attendeeNrCounter}, ${reservation.nextCounter})`,
        updatedAt: now,
      })
      .where(eq(events.id, storageEventId));

    const insertPrimaryStmt = db.insert(eventAttendees).values({
      id: attendeeId,
      eventId: storageEventId,
      originalEventId: event.parentEventId ? event.id : null,
      userId: options.userId ?? null,
      email: input.email,
      firstName: input.firstName,
      lastName: input.lastName,
      anonymous: input.anonymous,
      attendeeNr: primaryNr,
      preferencesJson: JSON.stringify(cleanedPrimaryPreferences),
      createdAt: now,
      updatedAt: now,
    });

    if (input.avec && avecId && avecNr !== undefined) {
      const insertAvecStmt = db.insert(eventAttendees).values({
        id: avecId,
        eventId: storageEventId,
        originalEventId: event.parentEventId ? event.id : null,
        userId: null,
        email: input.avec.email,
        firstName: input.avec.firstName,
        lastName: input.avec.lastName,
        anonymous: input.avec.anonymous,
        attendeeNr: avecNr,
        avecForId: attendeeId,
        preferencesJson: JSON.stringify(avecPreferences),
        createdAt: now,
        updatedAt: now,
      });

      await db.batch([updateCounterStmt, insertPrimaryStmt, insertAvecStmt]);
    } else {
      await db.batch([updateCounterStmt, insertPrimaryStmt]);
    }
  } catch (error) {
    try {
      await roomStub.releaseClaimedEmail(
        input.avec ? [input.email, input.avec.email] : input.email,
        seats,
        event.parentEventId ? event.id : null,
      );
    } catch (releaseError) {
      console.error(
        JSON.stringify({
          level: "error",
          event: "registration.do_release_failed",
          storageEventId,
          error: releaseError instanceof Error ? releaseError.message : String(releaseError),
        }),
      );
    }
    if (isUniqueConstraintError(error)) {
      if (isAttendeeNrUniqueError(error)) {
        throw error;
      }
      return { ok: false, code: "duplicate_email" };
    }
    throw error;
  }

  await purgeEventPublicCache(env, [event.slug, storageEvent.slug]);

  // Post-commit side effects: D1 is already durable. Never fail a committed signup
  // if a live WebSocket fan-out or Queue enqueue hiccups; retry once and log clearly.
  try {
    const publicNames = new Set(
      eventFields.filter((field) => field.publicInfo).map((field) => field.name),
    );
    const publicPreferences = extractPublicPreferences(cleanedPrimaryPreferences, publicNames);
    const broadcastSlugs = [event.slug];
    if (event.id !== storageEvent.id && !event.passcode && !event.signUpMembersOnly) {
      broadcastSlugs.push(storageEvent.slug);
    }
    for (const targetSlug of broadcastSlugs) {
      await roomStub.broadcastRegistration({
        type: "attendee.registered",
        eventSlug: targetSlug,
        anonymous: input.anonymous,
        displayName: input.anonymous ? "Anonym" : `${input.firstName} ${input.lastName}`,
        attendeeNr: primaryNr,
        publicPreferences,
        totalCount: reservation.totalCount,
        timestamp: now.toISOString(),
      });
    }
    if (input.avec && avecId && avecNr !== undefined) {
      const avecPublicPreferences = extractPublicPreferences(avecPreferences, publicNames);
      for (const targetSlug of broadcastSlugs) {
        await roomStub.broadcastRegistration({
          type: "attendee.registered",
          eventSlug: targetSlug,
          anonymous: input.avec.anonymous,
          displayName: input.avec.anonymous
            ? "Anonym"
            : `${input.avec.firstName} ${input.avec.lastName}`,
          attendeeNr: avecNr,
          publicPreferences: avecPublicPreferences,
          totalCount: reservation.totalCount,
          timestamp: now.toISOString(),
        });
      }
    }
  } catch (broadcastError) {
    console.warn(
      JSON.stringify({
        level: "warn",
        event: "registration.post_commit_broadcast_failed",
        storageEventId,
        attendeeId,
        error: broadcastError instanceof Error ? broadcastError.message : String(broadcastError),
      }),
    );
  }

  let postCommitWarning: "invoice_queue_failed" | undefined;
  const invoiceAttendeeIds = avecId ? [attendeeId, avecId] : [attendeeId];
  for (const targetAttendeeId of invoiceAttendeeIds) {
    const invoiceJob = {
      type: "billing.create_event_invoice" as const,
      eventId: event.id,
      attendeeId: targetAttendeeId,
      locale: options.locale ?? ("sv" as const),
    };
    let enqueued = false;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        await enqueueJob(env, invoiceJob);
        enqueued = true;
        break;
      } catch (queueError) {
        if (attempt === 2) {
          console.error(
            JSON.stringify({
              level: "error",
              event: "registration.post_commit_queue_failed",
              eventId: event.id,
              storageEventId,
              attendeeId: targetAttendeeId,
              error: queueError instanceof Error ? queueError.message : String(queueError),
            }),
          );
        }
      }
    }
    if (!enqueued) {
      postCommitWarning = "invoice_queue_failed";
    }
  }

  return {
    ok: true,
    attendeeId,
    attendeeNr: primaryNr,
    ...(avecId && avecNr !== undefined ? { avecAttendeeId: avecId, avecAttendeeNr: avecNr } : {}),
    isReserveOverflow: reservation.isReserveOverflow,
    ...(postCommitWarning ? { postCommitWarning } : {}),
  };
}

export async function listAdminEvents(env: PlatformEnv) {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  return db.select().from(events).orderBy(desc(events.eventDateStart)).limit(100);
}

export async function listAdminEventParentOptions(env: PlatformEnv) {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  return db
    .select({
      id: events.id,
      titleSv: events.titleSv,
      parentEventId: events.parentEventId,
    })
    .from(events)
    .orderBy(desc(events.eventDateStart))
    .limit(100);
}

export type EventAdminListParams = {
  query?: string;
  status?: "all" | "published" | "scheduled" | "draft";
  registration?: "all" | "open" | "closed";
  startsFrom?: string;
  startsTo?: string;
  page?: number;
  pageSize?: number;
};

export async function listAdminEventsPage(env: PlatformEnv, params: EventAdminListParams = {}) {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const nowMs = Date.now();
  const conditions = [];

  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${events.titleSv}) LIKE ${pattern} OR LOWER(COALESCE(${events.titleEn}, '')) LIKE ${pattern} OR LOWER(COALESCE(${events.titleFi}, '')) LIKE ${pattern} OR LOWER(${events.slug}) LIKE ${pattern})`,
    );
  }
  if (params.status === "published") {
    conditions.push(sql`${events.publishedAt} IS NOT NULL AND ${events.publishedAt} <= ${nowMs}`);
  } else if (params.status === "scheduled") {
    conditions.push(sql`${events.publishedAt} IS NOT NULL AND ${events.publishedAt} > ${nowMs}`);
  } else if (params.status === "draft") {
    conditions.push(sql`${events.publishedAt} IS NULL`);
  }
  if (params.registration === "open") {
    conditions.push(eq(events.signUpEnabled, true));
  } else if (params.registration === "closed") {
    conditions.push(eq(events.signUpEnabled, false));
  }
  if (params.startsFrom) {
    const fromMs = new Date(params.startsFrom).getTime();
    if (Number.isFinite(fromMs)) {
      conditions.push(sql`${events.eventDateStart} >= ${fromMs}`);
    }
  }
  if (params.startsTo) {
    const toMs = new Date(params.startsTo).getTime();
    if (Number.isFinite(toMs)) {
      conditions.push(sql`${events.eventDateStart} <= ${toMs}`);
    }
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const [countRow] = await db.select({ total: count() }).from(events).where(whereClause);
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;

  const rows = await db
    .select({
      id: events.id,
      slug: events.slug,
      titleSv: events.titleSv,
      titleEn: events.titleEn,
      titleFi: events.titleFi,
      eventDateStart: events.eventDateStart,
      eventDateEnd: events.eventDateEnd,
      publishedAt: events.publishedAt,
      signUpEnabled: events.signUpEnabled,
      signUpMaxParticipants: events.signUpMaxParticipants,
      createdAt: events.createdAt,
    })
    .from(events)
    .where(whereClause)
    .orderBy(desc(events.eventDateStart), desc(events.createdAt), desc(events.id))
    .limit(pageSize)
    .offset(offset);

  const attendeeCounts = new Map<string, number>();
  const eventIds = rows.map((row) => row.id);
  for (let i = 0; i < eventIds.length; i += 50) {
    const chunk = eventIds.slice(i, i + 50);
    const counts = await db
      .select({ eventId: eventAttendees.eventId, total: count() })
      .from(eventAttendees)
      .where(inArray(eventAttendees.eventId, chunk))
      .groupBy(eventAttendees.eventId);
    for (const row of counts) {
      attendeeCounts.set(row.eventId, Number(row.total ?? 0));
    }
  }

  return {
    items: rows.map((row) => ({
      ...row,
      attendeeCount: attendeeCounts.get(row.id) ?? 0,
    })),
    totalCount,
    page,
    pageSize,
    totalPages,
  };
}

/**
 * Signed token payload for self-service signup change/cancel links
 * (parity with Django's `events.signup-management` signing contract).
 */
export interface SignupManagementTokenPayload {
  eventId: string;
  attendeeId: string;
  email: string;
  expiresAtMs: number;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(`events.signup-management:${secret}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export async function signSignupManagementToken(
  payload: SignupManagementTokenPayload,
  secret: string,
): Promise<string> {
  const encodedPayload = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await importHmacKey(secret);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(encodedPayload));
  return `${encodedPayload}.${toBase64Url(new Uint8Array(signature))}`;
}

export async function verifySignupManagementToken(
  token: string,
  secret: string,
  now = new Date(),
): Promise<SignupManagementTokenPayload | null> {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encodedPayload, encodedSignature] = parts;
  if (!encodedPayload || !encodedSignature) return null;

  const signatureBytes = fromBase64UrlSafe(encodedSignature);
  const payloadBytes = fromBase64UrlSafe(encodedPayload);
  if (!signatureBytes || !payloadBytes) return null;

  const key = await importHmacKey(secret);
  const valid = await crypto.subtle.verify(
    "HMAC",
    key,
    signatureBytes,
    new TextEncoder().encode(encodedPayload),
  );
  if (!valid) return null;

  try {
    const parsed = JSON.parse(
      new TextDecoder().decode(payloadBytes),
    ) as SignupManagementTokenPayload;
    if (
      typeof parsed.eventId !== "string" ||
      typeof parsed.attendeeId !== "string" ||
      typeof parsed.email !== "string" ||
      typeof parsed.expiresAtMs !== "number"
    ) {
      return null;
    }
    if (now.getTime() > parsed.expiresAtMs) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function buildManagementExpiry(
  event: Pick<typeof events.$inferSelect, "signUpDeadline" | "eventDateEnd"> & {
    signUpCancelling?: boolean;
    signUpCancellingDeadline?: Date | null;
  },
): number {
  const changeDeadline = getRegistrationChangeDeadline(event).getTime();
  const cancelDeadline =
    event.signUpCancelling !== undefined
      ? (getRegistrationCancelDeadline({
          signUpCancelling: event.signUpCancelling,
          signUpCancellingDeadline: event.signUpCancellingDeadline ?? null,
          signUpDeadline: event.signUpDeadline,
          eventDateEnd: event.eventDateEnd,
        })?.getTime() ?? 0)
      : 0;
  return Math.max(changeDeadline, cancelDeadline);
}

const MANAGEMENT_REQUEST_WINDOW_SECONDS = 60 * 60;
const MANAGEMENT_REQUEST_EVENT_LIMIT = 150;
const MANAGEMENT_REQUEST_IP_LIMIT = 5;
const MANAGEMENT_REQUEST_EMAIL_LIMIT = 3;

async function hitManagementRateLimit(
  env: Pick<PlatformEnv, "DB">,
  scope: string,
  value: string,
  limit: number,
  now: Date,
): Promise<boolean> {
  const digest = await sha256Hex(value);
  const result = await consumeD1RateLimit(env, {
    key: `event:manage-request:${scope}:${digest}`,
    limit,
    windowSeconds: MANAGEMENT_REQUEST_WINDOW_SECONDS,
    now: now.getTime(),
  });
  return !result.allowed;
}

export interface EventManagementRequestContext {
  status: "ok" | "not_found" | "login_required";
  event?: {
    slug: string;
    titleSv: string;
    titleEn: string | null;
    titleFi: string | null;
    eventDateStart: Date;
  };
  managementOpen?: boolean;
  deadline?: Date;
  changeDeadline?: Date;
  cancelDeadline?: Date | null;
}

export async function getEventManagementRequestContext(
  env: PlatformEnv,
  slug: string,
  options: { isAuthenticated: boolean; now?: Date },
): Promise<EventManagementRequestContext> {
  if (!getFeatureFlags(env).events) return { status: "not_found" };
  const now = options.now ?? new Date();
  const db = createDb(env.DB);
  const event = await db.query.events.findFirst({ where: eq(events.slug, slug) });
  if (!event || !isEventPublished(event, now) || !event.signUpEnabled || event.redirectLink) {
    return { status: "not_found" };
  }
  if (event.signUpMembersOnly && !options.isAuthenticated) {
    return { status: "login_required" };
  }
  const changeDeadline = getRegistrationChangeDeadline(event);
  const cancelDeadline = getRegistrationCancelDeadline(event);
  const managementOpen =
    now.getTime() <= changeDeadline.getTime() ||
    (cancelDeadline !== null && now.getTime() <= cancelDeadline.getTime());
  const deadline = new Date(Math.max(changeDeadline.getTime(), cancelDeadline?.getTime() ?? 0));
  return {
    status: "ok",
    event: {
      slug: event.slug,
      titleSv: event.titleSv,
      titleEn: event.titleEn,
      titleFi: event.titleFi,
      eventDateStart: event.eventDateStart,
    },
    managementOpen,
    deadline,
    changeDeadline,
    cancelDeadline,
  };
}

export async function requestEventManagementLinkEmail(
  env: PlatformEnv,
  input: { eventSlug: string; email: string },
  meta: {
    clientIp?: string | null;
    isAuthenticated?: boolean;
    now?: Date;
    association: { siteUrl: string; defaultLocale: "sv" | "en" | "fi" };
  },
): Promise<
  { ok: true } | { ok: false; code: "not_found" | "login_required" | "closed" | "rate_limited" }
> {
  if (!getFeatureFlags(env).events) return { ok: false, code: "not_found" };
  const now = meta.now ?? new Date();
  const db = createDb(env.DB);
  const event = await db.query.events.findFirst({
    where: eq(events.slug, input.eventSlug),
  });
  if (!event || !isEventPublished(event, now) || !event.signUpEnabled || event.redirectLink) {
    return { ok: false, code: "not_found" };
  }
  if (event.signUpMembersOnly && meta.isAuthenticated === false) {
    return { ok: false, code: "login_required" };
  }
  const changeDeadline = getRegistrationChangeDeadline(event);
  const cancelDeadline = getRegistrationCancelDeadline(event);
  const managementOpen =
    now.getTime() <= changeDeadline.getTime() ||
    (cancelDeadline !== null && now.getTime() <= cancelDeadline.getTime());
  if (!managementOpen) {
    return { ok: false, code: "closed" };
  }

  if (await hitManagementRateLimit(env, "event", event.id, MANAGEMENT_REQUEST_EVENT_LIMIT, now)) {
    return { ok: false, code: "rate_limited" };
  }
  const ip = meta.clientIp?.trim();
  if (ip && (await hitManagementRateLimit(env, "ip", ip, MANAGEMENT_REQUEST_IP_LIMIT, now))) {
    return { ok: false, code: "rate_limited" };
  }
  const normalizedEmail = input.email.trim().toLowerCase();
  if (
    await hitManagementRateLimit(
      env,
      "email",
      `${event.id}:${normalizedEmail}`,
      MANAGEMENT_REQUEST_EMAIL_LIMIT,
      now,
    )
  ) {
    return { ok: false, code: "rate_limited" };
  }

  await enqueueJob(env, {
    type: "event.send_management_link",
    eventId: event.slug,
    eventSlug: event.slug,
    email: normalizedEmail,
    originUrl: meta.association.siteUrl,
    locale: meta.association.defaultLocale,
  });
  return { ok: true };
}

export interface ManagedAttendeeSummary {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  anonymous: boolean;
  attendeeNr: number;
  preferencesJson: string;
}

export interface ManagedRegistrationState {
  event: {
    id: string;
    slug: string;
    titleSv: string;
    titleEn: string | null;
    titleFi: string | null;
    parentEventId: string | null;
  };
  attendee: ManagedAttendeeSummary;
  avec: ManagedAttendeeSummary | null;
  isAvec: boolean;
  hasInvoice: boolean;
  lockedPriceField?: string | null;
  fields: Array<typeof eventRegistrationFields.$inferSelect>;
  canEdit: boolean;
  canCancel: boolean;
  changeDeadline: Date;
  cancelDeadline: Date | null;
}

export async function eventRequiresAuthForManagement(
  env: PlatformEnv,
  slug: string,
  now = new Date(),
): Promise<boolean> {
  if (!getFeatureFlags(env).events) return false;
  const db = createDb(env.DB);
  const event = await db.query.events.findFirst({
    where: eq(events.slug, slug),
    columns: {
      publishedAt: true,
      signUpMembersOnly: true,
      signUpEnabled: true,
      redirectLink: true,
    },
  });
  if (!event || !isEventPublished(event, now) || !event.signUpEnabled || event.redirectLink) {
    return false;
  }
  return event.signUpMembersOnly;
}

/**
 * Loads a registration referenced by a signed management token.
 * Enforces parity rules from `docs/dev/events.md`:
 * - Rejects tampered, expired, or wrong-event tokens.
 * - Rejects stale tokens if an admin has since changed the attendee's email.
 */
export async function getManagedRegistration(
  env: PlatformEnv,
  slug: string,
  token: string,
  now = new Date(),
  options?: { isAuthenticated?: boolean },
): Promise<ManagedRegistrationState | null> {
  if (!getFeatureFlags(env).events) return null;
  if (!env.SIGNING_SECRET) {
    return null;
  }
  const payload = await verifySignupManagementToken(token, env.SIGNING_SECRET, now);
  if (!payload) {
    return null;
  }

  const db = createDb(env.DB);
  const event = await db.query.events.findFirst({ where: eq(events.slug, slug) });
  if (!event || event.id !== payload.eventId || !isEventPublished(event, now)) {
    return null;
  }
  if (event.signUpMembersOnly && options?.isAuthenticated === false) {
    return null;
  }

  const storageEventId = event.parentEventId ?? event.id;
  const attendee = await db.query.eventAttendees.findFirst({
    where: event.parentEventId
      ? and(
          eq(eventAttendees.id, payload.attendeeId),
          eq(eventAttendees.eventId, storageEventId),
          eq(eventAttendees.originalEventId, event.id),
        )
      : and(
          eq(eventAttendees.id, payload.attendeeId),
          eq(eventAttendees.eventId, storageEventId),
          or(isNull(eventAttendees.originalEventId), eq(eventAttendees.originalEventId, event.id)),
        ),
  });

  if (!attendee || attendee.email.toLowerCase() !== payload.email.toLowerCase()) {
    return null;
  }

  const [fields, linkedAvec] = await Promise.all([
    db
      .select()
      .from(eventRegistrationFields)
      .where(eq(eventRegistrationFields.eventId, event.id))
      .orderBy(asc(eventRegistrationFields.choiceNumber)),
    db.query.eventAttendees.findFirst({
      where: eq(eventAttendees.avecForId, attendee.id),
    }),
  ]);

  const invoiceCheckIds = [
    attendee.id,
    ...(linkedAvec ? [linkedAvec.id] : []),
    ...(attendee.avecForId ? [attendee.avecForId] : []),
  ];
  const existingInvoices = await db
    .select({ id: eventInvoices.id })
    .from(eventInvoices)
    .where(inArray(eventInvoices.attendeeId, invoiceCheckIds))
    .limit(1);
  const hasInvoice = existingInvoices.length > 0;
  // Always lock the billing price selector when billing uses priceSelector, even
  // if the initial registration chose a 0-cent tier or the invoice job is still queued.
  const lockedPriceField = await resolveEventBillingPriceSelector(
    db,
    event.id,
    event.parentEventId,
  );

  const changeDeadline = getRegistrationChangeDeadline(event);
  const cancelDeadline = getRegistrationCancelDeadline(event);

  return {
    event: {
      id: event.id,
      slug: event.slug,
      titleSv: event.titleSv,
      titleEn: event.titleEn,
      titleFi: event.titleFi,
      parentEventId: event.parentEventId,
    },
    attendee: {
      id: attendee.id,
      email: attendee.email,
      firstName: attendee.firstName,
      lastName: attendee.lastName,
      anonymous: attendee.anonymous,
      attendeeNr: attendee.attendeeNr,
      preferencesJson: attendee.preferencesJson,
    },
    avec: linkedAvec
      ? {
          id: linkedAvec.id,
          email: linkedAvec.email,
          firstName: linkedAvec.firstName,
          lastName: linkedAvec.lastName,
          anonymous: linkedAvec.anonymous,
          attendeeNr: linkedAvec.attendeeNr,
          preferencesJson: linkedAvec.preferencesJson,
        }
      : null,
    isAvec: Boolean(attendee.avecForId),
    hasInvoice,
    lockedPriceField,
    fields,
    canEdit: now.getTime() <= changeDeadline.getTime(),
    canCancel: !hasInvoice && cancelDeadline !== null && now.getTime() <= cancelDeadline.getTime(),
    changeDeadline,
    cancelDeadline,
  };
}

export async function updateManagedRegistration(
  env: PlatformEnv,
  slug: string,
  token: string,
  updates: {
    firstName: string;
    lastName: string;
    anonymous: boolean;
    preferences?: Record<string, string | boolean | number>;
    avec?: {
      firstName: string;
      lastName: string;
      anonymous: boolean;
      preferences?: Record<string, string | boolean | number>;
    };
  },
  now = new Date(),
  options?: { isAuthenticated?: boolean },
): Promise<
  | { ok: true }
  | {
      ok: false;
      code: "auth_required" | "invalid_or_expired" | "change_closed" | "invoiced_price_locked";
    }
  | {
      ok: false;
      code: "validation_failed";
      message: string;
    }
> {
  if (!getFeatureFlags(env).events) return { ok: false, code: "invalid_or_expired" };
  if (
    options?.isAuthenticated === false &&
    (await eventRequiresAuthForManagement(env, slug, now))
  ) {
    return { ok: false, code: "auth_required" };
  }
  const state = await getManagedRegistration(env, slug, token, now, options);
  if (!state) {
    return { ok: false, code: "invalid_or_expired" };
  }
  if (!state.canEdit) {
    return { ok: false, code: "change_closed" };
  }

  const db = createDb(env.DB);
  const lockedPriceField = state.lockedPriceField ?? null;
  const effectivePrimaryFields = state.isAvec
    ? state.fields.filter((field) => !field.hideForAvec)
    : state.fields;
  // Parity with Django EventAttendeeChangeForm: custom questions were never
  // required for avecs at signup, so editing an avec's own signup must not
  // require unanswered questions either.
  const primaryFieldSpecs = toDynamicFieldSpecs(effectivePrimaryFields, {
    enforceRequired: !state.isAvec,
  });
  let primaryPreferencesJson = JSON.stringify(
    parseStoredPreferenceRecord(state.attendee.preferencesJson),
  );
  if (updates.preferences !== undefined) {
    const dynamicCheck = mergeDynamicRegistrationPreferences(
      primaryFieldSpecs,
      state.attendee.preferencesJson,
      updates.preferences,
    );
    if (!dynamicCheck.ok) {
      return {
        ok: false,
        code: "validation_failed",
        message: formatDynamicValidationError(dynamicCheck, effectivePrimaryFields),
      };
    }
    if (lockedPriceField) {
      const storedPrimary = parseStoredPreferenceRecord(state.attendee.preferencesJson);
      if (storedPrimary[lockedPriceField] !== dynamicCheck.cleaned[lockedPriceField]) {
        return { ok: false, code: "invoiced_price_locked" };
      }
    }
    primaryPreferencesJson = JSON.stringify(dynamicCheck.cleaned);
  }

  const primaryUpdate = db
    .update(eventAttendees)
    .set({
      firstName: updates.firstName.trim(),
      lastName: updates.lastName.trim(),
      anonymous: updates.anonymous,
      preferencesJson: primaryPreferencesJson,
      updatedAt: now,
    })
    .where(eq(eventAttendees.id, state.attendee.id));

  if (state.avec && updates.avec) {
    const avecFields = state.fields.filter((field) => !field.hideForAvec);
    const avecFieldSpecs = toDynamicFieldSpecs(avecFields, { enforceRequired: false });
    let avecPreferencesJson = JSON.stringify(
      parseStoredPreferenceRecord(state.avec.preferencesJson),
    );
    if (updates.avec.preferences !== undefined) {
      const avecCheck = mergeDynamicRegistrationPreferences(
        avecFieldSpecs,
        state.avec.preferencesJson,
        updates.avec.preferences,
      );
      if (!avecCheck.ok) {
        return {
          ok: false,
          code: "validation_failed",
          message: formatDynamicValidationError(avecCheck, avecFields),
        };
      }
      if (lockedPriceField) {
        const storedAvec = parseStoredPreferenceRecord(state.avec.preferencesJson);
        if (storedAvec[lockedPriceField] !== avecCheck.cleaned[lockedPriceField]) {
          return { ok: false, code: "invoiced_price_locked" };
        }
      }
      avecPreferencesJson = JSON.stringify(avecCheck.cleaned);
    }

    const avecUpdate = db
      .update(eventAttendees)
      .set({
        firstName: updates.avec.firstName.trim(),
        lastName: updates.avec.lastName.trim(),
        anonymous: updates.avec.anonymous,
        preferencesJson: avecPreferencesJson,
        updatedAt: now,
      })
      .where(eq(eventAttendees.id, state.avec.id));

    await db.batch([primaryUpdate, avecUpdate]);
  } else {
    await primaryUpdate;
  }

  const parentSlug = state.event.parentEventId
    ? await getEventSlugById(env, state.event.parentEventId)
    : null;
  await purgeEventPublicCache(env, [slug, parentSlug], false);
  return { ok: true };
}

export async function cancelManagedRegistration(
  env: PlatformEnv,
  slug: string,
  token: string,
  now = new Date(),
  options?: { isAuthenticated?: boolean },
): Promise<
  | { ok: true }
  | {
      ok: false;
      code: "auth_required" | "invalid_or_expired" | "cancel_closed" | "invoiced_cannot_cancel";
    }
> {
  if (!getFeatureFlags(env).events) return { ok: false, code: "invalid_or_expired" };
  if (
    options?.isAuthenticated === false &&
    (await eventRequiresAuthForManagement(env, slug, now))
  ) {
    return { ok: false, code: "auth_required" };
  }
  const state = await getManagedRegistration(env, slug, token, now, options);
  if (!state) {
    return { ok: false, code: "invalid_or_expired" };
  }
  if (state.hasInvoice) {
    return { ok: false, code: "invoiced_cannot_cancel" };
  }
  if (!state.canCancel) {
    return { ok: false, code: "cancel_closed" };
  }

  const db = createDb(env.DB);
  const storageEventId = state.event.parentEventId ?? state.event.id;

  let deletedRows: Array<{ id: string; email: string }>;
  try {
    deletedRows = await db
      .delete(eventAttendees)
      .where(
        or(
          eq(eventAttendees.id, state.attendee.id),
          eq(eventAttendees.avecForId, state.attendee.id),
        ),
      )
      .returning({ id: eventAttendees.id, email: eventAttendees.email });
  } catch (error) {
    if (isForeignKeyConstraintError(error)) {
      return { ok: false, code: "invoiced_cannot_cancel" };
    }
    throw error;
  }

  if (deletedRows.length === 0) {
    return { ok: false, code: "invalid_or_expired" };
  }

  try {
    const roomStub = env.EVENT_ROOM.getByName(storageEventId);
    await roomStub.releaseClaimedEmail(
      deletedRows.map((row) => row.email),
      deletedRows.length,
      state.event.parentEventId ? state.event.id : null,
    );
  } catch (releaseError) {
    console.warn(
      JSON.stringify({
        level: "warn",
        event: "registration.cancel_do_release_failed",
        storageEventId,
        attendeeId: state.attendee.id,
        error: releaseError instanceof Error ? releaseError.message : String(releaseError),
      }),
    );
  }

  const parentSlug = state.event.parentEventId
    ? await getEventSlugById(env, state.event.parentEventId)
    : null;
  await purgeEventPublicCache(env, [slug, parentSlug]);
  return { ok: true };
}

export interface AdminEventFields {
  slug: string;
  titleSv: string;
  titleEn?: string | null;
  titleFi?: string | null;
  contentSv: string;
  contentEn?: string | null;
  contentFi?: string | null;
  eventDateStart: Date;
  eventDateEnd: Date;
  signUpEnabled: boolean;
  requireRegistrationTerms?: boolean;
  signUpMembersOnly: boolean;
  signUpOpenMembers: Date | null;
  signUpOpenOthers: Date | null;
  signUpDeadline: Date | null;
  signUpCancelling: boolean;
  signUpCancellingDeadline: Date | null;
  signUpMaxParticipants: number;
  avecAllowed: boolean;
  passcode: string | null;
  captchaRequired: boolean;
  titleShine: boolean;
  template?: string | null;
  redirectLink?: string | null;
  backgroundImageKey: string | null;
  backgroundImageLayout: string;
  backgroundImageColor?: string | null;
  parentEventId: string | null;
  publishedAt: Date | null;
}

export interface CreateAdminEventInput extends AdminEventFields {
  authorId: string;
}

export type CreateAdminEventResult =
  | { ok: true; id: string; slug: string }
  | {
      ok: false;
      code: "duplicate_slug" | "invalid_dates" | "invalid_parent";
      id: "";
      slug: "";
    };

export async function createAdminEvent(
  env: PlatformEnv,
  input: CreateAdminEventInput,
): Promise<CreateAdminEventResult> {
  assertFeatureFlag(env, "events");
  if (
    Number.isNaN(input.eventDateStart.getTime()) ||
    Number.isNaN(input.eventDateEnd.getTime()) ||
    input.eventDateEnd.getTime() <= input.eventDateStart.getTime()
  ) {
    return { ok: false, code: "invalid_dates", id: "", slug: "" };
  }
  const db = createDb(env.DB);
  const now = new Date();
  const id = crypto.randomUUID();
  const slug = input.slug.trim().toLowerCase();
  const normalizedParentId = input.parentEventId?.trim() || null;

  if (normalizedParentId) {
    const parent = await db
      .select({ id: events.id, parentEventId: events.parentEventId })
      .from(events)
      .where(eq(events.id, normalizedParentId))
      .limit(1);
    if (!parent[0] || parent[0].parentEventId !== null) {
      return { ok: false, code: "invalid_parent", id: "", slug: "" };
    }
  }

  try {
    await db.insert(events).values({
      id,
      slug,
      titleSv: input.titleSv.trim(),
      titleEn: input.titleEn?.trim() || null,
      titleFi: input.titleFi?.trim() || null,
      contentSv: input.contentSv,
      contentEn: input.contentEn?.trim() || null,
      contentFi: input.contentFi?.trim() || null,
      eventDateStart: input.eventDateStart,
      eventDateEnd: input.eventDateEnd,
      signUpEnabled: input.signUpEnabled,
      requireRegistrationTerms: input.requireRegistrationTerms ?? true,
      signUpMembersOnly: input.signUpMembersOnly,
      signUpOpenMembers: input.signUpOpenMembers,
      signUpOpenOthers: input.signUpOpenOthers,
      signUpDeadline: input.signUpDeadline,
      signUpCancelling: input.signUpCancelling,
      signUpCancellingDeadline: input.signUpCancellingDeadline,
      signUpMaxParticipants: Math.max(0, input.signUpMaxParticipants),
      avecAllowed: input.avecAllowed,
      passcode: input.passcode?.trim() || null,
      captchaRequired: input.captchaRequired,
      titleShine: input.titleShine,
      template: input.template?.trim() || null,
      redirectLink: input.redirectLink?.trim() || null,
      backgroundImageKey: input.backgroundImageKey?.trim() || null,
      backgroundImageLayout: input.backgroundImageLayout,
      backgroundImageColor: input.backgroundImageKey?.trim()
        ? normalizeHexColor(input.backgroundImageColor)
        : null,
      parentEventId: normalizedParentId,
      publishedAt: input.publishedAt,
      authorId: input.authorId,
      createdAt: now,
      updatedAt: now,
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "duplicate_slug", id: "", slug: "" };
    }
    throw error;
  }

  await purgeEventPublicCache(env, [slug]);
  return { ok: true as const, id, slug };
}

export type UpdateAdminEventResult =
  | { ok: true; id: string; slug: string }
  | {
      ok: false;
      code:
        | "duplicate_slug"
        | "invalid_dates"
        | "invalid_parent"
        | "cannot_reparent_with_attendees"
        | "forbidden_publish";
      id: "";
      slug: "";
    };

export async function updateAdminEvent(
  env: PlatformEnv,
  eventId: string,
  input: AdminEventFields,
  options?: { canPublish?: boolean },
): Promise<UpdateAdminEventResult | null> {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const now = new Date();
  const slug = input.slug.trim().toLowerCase();
  const normalizedParentId = input.parentEventId?.trim() || null;
  const existing = await db
    .select({
      id: events.id,
      slug: events.slug,
      parentEventId: events.parentEventId,
      publishedAt: events.publishedAt,
    })
    .from(events)
    .where(eq(events.id, eventId))
    .limit(1);
  if (!existing[0]) {
    return null;
  }

  if (options?.canPublish === false) {
    const prevMs = existing[0].publishedAt ? existing[0].publishedAt.getTime() : null;
    const nextMs = input.publishedAt ? input.publishedAt.getTime() : null;
    if (prevMs !== nextMs) {
      return { ok: false, code: "forbidden_publish", id: "", slug: "" };
    }
  }

  if (
    Number.isNaN(input.eventDateStart.getTime()) ||
    Number.isNaN(input.eventDateEnd.getTime()) ||
    input.eventDateEnd.getTime() <= input.eventDateStart.getTime()
  ) {
    return { ok: false, code: "invalid_dates", id: "", slug: "" };
  }

  if (normalizedParentId) {
    if (normalizedParentId === eventId) {
      return { ok: false, code: "invalid_parent", id: "", slug: "" };
    }
    const [parent, ownChild] = await Promise.all([
      db
        .select({ id: events.id, parentEventId: events.parentEventId })
        .from(events)
        .where(eq(events.id, normalizedParentId))
        .limit(1),
      db.select({ id: events.id }).from(events).where(eq(events.parentEventId, eventId)).limit(1),
    ]);
    if (!parent[0] || parent[0].parentEventId !== null || ownChild.length > 0) {
      return { ok: false, code: "invalid_parent", id: "", slug: "" };
    }
  }

  if (normalizedParentId !== existing[0].parentEventId) {
    const linkedAttendee = await db
      .select({ id: eventAttendees.id })
      .from(eventAttendees)
      .where(or(eq(eventAttendees.eventId, eventId), eq(eventAttendees.originalEventId, eventId)))
      .limit(1);
    if (linkedAttendee.length > 0) {
      return { ok: false, code: "cannot_reparent_with_attendees", id: "", slug: "" };
    }
  }

  let updated: Array<{ id: string; slug: string }>;
  try {
    updated = await db
      .update(events)
      .set({
        slug,
        titleSv: input.titleSv.trim(),
        titleEn: input.titleEn?.trim() || null,
        titleFi: input.titleFi?.trim() || null,
        contentSv: input.contentSv,
        contentEn: input.contentEn?.trim() || null,
        contentFi: input.contentFi?.trim() || null,
        eventDateStart: input.eventDateStart,
        eventDateEnd: input.eventDateEnd,
        signUpEnabled: input.signUpEnabled,
        requireRegistrationTerms: input.requireRegistrationTerms ?? true,
        signUpMembersOnly: input.signUpMembersOnly,
        signUpOpenMembers: input.signUpOpenMembers,
        signUpOpenOthers: input.signUpOpenOthers,
        signUpDeadline: input.signUpDeadline,
        signUpCancelling: input.signUpCancelling,
        signUpCancellingDeadline: input.signUpCancellingDeadline,
        signUpMaxParticipants: Math.max(0, input.signUpMaxParticipants),
        avecAllowed: input.avecAllowed,
        passcode: input.passcode?.trim() || null,
        captchaRequired: input.captchaRequired,
        titleShine: input.titleShine,
        template: input.template?.trim() || null,
        redirectLink: input.redirectLink?.trim() || null,
        backgroundImageKey: input.backgroundImageKey?.trim() || null,
        backgroundImageLayout: input.backgroundImageLayout,
        backgroundImageColor: input.backgroundImageKey?.trim()
          ? normalizeHexColor(input.backgroundImageColor)
          : null,
        parentEventId: normalizedParentId,
        publishedAt: input.publishedAt,
        updatedAt: now,
      })
      .where(eq(events.id, eventId))
      .returning({ id: events.id, slug: events.slug });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "duplicate_slug", id: "", slug: "" };
    }
    throw error;
  }
  if (updated[0]) {
    await purgeEventPublicCache(env, [existing[0].slug, updated[0].slug]);
  }
  return updated[0] ? { ok: true as const, ...updated[0] } : null;
}

export async function getAdminEventById(env: PlatformEnv, eventId: string) {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const rows = await db.select().from(events).where(eq(events.id, eventId)).limit(1);
  if (!rows[0]) return null;
  return {
    ...rows[0],
    backgroundImageUrl: rows[0].backgroundImageKey
      ? buildPublicMediaUrl(env, rows[0].backgroundImageKey)
      : null,
  };
}

export async function listEventRegistrationFieldsAdmin(env: PlatformEnv, eventId: string) {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  return db
    .select()
    .from(eventRegistrationFields)
    .where(eq(eventRegistrationFields.eventId, eventId))
    .orderBy(asc(eventRegistrationFields.choiceNumber));
}

export type RegistrationFieldMutationErrorCode =
  | "not_found"
  | "name_locked_by_attendees"
  | "empty_name"
  | "reserved_field_name"
  | "duplicate_field_name"
  | "empty_choices"
  | "duplicate_choice";

export async function addEventRegistrationField(
  env: PlatformEnv,
  input: {
    eventId: string;
    name: string;
    labelSv: string;
    labelEn?: string | null;
    labelFi?: string | null;
    fieldType: "text" | "choice" | "checkbox" | "number";
    required: boolean;
    publicInfo: boolean;
    hideForAvec?: boolean;
    choiceList: string;
    choiceNumber: number;
  },
): Promise<{ ok: true } | { ok: false; code: RegistrationFieldMutationErrorCode }> {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const existingFields = await db
    .select({ name: eventRegistrationFields.name })
    .from(eventRegistrationFields)
    .where(eq(eventRegistrationFields.eventId, input.eventId));
  const validation = validateRegistrationFieldDefinition(
    { name: input.name, fieldType: input.fieldType, choiceList: input.choiceList },
    existingFields.map((row) => row.name),
  );
  if (!validation.ok) {
    return { ok: false, code: validation.code };
  }
  await db.insert(eventRegistrationFields).values({
    id: crypto.randomUUID(),
    eventId: input.eventId,
    name: validation.normalizedName,
    labelSv: input.labelSv.trim(),
    labelEn: input.labelEn?.trim() || null,
    labelFi: input.labelFi?.trim() || null,
    fieldType: input.fieldType,
    required: input.required,
    publicInfo: input.publicInfo,
    hideForAvec: input.hideForAvec ?? false,
    choiceList: validation.normalizedChoiceList,
    choiceNumber: input.choiceNumber,
  });
  await purgeEventPublicCache(env, [await getEventSlugById(env, input.eventId)], false);
  return { ok: true };
}

export async function updateEventRegistrationField(
  env: PlatformEnv,
  fieldId: string,
  input: {
    name: string;
    labelSv: string;
    labelEn?: string | null;
    labelFi?: string | null;
    fieldType: "text" | "choice" | "checkbox" | "number";
    required: boolean;
    publicInfo: boolean;
    hideForAvec?: boolean;
    choiceList: string;
    choiceNumber: number;
  },
): Promise<{ ok: true } | { ok: false; code: RegistrationFieldMutationErrorCode }> {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const currentField = await db
    .select({ eventId: eventRegistrationFields.eventId, name: eventRegistrationFields.name })
    .from(eventRegistrationFields)
    .where(eq(eventRegistrationFields.id, fieldId))
    .limit(1);
  if (!currentField[0]) return { ok: false, code: "not_found" };

  const siblingFields = await db
    .select({ name: eventRegistrationFields.name })
    .from(eventRegistrationFields)
    .where(
      and(
        eq(eventRegistrationFields.eventId, currentField[0].eventId),
        ne(eventRegistrationFields.id, fieldId),
      ),
    );
  const validation = validateRegistrationFieldDefinition(
    { name: input.name, fieldType: input.fieldType, choiceList: input.choiceList },
    siblingFields.map((row) => row.name),
  );
  if (!validation.ok) {
    return { ok: false, code: validation.code };
  }

  if (currentField[0].name !== validation.normalizedName) {
    const registrations = await db
      .select({ id: eventAttendees.id })
      .from(eventAttendees)
      .where(
        or(
          eq(eventAttendees.eventId, currentField[0].eventId),
          eq(eventAttendees.originalEventId, currentField[0].eventId),
        ),
      )
      .limit(1);
    if (registrations.length > 0) return { ok: false, code: "name_locked_by_attendees" };
  }
  const updated = await db
    .update(eventRegistrationFields)
    .set({
      name: validation.normalizedName,
      labelSv: input.labelSv.trim(),
      labelEn: input.labelEn?.trim() || null,
      labelFi: input.labelFi?.trim() || null,
      fieldType: input.fieldType,
      required: input.required,
      publicInfo: input.publicInfo,
      hideForAvec: input.hideForAvec ?? false,
      choiceList: validation.normalizedChoiceList,
      choiceNumber: input.choiceNumber,
    })
    .where(eq(eventRegistrationFields.id, fieldId))
    .returning({ id: eventRegistrationFields.id });
  if (updated.length > 0) {
    await purgeEventPublicCache(env, [await getEventSlugById(env, currentField[0].eventId)], false);
    return { ok: true };
  }
  return { ok: false, code: "not_found" };
}

export async function deleteEventRegistrationField(env: PlatformEnv, fieldId: string) {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const currentField = await db
    .select({ eventId: eventRegistrationFields.eventId })
    .from(eventRegistrationFields)
    .where(eq(eventRegistrationFields.id, fieldId))
    .limit(1);
  const deleted = await db
    .delete(eventRegistrationFields)
    .where(eq(eventRegistrationFields.id, fieldId))
    .returning({ id: eventRegistrationFields.id });
  if (deleted.length > 0) {
    await purgeEventPublicCache(
      env,
      [currentField[0] ? await getEventSlugById(env, currentField[0].eventId) : null],
      false,
    );
  }
  return deleted.length > 0;
}

export async function reorderEventRegistrationFields(
  env: PlatformEnv,
  eventId: string,
  orderedFieldIds: string[],
) {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const existing = await db
    .select({ id: eventRegistrationFields.id })
    .from(eventRegistrationFields)
    .where(eq(eventRegistrationFields.eventId, eventId))
    .orderBy(asc(eventRegistrationFields.choiceNumber));
  const existingIds = new Set(existing.map((row) => row.id));
  const validOrdered = orderedFieldIds.filter((id) => existingIds.has(id));
  const remaining = existing.map((row) => row.id).filter((id) => !validOrdered.includes(id));
  const finalOrder = [...validOrdered, ...remaining];
  if (finalOrder.length === 0) return { ok: true as const, count: 0 };

  const chunkSize = 40;
  for (let offset = 0; offset < finalOrder.length; offset += chunkSize) {
    const chunk = finalOrder.slice(offset, offset + chunkSize);
    const statements = chunk.map((fieldId, idx) =>
      db
        .update(eventRegistrationFields)
        .set({ choiceNumber: (offset + idx + 1) * 10 })
        .where(
          and(
            eq(eventRegistrationFields.id, fieldId),
            eq(eventRegistrationFields.eventId, eventId),
          ),
        ),
    );
    const [first, ...rest] = statements;
    if (first) {
      await db.batch([first, ...rest]);
    }
  }
  await purgeEventPublicCache(env, [await getEventSlugById(env, eventId)], false);
  return { ok: true as const, count: finalOrder.length };
}

export async function bulkSetEventsPublished(
  env: PlatformEnv,
  eventIds: string[],
  published: boolean,
) {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const ids = Array.from(new Set(eventIds)).slice(0, 50);
  if (ids.length === 0) return { updated: 0 };
  const slugs = await getEventSlugsByIds(env, ids);
  const now = new Date();
  await db
    .update(events)
    .set({ publishedAt: published ? now : null, updatedAt: now })
    .where(inArray(events.id, ids));
  await purgeEventPublicCache(env, slugs);
  return { updated: ids.length };
}

async function syncEventRoomWithD1(env: PlatformEnv, storageEventId: string): Promise<void> {
  const db = createDb(env.DB);
  const [storageEvent, rows] = await Promise.all([
    db
      .select({ attendeeNrCounter: events.attendeeNrCounter })
      .from(events)
      .where(eq(events.id, storageEventId))
      .limit(1),
    db
      .select({
        email: eventAttendees.email,
        attendeeNr: eventAttendees.attendeeNr,
        originalEventId: eventAttendees.originalEventId,
      })
      .from(eventAttendees)
      .where(eq(eventAttendees.eventId, storageEventId)),
  ]);
  const counter = storageEvent[0]?.attendeeNrCounter ?? 0;
  try {
    const roomStub = env.EVENT_ROOM.getByName(storageEventId);
    await roomStub.reconcileFromD1(rows, counter);
  } catch (error) {
    console.warn(
      JSON.stringify({
        level: "warn",
        event: "events.do_reconcile_failed",
        storageEventId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}

export async function deleteAdminEvent(
  env: PlatformEnv,
  eventId: string,
  actorUserId?: string,
  options?: { allowDeleteInvoices?: boolean },
): Promise<{ ok: true } | { ok: false; code: "not_found" | "has_invoice" }> {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const existing = await db
    .select({
      id: events.id,
      slug: events.slug,
      titleSv: events.titleSv,
      parentEventId: events.parentEventId,
      backgroundImageKey: events.backgroundImageKey,
    })
    .from(events)
    .where(eq(events.id, eventId))
    .limit(1);
  if (!existing[0]) {
    return { ok: false, code: "not_found" };
  }

  if (options?.allowDeleteInvoices === false) {
    const invoiceRows = await db
      .select({ id: eventInvoices.id })
      .from(eventInvoices)
      .where(
        or(
          eq(eventInvoices.eventId, eventId),
          sql`${eventInvoices.attendeeId} IN (SELECT id FROM event_attendees WHERE event_id = ${eventId})`,
        ),
      )
      .limit(1);
    if (invoiceRows.length > 0) {
      return { ok: false, code: "has_invoice" };
    }
  }

  const parentSlug = existing[0].parentEventId
    ? await getEventSlugById(env, existing[0].parentEventId)
    : null;
  const now = new Date();
  const auditStatement = actorUserId
    ? [
        db.insert(adminAuditLog).values({
          id: crypto.randomUUID(),
          actorUserId,
          action: "event.delete",
          targetType: "event",
          targetId: eventId,
          summary: `Deleted event ${existing[0].titleSv} (${existing[0].slug})`,
          detailsJson: JSON.stringify({ slug: existing[0].slug }),
          createdAt: now,
        }),
      ]
    : [];

  if (options?.allowDeleteInvoices === false) {
    const noInvoicesGuard = sql`NOT EXISTS (SELECT 1 FROM ${eventInvoices} WHERE ${eventInvoices.eventId} = ${eventId} OR ${eventInvoices.attendeeId} IN (SELECT id FROM ${eventAttendees} WHERE event_id = ${eventId}))`;
    const [, deletedEvents] = await db.batch([
      db
        .update(events)
        .set({ parentEventId: null, updatedAt: now })
        .where(and(eq(events.parentEventId, eventId), noInvoicesGuard)),
      db
        .delete(events)
        .where(and(eq(events.id, eventId), noInvoicesGuard))
        .returning({ id: events.id }),
    ]);
    if (deletedEvents.length === 0) {
      return { ok: false, code: "has_invoice" };
    }
    if (auditStatement[0]) {
      await auditStatement[0];
    }
  } else {
    await db.batch([
      db
        .delete(eventInvoices)
        .where(
          or(
            eq(eventInvoices.eventId, eventId),
            sql`${eventInvoices.attendeeId} IN (SELECT id FROM event_attendees WHERE event_id = ${eventId})`,
          ),
        ),
      db
        .update(events)
        .set({ parentEventId: null, updatedAt: now })
        .where(eq(events.parentEventId, eventId)),
      db.delete(events).where(eq(events.id, eventId)),
      ...auditStatement,
    ]);
  }

  if (existing[0].parentEventId) {
    await syncEventRoomWithD1(env, existing[0].parentEventId);
  }
  await deleteEventBackgroundBestEffort(env, existing[0].backgroundImageKey);
  await purgeEventPublicCache(env, [existing[0].slug, parentSlug]);
  return { ok: true };
}

export async function listAdminEventAttendees(env: PlatformEnv, eventId: string) {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const event = await db
    .select({
      id: events.id,
      parentEventId: events.parentEventId,
      signUpMaxParticipants: events.signUpMaxParticipants,
    })
    .from(events)
    .where(eq(events.id, eventId))
    .limit(1);
  if (!event[0]) return [];

  const storageEventId = event[0].parentEventId ?? event[0].id;
  const attendeeWhere = event[0].parentEventId
    ? and(
        eq(eventAttendees.eventId, storageEventId),
        eq(eventAttendees.originalEventId, event[0].id),
      )
    : eq(eventAttendees.eventId, storageEventId);
  return db
    .select({
      id: eventAttendees.id,
      eventId: eventAttendees.eventId,
      originalEventId: eventAttendees.originalEventId,
      userId: eventAttendees.userId,
      email: eventAttendees.email,
      firstName: eventAttendees.firstName,
      lastName: eventAttendees.lastName,
      anonymous: eventAttendees.anonymous,
      attendeeNr: eventAttendees.attendeeNr,
      avecForId: eventAttendees.avecForId,
      preferencesJson: eventAttendees.preferencesJson,
      createdAt: eventAttendees.createdAt,
      updatedAt: eventAttendees.updatedAt,
    })
    .from(eventAttendees)
    .where(attendeeWhere)
    .orderBy(asc(eventAttendees.attendeeNr), asc(eventAttendees.createdAt));
}

export type EventAttendeeAdminListParams = {
  query?: string;
  page?: number;
  pageSize?: number;
};

export async function listAdminEventAttendeesPage(
  env: PlatformEnv,
  eventId: string,
  params: EventAttendeeAdminListParams = {},
) {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const event = await db
    .select({
      id: events.id,
      parentEventId: events.parentEventId,
    })
    .from(events)
    .where(eq(events.id, eventId))
    .limit(1);
  if (!event[0]) {
    return { items: [], totalCount: 0, page: 1, pageSize: 25, totalPages: 1 };
  }
  const storageEventId = event[0].parentEventId ?? event[0].id;
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const conditions = [eq(eventAttendees.eventId, storageEventId)];
  if (event[0].parentEventId) {
    conditions.push(eq(eventAttendees.originalEventId, event[0].id));
  }
  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${eventAttendees.firstName}) LIKE ${pattern} OR LOWER(${eventAttendees.lastName}) LIKE ${pattern} OR LOWER(${eventAttendees.email}) LIKE ${pattern} OR CAST(${eventAttendees.attendeeNr} AS TEXT) LIKE ${pattern})`,
    );
  }
  const whereClause = and(...conditions);
  const [countRow] = await db.select({ total: count() }).from(eventAttendees).where(whereClause);
  const totalCount = Number(countRow?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * pageSize;

  const scopeWhere = event[0].parentEventId
    ? "event_id = ? AND original_event_id = ?"
    : "event_id = ?";
  const scopeBindings: Array<string | number> = event[0].parentEventId
    ? [storageEventId, event[0].id]
    : [storageEventId];
  const filterWhere = needle
    ? "WHERE (LOWER(first_name) LIKE ? OR LOWER(last_name) LIKE ? OR LOWER(email) LIKE ? OR CAST(attendee_nr AS TEXT) LIKE ?)"
    : "";
  const filterBindings: string[] = needle
    ? [`%${needle}%`, `%${needle}%`, `%${needle}%`, `%${needle}%`]
    : [];

  const rowsResult = await env.DB.prepare(
    `WITH ranked AS (
       SELECT
         id,
         event_id,
         original_event_id,
         user_id,
         email,
         first_name,
         last_name,
         anonymous,
         attendee_nr,
         avec_for_id,
         preferences_json,
         created_at,
         updated_at,
         (ROW_NUMBER() OVER (ORDER BY attendee_nr ASC, created_at ASC) - 1) AS position
       FROM event_attendees
       WHERE ${scopeWhere}
     ),
     page AS (
       SELECT
         id,
         event_id,
         original_event_id,
         user_id,
         email,
         first_name,
         last_name,
         anonymous,
         attendee_nr,
         avec_for_id,
         preferences_json,
         created_at,
         updated_at,
         position
       FROM ranked
       ${filterWhere}
       ORDER BY attendee_nr ASC, created_at ASC
       LIMIT ? OFFSET ?
     )
     SELECT
       page.id,
       page.event_id,
       page.original_event_id,
       page.user_id,
       page.email,
       page.first_name,
       page.last_name,
       page.anonymous,
       page.attendee_nr,
       page.avec_for_id,
       CASE
         WHEN primary_att.id IS NOT NULL THEN TRIM(primary_att.first_name || ' ' || primary_att.last_name)
         ELSE NULL
       END AS avec_for_name,
       page.preferences_json,
       page.created_at,
       page.updated_at,
       page.position,
       EXISTS (
         SELECT 1 FROM event_invoices ei
         WHERE ei.attendee_id = page.id
            OR ei.attendee_id IN (
              SELECT a.id FROM event_attendees a WHERE a.avec_for_id = page.id
            )
       ) AS has_invoice
     FROM page
     LEFT JOIN event_attendees primary_att ON primary_att.id = page.avec_for_id
     ORDER BY page.attendee_nr ASC, page.created_at ASC`,
  )
    .bind(...scopeBindings, ...filterBindings, pageSize, offset)
    .all<{
      id: string;
      event_id: string;
      original_event_id: string | null;
      user_id: string | null;
      email: string;
      first_name: string;
      last_name: string;
      anonymous: number;
      attendee_nr: number;
      avec_for_id: string | null;
      avec_for_name: string | null;
      preferences_json: string;
      created_at: number;
      updated_at: number;
      position: number;
      has_invoice: number;
    }>();

  return {
    items: (rowsResult.results ?? []).map((row) => ({
      id: row.id,
      eventId: row.event_id,
      originalEventId: row.original_event_id,
      userId: row.user_id,
      email: row.email,
      firstName: row.first_name,
      lastName: row.last_name,
      anonymous: Boolean(row.anonymous),
      attendeeNr: Number(row.attendee_nr),
      avecForId: row.avec_for_id,
      avecForName: row.avec_for_name,
      preferencesJson: row.preferences_json,
      createdAt: new Date(Number(row.created_at)),
      updatedAt: new Date(Number(row.updated_at)),
      position: Number(row.position),
      hasInvoice: Boolean(row.has_invoice),
    })),
    totalCount,
    page,
    pageSize,
    totalPages,
  };
}

export async function listAdminEventAttendeePairingOptions(env: PlatformEnv, eventId: string) {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const event = await db
    .select({ id: events.id, parentEventId: events.parentEventId })
    .from(events)
    .where(eq(events.id, eventId))
    .limit(1);
  if (!event[0]) return [];

  const storageEventId = event[0].parentEventId ?? event[0].id;
  const conditions = [eq(eventAttendees.eventId, storageEventId), isNull(eventAttendees.avecForId)];
  if (event[0].parentEventId) {
    conditions.push(eq(eventAttendees.originalEventId, event[0].id));
  }
  return db
    .select({
      id: eventAttendees.id,
      attendeeNr: eventAttendees.attendeeNr,
      firstName: eventAttendees.firstName,
      lastName: eventAttendees.lastName,
      email: eventAttendees.email,
    })
    .from(eventAttendees)
    .where(and(...conditions))
    .orderBy(asc(eventAttendees.attendeeNr), asc(eventAttendees.createdAt))
    .limit(500);
}

export async function exportAdminEventAttendeesCsv(
  env: PlatformEnv,
  eventId: string,
): Promise<string | null> {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const event = await db.query.events.findFirst({ where: eq(events.id, eventId) });
  if (!event) return null;

  const storageEventId = event.parentEventId ?? event.id;
  const conditions = [eq(eventAttendees.eventId, storageEventId)];
  if (event.parentEventId) {
    conditions.push(eq(eventAttendees.originalEventId, event.id));
  }
  const [rows, fieldRows] = await Promise.all([
    db
      .select()
      .from(eventAttendees)
      .where(and(...conditions))
      .orderBy(asc(eventAttendees.attendeeNr), asc(eventAttendees.createdAt)),
    db
      .select({ name: eventRegistrationFields.name })
      .from(eventRegistrationFields)
      .where(eq(eventRegistrationFields.eventId, event.id))
      .orderBy(asc(eventRegistrationFields.choiceNumber)),
  ]);

  const attendeeNameById = new Map<string, string>();
  for (const row of rows) {
    attendeeNameById.set(row.id, `${row.firstName} ${row.lastName}`.trim());
  }
  const missingPrimaryIds = Array.from(
    new Set(
      rows
        .map((row) => row.avecForId)
        .filter(
          (id): id is string =>
            typeof id === "string" && id.length > 0 && !attendeeNameById.has(id),
        ),
    ),
  );
  for (let i = 0; i < missingPrimaryIds.length; i += EVENT_IN_CHUNK_SIZE) {
    const chunk = missingPrimaryIds.slice(i, i + EVENT_IN_CHUNK_SIZE);
    const primaries = await db
      .select({
        id: eventAttendees.id,
        firstName: eventAttendees.firstName,
        lastName: eventAttendees.lastName,
      })
      .from(eventAttendees)
      .where(inArray(eventAttendees.id, chunk));
    for (const primary of primaries) {
      attendeeNameById.set(primary.id, `${primary.firstName} ${primary.lastName}`.trim());
    }
  }

  const parsedPrefs = rows.map((row) => parseStoredPreferenceRecord(row.preferencesJson));
  const fieldNames: string[] = [];
  const seenFields = new Set<string>();
  for (const field of fieldRows) {
    if (field.name && !seenFields.has(field.name)) {
      seenFields.add(field.name);
      fieldNames.push(field.name);
    }
  }
  for (const prefs of parsedPrefs) {
    for (const key of Object.keys(prefs)) {
      if (!seenFields.has(key)) {
        seenFields.add(key);
        fieldNames.push(key);
      }
    }
  }

  const maxParticipants = event.signUpMaxParticipants ?? 0;
  const header = [
    "#",
    "First name",
    "Last name",
    "Email",
    "Anonymous",
    "Avec",
    "Reserve",
    "Registered at",
    ...fieldNames,
  ];
  const lines = [header.map(escapeCsvCell).join(",")];
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    if (!row) continue;
    const prefs = parsedPrefs[index] ?? {};
    const isReserve = maxParticipants > 0 && index >= maxParticipants;
    const cells = [
      String(row.attendeeNr),
      row.firstName,
      row.lastName,
      row.email,
      row.anonymous ? "true" : "false",
      row.avecForId ? (attendeeNameById.get(row.avecForId) ?? "") : "",
      isReserve ? "true" : "false",
      new Date(row.createdAt).toISOString(),
      ...fieldNames.map((name) => {
        const value = prefs[name];
        return value === undefined ? "" : String(value);
      }),
    ];
    lines.push(cells.map(escapeCsvCell).join(","));
  }
  return lines.join("\n");
}

export async function adminAddEventAttendee(
  env: PlatformEnv,
  eventId: string,
  input: {
    firstName: string;
    lastName: string;
    email: string;
    anonymous: boolean;
    preferences?: Record<string, string | boolean | number>;
  },
  actorUserId?: string,
): Promise<
  | { ok: true; id: string; attendeeNr: number }
  | { ok: false; code: "event_not_found" | "duplicate_email" | "invalid_field" }
> {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const event = await db.query.events.findFirst({ where: eq(events.id, eventId) });
  if (!event) return { ok: false, code: "event_not_found" };

  const storageEventId = event.parentEventId ?? event.id;
  const storageEvent =
    storageEventId === event.id
      ? event
      : await db.query.events.findFirst({ where: eq(events.id, storageEventId) });
  if (!storageEvent) return { ok: false, code: "event_not_found" };

  const normalizedEmail = input.email.trim().toLowerCase();
  const duplicate = await db
    .select({ id: eventAttendees.id })
    .from(eventAttendees)
    .where(
      and(eq(eventAttendees.eventId, storageEventId), eq(eventAttendees.email, normalizedEmail)),
    )
    .limit(1);
  if (duplicate.length > 0) return { ok: false, code: "duplicate_email" };

  const [countRows, maxRow, eventFields] = await Promise.all([
    event.parentEventId
      ? db
          .select({
            total: count(),
            childTotal: sql<number>`COALESCE(SUM(CASE WHEN ${eventAttendees.originalEventId} = ${event.id} THEN 1 ELSE 0 END), 0)`,
          })
          .from(eventAttendees)
          .where(eq(eventAttendees.eventId, storageEventId))
      : db
          .select({
            total: count(),
            childTotal: sql<number>`0`,
          })
          .from(eventAttendees)
          .where(eq(eventAttendees.eventId, storageEventId)),
    db
      .select({ maxNr: sql<number>`COALESCE(MAX(${eventAttendees.attendeeNr}), 0)` })
      .from(eventAttendees)
      .where(eq(eventAttendees.eventId, storageEventId)),
    db
      .select()
      .from(eventRegistrationFields)
      .where(eq(eventRegistrationFields.eventId, event.id))
      .orderBy(asc(eventRegistrationFields.choiceNumber)),
  ]);

  // Admin manual additions do not collect custom registration fields in the UI,
  // so allow missing required answers while still validating any supplied answers.
  const adminFieldSpecs = toDynamicFieldSpecs(eventFields).map((spec) => ({
    ...spec,
    required: false,
  }));
  const dynamicCheck = validateDynamicRegistrationAnswers(adminFieldSpecs, input.preferences ?? {});
  if (!dynamicCheck.ok) {
    return { ok: false, code: "invalid_field" };
  }

  const d1AttendeeCount = Number(countRows[0]?.total ?? 0);
  const d1ChildAttendeeCount = event.parentEventId
    ? Number(countRows[0]?.childTotal ?? 0)
    : undefined;
  const currentMax = Math.max(storageEvent.attendeeNrCounter, Number(maxRow[0]?.maxNr ?? 0));
  const roomStub = env.EVENT_ROOM.getByName(storageEventId);

  for (let attempt = 0; attempt < 2; attempt++) {
    const reservation = await roomStub.reserveSlot({
      email: normalizedEmail,
      seats: 1,
      maxParticipants: 0,
      isChildEvent: event.parentEventId !== null,
      eventId: event.id,
      d1AttendeeCount,
      d1ChildAttendeeCount,
      d1AttendeeNrCounter: currentMax,
    });
    if (!reservation.ok) {
      return { ok: false, code: "duplicate_email" };
    }

    const nextNr = reservation.assignedNumbers[0] ?? reservation.nextCounter;
    const id = crypto.randomUUID();
    const now = new Date();

    try {
      await db.batch([
        db
          .update(events)
          .set({
            attendeeNrCounter: sql`MAX(${events.attendeeNrCounter}, ${reservation.nextCounter})`,
            updatedAt: now,
          })
          .where(eq(events.id, storageEventId)),
        db.insert(eventAttendees).values({
          id,
          eventId: storageEventId,
          originalEventId: event.parentEventId ? event.id : null,
          userId: null,
          email: normalizedEmail,
          firstName: input.firstName.trim(),
          lastName: input.lastName.trim(),
          anonymous: input.anonymous,
          attendeeNr: nextNr,
          preferencesJson: JSON.stringify(dynamicCheck.cleaned),
          createdAt: now,
          updatedAt: now,
        }),
        ...(actorUserId
          ? [
              db.insert(adminAuditLog).values({
                id: crypto.randomUUID(),
                actorUserId,
                action: "event.attendee.add",
                targetType: "event_attendee",
                targetId: id,
                summary: `Added attendee #${nextNr} to event ${event.slug}`,
                detailsJson: JSON.stringify({ eventId: storageEventId, attendeeNr: nextNr }),
                createdAt: now,
              }),
            ]
          : []),
      ]);

      await purgeEventPublicCache(env, [event.slug, storageEvent.slug]);
      return { ok: true, id, attendeeNr: nextNr };
    } catch (error) {
      try {
        await roomStub.releaseClaimedEmail(
          normalizedEmail,
          1,
          event.parentEventId ? event.id : null,
        );
      } catch (releaseError) {
        console.warn(
          JSON.stringify({
            level: "warn",
            event: "events.admin_add_do_release_failed",
            storageEventId,
            error: releaseError instanceof Error ? releaseError.message : String(releaseError),
          }),
        );
      }
      if (isUniqueConstraintError(error)) {
        if (isAttendeeNrUniqueError(error)) {
          if (attempt === 0) {
            await syncEventRoomWithD1(env, storageEventId);
            continue;
          }
          throw error;
        }
        return { ok: false, code: "duplicate_email" };
      }
      throw error;
    }
  }

  throw new Error("Failed to allocate unique attendee number.");
}

export async function adminUpdateEventAttendee(
  env: PlatformEnv,
  eventId: string,
  attendeeId: string,
  input: {
    firstName: string;
    lastName: string;
    email: string;
    anonymous: boolean;
    preferencesJson?: string;
    preferences?: Record<string, string | boolean | number>;
    avecForId?: string | null;
  },
  actorUserId?: string,
): Promise<
  | { ok: true }
  | { ok: false; code: "not_found" | "duplicate_email" | "invalid_preferences" | "invalid_avec" }
> {
  assertFeatureFlag(env, "events");
  let nextPreferencesJson: string | undefined;
  if (input.preferences !== undefined) {
    const normalized: Record<string, string | boolean | number> = {};
    for (const [rawKey, rawValue] of Object.entries(input.preferences)) {
      const key = rawKey.trim();
      if (!key) continue;
      if (typeof rawValue === "string") {
        const trimmed = rawValue.trim();
        if (trimmed) normalized[key] = trimmed;
      } else if (typeof rawValue === "boolean") {
        normalized[key] = rawValue;
      } else if (typeof rawValue === "number" && Number.isFinite(rawValue)) {
        normalized[key] = rawValue;
      } else {
        return { ok: false, code: "invalid_preferences" };
      }
    }
    nextPreferencesJson = JSON.stringify(normalized);
  } else if (input.preferencesJson !== undefined) {
    try {
      const parsed: unknown = JSON.parse(input.preferencesJson);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return { ok: false, code: "invalid_preferences" };
      }
      nextPreferencesJson = input.preferencesJson;
    } catch {
      return { ok: false, code: "invalid_preferences" };
    }
  }
  const db = createDb(env.DB);
  const event = await db.query.events.findFirst({ where: eq(events.id, eventId) });
  if (!event) return { ok: false, code: "not_found" };
  const storageEventId = event.parentEventId ?? event.id;

  const existing = await db.query.eventAttendees.findFirst({
    where: event.parentEventId
      ? and(
          eq(eventAttendees.id, attendeeId),
          eq(eventAttendees.eventId, storageEventId),
          eq(eventAttendees.originalEventId, event.id),
        )
      : and(eq(eventAttendees.id, attendeeId), eq(eventAttendees.eventId, storageEventId)),
  });
  if (!existing) return { ok: false, code: "not_found" };

  let nextAvecForId: string | null | undefined;
  if (input.avecForId !== undefined) {
    const trimmedAvec = input.avecForId ? input.avecForId.trim() || null : null;
    if (trimmedAvec !== null) {
      if (trimmedAvec === attendeeId) {
        return { ok: false, code: "invalid_avec" };
      }
      const [targetPrimary, ownLinkedAvec] = await Promise.all([
        db.query.eventAttendees.findFirst({
          where: event.parentEventId
            ? and(
                eq(eventAttendees.id, trimmedAvec),
                eq(eventAttendees.eventId, storageEventId),
                eq(eventAttendees.originalEventId, event.id),
              )
            : and(eq(eventAttendees.id, trimmedAvec), eq(eventAttendees.eventId, storageEventId)),
          columns: { id: true, avecForId: true },
        }),
        db
          .select({ id: eventAttendees.id })
          .from(eventAttendees)
          .where(eq(eventAttendees.avecForId, attendeeId))
          .limit(1),
      ]);
      if (!targetPrimary || targetPrimary.avecForId !== null || ownLinkedAvec.length > 0) {
        return { ok: false, code: "invalid_avec" };
      }
    }
    nextAvecForId = trimmedAvec;
  }

  const normalizedEmail = input.email.trim().toLowerCase();

  const now = new Date();
  try {
    await db.batch([
      db
        .update(eventAttendees)
        .set({
          firstName: input.firstName.trim(),
          lastName: input.lastName.trim(),
          email: normalizedEmail,
          anonymous: input.anonymous,
          ...(nextPreferencesJson !== undefined ? { preferencesJson: nextPreferencesJson } : {}),
          ...(nextAvecForId !== undefined ? { avecForId: nextAvecForId } : {}),
          updatedAt: now,
        })
        .where(eq(eventAttendees.id, attendeeId)),
      ...(actorUserId
        ? [
            db.insert(adminAuditLog).values({
              id: crypto.randomUUID(),
              actorUserId,
              action: "event.attendee.change",
              targetType: "event_attendee",
              targetId: attendeeId,
              summary: `Updated attendee #${existing.attendeeNr} on event ${event.slug}`,
              detailsJson: JSON.stringify({ eventId: storageEventId }),
              createdAt: now,
            }),
          ]
        : []),
    ]);
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "duplicate_email" };
    }
    throw error;
  }

  if (normalizedEmail !== existing.email.toLowerCase()) {
    await syncEventRoomWithD1(env, storageEventId);
  }
  const parentSlug = event.parentEventId ? await getEventSlugById(env, event.parentEventId) : null;
  await purgeEventPublicCache(env, [event.slug, parentSlug], false);
  return { ok: true };
}

export async function reorderEventAttendeeAdmin(
  env: PlatformEnv,
  eventId: string,
  attendeeId: string,
  direction: "up" | "down",
  actorUserId?: string,
): Promise<
  | { ok: true; swapped: boolean; attendeeNr: number; swappedWithId?: string }
  | { ok: false; code: "not_found" }
> {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const event = await db.query.events.findFirst({ where: eq(events.id, eventId) });
  if (!event) return { ok: false, code: "not_found" };

  const storageEventId = event.parentEventId ?? event.id;
  const scopeConditions = [eq(eventAttendees.eventId, storageEventId)];
  if (event.parentEventId) {
    scopeConditions.push(eq(eventAttendees.originalEventId, event.id));
  }

  const current = await db.query.eventAttendees.findFirst({
    where: and(eq(eventAttendees.id, attendeeId), ...scopeConditions),
    columns: { id: true, attendeeNr: true },
  });
  if (!current) return { ok: false, code: "not_found" };

  const [neighborRows, minRows] = await Promise.all([
    db
      .select({ id: eventAttendees.id, attendeeNr: eventAttendees.attendeeNr })
      .from(eventAttendees)
      .where(
        and(
          ...scopeConditions,
          direction === "up"
            ? lt(eventAttendees.attendeeNr, current.attendeeNr)
            : gt(eventAttendees.attendeeNr, current.attendeeNr),
        ),
      )
      .orderBy(
        direction === "up" ? desc(eventAttendees.attendeeNr) : asc(eventAttendees.attendeeNr),
      )
      .limit(1),
    db
      .select({ minNr: sql<number>`COALESCE(MIN(${eventAttendees.attendeeNr}), 0)` })
      .from(eventAttendees)
      .where(eq(eventAttendees.eventId, storageEventId)),
  ]);

  const neighbor = neighborRows[0];
  if (!neighbor) {
    return { ok: true, swapped: false, attendeeNr: current.attendeeNr };
  }

  // Use a temporary non-colliding negative attendeeNr so the unique index on
  // (event_id, attendee_nr) is never violated mid-batch.
  const minNr = Number(minRows[0]?.minNr ?? 0);
  const tempNr = Math.min(0, minNr) - 1;
  const now = new Date();

  await db.batch([
    db
      .update(eventAttendees)
      .set({ attendeeNr: tempNr, updatedAt: now })
      .where(and(eq(eventAttendees.id, current.id), eq(eventAttendees.eventId, storageEventId))),
    db
      .update(eventAttendees)
      .set({ attendeeNr: current.attendeeNr, updatedAt: now })
      .where(and(eq(eventAttendees.id, neighbor.id), eq(eventAttendees.eventId, storageEventId))),
    db
      .update(eventAttendees)
      .set({ attendeeNr: neighbor.attendeeNr, updatedAt: now })
      .where(and(eq(eventAttendees.id, current.id), eq(eventAttendees.eventId, storageEventId))),
    ...(actorUserId
      ? [
          db.insert(adminAuditLog).values({
            id: crypto.randomUUID(),
            actorUserId,
            action: "event.attendee.reorder",
            targetType: "event_attendee",
            targetId: current.id,
            summary: `Moved attendee #${current.attendeeNr} ${direction} to #${neighbor.attendeeNr} on event ${event.slug}`,
            detailsJson: JSON.stringify({
              eventId: storageEventId,
              direction,
              fromNr: current.attendeeNr,
              toNr: neighbor.attendeeNr,
              swappedWithId: neighbor.id,
            }),
            createdAt: now,
          }),
        ]
      : []),
  ]);

  await syncEventRoomWithD1(env, storageEventId);
  const parentSlug = event.parentEventId ? await getEventSlugById(env, event.parentEventId) : null;
  await purgeEventPublicCache(env, [event.slug, parentSlug], false);
  return {
    ok: true,
    swapped: true,
    attendeeNr: neighbor.attendeeNr,
    swappedWithId: neighbor.id,
  };
}

export async function adminDeleteEventAttendee(
  env: PlatformEnv,
  eventId: string,
  attendeeId: string,
  actorUserId?: string,
  options?: { deleteInvoice?: boolean },
): Promise<
  | { ok: true; deletedCount: number; deletedInvoiceCount?: number }
  | { ok: false; code: "not_found" | "has_invoice" }
> {
  assertFeatureFlag(env, "events");
  const deleteInvoice = options?.deleteInvoice ?? true;
  const db = createDb(env.DB);
  const event = await db.query.events.findFirst({ where: eq(events.id, eventId) });
  if (!event) return { ok: false, code: "not_found" };
  const storageEventId = event.parentEventId ?? event.id;

  const existing = await db.query.eventAttendees.findFirst({
    where: event.parentEventId
      ? and(
          eq(eventAttendees.id, attendeeId),
          eq(eventAttendees.eventId, storageEventId),
          eq(eventAttendees.originalEventId, event.id),
        )
      : and(eq(eventAttendees.id, attendeeId), eq(eventAttendees.eventId, storageEventId)),
  });
  if (!existing) return { ok: false, code: "not_found" };

  const linkedAvecs = await db
    .select({ id: eventAttendees.id })
    .from(eventAttendees)
    .where(eq(eventAttendees.avecForId, attendeeId));
  const idsToDelete = [attendeeId, ...linkedAvecs.map((row) => row.id)];

  let deletedRows: Array<{ id: string; email: string }>;
  let deletedInvoiceCount = 0;

  if (deleteInvoice) {
    const deleteInvoicesStmt = db
      .delete(eventInvoices)
      .where(inArray(eventInvoices.attendeeId, idsToDelete))
      .returning({ id: eventInvoices.id });
    const deleteAttendeesStmt = db
      .delete(eventAttendees)
      .where(inArray(eventAttendees.id, idsToDelete))
      .returning({ id: eventAttendees.id, email: eventAttendees.email });
    const [deletedInvoices, deletedAttendees] = await db.batch([
      deleteInvoicesStmt,
      deleteAttendeesStmt,
    ]);
    deletedInvoiceCount = deletedInvoices.length;
    deletedRows = deletedAttendees;
  } else {
    const invoiceCheckIds = [...idsToDelete, ...(existing.avecForId ? [existing.avecForId] : [])];
    const existingInvoices = await db
      .select({ id: eventInvoices.id })
      .from(eventInvoices)
      .where(inArray(eventInvoices.attendeeId, invoiceCheckIds))
      .limit(1);
    if (existingInvoices.length > 0) {
      return { ok: false, code: "has_invoice" };
    }

    try {
      deletedRows = await db
        .delete(eventAttendees)
        .where(inArray(eventAttendees.id, idsToDelete))
        .returning({ id: eventAttendees.id, email: eventAttendees.email });
    } catch (error) {
      if (isForeignKeyConstraintError(error)) {
        return { ok: false, code: "has_invoice" };
      }
      throw error;
    }
  }

  if (deletedRows.length === 0) {
    return { ok: false, code: "not_found" };
  }

  if (actorUserId) {
    await db.insert(adminAuditLog).values({
      id: crypto.randomUUID(),
      actorUserId,
      action: "event.attendee.delete",
      targetType: "event_attendee",
      targetId: attendeeId,
      summary:
        deletedInvoiceCount > 0
          ? `Removed attendee #${existing.attendeeNr} from event ${event.slug} (deleted ${deletedInvoiceCount} linked ${deletedInvoiceCount === 1 ? "invoice" : "invoices"})`
          : `Removed attendee #${existing.attendeeNr} from event ${event.slug}`,
      detailsJson: JSON.stringify({
        eventId: storageEventId,
        deletedCount: deletedRows.length,
        ...(deletedInvoiceCount > 0 ? { deletedInvoiceCount } : {}),
      }),
      createdAt: new Date(),
    });
  }

  try {
    const roomStub = env.EVENT_ROOM.getByName(storageEventId);
    await roomStub.releaseClaimedEmail(
      deletedRows.map((row) => row.email),
      deletedRows.length,
      event.parentEventId ? event.id : null,
    );
  } catch (releaseError) {
    console.warn(
      JSON.stringify({
        level: "warn",
        event: "events.admin_delete_do_release_failed",
        storageEventId,
        attendeeId,
        error: releaseError instanceof Error ? releaseError.message : String(releaseError),
      }),
    );
  }
  await syncEventRoomWithD1(env, storageEventId);
  const parentSlug = event.parentEventId ? await getEventSlugById(env, event.parentEventId) : null;
  await purgeEventPublicCache(env, [event.slug, parentSlug]);
  return {
    ok: true,
    deletedCount: deletedRows.length,
    ...(deletedInvoiceCount > 0 ? { deletedInvoiceCount } : {}),
  };
}

export async function adminBulkDeleteEventAttendees(
  env: PlatformEnv,
  eventId: string,
  attendeeIds: string[],
  actorUserId?: string,
  options?: { deleteInvoice?: boolean },
): Promise<{
  deletedCount: number;
  skippedInvoicedCount: number;
  skippedMissingCount: number;
}> {
  assertFeatureFlag(env, "events");
  const deleteInvoice = options?.deleteInvoice ?? false;
  const uniqueIds = Array.from(new Set(attendeeIds.filter(Boolean))).slice(0, 100);
  let deletedCount = 0;
  let skippedInvoicedCount = 0;
  let skippedMissingCount = 0;
  for (const attendeeId of uniqueIds) {
    const res = await adminDeleteEventAttendee(env, eventId, attendeeId, actorUserId, {
      deleteInvoice,
    });
    if (res.ok) {
      deletedCount += res.deletedCount;
    } else if (res.code === "has_invoice") {
      skippedInvoicedCount += 1;
    } else {
      skippedMissingCount += 1;
    }
  }
  return { deletedCount, skippedInvoicedCount, skippedMissingCount };
}
