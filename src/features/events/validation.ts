import { z } from "zod";
import { parseStoredPreferenceRecord } from "./display";
import type { EventRow } from "./schema";

export {
  buildEventExcerpt,
  EVENT_INDEXING_GRACE_PERIOD_DAYS,
  EVENT_INDEXING_GRACE_PERIOD_MS,
  formatRegistrationDeadline,
  formatRelativeDuration,
  isEventPastIndexingGracePeriod,
  PAST_EVENTS_INDEXABLE_COUNT,
  parseStoredPreferenceRecord,
  shouldExcludeEventFromIndexing,
} from "./display";

export const EventRegistrationInputSchema = z.object({
  eventSlug: z.string().min(1),
  email: z.string().trim().email().toLowerCase().optional(),
  firstName: z.string().trim().min(1).max(120),
  lastName: z.string().trim().min(1).max(120),
  anonymous: z.boolean().default(false),
  termsAccepted: z.boolean().optional(),
  passcode: z.string().optional(),
  turnstileToken: z.string().optional(),
  idempotencyKey: z.string().trim().min(8).max(128).optional(),
  avec: z
    .object({
      email: z.string().trim().email().toLowerCase(),
      firstName: z.string().trim().min(1).max(120),
      lastName: z.string().trim().min(1).max(120),
      anonymous: z.boolean().default(false),
      preferences: z.record(z.string(), z.union([z.string(), z.boolean(), z.number()])).default({}),
    })
    .optional(),
  preferences: z.record(z.string(), z.union([z.string(), z.boolean(), z.number()])).default({}),
});

export type EventRegistrationInput = z.infer<typeof EventRegistrationInputSchema>;

export function registrationTermsMissing(
  eventRequiresTerms: boolean,
  featureEnabled: boolean,
  accepted: boolean | undefined,
): boolean {
  return eventRequiresTerms && featureEnabled && accepted !== true;
}

export const RequestManagementLinkInputSchema = z.object({
  eventSlug: z.string().min(1),
  email: z.string().trim().email().toLowerCase(),
  turnstileToken: z.string().optional(),
});

export type EventWindowLike = Pick<
  EventRow,
  | "publishedAt"
  | "eventDateEnd"
  | "signUpEnabled"
  | "signUpMembersOnly"
  | "signUpOpenMembers"
  | "signUpOpenOthers"
  | "signUpDeadline"
  | "signUpCancelling"
  | "signUpCancellingDeadline"
  | "signUpMaxParticipants"
  | "parentEventId"
>;

export function isEventPublished(event: Pick<EventRow, "publishedAt">, now = new Date()): boolean {
  return event.publishedAt !== null && event.publishedAt.getTime() <= now.getTime();
}

export interface EventRegistrationRateLimits {
  eventLimit: number;
  globalLimit: number;
  windowSeconds: number;
}

/**
 * Resolves the per-event and global registration rate limits (10-minute window):
 * - Authenticated users (keyed by userId): 30 per event, 60 global
 * - Anonymous visitors on published CAPTCHA-protected events: 120 per event, 240 global
 * - Anonymous visitors on events without CAPTCHA (shared NAT allowance): 60 per event, 120 global
 */
export function resolveEventRegistrationRateLimits(options: {
  isAuthenticated: boolean;
  isPublished: boolean;
  captchaRequired: boolean;
}): EventRegistrationRateLimits {
  const windowSeconds = 10 * 60;
  if (options.isAuthenticated) {
    return { eventLimit: 30, globalLimit: 60, windowSeconds };
  }
  if (options.isPublished && options.captchaRequired) {
    return { eventLimit: 120, globalLimit: 240, windowSeconds };
  }
  return { eventLimit: 60, globalLimit: 120, windowSeconds };
}

/**
 * Parity rule (`docs/dev/events.md`):
 * Change deadline is the earlier of `signUpDeadline` and `eventDateEnd`.
 * If `signUpDeadline` is unset, falls back to `eventDateEnd`.
 */
export function getRegistrationChangeDeadline(
  event: Pick<EventRow, "signUpDeadline" | "eventDateEnd">,
): Date {
  if (!event.signUpDeadline) {
    return event.eventDateEnd;
  }
  return event.signUpDeadline.getTime() < event.eventDateEnd.getTime()
    ? event.signUpDeadline
    : event.eventDateEnd;
}

/**
 * Parity rule (`docs/dev/events.md`):
 * Returns null when `signUpCancelling` is disabled. Otherwise returns the earlier
 * of `signUpCancellingDeadline` (or change deadline if unset) and `eventDateEnd`.
 */
