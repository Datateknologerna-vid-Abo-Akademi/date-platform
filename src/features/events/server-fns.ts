import { resolveHeaderVisibility, resolveHomepageVisibility } from "@associations/schema";
import { createServerFn } from "@tanstack/react-start";
import {
  getCookie,
  getRequestHeaders,
  setCookie,
  setResponseHeader,
} from "@tanstack/react-start/server";
import { z } from "zod";
import { listHomepageUpcomingBookings } from "@/features/booking/service";
import {
  filterPreloadedNavigationForVisitor,
  listActiveAdBanners,
  listPublishedNews,
  listRecentInstagramEmbeds,
} from "@/features/pages/service";
import { loadPublicShellData } from "@/features/pages/services/navigation";
import { adminHandler } from "@/platform/auth/admin-server-fn";
import { consumeD1RateLimitsBatch } from "@/platform/auth/rate-limit";
import { ForbiddenError, getCurrentActor } from "@/platform/auth/session";
import { eventCacheTag, hasOnlyCacheSafeCookies, PUBLIC_CACHE_TAGS } from "@/platform/cache";
import { cachePublicServerFnResponse } from "@/platform/cache/server-fn";
import { AdminListPageSchema } from "@/platform/database/pagination";
import {
  getAssociationConfig,
  getEnv,
  getRequestWaitUntil,
  isLanguageFeaturesEnabled,
  resolvePreviewEnv,
} from "@/platform/env";
import {
  assertFeatureEnabled,
  getPublicFeatureForPath,
  resolveRootRedirectPath,
} from "@/platform/features";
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
import { getClientIp } from "@/platform/security/headers";
import { verifyTurnstile } from "@/platform/security/turnstile";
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
  preloadEventRegistrationContext,
  resolvePreloadedRegistrationRateLimits,
} from "./services/registration-preload";
import {
  EventRegistrationInputSchema,
  RequestManagementLinkInputSchema,
  resolveEventPublicCachePolicy,
} from "./validation";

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
    const fallbackPartnerHref =
      association.branding.partnerBadge?.href ??
      (association.features.news ? "/news" : (resolveRootRedirectPath(association) ?? "/"));
    const includeAlbinsAngelsHref =
      !isAdminRoute && association.branding.partnerBadge?.label === "Albins Angels";
    const [current, shell] = await Promise.all([
      getCurrentActor(env, headers).catch(() => null),
      isAdminRoute
        ? Promise.resolve({ albinsAngelsHref: fallbackPartnerHref, navigationItems: [] })
        : loadPublicShellData(env, { includeAlbinsAngelsHref, fallbackPartnerHref }).catch(() => ({
            albinsAngelsHref: fallbackPartnerHref,
            navigationItems: [],
          })),
    ]);
    const navItems = isAdminRoute
      ? []
      : filterPreloadedNavigationForVisitor(env, shell.navigationItems, Boolean(current));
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
      albinsAngelsHref: shell.albinsAngelsHref,
      publicFeatureDisabled: Boolean(publicFeature && !association.features[publicFeature]),
      turnstileSiteKey: env.TURNSTILE_SITE_KEY ?? null,
    };
  });

