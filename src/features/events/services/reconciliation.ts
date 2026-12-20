import { eq } from "drizzle-orm";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import {
  dispatchOutboxEntriesFastPath,
  insertOutboxEntryStandalone,
  prepareOutboxEntry,
} from "@/platform/jobs/outbox";
import { eventAttendees, events } from "../schema";

export interface EventRoomDropOptions {
  dropAttendeeNrs?: number[];
  dropReservationId?: string;
}

function normalizeDropOptions(options?: EventRoomDropOptions): EventRoomDropOptions | undefined {
  const dropAttendeeNrs =
    options?.dropAttendeeNrs && options.dropAttendeeNrs.length > 0
      ? options.dropAttendeeNrs
      : undefined;
  const dropReservationId = options?.dropReservationId || undefined;
  if (!dropAttendeeNrs && !dropReservationId) {
    return undefined;
  }
  return {
    ...(dropAttendeeNrs ? { dropAttendeeNrs } : {}),
    ...(dropReservationId ? { dropReservationId } : {}),
  };
}

export async function scheduleEventRoomReconciliationFallback(
  env: PlatformEnv,
  storageEventId: string,
  options?: EventRoomDropOptions,
): Promise<void> {
  const dropOptions = normalizeDropOptions(options);
  try {
    const entry = prepareOutboxEntry({
      type: "event.reconcile_room",
      storageEventId,
      ...(dropOptions ?? {}),
    });
    await insertOutboxEntryStandalone(env, entry);
    await dispatchOutboxEntriesFastPath(env, [entry]);
  } catch (fallbackError) {
    console.error(
      JSON.stringify({
        level: "error",
        event: "events.do_reconcile_outbox_failed",
        storageEventId,
        error: fallbackError instanceof Error ? fallbackError.message : String(fallbackError),
      }),
    );
  }
}

export async function notifyEventRoomInvalidated(
  env: PlatformEnv,
  storageEventId: string,
  eventSlugs?: Array<string | null | undefined>,
  waitUntil?: ((promise: Promise<unknown>) => void) | null,
): Promise<void> {
  const work = (async () => {
    try {
      const roomStub = env.EVENT_ROOM.getByName(storageEventId);
      if (typeof roomStub.broadcastRoomInvalidate === "function") {
        await roomStub.broadcastRoomInvalidate(eventSlugs);
      }
    } catch (error) {
      console.warn(
        JSON.stringify({
          level: "warn",
          event: "events.do_invalidate_broadcast_failed",
          storageEventId,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  })();

  if (waitUntil) {
    waitUntil(work);
    return;
  }
  await work;
}

export async function syncEventRoomWithD1(
  env: PlatformEnv,
  storageEventId: string,
  options?: EventRoomDropOptions & {
    throwOnError?: boolean;
    scheduleFallbackOnError?: boolean;
    notifyInvalidate?: boolean;
    invalidateSlugs?: Array<string | null | undefined>;
  },
): Promise<boolean> {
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
  const dropOptions = normalizeDropOptions(options);
  try {
    const roomStub = env.EVENT_ROOM.getByName(storageEventId);
    await roomStub.reconcileFromD1(rows, counter, {
      ...(dropOptions ?? {}),
      storageEventId,
    });
    if (options?.notifyInvalidate) {
      await notifyEventRoomInvalidated(env, storageEventId, options.invalidateSlugs);
    }
    return true;
  } catch (error) {
    console.warn(
      JSON.stringify({
        level: "warn",
        event: "events.do_reconcile_failed",
        storageEventId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    if (options?.throwOnError) {
      throw error;
    }
    if (options?.scheduleFallbackOnError !== false) {
      await scheduleEventRoomReconciliationFallback(env, storageEventId, dropOptions);
    }
    return false;
  }
}
