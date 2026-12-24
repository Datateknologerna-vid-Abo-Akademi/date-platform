import { and, eq, isNull, or } from "drizzle-orm";
import { createDb } from "@/platform/database";
import { isPlaceholderEmail } from "@/platform/email";
import { buildEventSignupManagementEmail } from "@/platform/email/templates";
import { getAssociationConfig, resolveTrustedSiteOrigin } from "@/platform/env";
import { pickLocalizedText } from "@/platform/i18n";
import {
  derivedOutboxId,
  type QueueJobContext,
  type QueueJobOutcome,
  runIdempotentQueueJob,
} from "@/platform/jobs/handler-utils";
import { enqueueJob } from "@/platform/jobs/producer";
import type { EventManagementLinkJob, EventReconcileRoomJob } from "@/platform/jobs/types";
import { eventAttendees, events } from "./schema";
import { buildManagementExpiry, signSignupManagementToken } from "./service";
import { isEventPublished } from "./validation";

export async function handleEventSendManagementLinkJob(
  job: EventManagementLinkJob,
  context: QueueJobContext,
): Promise<QueueJobOutcome> {
  const { env, messageKey } = context;
  if (!getAssociationConfig(env).features.events) {
    return "ack";
  }

  return runIdempotentQueueJob(context, job.type, async () => {
    // Parity invariant (`docs/dev/events.md`):
    // Lookup happens in the background consumer rather than the public HTTP
    // view so registered vs unregistered emails have identical response timing.
    const db = createDb(env.DB);
    const association = getAssociationConfig(env);
    const event = await db.query.events.findFirst({
      where: eq(events.slug, job.eventSlug),
    });
    const now = new Date();
    if (
      event &&
      isEventPublished(event, now) &&
      event.signUpEnabled &&
      !event.redirectLink &&
      now.getTime() <= buildManagementExpiry(event) &&
      env.SIGNING_SECRET
    ) {
      const storageEventId = event.parentEventId ?? event.id;
      const normalizedEmail = job.email.trim().toLowerCase();
      const matchingAttendees = await db
        .select({
          id: eventAttendees.id,
          email: eventAttendees.email,
          firstName: eventAttendees.firstName,
          lastName: eventAttendees.lastName,
        })
        .from(eventAttendees)
        .where(
          event.parentEventId
            ? and(
                eq(eventAttendees.eventId, storageEventId),
                eq(eventAttendees.originalEventId, event.id),
                eq(eventAttendees.email, normalizedEmail),
              )
            : and(
                eq(eventAttendees.eventId, storageEventId),
                or(
                  isNull(eventAttendees.originalEventId),
                  eq(eventAttendees.originalEventId, event.id),
                ),
                eq(eventAttendees.email, normalizedEmail),
              ),
        )
        .limit(20);

      const validAttendees = matchingAttendees.filter((row) => !isPlaceholderEmail(row.email));
      if (validAttendees.length > 0 && validAttendees[0]) {
        const expiresAtMs = buildManagementExpiry(event);
        const manageLinks: Array<{ attendeeName?: string; url: string }> = [];
        for (const row of validAttendees) {
          const token = await signSignupManagementToken(
            {
              eventId: event.id,
              attendeeId: row.id,
              email: row.email,
              expiresAtMs,
            },
            env.SIGNING_SECRET,
          );
          const trustedOrigin = resolveTrustedSiteOrigin(env, association.siteUrl, job.originUrl);
          manageLinks.push({
            attendeeName: `${row.firstName} ${row.lastName}`.trim() || undefined,
            url: `${trustedOrigin}/events/${encodeURIComponent(event.slug)}/change/${encodeURIComponent(token)}`,
          });
        }
        const eventTitle = pickLocalizedText(
          { sv: event.titleSv, en: event.titleEn, fi: event.titleFi },
          job.locale,
        );
        const managementEmail = buildEventSignupManagementEmail({
          association,
          locale: job.locale,
          eventTitle,
          eventDate: event.eventDateStart,
          deadline: new Date(expiresAtMs),
          manageLinks,
        });

        await enqueueJob(env, {
          type: "email.send",
          to: validAttendees[0].email,
          subject: managementEmail.subject,
          textBody: managementEmail.textBody,
          htmlBody: managementEmail.htmlBody,
          locale: managementEmail.locale,
          outboxId: derivedOutboxId(job.type, messageKey),
        });
      }
    }
    return "complete";
  });
}

/**
 * Legacy no-op handler retained so any in-flight `event.reconcile_room` queue
 * messages during a rolling deploy from DO+D1 to pure-D1 are cleanly acked
 * rather than retried into the DLQ.
 */
export async function handleEventReconcileRoomJob(
  _job: EventReconcileRoomJob,
  _context: QueueJobContext,
): Promise<QueueJobOutcome> {
  return "ack";
}
