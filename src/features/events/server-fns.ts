import { resolveHeaderVisibility, resolveHomepageVisibility } from "@associations/schema";
import { createServerFn } from "@tanstack/react-start";
import {
  getCookie,
  getRequestHeaders,
  setCookie,
  setResponseHeader,
} from "@tanstack/react-start/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { countActiveBookableRooms } from "@/features/booking/service";
import {
  filterPreloadedNavigationForVisitor,
  getAlbinsAngelsNewsHref,
  listActiveAdBanners,
  listPublishedNews,
  listRecentInstagramEmbeds,
  loadNavigationItemsForVisitor,
} from "@/features/pages/service";
import { consumeD1RateLimitsBatch } from "@/platform/auth/rate-limit";
import { ForbiddenError, getCurrentActor, requirePermission } from "@/platform/auth/session";
import { eventCacheTag, PUBLIC_CACHE_TAGS } from "@/platform/cache";
import { cachePublicServerFnResponse } from "@/platform/cache/server-fn";
import { createDb } from "@/platform/database";
import {
  getAssociationConfig,
  getEnv,
  getRequestWaitUntil,
  isLanguageFeaturesEnabled,
  resolvePreviewEnv,
} from "@/platform/env";
import { assertFeatureEnabled, getPublicFeatureForPath } from "@/platform/features";
import { resolveAssociationLocale, SITE_LOCALE_COOKIE } from "@/platform/i18n";
import { loadAssociationLunchMenu } from "@/platform/lunch";
import {
  ALL_PERMISSION_KEYS,
  getAdminAccessStatus,
  hasPermission,
  type PermissionKey,
} from "@/platform/permissions";
import { readCookieValue } from "@/platform/security/cookies";
import { isValidBackgroundImageKey } from "@/platform/security/css-url";
import { signAccessGrantToken, verifyAccessGrantToken } from "@/platform/security/grants";
import { verifyTurnstile } from "@/platform/security/turnstile";
import { events } from "./schema";
import {
  addEventRegistrationField,
  adminAddEventAttendee,
  adminBulkDeleteEventAttendees,
  adminDeleteEventAttendee,
  adminUpdateEventAttendee,
  bulkSetEventsPublished,
  cancelManagedRegistration,
  createAdminEvent,
  deleteAdminEvent,
  deleteEventRegistrationField,
  eventPasscodeCookieName,
  eventRequiresAuthForManagement,
  exportAdminEventAttendeesCsv,
  getAdminEventById,
  getEventManagementRequestContext,
  getManagedRegistration,
  getPublishedEventBySlug,
  getPublishedEventLiveAttendees,
  listAdminEventAttendeePairingOptions,
  listAdminEventAttendeesPage,
  listAdminEventParentOptions,
  listAdminEvents,
  listAdminEventsPage,
  listEventRegistrationFieldsAdmin,
  listPublishedEvents,
  registerEventSignup,
  reorderEventAttendeeAdmin,
  reorderEventRegistrationFields,
  requestEventManagementLinkEmail,
  updateAdminEvent,
  updateEventRegistrationField,
  updateManagedRegistration,
  verifyEventPasscode,
} from "./service";
import {
  EventRegistrationInputSchema,
  isEventPublished,
  RequestManagementLinkInputSchema,
} from "./validation";

function getClientRateLimitKey(headers: { get(name: string): string | null }): string {
  const direct = headers.get("cf-connecting-ip")?.trim();
  if (direct) return direct;
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || "unknown";
}

async function isRequestAuthenticated(
  env: ReturnType<typeof getEnv>,
  headers: Headers,
): Promise<boolean> {
  const current = await getCurrentActor(env, headers).catch(() => null);
  return Boolean(current);
}

