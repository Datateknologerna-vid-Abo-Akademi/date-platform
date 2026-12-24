import { and, asc, count, eq, getTableName, lte } from "drizzle-orm";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import type { PlatformEnv } from "@/platform/env";
import { getFeatureFlags } from "@/platform/features";
import {
  buildConditionalRawOutboxInsert,
  dispatchOutboxEntriesFastPath,
  prepareOutboxEntry,
} from "@/platform/jobs/outbox";
import { constantTimeEqualHashedStrings, sha256Hex } from "@/platform/security/encoding";
import { extractPublicPreferences } from "../public-preferences";
import { eventAttendees, eventRegistrationFields, events } from "../schema";
import {
  type EventRegistrationInput,
  EventRegistrationInputSchema,
  hasCommodoreGroup,
  isEventPublished,
  isRegistrationOpen,
  registrationTermsMissing,
  validateDynamicRegistrationAnswers,
} from "../validation";
import {
  attemptEventPasscode,
  hashEventPasscode,
  purgeEventPublicCache,
  resolveEventBillingSummary,
  toDynamicFieldSpecs,
} from "./shared";

const EVENTS_TABLE = getTableName(events);
const ATTENDEES_TABLE = getTableName(eventAttendees);

const EV = {
  id: events.id.name,
  attendeeNrCounter: events.attendeeNrCounter.name,
  updatedAt: events.updatedAt.name,
} as const;

const ATT = {
  id: eventAttendees.id.name,
  eventId: eventAttendees.eventId.name,
  originalEventId: eventAttendees.originalEventId.name,
  userId: eventAttendees.userId.name,
  email: eventAttendees.email.name,
  firstName: eventAttendees.firstName.name,
  lastName: eventAttendees.lastName.name,
  anonymous: eventAttendees.anonymous.name,
  attendeeNr: eventAttendees.attendeeNr.name,
  avecForId: eventAttendees.avecForId.name,
  idempotencyKeyHash: eventAttendees.idempotencyKeyHash.name,
  preferencesJson: eventAttendees.preferencesJson.name,
  createdAt: eventAttendees.createdAt.name,
  updatedAt: eventAttendees.updatedAt.name,
} as const;