export const getHomepageDataFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  const association = getAssociationConfig(env);
  const redirectTo = resolveRootRedirectPath(association);
  const visibility = resolveHomepageVisibility(association);
  const locale = resolveAssociationLocale(
    association,
    isLanguageFeaturesEnabled(env),
    readCookieValue(getRequestHeaders().get("cookie"), SITE_LOCALE_COOKIE),
  );
  const nowMs = Date.now();
  const [events, news, ads, instagram, bookings, lunchMenu] = await Promise.all([
    !redirectTo && visibility.showEvents ? listPublishedEvents(env).catch(() => []) : [],
    !redirectTo && visibility.showNews
      ? listPublishedNews(env, {
          includeCategorized: false,
          limit: association.homepage.newsCount,
        }).catch(() => [])
      : [],
    !redirectTo && visibility.partnersPlacement !== "none"
      ? listActiveAdBanners(env).catch(() => [])
      : [],
    !redirectTo && visibility.instagramPlacement !== "none"
      ? listRecentInstagramEmbeds(env, association.homepage.instagram.limit).catch(() => [])
      : [],
    !redirectTo && visibility.showBookings
      ? listHomepageUpcomingBookings(env, { now: new Date(nowMs) }).catch(() => [])
      : [],
    !redirectTo && visibility.lunchPlacement !== "none"
      ? loadAssociationLunchMenu(env, association, locale, {
          waitUntil: getRequestWaitUntil(),
        }).catch(() => null)
      : null,
  ]);
  if (redirectTo) {
    setResponseHeader("Cache-Control", "private, no-store");
  } else {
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
  }
  return { redirectTo, events, news, ads, instagram, bookings, nowMs, lunchMenu };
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
    const cachePolicy =
      detail?.status === "ok" && !detail.event.signUpMembersOnly && !detail.event.requiresPasscode
        ? resolveEventPublicCachePolicy(detail.event, detail.registrationState.nowMs)
        : null;
    if (detail?.status === "ok" && cachePolicy) {
      cachePublicServerFnResponse({ ...cachePolicy, tags: [eventCacheTag(slug)] });
      if (hasOnlyCacheSafeCookies(headers.get("cookie") ?? null)) {
        detail.registrationState.cacheMaxAgeMs =
          (cachePolicy.ttlSeconds + cachePolicy.staleWhileRevalidateSeconds) * 1000;
      }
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
    const clientKey = getClientIp(headers);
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
    const clientKey = getClientIp(headers);
    const preloaded = await preloadEventRegistrationContext(env, headers, data.eventSlug, {
      clientKey,
    });
    const prefetchedEvent = preloaded.prefetched.event;
    const { rules, alreadyRateLimited, isAuthenticated, arrivalRejectionCode } =
      resolvePreloadedRegistrationRateLimits(data.eventSlug, preloaded, clientKey);
    if (alreadyRateLimited) {
      return { ok: false as const, code: "rate_limited" as const };
    }
    if (arrivalRejectionCode) {
      const rlResults = await consumeD1RateLimitsBatch(env, rules);
      if (rlResults.some((result) => !result.allowed)) {
        return { ok: false as const, code: "rate_limited" as const };
      }
      return { ok: false as const, code: arrivalRejectionCode };
    }
    if (prefetchedEvent?.captchaRequired) {
      const captcha = await verifyTurnstile(
        env,
        data.turnstileToken,
        headers.get("cf-connecting-ip"),
      );
      if (!captcha.ok) {
        const rlResults = await consumeD1RateLimitsBatch(env, rules);
        if (rlResults.some((result) => !result.allowed)) {
          return { ok: false as const, code: "rate_limited" as const };
        }
        return { ok: false as const, code: "captcha_failed" as const };
      }
    }
    return registerEventSignup(env, data, {
      isMember: preloaded.actor?.hasActiveSubscription ?? false,
      isAuthenticated,
      actorGroups: preloaded.actor?.staffGroups ?? [],
      userId: preloaded.actor?.id ?? null,
      actorEmail: preloaded.actor?.email ?? null,
      locale: "sv",
      sessionPasscodeHash: preloaded.sessionPasscodeHash,
      clientKey,
      registrationTermsEnabled: getAssociationConfig(env).features.registrationTerms,
      prefetchedContext: preloaded.prefetched,
      atomicRateLimitRules: rules,
      now: new Date(Math.max(Date.now(), preloaded.evaluatedAtMs)),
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
        clientIp: getClientIp(headers),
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

export const listAdminEventParentOptionsFn = createServerFn({ method: "GET" }).handler(
  adminHandler("events.event.view", ({ env }) => listAdminEventParentOptions(env)),
);

const EventAdminListSchema = AdminListPageSchema.extend({
  status: z.enum(["all", "published", "scheduled", "draft"]).optional(),
  registration: z.enum(["all", "open", "closed"]).optional(),
  startsFrom: z.string().datetime().optional(),
  startsTo: z.string().datetime().optional(),
});

export const listAdminEventsPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => EventAdminListSchema.parse(input ?? {}))
  .handler(adminHandler("events.event.view", ({ env, data }) => listAdminEventsPage(env, data)));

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

function toEventMutationInput(
  data: Omit<z.infer<typeof AdminEventFieldsSchema>, "publishedAt">,
  publishedAt: Date | null,
) {
  return {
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
    publishedAt,
  };
}

const CreateAdminEventSchema = AdminEventFieldsSchema.omit({ publishedAt: true }).extend({
  publishImmediately: z.boolean().default(false),
});

export const createAdminEventFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => CreateAdminEventSchema.parse(input))
  .handler(
    adminHandler("events.event.add", async ({ env, actor, data }) => {
      if (data.publishImmediately && !hasPermission(actor, "events.event.publish")) {
        throw new ForbiddenError('Missing permission "events.event.publish".');
      }
      const created = await createAdminEvent(env, {
        ...toEventMutationInput(data, data.publishImmediately ? new Date() : null),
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
    }),
  );

export const getAdminEventFn = createServerFn({ method: "GET" })
  .validator((eventId: string) => z.string().min(1).parse(eventId))
  .handler(
    adminHandler("events.event.view", ({ env, data: eventId }) => getAdminEventById(env, eventId)),
  );

export const updateAdminEventFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    AdminEventFieldsSchema.extend({ eventId: z.string().min(1) }).parse(input),
  )
  .handler(
    adminHandler("events.event.change", async ({ env, actor, data }) => {
      const canPublish = hasPermission(actor, "events.event.publish");
      const updated = await updateAdminEvent(
        env,
        data.eventId,
        toEventMutationInput(data, parseOptionalDate(data.publishedAt)),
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
    }),
  );

export const listEventRegistrationFieldsAdminFn = createServerFn({ method: "GET" })
  .validator((eventId: string) => z.string().min(1).parse(eventId))
  .handler(
    adminHandler("events.registration.view", ({ env, data: eventId }) =>
      listEventRegistrationFieldsAdmin(env, eventId),
    ),
  );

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
  .handler(
    adminHandler("events.registration.add", ({ env, data }) =>
      addEventRegistrationField(env, data),
    ),
  );

export const updateEventRegistrationFieldFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    EventRegistrationFieldInputSchema.extend({ fieldId: z.string().min(1) }).parse(input),
  )
  .handler(
    adminHandler("events.event.change", ({ env, data }) => {
      const { fieldId, ...patch } = data;
      return updateEventRegistrationField(env, fieldId, patch);
    }),
  );

export const deleteEventRegistrationFieldFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ fieldId: z.string().min(1) }).parse(input))
  .handler(
    adminHandler("events.registration.delete", async ({ env, data }) => ({
      ok: await deleteEventRegistrationField(env, data.fieldId),
    })),
  );

export const reorderEventRegistrationFieldsFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        eventId: z.string().min(1),
        orderedFieldIds: z.array(z.string().min(1)).min(1).max(200),
      })
      .parse(input),
  )
  .handler(
    adminHandler("events.event.change", ({ env, data }) =>
      reorderEventRegistrationFields(env, data.eventId, data.orderedFieldIds),
    ),
  );

export const bulkSetEventsPublishedFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        eventIds: z.array(z.string().min(1)).min(1).max(50),
        published: z.boolean(),
      })
      .parse(input),
  )
  .handler(
    adminHandler("events.event.publish", ({ env, data }) =>
      bulkSetEventsPublished(env, data.eventIds, data.published),
    ),
  );

export const deleteAdminEventFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ eventId: z.string().min(1) }).parse(input))
  .handler(
    adminHandler("events.event.delete", ({ env, actor, data }) =>
      deleteAdminEvent(env, data.eventId, actor.id, {
        allowDeleteInvoices: hasPermission(actor, "billing.config.delete"),
      }),
    ),
  );

export const listAdminEventAttendeesPageFn = createServerFn({ method: "GET" })
  .validator((input: unknown) =>
    AdminListPageSchema.extend({ eventId: z.string().min(1) }).parse(input),
  )
  .handler(
    adminHandler("events.registration.view", async ({ env, actor, data }) => {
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
    }),
  );

export const exportAdminEventAttendeesCsvFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ eventId: z.string().min(1) }).parse(input))
  .handler(
    adminHandler("events.registration.view", ({ env, data }) =>
      exportAdminEventAttendeesCsv(env, data.eventId),
    ),
  );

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
  .handler(
    adminHandler("events.registration.add", ({ env, actor, data }) =>
      adminAddEventAttendee(env, data.eventId, data, actor.id),
    ),
  );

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
  .handler(
    adminHandler("events.event.change", ({ env, actor, data }) =>
      adminUpdateEventAttendee(env, data.eventId, data.attendeeId, data, actor.id),
    ),
  );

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
  .handler(
    adminHandler("events.event.change", ({ env, actor, data }) =>
      reorderEventAttendeeAdmin(env, data.eventId, data.attendeeId, data.direction, actor.id),
    ),
  );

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
  .handler(
    adminHandler("events.registration.delete", ({ env, actor, data }) =>
      adminDeleteEventAttendee(env, data.eventId, data.attendeeId, actor.id, {
        deleteInvoice: data.deleteInvoice && hasPermission(actor, "billing.config.delete"),
      }),
    ),
  );

export const adminBulkDeleteEventAttendeesFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        eventId: z.string().min(1),
        attendeeIds: z.array(z.string().min(1)).min(1).max(100),
      })
      .parse(input),
  )
  .handler(
    adminHandler("events.registration.delete", ({ env, actor, data }) =>
      adminBulkDeleteEventAttendees(env, data.eventId, data.attendeeIds, actor.id),
    ),
  );
