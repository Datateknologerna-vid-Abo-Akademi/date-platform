import { isPlaceholderEmail } from "@/platform/email";
import { buildBookingConfirmationEmail } from "@/platform/email/templates";
import { getAssociationConfig } from "@/platform/env";
import {
  derivedOutboxId,
  type QueueJobContext,
  type QueueJobOutcome,
  runIdempotentQueueJob,
} from "@/platform/jobs/handler-utils";
import { enqueueJob } from "@/platform/jobs/producer";
import type { BookingConfirmationJob } from "@/platform/jobs/types";

export async function handleBookingConfirmationJob(
  job: BookingConfirmationJob,
  context: QueueJobContext,
): Promise<QueueJobOutcome> {
  const { env, messageKey } = context;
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
    await enqueueJob(env, {
      type: "email.send",
      to: job.bookerEmail,
      calendar: { bookingId: job.bookingId, content: job.icsContent },
      subject: confirmationEmail.subject,
      textBody: confirmationEmail.textBody,
      htmlBody: confirmationEmail.htmlBody,
      locale: confirmationEmail.locale,
      outboxId: derivedOutboxId(job.type, messageKey),
    });
    return "complete";
  });
}
