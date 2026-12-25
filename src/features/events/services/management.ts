import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import { eventInvoices } from "@/features/billing/schema";
import { consumeD1RateLimit } from "@/platform/auth/rate-limit";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { getFeatureFlags } from "@/platform/features-server";
import { enqueueJob } from "@/platform/jobs/producer";
import { fromBase64UrlSafe, sha256Hex, toBase64Url } from "@/platform/security/encoding";
import { eventAttendees, eventRegistrationFields, events } from "../schema";
import {
  getRegistrationCancelDeadline,
  getRegistrationChangeDeadline,
  isEventPublished,
  mergeDynamicRegistrationPreferences,
  parseStoredPreferenceRecord,
} from "../validation";
import {
  formatDynamicValidationError,
  getEventSlugById,
  notifyEventRoomInvalidated,
  purgeEventPublicCache,
  resolveEventBillingPriceSelector,
  toDynamicFieldSpecs,
} from "./shared";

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
    eventDateStart: Date;
    parentEventId: string | null;
  };
  attendee: ManagedAttendeeSummary;
  avec: ManagedAttendeeSummary | null;
  isAvec: boolean;
  avecForName: string | null;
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

  const [fields, linkedAvec, parentAttendee] = await Promise.all([
    db
      .select()
      .from(eventRegistrationFields)
      .where(eq(eventRegistrationFields.eventId, event.id))
      .orderBy(asc(eventRegistrationFields.choiceNumber)),
    db.query.eventAttendees.findFirst({
      where: eq(eventAttendees.avecForId, attendee.id),
    }),
    attendee.avecForId
      ? db.query.eventAttendees.findFirst({
          where: and(
            eq(eventAttendees.id, attendee.avecForId),
            eq(eventAttendees.eventId, storageEventId),
          ),
          columns: { firstName: true, lastName: true },
        })
      : Promise.resolve(null),
  ]);
  const avecForName = parentAttendee
    ? `${parentAttendee.firstName} ${parentAttendee.lastName}`.trim() || null
    : null;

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
      eventDateStart: event.eventDateStart,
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
    avecForName,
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

  const storageEventId = state.event.parentEventId ?? state.event.id;
  const parentSlug = state.event.parentEventId
    ? await getEventSlugById(env, state.event.parentEventId)
    : null;
  await purgeEventPublicCache(env, [slug, parentSlug], false);
  await notifyEventRoomInvalidated(env, storageEventId, [slug, parentSlug]);
  return { ok: true };
}