export const getPublicSiteContextFn = createServerFn({ method: "GET" })
  .validator((input?: { previewAssoc?: string; pathname?: string }) => input ?? {})
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const previewEnv = data?.previewAssoc
      ? resolvePreviewEnv(env, headers, data.previewAssoc)
      : env;
    const association = getAssociationConfig(previewEnv);

    const isAdminRoute = Boolean(data?.pathname?.startsWith("/admin"));
    const [current, albinsAngelsHref, preloadedNavigation] = await Promise.all([
      getCurrentActor(env, headers).catch(() => null),
      !isAdminRoute && association.branding.partnerBadge?.label === "Albins Angels"
        ? getAlbinsAngelsNewsHref(env).catch(
            () => association.branding.partnerBadge?.href ?? "/news",
          )
        : Promise.resolve(association.branding.partnerBadge?.href ?? "/news"),
      isAdminRoute ? Promise.resolve([]) : loadNavigationItemsForVisitor(env).catch(() => []),
    ]);
    const navItems = isAdminRoute
      ? []
      : filterPreloadedNavigationForVisitor(env, preloadedNavigation, Boolean(current));
    cachePublicServerFnResponse({
      ttlSeconds: 60,
      staleWhileRevalidateSeconds: 300,
      tags: [PUBLIC_CACHE_TAGS.navigation, PUBLIC_CACHE_TAGS.news],
    });
    const publicFeature = data?.pathname ? getPublicFeatureForPath(data.pathname) : null;
    const headerVisibility = resolveHeaderVisibility(association);
    const adminPermissions: PermissionKey[] =
      headerVisibility.showPageAdminEdit &&
      current &&
      getAdminAccessStatus(current.actor) === "authorized"
        ? current.actor.isSuperuser
          ? [...ALL_PERMISSION_KEYS]
          : [...(current.actor.permissions ?? [])]
        : [];
    return {
      association,
      languageFeaturesEnabled: isLanguageFeaturesEnabled(env),
      currentUser: current?.summary ?? null,
      adminPermissions,
      navItems,
      albinsAngelsHref,
      publicFeatureDisabled: Boolean(publicFeature && !association.features[publicFeature]),
      turnstileSiteKey: env.TURNSTILE_SITE_KEY ?? null,
    };
  });

export const getHomepageDataFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  const association = getAssociationConfig(env);
  const { homepage } = association;
  const visibility = resolveHomepageVisibility(association);
  const headers = getRequestHeaders();
  const locale = resolveAssociationLocale(
    association,
    isLanguageFeaturesEnabled(env),
    readCookieValue(headers.get("cookie"), SITE_LOCALE_COOKIE),
  );
  const nowMs = Date.now();
  const [events, news, ads, instagram, roomCount, lunchMenu] = await Promise.all([
    visibility.showEvents ? listPublishedEvents(env).catch(() => []) : Promise.resolve([]),
    visibility.showNews
      ? listPublishedNews(env, { includeCategorized: false, limit: homepage.newsCount }).catch(
          () => [],
        )
      : Promise.resolve([]),
    visibility.partnersPlacement !== "none"
      ? listActiveAdBanners(env).catch(() => [])
      : Promise.resolve([]),
    visibility.instagramPlacement !== "none"
      ? listRecentInstagramEmbeds(env, homepage.instagram.limit).catch(() => [])
      : Promise.resolve([]),
    visibility.showBookings ? countActiveBookableRooms(env).catch(() => 0) : Promise.resolve(0),
    visibility.lunchPlacement !== "none"
      ? loadAssociationLunchMenu(env, association, locale, {
          waitUntil: getRequestWaitUntil(),
        }).catch(() => null)
      : Promise.resolve(null),
  ]);
  const rooms = Array.from({ length: roomCount }, (_, idx) => ({ id: String(idx) }));
  cachePublicServerFnResponse({
    ttlSeconds: 30,
    staleWhileRevalidateSeconds: 120,
    tags: [
      PUBLIC_CACHE_TAGS.events,
      PUBLIC_CACHE_TAGS.news,
      PUBLIC_CACHE_TAGS.ads,
      PUBLIC_CACHE_TAGS.instagram,
      PUBLIC_CACHE_TAGS.bookingRooms,
    ],
  });
  return { events, news, ads, instagram, rooms, nowMs, lunchMenu };
});