export function getRegistrationCancelDeadline(
  event: Pick<
    EventRow,
    "signUpCancelling" | "signUpCancellingDeadline" | "signUpDeadline" | "eventDateEnd"
  >,
): Date | null {
  if (!event.signUpCancelling) {
    return null;
  }
  const base = event.signUpCancellingDeadline ?? getRegistrationChangeDeadline(event);
  return base.getTime() < event.eventDateEnd.getTime() ? base : event.eventDateEnd;
}

export function hasCommodoreGroup(actorGroups?: readonly string[] | null): boolean {
  if (!actorGroups || actorGroups.length === 0) {
    return false;
  }
  return actorGroups.some((group) => group.trim().toLowerCase() === "commodore");
}

export function isRegistrationOpen(
  event: EventWindowLike,
  options: { isMember: boolean; isCommodore?: boolean; now?: Date },
): boolean {
  const now = options.now ?? new Date();
  if (!isEventPublished(event, now) || !event.signUpEnabled) {
    return false;
  }
  const isCommodore = Boolean(options.isCommodore);
  if (event.signUpMembersOnly && !options.isMember && !isCommodore) {
    return false;
  }

  const deadline = getRegistrationChangeDeadline(event);
  if (now.getTime() > deadline.getTime()) {
    return false;
  }

  if (isCommodore) {
    return true;
  }

  const openAt = options.isMember
    ? (event.signUpOpenMembers ?? event.signUpOpenOthers)
    : event.signUpOpenOthers;

  if (!openAt) {
    return true;
  }
  return now.getTime() >= openAt.getTime();
}

export interface RegistrationWindowState {
  canRegisterNow: boolean;
  registrationClosed: boolean;
  closedAt: Date;
  nextSignupTime: Date | null;
  membersOnlyBlocked: boolean;
  managementOpen: boolean;
  showAttendeeList: boolean;
  nowMs: number;
  /** Maximum edge cache age (ms) for this response; 0 when served uncached. */
  cacheMaxAgeMs?: number;
}

/**
 * Evaluates the public registration state of an event for a visitor,
 * mirroring Django `EventDetailView._get_registration_state`.
 */
export function evaluateRegistrationState(
  event: EventWindowLike,
  options: { isMember: boolean; isLoggedIn?: boolean; isCommodore?: boolean; now?: Date },
): RegistrationWindowState {
  const now = options.now ?? new Date();
  const nowMs = now.getTime();
  const isCommodore = Boolean(options.isCommodore);
  const changeDeadline = getRegistrationChangeDeadline(event);
  const cancelDeadline = getRegistrationCancelDeadline(event);
  const registrationClosed = event.signUpEnabled && nowMs > changeDeadline.getTime();
  const membersOnlyBlocked =
    event.signUpEnabled &&
    !registrationClosed &&
    event.signUpMembersOnly &&
    !options.isMember &&
    !isCommodore;

  const canRegisterNow = isRegistrationOpen(event, {
    isMember: options.isMember,
    isCommodore,
    now,
  });

  let nextSignupTime: Date | null = null;
  if (
    event.signUpEnabled &&
    !registrationClosed &&
    !canRegisterNow &&
    !membersOnlyBlocked &&
    !isCommodore
  ) {
    const candidate = options.isMember
      ? (event.signUpOpenMembers ?? event.signUpOpenOthers)
      : (event.signUpOpenOthers ?? event.signUpOpenMembers);
    if (candidate && candidate.getTime() > nowMs) {
      nextSignupTime = candidate;
    }
  }

  const managementOpen =
    nowMs <= changeDeadline.getTime() ||
    (cancelDeadline !== null && nowMs <= cancelDeadline.getTime());
  const showAttendeeList = event.eventDateEnd.getTime() > nowMs - 24 * 60 * 60 * 1000;

  return {
    canRegisterNow,
    registrationClosed,
    closedAt: changeDeadline,
    nextSignupTime,
    membersOnlyBlocked,
    managementOpen,
    showAttendeeList,
    nowMs,
  };
}

export interface DynamicRegistrationFieldSpec {
  name: string;
  fieldType: "text" | "select" | "checkbox" | "number" | string;
  required: boolean;
  choices?: string[] | null;
  maxLength?: number;
}

export type DynamicAnswersValidationResult =
  | { ok: true; cleaned: Record<string, string | boolean | number> }
  | {
      ok: false;
      code: "missing_required_field" | "invalid_choice" | "invalid_number" | "field_too_long";
      field: string;
    };

/**
 * Validates submitted dynamic registration preferences against the event's configured
 * form fields (parity with Django `events/forms.py::EventRegistrationForm`).
 */
