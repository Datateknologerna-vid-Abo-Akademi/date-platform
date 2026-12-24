import { and, eq, isNotNull, lt, lte, or } from "drizzle-orm";
import {
  agentAccessTokens,
  agentAuditLogs,
  agentHandleMappings,
} from "@/features/agentaccess/schema";
import { alumniUpdateTokens } from "@/features/alumni/schema";
import { recoverPendingAlumniSubmissions } from "@/features/alumni/sync";
import { authRateLimit, session, verification } from "@/platform/auth/schema";
import { appCache } from "@/platform/cache/schema";
import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { notifyOperationalAlert, scrubPiiFromAlertText } from "@/platform/observability/alerts";
import {
  deleteMediaObjectsBestEffort,
  hasB2Credentials,
  type StorageVisibility,
} from "@/platform/storage";
import { buildOutboxRetentionCleanupStmt, drainJobOutbox } from "./outbox-drainer";
import { jobIdempotency } from "./schema";

const JOB_IDEMPOTENCY_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const OUTBOX_DRAIN_CRON = "*/5 * * * *";

/**
 * Handles Cloudflare Cron Triggers: drains `job_outbox` every 5 minutes and
 * performs daily housekeeping (auth/cache/idempotency/outbox retention cleanup,
 * orphan presigned/signed upload cleanup, and alumni sync recovery).
 */
export async function handleScheduledEvent(
  controller: ScheduledController,
  env: PlatformEnv,
  ctx: ExecutionContext,
): Promise<void> {
  console.info(
    JSON.stringify({
      level: "info",
      event: "cron.triggered",
      association: env.ASSOCIATION_ID,
      cron: controller.cron,
      scheduledTime: new Date(controller.scheduledTime).toISOString(),
    }),
  );

  try {
    const outboxSummary = await drainJobOutbox(env, ctx);
    if (outboxSummary.scanned > 0) {
      console.info(
        JSON.stringify({
          level: "info",
          event: "cron.outbox_drained",
          association: env.ASSOCIATION_ID,
          cron: controller.cron,
          ...outboxSummary,
        }),
      );
    }
  } catch (error) {
    const messageText = scrubPiiFromAlertText(
      error instanceof Error ? error.message : String(error),
    );
    console.error(
      JSON.stringify({
        level: "error",
        event: "cron.outbox_drain_failed",
        association: env.ASSOCIATION_ID,
        error: messageText,
      }),
    );
    notifyOperationalAlert(
      env,
      {
        event: "cron.outbox_drain_failed",
        summary: messageText,
        fingerprint: "cron:outbox_drain",
      },
      ctx,
    );
  }

  if (controller.cron === OUTBOX_DRAIN_CRON) {
    return;
  }

  try {
    const db = createDb(env.DB);
    const now = new Date();
    const markerCutoff = new Date(now.getTime() - JOB_IDEMPOTENCY_RETENTION_MS);
    const agentTokenRetentionCutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const agentAuditRetentionCutoff = new Date(now.getTime() - 180 * 24 * 60 * 60 * 1000);

    // Best-effort cleanup of abandoned presigned/signed uploads that expired without finalizing.
    if (hasB2Credentials(env)) {
      const expiredPendingUploads = await db
        .select({ value: verification.value })
        .from(verification)
        .where(
          and(eq(verification.identifier, "upload_pending_key"), lt(verification.expiresAt, now)),
        )
        .limit(100);
      const orphanObjects: Array<{ visibility: StorageVisibility; key: string }> = [];
      for (const row of expiredPendingUploads) {
        try {
          const parsed = JSON.parse(row.value) as { visibility?: string; key?: string };
          if (
            (parsed.visibility === "public" || parsed.visibility === "private") &&
            typeof parsed.key === "string"
          ) {
            orphanObjects.push({ visibility: parsed.visibility, key: parsed.key });
          }
        } catch {
          // Ignore malformed rows.
        }
      }
      if (orphanObjects.length > 0) {
        await deleteMediaObjectsBestEffort(env, orphanObjects);
      }
    }

    await db.batch([
      db.delete(authRateLimit).where(lt(authRateLimit.resetAt, now.getTime())),
      db.delete(session).where(lt(session.expiresAt, now)),
      db.delete(verification).where(lt(verification.expiresAt, now)),
      db.delete(appCache).where(lte(appCache.expiresAt, now.getTime())),
      db
        .delete(alumniUpdateTokens)
        .where(or(lt(alumniUpdateTokens.expiresAt, now), isNotNull(alumniUpdateTokens.usedAt))),
      db.delete(jobIdempotency).where(lt(jobIdempotency.updatedAt, markerCutoff)),
      buildOutboxRetentionCleanupStmt(db, now),
      // Purge expired/revoked agent tokens older than 30 days (cascades handles), stale handle mappings, and old audit logs (>180 days).
      db
        .delete(agentAccessTokens)
        .where(
          or(
            lt(agentAccessTokens.expiresAt, agentTokenRetentionCutoff),
            lt(agentAccessTokens.revokedAt, agentTokenRetentionCutoff),
          ),
        ),
      db
        .delete(agentHandleMappings)
        .where(lt(agentHandleMappings.lastSeenAt, agentTokenRetentionCutoff)),
      db.delete(agentAuditLogs).where(lt(agentAuditLogs.createdAt, agentAuditRetentionCutoff)),
    ]);
  } catch (error) {
    const messageText = scrubPiiFromAlertText(
      error instanceof Error ? error.message : String(error),
    );
    console.error(
      JSON.stringify({
        level: "error",
        event: "cron.auth_cleanup_failed",
        association: env.ASSOCIATION_ID,
        error: messageText,
      }),
    );
    notifyOperationalAlert(
      env,
      {
        event: "cron.auth_cleanup_failed",
        summary: messageText,
        fingerprint: "cron:auth_cleanup",
      },
      ctx,
    );
  }

  if (getAssociationConfig(env).features.alumni) {
    try {
      const recovery = await recoverPendingAlumniSubmissions(env);
      console.info(
        JSON.stringify({
          level: "info",
          event: "cron.alumni_recovery",
          association: env.ASSOCIATION_ID,
          pending: recovery.pending,
          enqueued: recovery.enqueued,
        }),
      );
    } catch (error) {
      const messageText = scrubPiiFromAlertText(
        error instanceof Error ? error.message : String(error),
      );
      console.error(
        JSON.stringify({
          level: "error",
          event: "cron.alumni_recovery_failed",
          association: env.ASSOCIATION_ID,
          error: messageText,
        }),
      );
      notifyOperationalAlert(
        env,
        {
          event: "cron.alumni_recovery_failed",
          summary: messageText,
          fingerprint: "cron:alumni_recovery",
        },
        ctx,
      );
    }
  }
}
