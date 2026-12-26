import { asc, eq, or, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { eventBillingConfigurations } from "@/features/billing/schema";
import type { D1RateLimitConsumeOptions } from "@/platform/auth/rate-limit";
import {
  buildRegistrationActorBatchQueries,
  buildRegistrationRateLimitReadQuery,
  parseRegistrationActorBatchResults,
  type RegistrationActor,
  verifyBetterAuthSessionCookieToken,
} from "@/platform/auth/session";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { getFeatureFlags } from "@/platform/features-server";
import { readCookieValue } from "@/platform/security/cookies";
import { verifyAccessGrantToken } from "@/platform/security/grants";
import { eventRegistrationFields, events } from "../schema";
import {
  hasCommodoreGroup,
  isEventPublished,
  isRegistrationOpen,
  resolveEventRegistrationRateLimits,
} from "../validation";
import type { PrefetchedEventRegistrationContext } from "./registration";
import { eventPasscodeCookieName } from "./shared";

export interface PreloadedEventRegistrationRequest {
  actor: RegistrationActor | null;
  sessionPasscodeHash: string | null;
  prefetched: PrefetchedEventRegistrationContext;
  rateLimitBuckets: Map<string, { count: number; resetAtMs: number }>;
  evaluatedAtMs: number;
}

export interface ResolvedRegistrationRateLimits {
  rules: D1RateLimitConsumeOptions[];
  alreadyRateLimited: boolean;
  isAuthenticated: boolean;
  isPublished: boolean;
  arrivalRejectionCode: "event_not_found" | "registration_closed" | null;
}

/**
 * Resolves the two D1 registration rate-limit buckets and checks whether
 * Batch 1's read already observed an active exhausted bucket (allowing an
 * immediate 0-write rejection).
 */
export function resolvePreloadedRegistrationRateLimits(
  eventSlug: string,
  preloaded: PreloadedEventRegistrationRequest,
  clientKey: string,
): ResolvedRegistrationRateLimits {
  const prefetchedEvent = preloaded.prefetched.event;
  const isAuthenticated = Boolean(preloaded.actor?.id);
  const isPublished = Boolean(
    prefetchedEvent && isEventPublished(prefetchedEvent, new Date(preloaded.evaluatedAtMs)),
  );
  // Key authenticated users by userId so students on shared campus NAT Wi-Fi
  // do not share one IP rate-limit bucket or contend on the same D1 rows.
  // Anonymous requests share a campus NAT Wi-Fi IP, so allow higher shared-IP
  // headroom (60/event, 120/global; 120/event, 240/global when CAPTCHA-protected).
  const rateLimitSubject = isAuthenticated ? `user:${preloaded.actor?.id}` : clientKey;
  const { eventLimit, globalLimit, windowSeconds } = resolveEventRegistrationRateLimits({
    isAuthenticated,
    isPublished,
    captchaRequired: Boolean(prefetchedEvent?.captchaRequired),
  });
  const rules: D1RateLimitConsumeOptions[] = [
    {
      key: `events:register:${eventSlug}:${rateLimitSubject}`,
      limit: eventLimit,
      windowSeconds,
      now: preloaded.evaluatedAtMs,
    },
    {
      key: `events:register:global:${rateLimitSubject}`,
      limit: globalLimit,
      windowSeconds,
      now: preloaded.evaluatedAtMs,
    },
  ];
  const alreadyRateLimited = rules.some((rule) => {
    const bucket = preloaded.rateLimitBuckets.get(rule.key);
    return (
      bucket !== undefined &&
      bucket.resetAtMs > preloaded.evaluatedAtMs &&
      bucket.count >= rule.limit
    );
  });
  const isMember = preloaded.actor?.hasActiveSubscription ?? false;
  const isCommodore = isAuthenticated && hasCommodoreGroup(preloaded.actor?.staffGroups);
  let arrivalRejectionCode: "event_not_found" | "registration_closed" | null = null;
  if (!isPublished || !prefetchedEvent) {
    arrivalRejectionCode = "event_not_found";
  } else if (
    (prefetchedEvent.signUpMembersOnly && !isAuthenticated) ||
    !isRegistrationOpen(prefetchedEvent, {
      isMember,
      isCommodore,
      now: new Date(preloaded.evaluatedAtMs),
    })
  ) {
    arrivalRejectionCode = "registration_closed";
  }
  return { rules, alreadyRateLimited, isAuthenticated, isPublished, arrivalRejectionCode };
}

/**
 * Preloads the authenticated registration actor, target event, parent storage
 * event, dynamic registration fields, billing summary, and optional rate-limit
 * bucket state in a single D1 `db.batch([...])` round trip after locally
 * verifying the Better Auth cookie signature and event passcode grant via Web
 * Crypto.
 */
export async function preloadEventRegistrationContext(
  env: PlatformEnv,
  headers: Headers,
  eventSlug: string,
  options?: { now?: Date; clientKey?: string },
): Promise<PreloadedEventRegistrationRequest> {
  const now = options?.now ?? new Date();
  const billingEnabled = getFeatureFlags(env).billing;
  const passcodeCookie = readCookieValue(headers.get("cookie"), eventPasscodeCookieName(eventSlug));

  const [sessionToken, sessionPasscodeHash] = await Promise.all([
    verifyBetterAuthSessionCookieToken(env, headers),
    verifyAccessGrantToken(env, passcodeCookie, {
      scope: "event_passcode",
      resource: eventSlug,
    }),
  ]);

  const db = createDb(env.DB);
  const eventQuery = db.select().from(events).where(eq(events.slug, eventSlug)).limit(1);
  const parentEventQuery = db
    .select()
    .from(events)
    .where(
      eq(events.id, sql`(SELECT parent_event_id FROM ${events} WHERE slug = ${eventSlug} LIMIT 1)`),
    )
    .limit(1);
  const fieldsQuery = db
    .select()
    .from(eventRegistrationFields)
    .where(
      eq(
        eventRegistrationFields.eventId,
        sql`(SELECT id FROM ${events} WHERE slug = ${eventSlug} LIMIT 1)`,
      ),
    )
    .orderBy(asc(eventRegistrationFields.choiceNumber));

  const batchItems: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
    eventQuery,
    parentEventQuery,
    fieldsQuery,
  ];

  let billingIdx: number | null = null;
  if (billingEnabled) {
    billingIdx = batchItems.length;
    batchItems.push(
      db
        .select({
          eventId: eventBillingConfigurations.eventId,
          integrationType: eventBillingConfigurations.integrationType,
          priceSelector: eventBillingConfigurations.priceSelector,
        })
        .from(eventBillingConfigurations)
        .where(
          or(
            eq(
              eventBillingConfigurations.eventId,
              sql`(SELECT id FROM ${events} WHERE slug = ${eventSlug} LIMIT 1)`,
            ),
            eq(
              eventBillingConfigurations.eventId,
              sql`(SELECT parent_event_id FROM ${events} WHERE slug = ${eventSlug} LIMIT 1)`,
            ),
          ),
        ),
    );
  }

  let actorIdx: number | null = null;
  if (sessionToken) {
    actorIdx = batchItems.length;
    const { sessionUserQuery, staffGroupsQuery } = buildRegistrationActorBatchQueries(
      db,
      sessionToken,
      now,
    );
    batchItems.push(sessionUserQuery, staffGroupsQuery);
  }

  let rateLimitIdx: number | null = null;
  if (options?.clientKey) {
    rateLimitIdx = batchItems.length;
    batchItems.push(
      buildRegistrationRateLimitReadQuery(db, eventSlug, options.clientKey, sessionToken, now),
    );
  }

  const batchResults = await db.batch(batchItems);
  const event = (batchResults[0] as Array<typeof events.$inferSelect>)[0] ?? null;
  const parentEvent = (batchResults[1] as Array<typeof events.$inferSelect>)[0] ?? null;
  const eventFields = batchResults[2] as Array<typeof eventRegistrationFields.$inferSelect>;

  const storageEvent = !event ? null : event.parentEventId ? parentEvent : event;

  let billingSummary: { hasInvoiceBilling: boolean; priceSelector: string | null } = {
    hasInvoiceBilling: false,
    priceSelector: null,
  };
  if (billingIdx !== null && event) {
    const billingRows = batchResults[billingIdx] as Array<{
      eventId: string;
      integrationType: string;
      priceSelector: string | null;
    }>;
    const config =
      billingRows.find((row) => row.eventId === event.id) ??
      (event.parentEventId
        ? billingRows.find((row) => row.eventId === event.parentEventId)
        : undefined);
    if (config) {
      const selector = config.priceSelector?.trim();
      billingSummary = {
        hasInvoiceBilling: config.integrationType === "invoice",
        priceSelector: selector ? selector : null,
      };
    }
  }

  let actor: RegistrationActor | null = null;
  if (actorIdx !== null) {
    const sessionUserRows = batchResults[actorIdx] as Array<{
      userId: string;
      email: string;
      hasActiveSubscription: number | boolean;
    }>;
    const staffGroupRows = batchResults[actorIdx + 1] as Array<{ name: string }>;
    actor = parseRegistrationActorBatchResults(sessionUserRows, staffGroupRows);
  }

  const rateLimitBuckets = new Map<string, { count: number; resetAtMs: number }>();
  if (rateLimitIdx !== null) {
    const rlRows = batchResults[rateLimitIdx] as Array<{
      key: string;
      count: number;
      resetAt: number;
    }>;
    for (const row of rlRows) {
      rateLimitBuckets.set(row.key, {
        count: Number(row.count),
        resetAtMs: Number(row.resetAt),
      });
    }
  }

  return {
    actor,
    sessionPasscodeHash,
    prefetched: {
      event,
      storageEvent,
      eventFields,
      billingSummary,
    },
    rateLimitBuckets,
    evaluatedAtMs: now.getTime(),
  };
}