export function validateDynamicRegistrationAnswers(
  fields: DynamicRegistrationFieldSpec[],
  rawPreferences: Record<string, string | boolean | number | undefined>,
): DynamicAnswersValidationResult {
  const cleaned: Record<string, string | boolean | number> = {};

  for (const field of fields) {
    const raw = rawPreferences[field.name];
    if (field.fieldType === "checkbox") {
      const val = raw === true || raw === "true" || raw === "on" || raw === 1;
      if (field.required && !val) {
        return { ok: false, code: "missing_required_field", field: field.name };
      }
      cleaned[field.name] = val;
      continue;
    }

    const strVal = raw === undefined || raw === null ? "" : String(raw).trim();
    if (!strVal) {
      if (field.required) {
        return { ok: false, code: "missing_required_field", field: field.name };
      }
      continue;
    }

    if (field.fieldType === "select" || field.fieldType === "choice") {
      const allowed = (field.choices ?? []).map((c) => c.trim());
      if (allowed.length > 0 && !allowed.includes(strVal)) {
        return { ok: false, code: "invalid_choice", field: field.name };
      }
      cleaned[field.name] = strVal;
      continue;
    }

    if (field.fieldType === "number") {
      const parsed = Number(strVal);
      if (!Number.isFinite(parsed)) {
        return { ok: false, code: "invalid_number", field: field.name };
      }
      cleaned[field.name] = parsed;
      continue;
    }

    const maxLen = field.maxLength ?? 500;
    if (strVal.length > maxLen) {
      return { ok: false, code: "field_too_long", field: field.name };
    }
    cleaned[field.name] = strVal;
  }

  return { ok: true, cleaned };
}

/**
 * Validates newly submitted answers against configured fields and merges them
 * over existing stored preferences so answers to previously-removed fields are
 * preserved while unknown submitted keys are rejected and emptied optional
 * fields are cleared.
 */
export function mergeDynamicRegistrationPreferences(
  fields: DynamicRegistrationFieldSpec[],
  storedPreferencesJson: string,
  updates?: Record<string, string | boolean | number>,
): DynamicAnswersValidationResult {
  const stored = parseStoredPreferenceRecord(storedPreferencesJson);
  const check = validateDynamicRegistrationAnswers(fields, {
    ...stored,
    ...(updates ?? {}),
  });
  if (!check.ok) {
    return check;
  }
  const activeNames = new Set(fields.map((field) => field.name));
  const merged: Record<string, string | boolean | number> = {};
  for (const [key, value] of Object.entries(stored)) {
    if (!activeNames.has(key)) {
      merged[key] = value;
    }
  }
  for (const [key, value] of Object.entries(check.cleaned)) {
    merged[key] = value;
  }
  return { ok: true, cleaned: merged };
}

export const RESERVED_REGISTRATION_FIELD_NAMES = new Set([
  "user",
  "email",
  "first_name",
  "last_name",
  "anonymous",
  "avec",
  "captcha",
  "csrfmiddlewaretoken",
  "signup_action",
  "terms_accepted",
]);

export function isReservedRegistrationFieldName(name: string): boolean {
  const normalized = name.trim().toLowerCase();
  return RESERVED_REGISTRATION_FIELD_NAMES.has(normalized) || normalized.startsWith("avec_");
}

export type RegistrationFieldValidationResult =
  | { ok: true; normalizedName: string; normalizedChoiceList: string | null }
  | {
      ok: false;
      code:
        | "empty_name"
        | "reserved_field_name"
        | "duplicate_field_name"
        | "empty_choices"
        | "duplicate_choice";
    };

/**
 * Validates a registration field definition against reserved names, duplicate
 * field names within the same event, and duplicate/empty choices on choice fields.
 */
export function validateRegistrationFieldDefinition(
  input: {
    name: string;
    fieldType: string;
    choiceList: string;
  },
  existingFieldNames: readonly string[],
): RegistrationFieldValidationResult {
  const normalizedName = input.name.trim();
  if (!normalizedName) {
    return { ok: false, code: "empty_name" };
  }
  if (isReservedRegistrationFieldName(normalizedName)) {
    return { ok: false, code: "reserved_field_name" };
  }
  const lowerName = normalizedName.toLowerCase();
  if (existingFieldNames.some((existing) => existing.trim().toLowerCase() === lowerName)) {
    return { ok: false, code: "duplicate_field_name" };
  }
  if (input.fieldType === "choice" || input.fieldType === "select") {
    const choices = input.choiceList
      .split(",")
      .map((choice) => choice.trim())
      .filter(Boolean);
    if (choices.length === 0) {
      return { ok: false, code: "empty_choices" };
    }
    const seen = new Set<string>();
    for (const choice of choices) {
      const key = choice.toLowerCase();
      if (seen.has(key)) {
        return { ok: false, code: "duplicate_choice" };
      }
      seen.add(key);
    }
    return { ok: true, normalizedName, normalizedChoiceList: choices.join(",") };
  }
  return { ok: true, normalizedName, normalizedChoiceList: null };
}