export const listPublishedEventsFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  assertFeatureEnabled(getAssociationConfig(env), "events");
  const events = await listPublishedEvents(env);
  cachePublicServerFnResponse({
    ttlSeconds: 30,
    staleWhileRevalidateSeconds: 120,
    tags: [PUBLIC_CACHE_TAGS.events],
  });
  return events;
});

const EVENT_PASSCODE_GRANT_TTL_SECONDS = 60 * 60;

async function readEventPasscodeGrant(
  env: ReturnType<typeof getEnv>,
  slug: string,
): Promise<string | null> {
  const token = getCookie(eventPasscodeCookieName(slug));
  return verifyAccessGrantToken(env, token, {
    scope: "event_passcode",
    resource: slug,
  });
}

export const getEventBySlugFn = createServerFn({ method: "GET" })
  .validator((slug: string) => z.string().min(1).parse(slug))
  .handler(async ({ data: slug }) => {
    const env = getEnv();
    assertFeatureEnabled(getAssociationConfig(env), "events");
    const headers = getRequestHeaders();
    const [sessionPasscodeHash, current] = await Promise.all([
      readEventPasscodeGrant(env, slug),
      getCurrentActor(env, headers).catch(() => null),
    ]);
    const isAuthenticated = Boolean(current);
    const detail = await getPublishedEventBySlug(env, slug, {
      sessionPasscodeHash,
      isMember: current?.actor.hasActiveSubscription ?? false,
      isLoggedIn: isAuthenticated,
      isAuthenticated,
      actorGroups: current?.actor.staffGroups ?? [],
    });
    if (
      detail?.status === "ok" &&
      !detail.event.signUpMembersOnly &&
      !detail.event.requiresPasscode
    ) {
      cachePublicServerFnResponse({
        ttlSeconds: 30,
        staleWhileRevalidateSeconds: 120,
        tags: [eventCacheTag(slug)],
      });
    } else if (detail) {
      setResponseHeader("Cache-Control", "private, no-store");
    }
    return detail;
  });

export const getEventLiveAttendeesFn = createServerFn({ method: "GET" })
  .validator((slug: string) => z.string().min(1).parse(slug))
  .handler(async ({ data: slug }) => {
    const env = getEnv();
    assertFeatureEnabled(getAssociationConfig(env), "events");
    const headers = getRequestHeaders();
    setResponseHeader("Cache-Control", "private, no-store");
    const [sessionPasscodeHash, current] = await Promise.all([
      readEventPasscodeGrant(env, slug),
      getCurrentActor(env, headers).catch(() => null),
    ]);
    const isAuthenticated = Boolean(current);
    return getPublishedEventLiveAttendees(env, slug, {
      sessionPasscodeHash,
      isMember: current?.actor.hasActiveSubscription ?? false,
      isLoggedIn: isAuthenticated,
      isAuthenticated,
      actorGroups: current?.actor.staffGroups ?? [],
    });
  });

export const unlockEventPasscodeFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ slug: z.string().min(1), passcode: z.string().min(1) }).parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    assertFeatureEnabled(getAssociationConfig(env), "events");
    const headers = getRequestHeaders();
    const clientKey = getClientRateLimitKey(headers);
    const current = await getCurrentActor(env, headers).catch(() => null);
    const result = await verifyEventPasscode(env, data.slug, data.passcode, clientKey, new Date(), {
      isAuthenticated: Boolean(current),
    });
    if (!result.ok) {
      return result;
    }

    const token = await signAccessGrantToken(env, {
      scope: "event_passcode",
      resource: data.slug,
      passwordHash: result.passcodeHash,
      ttlSeconds: EVENT_PASSCODE_GRANT_TTL_SECONDS,
    });
    setCookie(eventPasscodeCookieName(data.slug), token, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      maxAge: EVENT_PASSCODE_GRANT_TTL_SECONDS,
    });
    return { ok: true as const };
  });

