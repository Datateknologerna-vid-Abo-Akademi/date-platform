import { sendEmail } from "@/platform/email";
import { type QueueJobContext, type QueueJobOutcome, runIdempotentQueueJob } from "./handler-utils";
import type { SendEmailJob } from "./types";

export async function handleEmailSendJob(
  job: SendEmailJob,
  context: QueueJobContext,
): Promise<QueueJobOutcome> {
  const { env, messageId } = context;

  return runIdempotentQueueJob(
    context,
    job.type,
    async () => {
      const delivery = await sendEmail(env, {
        to: job.to,
        subject: job.subject,
        textBody: job.textBody,
        htmlBody: job.htmlBody,
        calendar: job.calendar,
      });

      if (!delivery.ok) {
        if (delivery.reason === "placeholder_email") {
          console.info(
            JSON.stringify({
              level: "info",
              event: "job.email.skipped_placeholder",
              association: env.ASSOCIATION_ID,
              toDomain: job.to.split("@")[1] ?? "unknown",
              locale: job.locale,
            }),
          );
          return "complete";
        }
        console.error(
          JSON.stringify({
            level: "error",
            event: "job.email.failed",
            association: env.ASSOCIATION_ID,
            toDomain: job.to.split("@")[1] ?? "unknown",
            locale: job.locale,
            reason: delivery.reason,
            provider: delivery.provider,
            status: delivery.status,
          }),
        );
        if (delivery.reason === "retryable") {
          return { action: "retry", strictRelease: true };
        }
        return "complete";
      }

      return {
        action: "complete",
        onCompleted: () => {
          console.info(
            JSON.stringify({
              level: "info",
              event: "job.email.sent",
              association: env.ASSOCIATION_ID,
              toDomain: job.to.split("@")[1] ?? "unknown",
              locale: job.locale,
              provider: delivery.provider,
              providerMessageId: delivery.providerMessageId,
            }),
          );
        },
      };
    },
    {
      onDuplicate: () => {
        console.info(
          JSON.stringify({
            level: "info",
            event: "job.email.skipped_duplicate",
            association: env.ASSOCIATION_ID,
            messageId,
            locale: job.locale,
          }),
        );
      },
      claimReleaseLogEvent: "job.email.claim_release_failed",
      claimReleaseLogMessageId: messageId,
    },
  );
}
