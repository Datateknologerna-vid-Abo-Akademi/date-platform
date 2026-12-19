import { eq } from "drizzle-orm";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import {
  dispatchOutboxEntriesFastPath,
  insertOutboxEntryStandalone,
  prepareOutboxEntry,
} from "@/platform/jobs/outbox";
import { eventAttendees, events } from "../schema";

export async function scheduleEventRoomReconciliationFallback(
  env: PlatformEnv,
  storageEventId: string,
  dropAttendeeNrs?: number[],
): Promise<void> {
  try {
    const entry = prepareOutboxEntry({
      type: "event.reconcile_room",
      storageEventId,
      ...(dropAttendeeNrs && dropAttendeeNrs.length > 0 ? { dropAttendeeNrs } : {}),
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

export async function syncEventRoomWithD1(
  env: PlatformEnv,
  storageEventId: string,
  options?: {
    throwOnError?: boolean;
    scheduleFallbackOnError?: boolean;
    dropAttendeeNrs?: number[];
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
  try {
    const roomStub = env.EVENT_ROOM.getByName(storageEventId);
    await roomStub.reconcileFromD1(
      rows,
      counter,
      options?.dropAttendeeNrs && options.dropAttendeeNrs.length > 0
        ? { dropAttendeeNrs: options.dropAttendeeNrs }
        : undefined,
    );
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
      await scheduleEventRoomReconciliationFallback(env, storageEventId, options?.dropAttendeeNrs);
    }
    return false;
  }
}