export const registerForEventFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => EventRegistrationInputSchema.parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    assertFeatureEnabled(getAssociationConfig(env), "events");
    const headers = getRequestHeaders();
    const clientKey = getClientRateLimitKey(headers);
    const db = createDb(env.DB);
    const [current, eventRow, sessionPasscodeHash] = await Promise.all([
      getCurrentActor(env, headers).catch(() => null),
      db.select().from(events).where(eq(events.slug, data.eventSlug)).limit(1),
      readEventPasscodeGrant(env, data.eventSlug),
    ]);
    const prefetchedEvent = eventRow[0] ?? null;
    const isPublished = Boolean(prefetchedEvent && isEventPublished(prefetchedEvent));
    // Key authenticated users by userId so students on shared campus NAT Wi-Fi
    // do not share one IP rate-limit bucket or contend on the same D1 rows.
    // Anonymous requests share a campus NAT Wi-Fi IP, so allow higher shared-IP
    // headroom (60/event, 120/global; 120/event, 240/global when CAPTCHA-protected).
    const isAuthenticatedUser = Boolean(current?.actor.id);
    const rateLimitSubject = isAuthenticatedUser ? `user:${current?.actor.id}` : clientKey;
    const useCaptchaBurstAllowance =
      !isAuthenticatedUser && isPublished && Boolean(prefetchedEvent?.captchaRequired);
    const eventLimit = isAuthenticatedUser ? 30 : useCaptchaBurstAllowance ? 120 : 60;
    const globalLimit = isAuthenticatedUser ? 60 : useCaptchaBurstAllowance ? 240 : 120;
    const [eventRate, globalRate] = await consumeD1RateLimitsBatch(env, [
      {
        key: `events:register:${data.eventSlug}:${rateLimitSubject}`,
        limit: eventLimit,
        windowSeconds: 10 * 60,
      },
      {
        key: `events:register:global:${rateLimitSubject}`,
        limit: globalLimit,
        windowSeconds: 10 * 60,
      },
    ]);
    if (!eventRate?.allowed || !globalRate?.allowed) {
      return { ok: false as const, code: "rate_limited" as const };
    }
    if (isPublished && prefetchedEvent?.captchaRequired) {
      const captcha = await verifyTurnstile(
        env,
        data.turnstileToken,
        headers.get("cf-connecting-ip"),
      );
      if (!captcha.ok) {
        return { ok: false as const, code: "captcha_failed" as const };
      }
    }
    return registerEventSignup(env, data, {
      isMember: current?.actor.hasActiveSubscription ?? false,
      isAuthenticated: Boolean(current),
      actorGroups: current?.actor.staffGroups ?? [],
      userId: current?.actor.id ?? null,
      locale: "sv",
      sessionPasscodeHash,
      clientKey,
      registrationTermsEnabled: getAssociationConfig(env).features.registrationTerms,
      prefetchedEvent,
      waitUntil: getRequestWaitUntil(),
    });
  });

/**
 * Parity with Django's timing-safe management link request (`events:signup_manage_request`).
 * Always enqueues the job and returns `{ sent: true }` without leaking whether the email
 * exists on the event.
 */
export const requestManagementLinkFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => RequestManagementLinkInputSchema.parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    assertFeatureEnabled(getAssociationConfig(env), "events");
    const headers = getRequestHeaders();
    const captcha = await verifyTurnstile(
      env,
      data.turnstileToken,
      headers.get("cf-connecting-ip"),
    );
    if (!captcha.ok) {
      return { sent: false as const, code: "captcha_failed" as const };
    }
    const isAuthenticated = await isRequestAuthenticated(env, headers);
    const result = await requestEventManagementLinkEmail(
      env,
      { eventSlug: data.eventSlug, email: data.email },
      {
        clientIp: getClientRateLimitKey(headers),
        isAuthenticated,
        association: getAssociationConfig(env),
      },
    );
    if (!result.ok) {
      return { sent: false as const, code: result.code };
    }
    return { sent: true as const };
  });

export const getEventManagementRequestFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ slug: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    assertFeatureEnabled(getAssociationConfig(env), "events");
    const headers = getRequestHeaders();
    const current = await getCurrentActor(env, headers).catch(() => null);
    return getEventManagementRequestContext(env, data.slug, {
      isAuthenticated: Boolean(current),
    });
  });

