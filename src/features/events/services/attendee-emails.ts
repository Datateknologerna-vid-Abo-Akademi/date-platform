import { and, asc, eq } from "drizzle-orm";
import { createDb } from "@/platform/database";
import { isPlaceholderEmail } from "@/platform/email/placeholder";
import type { PlatformEnv } from "@/platform/env";
import { assertFeatureFlag } from "@/platform/features-server";
import { eventAttendees, events } from "../schema";

export interface AdminEventAttendeeEmailsData {
  confirmedEmails: string[];
  reserveEmails: string[];
  allEmails: string[];
  totalAttendeeCount: number;
  skippedPlaceholderCount: number;
  skippedConfirmedPlaceholderCount: number;
  skippedReservePlaceholderCount: number;
}

/**
 * Returns deduplicated, non-placeholder attendee email lists for an event admin
 * copy-to-BCC workflow, preserving registration order and splitting confirmed
 * vs. reserve-list attendees on capped parent/standalone events.
 */
export async function getAdminEventAttendeeEmails(
  env: PlatformEnv,
  eventId: string,
): Promise<AdminEventAttendeeEmailsData | null> {
  assertFeatureFlag(env, "events");
  const db = createDb(env.DB);
  const event = await db
    .select({
      id: events.id,
      parentEventId: events.parentEventId,
      signUpMaxParticipants: events.signUpMaxParticipants,
    })
    .from(events)
    .where(eq(events.id, eventId))
    .limit(1);

  if (!event[0]) return null;

  const storageEventId = event[0].parentEventId ?? event[0].id;
  const rows = await db
    .select({ email: eventAttendees.email })
    .from(eventAttendees)
    .where(
      event[0].parentEventId
        ? and(
            eq(eventAttendees.eventId, storageEventId),
            eq(eventAttendees.originalEventId, event[0].id),
          )
        : eq(eventAttendees.eventId, storageEventId),
    )
    .orderBy(asc(eventAttendees.attendeeNr), asc(eventAttendees.createdAt));

  const hasReserveSplit = !event[0].parentEventId && event[0].signUpMaxParticipants > 0;
  const maxParticipants = event[0].signUpMaxParticipants;

  const confirmedSet = new Set<string>();
  const reserveSet = new Set<string>();
  let skippedConfirmedPlaceholderCount = 0;
  let skippedReservePlaceholderCount = 0;

  rows.forEach((row, index) => {
    const isReserve = hasReserveSplit && index >= maxParticipants;
    const normalized = row.email.trim().toLowerCase();
    if (!normalized || isPlaceholderEmail(normalized)) {
      if (isReserve) {
        skippedReservePlaceholderCount += 1;
      } else {
        skippedConfirmedPlaceholderCount += 1;
      }
      return;
    }
    if (isReserve) {
      if (!confirmedSet.has(normalized)) {
        reserveSet.add(normalized);
      }
    } else {
      confirmedSet.add(normalized);
    }
  });

  const confirmedEmails = Array.from(confirmedSet);
  const reserveEmails = Array.from(reserveSet);
  const allEmails = [...confirmedEmails, ...reserveEmails];

  return {
    confirmedEmails,
    reserveEmails,
    allEmails,
    totalAttendeeCount: rows.length,
    skippedPlaceholderCount: skippedConfirmedPlaceholderCount + skippedReservePlaceholderCount,
    skippedConfirmedPlaceholderCount,
    skippedReservePlaceholderCount,
  };
}
