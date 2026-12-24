import { and, eq, isNull } from "drizzle-orm";
import { createDb } from "@/platform/database";
import { sendEmail } from "@/platform/email";
import { getAssociationConfig } from "@/platform/env";
import {
  type QueueJobContext,
  type QueueJobOutcome,
  runIdempotentQueueJob,
} from "@/platform/jobs/handler-utils";
import type { AlumniSyncJob, AlumniUpdateTokenJob } from "@/platform/jobs/types";
import { buildAlumniUpdateTokenEmail } from "./emails";
import { alumniSubmissions } from "./schema";
import { lookupAlumniEmailInDirectory, syncAlumniSubmission } from "./sync";

export async function handleAlumniSyncSheetJob(
  job: AlumniSyncJob,
  context: QueueJobContext,
): Promise<QueueJobOutcome> {
  const { env } = context;
  if (!getAssociationConfig(env).features.alumni) {
    return "ack";
  }

  const result = await syncAlumniSubmission(env, job.alumniRecordId);
  if (result.status === "synced") {
    console.info(
      JSON.stringify({
        level: "info",
        event: "job.alumni.synced",
        association: env.ASSOCIATION_ID,
        alumniRecordId: job.alumniRecordId,
        operation: result.operation,
        outcome: result.outcome,
      }),
    );
    return "ack";
  }
  if (result.status === "missing_record") {
    console.error(
      JSON.stringify({
        level: "error",
        event: "job.alumni.missing_record",
        association: env.ASSOCIATION_ID,
        alumniRecordId: job.alumniRecordId,
      }),
    );
    return "ack";
  }
  if (
    result.status === "permanent_error" ||
    result.status === "not_configured" ||
    result.status === "invalid_config"
  ) {
    if (result.status === "permanent_error") {
      const db = createDb(env.DB);
      await db
        .update(alumniSubmissions)
        .set({ syncFailedAt: new Date() })
        .where(
          and(eq(alumniSubmissions.id, job.alumniRecordId), isNull(alumniSubmissions.syncedAt)),
        );
    }
    console.error(
      JSON.stringify({
        level: "error",
        event: "job.alumni.sync_permanent_failure",
        association: env.ASSOCIATION_ID,
        alumniRecordId: job.alumniRecordId,
        status: result.status,
        reason: "reason" in result ? result.reason : undefined,
        httpStatus: "httpStatus" in result ? result.httpStatus : undefined,
      }),
    );
    return "ack";
  }
  console.error(
    JSON.stringify({
      level: "error",
      event: "job.alumni.sync_failed",
      association: env.ASSOCIATION_ID,
      alumniRecordId: job.alumniRecordId,
      status: result.status,
      reason: "reason" in result ? result.reason : undefined,
      httpStatus: "httpStatus" in result ? result.httpStatus : undefined,
    }),
  );
  return "retry";
}

export async function handleAlumniSendUpdateTokenJob(
  job: AlumniUpdateTokenJob,
  context: QueueJobContext,
): Promise<QueueJobOutcome> {
  const { env } = context;
  if (!getAssociationConfig(env).features.alumni) {
    return "ack";
  }

  return runIdempotentQueueJob(context, job.type, async () => {
    const lookup = await lookupAlumniEmailInDirectory(env, job.email);
    if (!lookup.ok) {
      console.error(
        JSON.stringify({
          level: "error",
          event: "job.alumni.token_email_lookup_failed",
          association: env.ASSOCIATION_ID,
          reason: lookup.reason,
          status: lookup.status,
        }),
      );
      if (lookup.reason === "retryable") {
        return "retry";
      }
      return "complete";
    }
    if (!lookup.found) {
      console.info(
        JSON.stringify({
          level: "info",
          event: "job.alumni.token_email_skipped_unknown_email",
          association: env.ASSOCIATION_ID,
        }),
      );
      return "complete";
    }
    const association = getAssociationConfig(env);
    const updateEmail = buildAlumniUpdateTokenEmail({
      association,
      to: job.email,
      token: job.token,
    });
    const delivery = await sendEmail(env, {
      to: updateEmail.to,
      subject: updateEmail.subject,
      textBody: updateEmail.textBody,
      htmlBody: updateEmail.htmlBody,
    });
    if (!delivery.ok) {
      console.error(
        JSON.stringify({
          level: "error",
          event: "job.alumni.token_email_send_failed",
          association: env.ASSOCIATION_ID,
          locale: updateEmail.locale,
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
