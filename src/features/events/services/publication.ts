import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  or,
  sql,
} from "drizzle-orm";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { getFeatureFlags } from "@/platform/features-server";
import { readCookieValue } from "@/platform/security/cookies";
import { resolveBackgroundImageUrlFromConfig } from "@/platform/security/css-url";
import { constantTimeEqualHashedStrings } from "@/platform/security/encoding";
import { verifyAccessGrantToken } from "@/platform/security/grants";
import {
  isEventPastIndexingGracePeriod,
  PAST_EVENTS_INDEXABLE_COUNT,
  shouldExcludeEventFromIndexing,
} from "../display";
import { normalizeHexColor } from "../dominant-color";
import { type PublicAttendeePreferences, parsePublicPreferences } from "../public-preferences";
import { eventAttendees, eventRegistrationFields, events } from "../schema";
import {
  buildEventExcerpt,
  evaluateRegistrationState,
  hasCommodoreGroup,
  isEventPublished,
  normalizeSafeEventRedirectLink,
  type RegistrationWindowState,
} from "../validation";
import {
  attemptEventPasscode,
  EVENT_IN_CHUNK_SIZE,
  eventPasscodeCookieName,
  hashEventPasscode,
  resolveEventExcludeIndexing,
} from "./shared";

export type { PublicAttendeePreferences } from "../public-preferences";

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
    backgroundImageUrl: resolveBackgroundImageUrlFromConfig(env, row.backgroundImageKey),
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
  return db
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

  const [upcomingRows, recentPastRows] = await db.batch([
    db
      .select(baseSelect)
      .from(events)
      .where(and(publishedFilter, gte(events.eventDateEnd, now)))
      .orderBy(asc(events.eventDateStart))
      .limit(limit),
    db
      .select(baseSelect)
      .from(events)
      .where(and(publishedFilter, lt(events.eventDateEnd, now)))
      .orderBy(desc(events.eventDateStart))
      .limit(Math.min(24, limit)),
  ]);

  const remaining = Math.max(0, limit - upcomingRows.length);
  const rows = [...upcomingRows, ...recentPastRows.slice(0, remaining)].slice(0, limit);
  if (rows.length === 0) {
    return [];
  }

  const chunkIds = (ids: string[]) => {
    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += EVENT_IN_CHUNK_SIZE) {
      chunks.push(ids.slice(i, i + EVENT_IN_CHUNK_SIZE));
    }
    return chunks;
  };
  const standaloneChunks = chunkIds(rows.filter((row) => !row.parentEventId).map((row) => row.id));
  const childChunks = chunkIds(
    rows.filter((row) => Boolean(row.parentEventId)).map((row) => row.id),
  );

  const countQueries = [
    ...standaloneChunks.map((chunk) =>
      db
        .select({ eventId: eventAttendees.eventId, total: count() })
        .from(eventAttendees)
        .where(inArray(eventAttendees.eventId, chunk))
        .groupBy(eventAttendees.eventId),
    ),
    ...childChunks.map((chunk) =>
      db
        .select({ eventId: eventAttendees.originalEventId, total: count() })
        .from(eventAttendees)
        .where(inArray(eventAttendees.originalEventId, chunk))
        .groupBy(eventAttendees.originalEventId),
    ),
  ];

  const countMap = new Map<string, number>();
  const [firstCountQuery, ...restCountQueries] = countQueries;
  if (firstCountQuery) {
    const countBatches = await db.batch([firstCountQuery, ...restCountQueries]);
    for (const batch of countBatches) {
      for (const row of batch) {
        if (row.eventId) {
          countMap.set(row.eventId, Number(row.total));
        }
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
      const excludeIndexing = await resolveEventExcludeIndexing(db, event, now);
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
        excludeIndexing,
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
  const fieldsQuery = db
    .select()
    .from(eventRegistrationFields)
    .where(eq(eventRegistrationFields.eventId, event.id))
    .orderBy(asc(eventRegistrationFields.choiceNumber));
  const recentPastQuery = isEventPastIndexingGracePeriod(event.eventDateEnd, now)
    ? db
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
        .limit(PAST_EVENTS_INDEXABLE_COUNT)
    : null;
  const attendeesQuery = db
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
    .orderBy(asc(eventAttendees.attendeeNr));
  const countQuery = db.select({ total: count() }).from(eventAttendees).where(attendeeWhere);

  const batchResults = await db.batch([
    fieldsQuery,
    ...(registrationState.showAttendeeList ? [attendeesQuery] : [countQuery]),
    ...(recentPastQuery ? [recentPastQuery] : []),
  ]);
  const fields = batchResults[0] as Awaited<typeof fieldsQuery>;
  const attendees = registrationState.showAttendeeList
    ? (batchResults[1] as Awaited<typeof attendeesQuery>)
    : [];
  const hiddenAttendeeCount = registrationState.showAttendeeList
    ? 0
    : Number((batchResults[1] as Awaited<typeof countQuery>)[0]?.total ?? 0);
  const recentPast = recentPastQuery ? (batchResults[2] as Array<{ id: string }>) : null;
  const excludeIndexing = recentPast
    ? shouldExcludeEventFromIndexing(event.eventDateEnd, {
        inPastEventList: recentPast.some((row) => row.id === event.id),
        now,
      })
    : false;
  const publicNames = new Set(
    fields.filter((field) => field.publicInfo).map((field) => field.name),
  );

  const attendeeCount = registrationState.showAttendeeList ? attendees.length : hiddenAttendeeCount;

  return {
    status: "ok" as const,
    event: projectPublicEventDetail(env, event),
    excludeIndexing,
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

/**
 * Returns the canonical public attendee list and count directly from D1 for
 * WebSocket reconnect / invalidation resyncs, enforcing the exact same
 * publication, auth, passcode, and child-event visibility rules as `getPublishedEventBySlug`.
 */
export async function getPublishedEventLiveAttendees(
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
  const detail = await getPublishedEventBySlug(env, slug, options);
  if (detail?.status !== "ok") {
    return null;
  }
  return {
    attendeeCount: detail.attendeeCount,
    showAttendeeList: detail.registrationState.showAttendeeList,
    attendees: detail.attendees,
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
  const storedHash = await verifyAccessGrantToken(env, token, {
    scope: "event_passcode",
    resource: event.slug,
  });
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