const TokenLookupSchema = z.object({
  slug: z.string().min(1),
  token: z.string().min(1),
});

export const getManagedRegistrationFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => TokenLookupSchema.parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    assertFeatureEnabled(getAssociationConfig(env), "events");
    const headers = getRequestHeaders();
    const isAuthenticated = await isRequestAuthenticated(env, headers);
    if (!isAuthenticated && (await eventRequiresAuthForManagement(env, data.slug))) {
      return { ok: false as const, code: "auth_required" as const };
    }
    const state = await getManagedRegistration(env, data.slug, data.token, new Date(), {
      isAuthenticated,
    });
    if (!state) {
      return { ok: false as const, code: "invalid_or_expired" as const };
    }
    return { ok: true as const, state };
  });

const PreferencesMapSchema = z.record(z.string(), z.union([z.string(), z.boolean(), z.number()]));

const UpdateManagedRegistrationSchema = z.object({
  slug: z.string().min(1),
  token: z.string().min(1),
  firstName: z.string().trim().min(1).max(120),
  lastName: z.string().trim().min(1).max(120),
  anonymous: z.boolean(),
  preferences: PreferencesMapSchema.optional(),
  avec: z
    .object({
      firstName: z.string().trim().min(1).max(120),
      lastName: z.string().trim().min(1).max(120),
      anonymous: z.boolean(),
      preferences: PreferencesMapSchema.optional(),
    })
    .optional(),
});

export const updateManagedRegistrationFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => UpdateManagedRegistrationSchema.parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    assertFeatureEnabled(getAssociationConfig(env), "events");
    const headers = getRequestHeaders();
    const isAuthenticated = await isRequestAuthenticated(env, headers);
    if (!isAuthenticated && (await eventRequiresAuthForManagement(env, data.slug))) {
      return { ok: false as const, code: "auth_required" as const };
    }
    return updateManagedRegistration(
      env,
      data.slug,
      data.token,
      {
        firstName: data.firstName,
        lastName: data.lastName,
        anonymous: data.anonymous,
        preferences: data.preferences,
        avec: data.avec,
      },
      new Date(),
      { isAuthenticated },
    );
  });

export const cancelManagedRegistrationFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => TokenLookupSchema.parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    assertFeatureEnabled(getAssociationConfig(env), "events");
    const headers = getRequestHeaders();
    const isAuthenticated = await isRequestAuthenticated(env, headers);
    if (!isAuthenticated && (await eventRequiresAuthForManagement(env, data.slug))) {
      return { ok: false as const, code: "auth_required" as const };
    }
    return cancelManagedRegistration(env, data.slug, data.token, new Date(), { isAuthenticated });
  });

export const listAdminEventsFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  const headers = getRequestHeaders();
  await requirePermission(env, headers, "events.event.view");
  return listAdminEvents(env);
});

export const listAdminEventParentOptionsFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  await requirePermission(env, getRequestHeaders(), "events.event.view");
  return listAdminEventParentOptions(env);
});

const EventAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  status: z.enum(["all", "published", "scheduled", "draft"]).optional(),
  registration: z.enum(["all", "open", "closed"]).optional(),
  startsFrom: z.string().datetime().optional(),
  startsTo: z.string().datetime().optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listAdminEventsPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => EventAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "events.event.view");
    return listAdminEventsPage(env, data);
  });

const AdminEventFieldsSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(2)
    .max(120)
    .regex(/^[a-z0-9-]+$/, "Slug must contain lowercase letters, digits, and hyphens."),
  titleSv: z.string().trim().min(1).max(255),
  titleEn: z.string().trim().max(255).nullable().optional(),
  titleFi: z.string().trim().max(255).nullable().optional(),
  contentSv: z.string().default(""),
  contentEn: z.string().nullable().optional(),
  contentFi: z.string().nullable().optional(),
  eventDateStart: z.string().datetime(),
  eventDateEnd: z.string().datetime(),
  signUpEnabled: z.boolean().default(true),
  requireRegistrationTerms: z.boolean().default(true),
  signUpMembersOnly: z.boolean().default(false),
  signUpOpenMembers: z.string().datetime().nullable().default(null),
  signUpOpenOthers: z.string().datetime().nullable().default(null),
  signUpDeadline: z.string().datetime().nullable().default(null),
  signUpCancelling: z.boolean().default(false),
  signUpCancellingDeadline: z.string().datetime().nullable().default(null),
  signUpMaxParticipants: z.number().int().min(0).default(0),
  avecAllowed: z.boolean().default(false),
  passcode: z.string().trim().max(255).nullable().default(null),
  captchaRequired: z.boolean().default(false),
  titleShine: z.boolean().default(false),
  template: z
    .enum([
      "",
      "events/arsfest.html",
      "events/baal_detail.html",
      "events/kk100_detail.html",
      "events/tomtejakt.html",
      "events/wappmiddag.html",
    ])
    .nullable()
    .default(null),
  redirectLink: z
    .string()
    .trim()
    .max(2048)
    .refine(
      (value) => !value || /^https?:\/\/.+$/i.test(value),
      "Redirect link must start with http:// or https://.",
    )
    .nullable()
    .default(null),
  backgroundImageKey: z
    .string()
    .trim()
    .max(500)
    .refine((val) => isValidBackgroundImageKey(val), {
      message: "Background image must be a safe storage key, root-relative path, or http(s) URL.",
    })
    .nullable()
    .default(null),
  backgroundImageLayout: z.enum(["full", "sides"]).default("full"),
  backgroundImageColor: z
    .string()
    .trim()
    .regex(/^#[0-9a-f]{6}$/i)
    .nullable()
    .optional()
    .default(null),
  parentEventId: z.string().min(1).nullable().default(null),
  publishedAt: z.string().datetime().nullable().default(null),
});

function parseOptionalDate(value: string | null): Date | null {
  return value ? new Date(value) : null;
}

const CreateAdminEventSchema = AdminEventFieldsSchema.omit({ publishedAt: true }).extend({
  publishImmediately: z.boolean().default(false),
});

export const createAdminEventFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => CreateAdminEventSchema.parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const { actor } = await requirePermission(env, headers, "events.event.add");
    if (data.publishImmediately && !hasPermission(actor, "events.event.publish")) {
      throw new ForbiddenError('Missing permission "events.event.publish".');
    }
    const created = await createAdminEvent(env, {
      slug: data.slug,
      titleSv: data.titleSv,
      titleEn: data.titleEn,
      titleFi: data.titleFi,
      contentSv: data.contentSv,
      contentEn: data.contentEn,
      contentFi: data.contentFi,
      eventDateStart: new Date(data.eventDateStart),
      eventDateEnd: new Date(data.eventDateEnd),
      signUpEnabled: data.signUpEnabled,
      requireRegistrationTerms: data.requireRegistrationTerms,
      signUpMembersOnly: data.signUpMembersOnly,
      signUpOpenMembers: parseOptionalDate(data.signUpOpenMembers),
      signUpOpenOthers: parseOptionalDate(data.signUpOpenOthers),
      signUpDeadline: parseOptionalDate(data.signUpDeadline),
      signUpCancelling: data.signUpCancelling,
      signUpCancellingDeadline: parseOptionalDate(data.signUpCancellingDeadline),
      signUpMaxParticipants: data.signUpMaxParticipants,
      avecAllowed: data.avecAllowed,
      passcode: data.passcode,
      captchaRequired: data.captchaRequired,
      titleShine: data.titleShine,
      template: data.template || null,
      redirectLink: data.redirectLink || null,
      backgroundImageKey: data.backgroundImageKey,
      backgroundImageLayout: data.backgroundImageLayout,
      backgroundImageColor: data.backgroundImageColor ?? null,
      parentEventId: data.parentEventId,
      publishedAt: data.publishImmediately ? new Date() : null,
      authorId: actor.id,
    });
    if (!created.ok) {
      if (created.code === "invalid_dates") {
        throw new Error("The event end time must be after the start time.");
      }
      if (created.code === "invalid_parent") {
        throw new Error("Invalid parent event selection.");
      }
      throw new Error("An event with this slug already exists.");
    }
    return created;
  });

