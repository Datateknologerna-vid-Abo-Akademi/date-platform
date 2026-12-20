import { getAssociationConfig } from "@/platform/env";
import type { QueueJobContext, QueueJobOutcome } from "@/platform/jobs/handler-utils";
import type { EventBillingJob } from "@/platform/jobs/types";
import { createInvoiceForAttendee } from "./service";

export async function handleBillingCreateEventInvoiceJob(
  job: EventBillingJob,
  context: QueueJobContext,
): Promise<QueueJobOutcome> {
  const { env } = context;
  const association = getAssociationConfig(env);
  if (!association.features.billing || !association.features.events) {
    return "ack";
  }

  const outcome = await createInvoiceForAttendee(env, job.eventId, job.attendeeId, job.locale);
  console.info(
    JSON.stringify({
      level: "info",
      event: "job.billing.create_event_invoice",
      association: env.ASSOCIATION_ID,
      eventId: job.eventId,
      attendeeId: job.attendeeId,
      outcome: outcome.status,
    }),
  );
  return "ack";
}
