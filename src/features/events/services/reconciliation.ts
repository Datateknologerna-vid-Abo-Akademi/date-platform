import { eq } from "drizzle-orm";
import { createDb } from "@/platform/database";
import type { PlatformEnv } from "@/platform/env";
import { eventAttendees, events } from "../schema";

export async function syncEventRoomWithD1(env: PlatformEnv, storageEventId: string): Promise<void> {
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
    await roomStub.reconcileFromD1(rows, counter);
  } catch (error) {
    console.warn(
      JSON.stringify({
        level: "warn",
        event: "events.do_reconcile_failed",
        storageEventId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}
