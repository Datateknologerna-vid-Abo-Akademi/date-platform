import { handleAlumniSendUpdateTokenJob, handleAlumniSyncSheetJob } from "@/features/alumni/jobs";
import { handleBillingCreateEventInvoiceJob } from "@/features/billing/jobs";
import { handleBookingConfirmationJob } from "@/features/booking/jobs";
import {
  handleEventReconcileRoomJob,
  handleEventSendManagementLinkJob,
} from "@/features/events/jobs";
import { handleExpenseNotifyBoardJob } from "@/features/expenses/jobs";
import type { PlatformEnv } from "@/platform/env";
import { notifyOperationalAlert, scrubPiiFromAlertText } from "@/platform/observability/alerts";
import { handleEmailSendJob } from "./email-handler";
import type { QueueJobContext, QueueJobOutcome } from "./handler-utils";
import { type PlatformJob, PlatformJobSchema } from "./types";

export { handleScheduledEvent } from "./scheduled";

async function dispatchQueueJob(
  job: PlatformJob,
  context: QueueJobContext,
): Promise<QueueJobOutcome> {
  switch (job.type) {
    case "email.send":
      return handleEmailSendJob(job, context);
    case "event.send_management_link":
      return handleEventSendManagementLinkJob(job, context);
    case "billing.create_event_invoice":
      return handleBillingCreateEventInvoiceJob(job, context);
    case "event.reconcile_room":
      return handleEventReconcileRoomJob(job, context);
    case "alumni.sync_sheet":
      return handleAlumniSyncSheetJob(job, context);
    case "alumni.send_update_token":
      return handleAlumniSendUpdateTokenJob(job, context);
    case "booking.confirmation":
      return handleBookingConfirmationJob(job, context);
    case "expense.notify_board":
      return handleExpenseNotifyBoardJob(job, context);
  }
}

function applyQueueJobOutcome(message: Message<unknown>, outcome: QueueJobOutcome): void {
  if (outcome === "ack") {
    message.ack();
    return;
  }
  if (outcome === "retry") {
    message.retry();
    return;
  }
  if (outcome.delaySeconds !== undefined) {
    message.retry({ delaySeconds: outcome.delaySeconds });
    return;
  }
  message.retry();
}

/**
 * Processes Cloudflare Queue batches for async side effects (email delivery,
 * event management link lookups, invoice generation, alumni sync).
 */
export async function handleQueueBatch(
  batch: MessageBatch<unknown>,
  env: PlatformEnv,
  ctx: ExecutionContext,
): Promise<void> {
  for (const message of batch.messages) {
    const parsed = PlatformJobSchema.safeParse(message.body);
    if (!parsed.success) {
      console.error(
        JSON.stringify({
          level: "error",
          event: "queue.invalid_payload",
          queue: batch.queue,
          messageId: message.id,
          issues: parsed.error.issues,
        }),
      );
      message.ack();
      continue;
    }

    const job = parsed.data;
    const messageKey = job.outboxId ? `outbox:${job.outboxId}` : message.id;
    try {
      const outcome = await dispatchQueueJob(job, {
        env,
        messageId: message.id,
        messageKey,
      });
      applyQueueJobOutcome(message, outcome);
    } catch (error) {
      const messageText = scrubPiiFromAlertText(
        error instanceof Error ? error.message : String(error),
      );
      const attempts = typeof message.attempts === "number" ? message.attempts : 1;
      console.error(
        JSON.stringify({
          level: "error",
          event: "queue.job_failed",
          jobType: job.type,
          messageId: message.id,
          attempts,
          error: messageText,
        }),
      );
      if (attempts >= 3) {
        notifyOperationalAlert(
          env,
          {
            event: "queue.job_failed_final",
            summary: messageText,
            fingerprint: `queue:${job.type}`,
            details: { jobType: job.type, attempts },
          },
          ctx,
        );
      }
      message.retry();
    }
  }
}