export interface EventPublicCachePolicy {
  ttlSeconds: number;
  staleWhileRevalidateSeconds: number;
}

const DEFAULT_EVENT_PUBLIC_CACHE_POLICY: EventPublicCachePolicy = {
  ttlSeconds: 30,
  staleWhileRevalidateSeconds: 120,
};

const EVENT_CACHE_NO_STORE_BOUNDARY_MS = 5_000;

/**
 * Bounds edge caching for public event detail pages/feeds so Cloudflare never
 * serves a stale pre-opening ("opens in 0 minutes") or post-deadline state across
 * registration window transitions. Returns `null` inside the final 5 seconds
 * before a transition to force `private, no-store`.
 */
export function resolveEventPublicCachePolicy(
  event: Pick<
    EventRow,
    | "signUpEnabled"
    | "signUpOpenMembers"
    | "signUpOpenOthers"
    | "signUpDeadline"
    | "signUpCancelling"
    | "signUpCancellingDeadline"
    | "eventDateEnd"
  >,
  nowMs: number,
  basePolicy: EventPublicCachePolicy = DEFAULT_EVENT_PUBLIC_CACHE_POLICY,
): EventPublicCachePolicy | null {
  const candidates: number[] = [event.eventDateEnd.getTime() + 24 * 60 * 60 * 1000];
  if (event.signUpEnabled) {
    if (event.signUpOpenMembers) candidates.push(event.signUpOpenMembers.getTime());
    if (event.signUpOpenOthers) candidates.push(event.signUpOpenOthers.getTime());
    // Deadlines are inclusive (`nowMs <= deadline`), so state flips at `deadline + 1`.
    candidates.push(getRegistrationChangeDeadline(event).getTime() + 1);
    const cancelDeadline = getRegistrationCancelDeadline(event);
    if (cancelDeadline) candidates.push(cancelDeadline.getTime() + 1);
  }

  let nearestFutureMs: number | null = null;
  for (const ts of candidates) {
    if (Number.isFinite(ts) && ts > nowMs) {
      if (nearestFutureMs === null || ts < nearestFutureMs) {
        nearestFutureMs = ts;
      }
    }
  }
  if (nearestFutureMs === null) {
    return basePolicy;
  }

  const remainingMs = nearestFutureMs - nowMs;
  const maxCacheHorizonMs = (basePolicy.ttlSeconds + basePolicy.staleWhileRevalidateSeconds) * 1000;
  if (remainingMs > maxCacheHorizonMs) {
    return basePolicy;
  }
  if (remainingMs <= EVENT_CACHE_NO_STORE_BOUNDARY_MS) {
    return null;
  }
  const safeTtlSeconds = Math.max(
    1,
    Math.min(basePolicy.ttlSeconds, Math.floor((remainingMs - 1_000) / 1_000)),
  );
  return {
    ttlSeconds: safeTtlSeconds,
    staleWhileRevalidateSeconds: 0,
  };
}

/**
 * Validates that an event's start/end dates and optional registration window
 * timestamps form a coherent schedule (end after start; when signup is enabled,
 * opening timestamps do not fall after the effective registration deadline).
 */
export function validateEventRegistrationTiming(input: {
  eventDateStart: Date;
  eventDateEnd: Date;
  signUpEnabled: boolean;
  signUpOpenMembers: Date | null;
  signUpOpenOthers: Date | null;
  signUpDeadline: Date | null;
  signUpCancellingDeadline: Date | null;
}): boolean {
  if (
    Number.isNaN(input.eventDateStart.getTime()) ||
    Number.isNaN(input.eventDateEnd.getTime()) ||
    input.eventDateEnd.getTime() <= input.eventDateStart.getTime()
  ) {
    return false;
  }
  const optionalDates = [
    input.signUpOpenMembers,
    input.signUpOpenOthers,
    input.signUpDeadline,
    input.signUpCancellingDeadline,
  ];
  for (const date of optionalDates) {
    if (date !== null && Number.isNaN(date.getTime())) {
      return false;
    }
  }
  if (!input.signUpEnabled) {
    return true;
  }
  const effectiveDeadlineMs = getRegistrationChangeDeadline({
    signUpDeadline: input.signUpDeadline,
    eventDateEnd: input.eventDateEnd,
  }).getTime();
  if (input.signUpOpenMembers && input.signUpOpenMembers.getTime() > effectiveDeadlineMs) {
    return false;
  }
  if (input.signUpOpenOthers && input.signUpOpenOthers.getTime() > effectiveDeadlineMs) {
    return false;
  }
  return true;
}

export { normalizeSafeEventRedirectLink } from "./redirect-link";
