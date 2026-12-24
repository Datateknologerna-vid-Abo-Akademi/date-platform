import { z } from "zod";
import type { EventRow } from "./schema";

export const EventRegistrationInputSchema = z.object({
  eventSlug: z.string().min(1),
  email: z.string().trim().email().toLowerCase(),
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

type DurationUnit = "year" | "month" | "week" | "day" | "hour" | "minute";

const DURATION_UNITS: Array<{ unit: DurationUnit; ms: number }> = [
  { unit: "year", ms: 365 * 24 * 60 * 60 * 1000 },
  { unit: "month", ms: 30 * 24 * 60 * 60 * 1000 },
  { unit: "week", ms: 7 * 24 * 60 * 60 * 1000 },
  { unit: "day", ms: 24 * 60 * 60 * 1000 },
  { unit: "hour", ms: 60 * 60 * 1000 },
  { unit: "minute", ms: 60 * 1000 },
];

const DURATION_LABELS: Record<"sv" | "en" | "fi", Record<DurationUnit, [string, string]>> = {
  sv: {
    year: ["år", "år"],
    month: ["månad", "månader"],
    week: ["vecka", "veckor"],
    day: ["dag", "dagar"],
    hour: ["timme", "timmar"],
    minute: ["minut", "minuter"],
  },
  en: {
    year: ["year", "years"],
    month: ["month", "months"],
    week: ["week", "weeks"],
    day: ["day", "days"],
    hour: ["hour", "hours"],
    minute: ["minute", "minutes"],
  },
  fi: {
    year: ["vuosi", "vuotta"],
    month: ["kuukausi", "kuukautta"],
    week: ["viikko", "viikkoa"],
    day: ["päivä", "päivää"],
    hour: ["tunti", "tuntia"],
    minute: ["minuutti", "minuuttia"],
  },
};

/**
 * Formats a duration using the two largest non-zero units (matching Django's
 * `timesince` / `timeuntil` filters, e.g. "10 månader, 1 vecka").
 */
export function formatRelativeDuration(diffMs: number, locale: "sv" | "en" | "fi"): string {
  const absMs = Math.max(0, Math.abs(diffMs));
  const labels = DURATION_LABELS[locale] ?? DURATION_LABELS.sv;
  let remaining = absMs;
  const parts: string[] = [];

  for (const { unit, ms } of DURATION_UNITS) {
    if (remaining >= ms) {
      const value = Math.floor(remaining / ms);
      remaining -= value * ms;
      const [singular, plural] = labels[unit];
      parts.push(`${value} ${value === 1 ? singular : plural}`);
      if (parts.length === 2) {
        break;
      }
    }
  }

  if (parts.length === 0) {
    const [, plural] = labels.minute;
    return `0 ${plural}`;
  }
  return parts.join(", ");
}

export type CapacityEvaluation =
  | { allowed: true; isReserveOverflow: false; remainingSpots: number | null }
  | { allowed: true; isReserveOverflow: true; remainingSpots: 0 }
  | { allowed: false; reason: "child_event_full"; remainingSpots: 0 };

/**
 * Parity rule (`docs/dev/events.md`, restored 2026-08):
 * - `signUpMaxParticipants === 0` means unlimited.
 * - Only **child** events (`parentEventId !== null`) hard-block signups when full.
 * - Full **parent/standalone** events remain open and place overflow registrations
 *   onto the reserve list (`isReserveOverflow: true`).
 */
export function evaluateEventCapacity(
  event: Pick<EventRow, "signUpMaxParticipants" | "parentEventId">,
  currentAttendeeCount: number,
  requestedSeats: number,
): CapacityEvaluation {
  const max = event.signUpMaxParticipants;
  if (max <= 0) {
    return { allowed: true, isReserveOverflow: false, remainingSpots: null };
  }

  const wouldExceed = currentAttendeeCount + requestedSeats > max;

  if (!wouldExceed) {
    return {
      allowed: true,
      isReserveOverflow: false,
      remainingSpots: max - (currentAttendeeCount + requestedSeats),
    };
  }

  if (event.parentEventId !== null) {
    return { allowed: false, reason: "child_event_full", remainingSpots: 0 };
  }

  return {
    allowed: true,
    isReserveOverflow: true,
    remainingSpots: 0,
  };
}

/**
 * Advances a monotonic step-10 attendee counter cleanly without colliding with
 * legacy/manual non-step-10 numbers (parity with `events/registration.py`).
 */
export function allocateStep10AttendeeNumbers(
  persistedCounter: number,
  currentMaxAttendeeNr: number,
  seats: 1 | 2,
): { nextCounter: number; assignedNumbers: number[] } {
  const baseMax = Math.max(persistedCounter, currentMaxAttendeeNr);
  const roundedBase = Math.floor(baseMax / 10) * 10;
  const assignedNumbers: number[] = [];

  for (let i = 1; i <= seats; i++) {
    assignedNumbers.push(roundedBase + i * 10);
  }

  return {
    nextCounter: roundedBase + seats * 10,
    assignedNumbers,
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
 * Parses a stored `preferences_json` value into primitive answers only. Unknown
 * keys are filtered later against the configured fields, and malformed values
 * fall back to an empty map so raw JSON can never be merged into saved answers.
 */
export function parseStoredPreferenceRecord(
  rawJson: string,
): Record<string, string | boolean | number> {
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const result: Record<string, string | boolean | number> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "string" || typeof value === "boolean" || typeof value === "number") {
        result[key] = value;
      }
    }
    return result;
  } catch {
    return {};
  }
}

/**
 * Validates a merged view of stored and newly submitted answers against the
 * configured fields. Returns only configured field names in `cleaned`, so
 * extra keys from either source are dropped before persistence.
 */
export function sanitizeDynamicRegistrationPreferences(
  fields: DynamicRegistrationFieldSpec[],
  storedPreferencesJson: string,
  updates?: Record<string, string | boolean | number>,
): DynamicAnswersValidationResult {
  return validateDynamicRegistrationAnswers(fields, {
    ...parseStoredPreferenceRecord(storedPreferencesJson),
    ...(updates ?? {}),
  });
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

/**
 * Drops stored preference keys that are not configured registration fields,
 * without re-validating required answers when unrelated attendee fields change.
 */
export function filterStoredPreferenceAnswers(
  fields: DynamicRegistrationFieldSpec[],
  storedPreferencesJson: string,
): Record<string, string | boolean | number> {
  const stored = parseStoredPreferenceRecord(storedPreferencesJson);
  const allowedNames = new Set(fields.map((field) => field.name));
  const cleaned: Record<string, string | boolean | number> = {};
  for (const [name, value] of Object.entries(stored)) {
    if (allowedNames.has(name)) {
      cleaned[name] = value;
    }
  }
  return cleaned;
}

const HTML_ENTITY_MAP: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  aring: "å",
  Aring: "Å",
  auml: "ä",
  Auml: "Ä",
  ouml: "ö",
  Ouml: "Ö",
  ndash: "-",
  mdash: "-",
};

/**
 * Produces a plain-text excerpt truncated by word count, matching legacy Django's
 * `content|safe|striptags|truncatewords_html:"20"` on the events list.
 */
export function buildEventExcerpt(raw: string | null | undefined, maxWords = 20): string {
  if (!raw) return "";
  const withoutBlocks = raw
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ");
  const stripped = withoutBlocks.replace(/<[^>]+>/g, " ");
  const decoded = stripped.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity: string) => {
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    if (entity.startsWith("#")) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    return HTML_ENTITY_MAP[entity] ?? match;
  });
  const words = decoded.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "";
  if (words.length <= maxWords) return words.join(" ");
  return `${words.slice(0, maxWords).join(" ")}...`;
}

function hasControlCharacters(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * Validates that an event redirect link is a safe http(s) URL or root-relative path.
 */
export function normalizeSafeEventRedirectLink(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed || hasControlCharacters(trimmed)) return null;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    if (trimmed.includes("\\")) return null;
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Formats an event registration deadline in Europe/Helsinki as `D.M.YYYY HH:MM`.
 */
export function formatRegistrationDeadline(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Helsinki",
    day: "numeric",
    month: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${get("day")}.${get("month")}.${get("year")} ${get("hour")}:${get("minute")}`;
}