export const getAdminEventFn = createServerFn({ method: "GET" })
  .validator((eventId: string) => z.string().min(1).parse(eventId))
  .handler(async ({ data: eventId }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "events.event.view");
    return getAdminEventById(env, eventId);
  });

export const updateAdminEventFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    AdminEventFieldsSchema.extend({ eventId: z.string().min(1) }).parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const { actor } = await requirePermission(env, headers, "events.event.change");
    const canPublish = hasPermission(actor, "events.event.publish");
    const nextPublishedAt = parseOptionalDate(data.publishedAt);
    const updated = await updateAdminEvent(
      env,
      data.eventId,
      {
        slug: data.slug,
        titleSv: data.titleSv,
        titleEn: data.titleEn,
        titleFi: data.titleFi,
        contentSv: data.contentSv,
        contentEn: data.contentEn,
        contentFi: data.contentFi,
        eventDateStart: new Date(data.eventDateStart),
        eventDateEnd: new Date(data.eventDateEnd),
        signUpEnabled: data.signUpEnabled,
        requireRegistrationTerms: data.requireRegistrationTerms,
        signUpMembersOnly: data.signUpMembersOnly,
        signUpOpenMembers: parseOptionalDate(data.signUpOpenMembers),
        signUpOpenOthers: parseOptionalDate(data.signUpOpenOthers),
        signUpDeadline: parseOptionalDate(data.signUpDeadline),
        signUpCancelling: data.signUpCancelling,
        signUpCancellingDeadline: parseOptionalDate(data.signUpCancellingDeadline),
        signUpMaxParticipants: data.signUpMaxParticipants,
        avecAllowed: data.avecAllowed,
        passcode: data.passcode,
        captchaRequired: data.captchaRequired,
        titleShine: data.titleShine,
        template: data.template || null,
        redirectLink: data.redirectLink || null,
        backgroundImageKey: data.backgroundImageKey,
        backgroundImageLayout: data.backgroundImageLayout,
        backgroundImageColor: data.backgroundImageColor ?? null,
        parentEventId: data.parentEventId,
        publishedAt: nextPublishedAt,
      },
      { canPublish },
    );
    if (!updated) {
      return { ok: false as const };
    }
    if (!updated.ok) {
      if (updated.code === "forbidden_publish") {
        throw new ForbiddenError('Missing permission "events.event.publish".');
      }
      return { ok: false as const, code: updated.code };
    }
    return { ok: true as const, slug: updated.slug };
  });

export const listEventRegistrationFieldsAdminFn = createServerFn({ method: "GET" })
  .validator((eventId: string) => z.string().min(1).parse(eventId))
  .handler(async ({ data: eventId }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "events.registration.view");
    return listEventRegistrationFieldsAdmin(env, eventId);
  });

const EventRegistrationFieldInputSchema = z.object({
  name: z.string().trim().min(1).max(100),
  labelSv: z.string().trim().min(1).max(200),
  labelEn: z.string().trim().max(200).nullable().optional(),
  labelFi: z.string().trim().max(200).nullable().optional(),
  fieldType: z.enum(["text", "choice", "checkbox", "number"]),
  required: z.boolean().default(false),
  publicInfo: z.boolean().default(false),
  hideForAvec: z.boolean().default(false),
  choiceList: z.string().trim().max(2000).default(""),
  choiceNumber: z.number().int().min(0).max(1000).default(10),
});

export const addEventRegistrationFieldFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    EventRegistrationFieldInputSchema.extend({ eventId: z.string().min(1) }).parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "events.registration.add");
    return addEventRegistrationField(env, data);
  });

export const updateEventRegistrationFieldFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    EventRegistrationFieldInputSchema.extend({ fieldId: z.string().min(1) }).parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "events.event.change");
    const { fieldId, ...patch } = data;
    return updateEventRegistrationField(env, fieldId, patch);
  });

export const deleteEventRegistrationFieldFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ fieldId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "events.registration.delete");
    const deleted = await deleteEventRegistrationField(env, data.fieldId);
    return deleted ? { ok: true as const } : { ok: false as const };
  });

export const reorderEventRegistrationFieldsFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        eventId: z.string().min(1),
        orderedFieldIds: z.array(z.string().min(1)).min(1).max(200),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "events.event.change");
    return reorderEventRegistrationFields(env, data.eventId, data.orderedFieldIds);
  });

export const bulkSetEventsPublishedFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        eventIds: z.array(z.string().min(1)).min(1).max(50),
        published: z.boolean(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "events.event.publish");
    return bulkSetEventsPublished(env, data.eventIds, data.published);
  });

export const deleteAdminEventFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ eventId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "events.event.delete");
    return deleteAdminEvent(env, data.eventId, actor.id, {
      allowDeleteInvoices: hasPermission(actor, "billing.config.delete"),
    });
  });

export const listAdminEventAttendeesPageFn = createServerFn({ method: "GET" })
  .validator((input: unknown) =>
    z
      .object({
        eventId: z.string().min(1),
        query: z.string().trim().max(200).optional(),
        page: z.number().int().min(1).max(10_000).optional(),
        pageSize: z.number().int().min(1).max(100).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const { actor } = await requirePermission(env, headers, "events.registration.view");
    const [directory, pairingOptions] = await Promise.all([
      listAdminEventAttendeesPage(env, data.eventId, {
        query: data.query,
        page: data.page,
        pageSize: data.pageSize,
      }),
      listAdminEventAttendeePairingOptions(env, data.eventId),
    ]);
    return {
      directory,
      pairingOptions,
      canAdd: hasPermission(actor, "events.registration.add"),
      canEdit: hasPermission(actor, "events.event.change"),
      canDelete: hasPermission(actor, "events.registration.delete"),
    };
  });

export const exportAdminEventAttendeesCsvFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ eventId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "events.registration.view");
    return exportAdminEventAttendeesCsv(env, data.eventId);
  });

export const adminAddEventAttendeeFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        eventId: z.string().min(1),
        firstName: z.string().trim().min(1).max(120),
        lastName: z.string().trim().min(1).max(120),
        email: z.string().trim().email().toLowerCase(),
        anonymous: z.boolean().default(false),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "events.registration.add");
    return adminAddEventAttendee(env, data.eventId, data, actor.id);
  });

export const adminUpdateEventAttendeeFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        eventId: z.string().min(1),
        attendeeId: z.string().min(1),
        firstName: z.string().trim().min(1).max(120),
        lastName: z.string().trim().min(1).max(120),
        email: z.string().trim().email().toLowerCase(),
        anonymous: z.boolean().default(false),
        preferences: PreferencesMapSchema.optional(),
        preferencesJson: z.string().max(20_000).optional(),
        avecForId: z.string().min(1).nullable().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "events.event.change");
    return adminUpdateEventAttendee(env, data.eventId, data.attendeeId, data, actor.id);
  });

export const reorderEventAttendeeAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        eventId: z.string().min(1),
        attendeeId: z.string().min(1),
        direction: z.enum(["up", "down"]),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "events.event.change");
    return reorderEventAttendeeAdmin(env, data.eventId, data.attendeeId, data.direction, actor.id);
  });

export const adminDeleteEventAttendeeFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        eventId: z.string().min(1),
        attendeeId: z.string().min(1),
        deleteInvoice: z.boolean().default(true),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(
      env,
      getRequestHeaders(),
      "events.registration.delete",
    );
    const canDeleteInvoice = hasPermission(actor, "billing.config.delete");
    return adminDeleteEventAttendee(env, data.eventId, data.attendeeId, actor.id, {
      deleteInvoice: data.deleteInvoice && canDeleteInvoice,
    });
  });

export const adminBulkDeleteEventAttendeesFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        eventId: z.string().min(1),
        attendeeIds: z.array(z.string().min(1)).min(1).max(100),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(
      env,
      getRequestHeaders(),
      "events.registration.delete",
    );
    return adminBulkDeleteEventAttendees(env, data.eventId, data.attendeeIds, actor.id);
  });