export type RegisterEventResult =
  | {
      ok: true;
      attendeeId: string;
      attendeeNr: number;
      avecAttendeeId?: string;
      avecAttendeeNr?: number;
      isReserveOverflow: boolean;
      replayed?: true;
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

async function findIdempotentRegistration(
  db: ReturnType<typeof createDb>,
  storageEventId: string,
  event: Pick<typeof events.$inferSelect, "id" | "parentEventId" | "signUpMaxParticipants">,
  idempotencyKeyHash: string,
  email: string,
): Promise<Extract<RegisterEventResult, { ok: true }> | null> {
  const matchConditions = [
    eq(eventAttendees.eventId, storageEventId),
    eq(eventAttendees.idempotencyKeyHash, idempotencyKeyHash),
    eq(eventAttendees.email, email),
  ];
  if (event.parentEventId) {
    matchConditions.push(eq(eventAttendees.originalEventId, event.id));
  }
  const [primary] = await db
    .select({
      id: eventAttendees.id,
      attendeeNr: eventAttendees.attendeeNr,
    })
    .from(eventAttendees)
    .where(and(...matchConditions))
    .limit(1);
  if (!primary) {
    return null;
  }

  const [avecRows, positionRows] = await Promise.all([
    db
      .select({
        id: eventAttendees.id,
        attendeeNr: eventAttendees.attendeeNr,
      })
      .from(eventAttendees)
      .where(
        and(eq(eventAttendees.eventId, storageEventId), eq(eventAttendees.avecForId, primary.id)),
      )
      .limit(1),
    event.signUpMaxParticipants > 0 && !event.parentEventId
      ? db
          .select({ position: count() })
          .from(eventAttendees)
          .where(
            and(
              eq(eventAttendees.eventId, storageEventId),
              lte(eventAttendees.attendeeNr, primary.attendeeNr),
            ),
          )
      : Promise.resolve([]),
  ]);
  const avec = avecRows[0];
  const position = Number(positionRows[0]?.position ?? 0);
  const isReserveOverflow =
    event.signUpMaxParticipants > 0 &&
    !event.parentEventId &&
    position > event.signUpMaxParticipants;

  return {
    ok: true,
    attendeeId: primary.id,
    attendeeNr: primary.attendeeNr,
    ...(avec ? { avecAttendeeId: avec.id, avecAttendeeNr: avec.attendeeNr } : {}),
    isReserveOverflow,
    replayed: true,
  };
}

/**
 * Registers an attendee (and optional avec) atomically in D1 using a single
 * `env.DB.batch([...])` transaction for capacity admission, monotonic step-10
 * numbering, primary/avec inserts, transactional invoice outbox rows, and
 * post-insert counts. `EventRegistrationRoom` is only notified post-commit for
 * live WebSocket fan-out.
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
    waitUntil?: ((promise: Promise<unknown>) => void) | null;
  },
): Promise<RegisterEventResult> {
  const featureFlags = getFeatureFlags(env);
  if (!featureFlags.events) return { ok: false, code: "event_not_found" };
  const billingEnabled = featureFlags.billing;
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
  const idempotencyKeyHash = input.idempotencyKey ? await sha256Hex(input.idempotencyKey) : null;

  const [storageEvent, existingReplay, eventFields, billingSummary] = await Promise.all([
    storageEventId === event.id
      ? Promise.resolve(event)
      : db.query.events.findFirst({ where: eq(events.id, storageEventId) }),
    idempotencyKeyHash
      ? findIdempotentRegistration(db, storageEventId, event, idempotencyKeyHash, input.email)
      : Promise.resolve(null),
    db
      .select()
      .from(eventRegistrationFields)
      .where(eq(eventRegistrationFields.eventId, event.id))
      .orderBy(asc(eventRegistrationFields.choiceNumber)),
    billingEnabled
      ? resolveEventBillingSummary(db, event.id, event.parentEventId)
      : Promise.resolve({ hasInvoiceBilling: false, priceSelector: null }),
  ]);

  if (!storageEvent) {
    return { ok: false, code: "event_not_found" };
  }

  if (existingReplay) {
    return existingReplay;
  }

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
      const billingPriceSelector = billingSummary.priceSelector;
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
  const stepIncrement = seats * 10;
  const isHardCappedChild = event.parentEventId !== null && event.signUpMaxParticipants > 0;
  const capPredicate = isHardCappedChild
    ? `(SELECT COUNT(*) FROM ${ATTENDEES_TABLE} WHERE ${ATT.eventId} = ? AND ${ATT.originalEventId} = ?) + ? <= ?`
    : "1 = 1";
  const capBindings: Array<string | number> = isHardCappedChild
    ? [storageEventId, event.id, seats, event.signUpMaxParticipants]
    : [];

  const now = new Date();
  const nowMs = now.getTime();
  const attendeeId = crypto.randomUUID();
  const avecId = input.avec ? crypto.randomUUID() : null;
  const originalEventId = event.parentEventId ? event.id : null;
  const invoiceLocale = options.locale ?? "sv";
  const invoiceAttendeeIds = avecId ? [attendeeId, avecId] : [attendeeId];
  const invoiceOutboxEntries = billingSummary.hasInvoiceBilling
    ? invoiceAttendeeIds.map((targetAttendeeId) =>
        prepareOutboxEntry(
          {
            type: "billing.create_event_invoice",
            eventId: event.id,
            attendeeId: targetAttendeeId,
            locale: invoiceLocale,
          },
          { now },
        ),
      )
    : [];

  // Statement 1: conditionally advance the monotonic step-10 counter if capacity allows.
  const updateCounterStmt = env.DB.prepare(
    `UPDATE ${EVENTS_TABLE}
     SET ${EV.attendeeNrCounter} = ((MAX(0, ${EV.attendeeNrCounter}, COALESCE((SELECT MAX(${ATT.attendeeNr}) FROM ${ATTENDEES_TABLE} WHERE ${ATT.eventId} = ?), 0)) / 10) * 10) + ?,
         ${EV.updatedAt} = ?
     WHERE ${EV.id} = ? AND (${capPredicate})
     RETURNING ${EV.attendeeNrCounter}`,
  ).bind(storageEventId, stepIncrement, nowMs, storageEventId, ...capBindings);

  // Statement 2: conditionally insert the primary attendee using the newly allocated number.
  const primaryNrExpr =
    seats === 2 ? `e.${EV.attendeeNrCounter} - 10` : `e.${EV.attendeeNrCounter}`;
  const insertPrimaryStmt = env.DB.prepare(
    `INSERT INTO ${ATTENDEES_TABLE} (
       ${ATT.id}, ${ATT.eventId}, ${ATT.originalEventId}, ${ATT.userId},
       ${ATT.email}, ${ATT.firstName}, ${ATT.lastName}, ${ATT.anonymous},
       ${ATT.attendeeNr}, ${ATT.avecForId}, ${ATT.idempotencyKeyHash},
       ${ATT.preferencesJson}, ${ATT.createdAt}, ${ATT.updatedAt}
     )
     SELECT ?, ?, ?, ?, ?, ?, ?, ?, ${primaryNrExpr}, NULL, ?, ?, ?, ?
     FROM ${EVENTS_TABLE} e
     WHERE e.${EV.id} = ? AND (${capPredicate})
     RETURNING ${ATT.attendeeNr}`,
  ).bind(
    attendeeId,
    storageEventId,
    originalEventId,
    options.userId ?? null,
    input.email,
    input.firstName,
    input.lastName,
    input.anonymous ? 1 : 0,
    idempotencyKeyHash,
    JSON.stringify(cleanedPrimaryPreferences),
    nowMs,
    nowMs,
    storageEventId,
    ...capBindings,
  );

  const primaryExistsSql = `SELECT 1 FROM ${ATTENDEES_TABLE} WHERE ${ATT.id} = ?`;
  const statements: D1PreparedStatement[] = [updateCounterStmt, insertPrimaryStmt];

  // Statement 3 (optional): insert the paired avec only if the primary row was admitted.
  if (input.avec && avecId) {
    const insertAvecStmt = env.DB.prepare(
      `INSERT INTO ${ATTENDEES_TABLE} (
         ${ATT.id}, ${ATT.eventId}, ${ATT.originalEventId}, ${ATT.userId},
         ${ATT.email}, ${ATT.firstName}, ${ATT.lastName}, ${ATT.anonymous},
         ${ATT.attendeeNr}, ${ATT.avecForId}, ${ATT.idempotencyKeyHash},
         ${ATT.preferencesJson}, ${ATT.createdAt}, ${ATT.updatedAt}
       )
       SELECT ?, ?, ?, NULL, ?, ?, ?, ?, e.${EV.attendeeNrCounter}, ?, NULL, ?, ?, ?
       FROM ${EVENTS_TABLE} e
       WHERE e.${EV.id} = ? AND EXISTS (${primaryExistsSql})
       RETURNING ${ATT.attendeeNr}`,
    ).bind(
      avecId,
      storageEventId,
      originalEventId,
      input.avec.email,
      input.avec.firstName,
      input.avec.lastName,
      input.avec.anonymous ? 1 : 0,
      attendeeId,
      JSON.stringify(avecPreferences),
      nowMs,
      nowMs,
      storageEventId,
      attendeeId,
    );
    statements.push(insertAvecStmt);
  }

  // Statement 4+: conditional transactional invoice outbox rows.
  for (const entry of invoiceOutboxEntries) {
    statements.push(buildConditionalRawOutboxInsert(env, entry, primaryExistsSql, [attendeeId]));
  }

  // Final statement: read post-insert counts inside the same atomic transaction.
  const countStmt = event.parentEventId
    ? env.DB.prepare(
        `SELECT
           COUNT(*) AS total,
           COALESCE(SUM(CASE WHEN ${ATT.originalEventId} = ? THEN 1 ELSE 0 END), 0) AS child_total
         FROM ${ATTENDEES_TABLE}
         WHERE ${ATT.eventId} = ?`,
      ).bind(event.id, storageEventId)
    : env.DB.prepare(
        `SELECT
           COUNT(*) AS total,
           0 AS child_total
         FROM ${ATTENDEES_TABLE}
         WHERE ${ATT.eventId} = ?`,
      ).bind(storageEventId);
  statements.push(countStmt);

  let batchResults: D1Result<Record<string, unknown>>[];
  try {
    batchResults = await env.DB.batch(statements);
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      if (idempotencyKeyHash) {
        const replayed = await findIdempotentRegistration(
          db,
          storageEventId,
          event,
          idempotencyKeyHash,
          input.email,
        );
        if (replayed) {
          return replayed;
        }
      }
      return { ok: false, code: "duplicate_email" };
    }
    throw error;
  }

  const primaryRows = (batchResults[1]?.results ?? []) as Array<Record<string, unknown>>;
  const primaryRow = primaryRows[0];
  if (!primaryRow) {
    if (idempotencyKeyHash) {
      const replayed = await findIdempotentRegistration(
        db,
        storageEventId,
        event,
        idempotencyKeyHash,
        input.email,
      );
      if (replayed) {
        return replayed;
      }
    }
    return { ok: false, code: isHardCappedChild ? "child_event_full" : "event_not_found" };
  }

  const primaryNr = Number(primaryRow[ATT.attendeeNr]);
  const avecRow =
    input.avec && avecId
      ? ((batchResults[2]?.results ?? []) as Array<Record<string, unknown>>)[0]
      : undefined;
  const avecNr = avecRow ? Number(avecRow[ATT.attendeeNr]) : undefined;

  const countRow = (batchResults[batchResults.length - 1]?.results ?? [])[0] as
    | { total?: number; child_total?: number }
    | undefined;
  const parentTotalCount = Number(countRow?.total ?? 0);
  const childTotalCount = event.parentEventId
    ? Number(countRow?.child_total ?? 0)
    : parentTotalCount;
  const isReserveOverflow =
    !event.parentEventId &&
    event.signUpMaxParticipants > 0 &&
    parentTotalCount > event.signUpMaxParticipants;

  // Post-commit side effects: D1 is already durable (including any billing
  // job_outbox rows). Never fail a committed signup if a cache purge, live
  // WebSocket fan-out, or Queue fast-path dispatch hiccups; run all of them off
  // the critical response path when `waitUntil` is available.
  const purgeCacheWork = async () => {
    try {
      await purgeEventPublicCache(env, [event.slug, storageEvent.slug], false);
    } catch (purgeError) {
      console.warn(
        JSON.stringify({
          level: "warn",
          event: "registration.post_commit_cache_purge_failed",
          storageEventId,
          attendeeId,
          error: purgeError instanceof Error ? purgeError.message : String(purgeError),
        }),
      );
    }
  };

  const broadcastWork = async () => {
    try {
      const roomStub = env.EVENT_ROOM.getByName(storageEventId);
      const publicNames = new Set(
        eventFields.filter((field) => field.publicInfo).map((field) => field.name),
      );
      const publicPreferences = extractPublicPreferences(cleanedPrimaryPreferences, publicNames);
      const broadcastSlugs = [event.slug];
      if (event.id !== storageEvent.id && !event.passcode && !event.signUpMembersOnly) {
        broadcastSlugs.push(storageEvent.slug);
      }

      for (const targetSlug of broadcastSlugs) {
        const targetTotalCount = targetSlug === event.slug ? childTotalCount : parentTotalCount;
        await roomStub.broadcastRegistration({
          type: "attendee.registered",
          eventSlug: targetSlug,
          anonymous: input.anonymous,
          displayName: input.anonymous ? "Anonym" : `${input.firstName} ${input.lastName}`,
          attendeeNr: primaryNr,
          publicPreferences,
          totalCount: targetTotalCount,
          timestamp: now.toISOString(),
        });
      }
      if (input.avec && avecId && avecNr !== undefined) {
        const avecPublicPreferences = extractPublicPreferences(avecPreferences, publicNames);
        for (const targetSlug of broadcastSlugs) {
          const targetTotalCount = targetSlug === event.slug ? childTotalCount : parentTotalCount;
          await roomStub.broadcastRegistration({
            type: "attendee.registered",
            eventSlug: targetSlug,
            anonymous: input.avec.anonymous,
            displayName: input.avec.anonymous
              ? "Anonym"
              : `${input.avec.firstName} ${input.avec.lastName}`,
            attendeeNr: avecNr,
            publicPreferences: avecPublicPreferences,
            totalCount: targetTotalCount,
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
  };

  const outboxWork = async () => {
    if (invoiceOutboxEntries.length === 0) {
      return { dispatched: 0, failed: 0 };
    }
    try {
      const result = await dispatchOutboxEntriesFastPath(env, invoiceOutboxEntries, { now });
      if (result.failed > 0 && options.waitUntil) {
        console.warn(
          JSON.stringify({
            level: "warn",
            event: "registration.post_commit_outbox_dispatch_partial_failure",
            storageEventId,
            attendeeId,
            dispatched: result.dispatched,
            failed: result.failed,
          }),
        );
      }
      return result;
    } catch (outboxError) {
      console.warn(
        JSON.stringify({
          level: "warn",
          event: "registration.post_commit_outbox_dispatch_failed",
          storageEventId,
          attendeeId,
          error: outboxError instanceof Error ? outboxError.message : String(outboxError),
        }),
      );
      return { dispatched: 0, failed: invoiceOutboxEntries.length };
    }
  };

  let postCommitWarning: "invoice_queue_failed" | undefined;
  if (options.waitUntil) {
    options.waitUntil(Promise.all([purgeCacheWork(), broadcastWork(), outboxWork()]));
  } else {
    await purgeCacheWork();
    await broadcastWork();
    const dispatchResult = await outboxWork();
    if (dispatchResult.failed > 0) {
      postCommitWarning = "invoice_queue_failed";
    }
  }

  return {
    ok: true,
    attendeeId,
    attendeeNr: primaryNr,
    ...(avecId && avecNr !== undefined ? { avecAttendeeId: avecId, avecAttendeeNr: avecNr } : {}),
    isReserveOverflow,
    ...(postCommitWarning ? { postCommitWarning } : {}),
  };
}
