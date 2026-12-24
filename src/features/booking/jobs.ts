import { isPlaceholderEmail, sendEmail } from "@/platform/email";
import { buildBookingConfirmationEmail } from "@/platform/email/templates";
import { getAssociationConfig } from "@/platform/env";
import {
  type QueueJobContext,
  type QueueJobOutcome,
  runIdempotentQueueJob,
} from "@/platform/jobs/handler-utils";
import type { BookingConfirmationJob } from "@/platform/jobs/types";

/**
 * Transitional consumer retained for one release so any in-flight
 * `booking.confirmation` messages in Cloudflare Queues or `job_outbox` from
 * before this deploy still deliver cleanly in a single hop. New bookings emit
 * `email.send` directly.
 */
export async function handleBookingConfirmationJob(
  job: BookingConfirmationJob,
  context: QueueJobContext,
): Promise<QueueJobOutcome> {
  const { env } = context;
  if (!getAssociationConfig(env).features.booking) {
    return "ack";
  }
  if (isPlaceholderEmail(job.bookerEmail)) {
    return "ack";
  }

  return runIdempotentQueueJob(context, job.type, async () => {
    const association = getAssociationConfig(env);
    const confirmationEmail = buildBookingConfirmationEmail({
      association,
      locale: job.locale ?? association.defaultLocale,
      roomName: job.roomName,
      title: job.title,
      purpose: job.purpose,
      startsAt: new Date(job.startsAtIso),
      endsAt: new Date(job.endsAtIso),
      cancelCode: job.cancelCode,
      isMemberBooking: job.isMemberBooking ?? !job.cancelCode,
    });
    const delivery = await sendEmail(env, {
      to: job.bookerEmail,
      calendar: { bookingId: job.bookingId, content: job.icsContent },
      subject: confirmationEmail.subject,
      textBody: confirmationEmail.textBody,
      htmlBody: confirmationEmail.htmlBody,
    });
    if (!delivery.ok) {
      console.error(
        JSON.stringify({
          level: "error",
          event: "job.booking.confirmation_email_failed",
          association: env.ASSOCIATION_ID,
          locale: confirmationEmail.locale,
          reason: delivery.reason,
          provider: delivery.provider,
          status: delivery.status,
        }),
      );
      if (delivery.reason === "retryable") {
        return "retry";
      }
    }
    return "complete";
  });
}
