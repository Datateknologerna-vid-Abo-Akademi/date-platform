import { and, asc, count, eq, inArray, lte, sql } from "drizzle-orm";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import type { PlatformEnv } from "@/platform/env";
import { getFeatureFlags } from "@/platform/features";
import {
  buildOutboxInsertStmt,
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
import { scheduleEventRoomReconciliationFallback, syncEventRoomWithD1 } from "./reconciliation";
import {
  attemptEventPasscode,
  hashEventPasscode,
  isAttendeeNrUniqueError,
  purgeEventPublicCache,
  resolveEventBillingPriceSelector,
  toDynamicFieldSpecs,
} from "./shared";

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
    waitUntil?: ((promise: Promise<unknown>) => void) | null;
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

  const idempotencyKeyHash = input.idempotencyKey ? await sha256Hex(input.idempotencyKey) : null;

  if (idempotencyKeyHash) {
    const existingReplay = await findIdempotentRegistration(
      db,
      storageEventId,
      event,
      idempotencyKeyHash,
      input.email,
    );
    if (existingReplay) {
      return existingReplay;
    }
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
  const invoiceLocale = options.locale ?? "sv";

  for (let attempt = 0; attempt < 2; attempt++) {
    const reservation = await roomStub.reserveSlot({
      email: input.email,
      extraEmails: input.avec ? [input.avec.email] : undefined,
      seats,
      maxParticipants: event.signUpMaxParticipants,
      isChildEvent: event.parentEventId !== null,
      eventId: event.id,
      storageEventId,
      d1AttendeeCount,
      d1ChildAttendeeCount,
      d1AttendeeNrCounter: storageEvent.attendeeNrCounter,
    });

    if (!reservation.ok) {
      if (reservation.reason === "duplicate_email" && idempotencyKeyHash) {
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
      return { ok: false, code: reservation.reason };
    }

    const now = new Date();
    const attendeeId = crypto.randomUUID();
    const primaryNr = reservation.assignedNumbers[0] ?? reservation.nextCounter;
    const avecId = input.avec ? crypto.randomUUID() : null;
    const avecNr = reservation.assignedNumbers[1];
    const invoiceAttendeeIds = avecId && avecNr !== undefined ? [attendeeId, avecId] : [attendeeId];
    const invoiceOutboxEntries = invoiceAttendeeIds.map((targetAttendeeId) =>
      prepareOutboxEntry(
        {
          type: "billing.create_event_invoice",
          eventId: event.id,
          attendeeId: targetAttendeeId,
          locale: invoiceLocale,
        },
        { now },
      ),
    );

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
        idempotencyKeyHash,
        preferencesJson: JSON.stringify(cleanedPrimaryPreferences),
        createdAt: now,
        updatedAt: now,
      });

      const outboxInsertStmts = invoiceOutboxEntries.map((entry) =>
        buildOutboxInsertStmt(db, entry),
      );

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

        await db.batch([
          updateCounterStmt,
          insertPrimaryStmt,
          insertAvecStmt,
          ...outboxInsertStmts,
        ]);
      } else {
        await db.batch([updateCounterStmt, insertPrimaryStmt, ...outboxInsertStmts]);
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
        await scheduleEventRoomReconciliationFallback(env, storageEventId, {
          dropAttendeeNrs: reservation.assignedNumbers,
          dropReservationId: reservation.reservationId,
        });
      }
      if (isUniqueConstraintError(error)) {
        if (isAttendeeNrUniqueError(error)) {
          if (attempt === 0) {
            await syncEventRoomWithD1(env, storageEventId, {
              dropAttendeeNrs: reservation.assignedNumbers,
              dropReservationId: reservation.reservationId,
            });
            continue;
          }
          throw error;
        }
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

    // Mark the reservation as durably committed so the DO alarm skips D1 checks for it.
    if (typeof roomStub.confirmReservation === "function") {
      try {
        await roomStub.confirmReservation(reservation.reservationId);
      } catch {
        // Best-effort: D1 is already durable, and the alarm will verify against D1 if needed.
      }
    }

    await purgeEventPublicCache(env, [event.slug, storageEvent.slug]);

    // Post-commit side effects: D1 is already durable. Never fail a committed signup
    // if a live WebSocket fan-out or Queue enqueue hiccups; schedule broadcast off the
    // critical response path when `waitUntil` is available.
    const broadcastWork = (async () => {
      try {
        const publicNames = new Set(
          eventFields.filter((field) => field.publicInfo).map((field) => field.name),
        );
        const publicPreferences = extractPublicPreferences(cleanedPrimaryPreferences, publicNames);
        const broadcastSlugs = [event.slug];
        if (event.id !== storageEvent.id && !event.passcode && !event.signUpMembersOnly) {
          broadcastSlugs.push(storageEvent.slug);
        }
        const parentTotalCount =
          broadcastSlugs.length > 1 && typeof roomStub.getRoomSnapshot === "function"
            ? (await roomStub.getRoomSnapshot()).attendeeCount
            : reservation.totalCount;

        for (const targetSlug of broadcastSlugs) {
          const targetTotalCount =
            targetSlug === event.slug ? reservation.totalCount : parentTotalCount;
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
            const targetTotalCount =
              targetSlug === event.slug ? reservation.totalCount : parentTotalCount;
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
            error:
              broadcastError instanceof Error ? broadcastError.message : String(broadcastError),
          }),
        );
      }
    })();

    if (options.waitUntil) {
      options.waitUntil(broadcastWork);
    } else {
      await broadcastWork;
    }

    const dispatchResult = await dispatchOutboxEntriesFastPath(env, invoiceOutboxEntries, { now });
    const postCommitWarning: "invoice_queue_failed" | undefined =
      dispatchResult.failed > 0 ? "invoice_queue_failed" : undefined;

    return {
      ok: true,
      attendeeId,
      attendeeNr: primaryNr,
      ...(avecId && avecNr !== undefined ? { avecAttendeeId: avecId, avecAttendeeNr: avecNr } : {}),
      isReserveOverflow: reservation.isReserveOverflow,
      ...(postCommitWarning ? { postCommitWarning } : {}),
    };
  }

  throw new Error("Failed to allocate unique attendee number.");
}
