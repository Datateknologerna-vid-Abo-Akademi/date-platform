import { and, eq, isNotNull, isNull, lt, or } from "drizzle-orm";
import {
  agentAccessTokens,
  agentAuditLogs,
  agentHandleMappings,
} from "@/features/agentaccess/schema";
import { buildAlumniUpdateTokenEmail } from "@/features/alumni/emails";
import { alumniSubmissions, alumniUpdateTokens } from "@/features/alumni/schema";
import {
  lookupAlumniEmailInDirectory,
  recoverPendingAlumniSubmissions,
  syncAlumniSubmission,
} from "@/features/alumni/sync";
import { createInvoiceForAttendee } from "@/features/billing/service";
import { eventAttendees, events } from "@/features/events/schema";
import {
  buildManagementExpiry,
  signSignupManagementToken,
  syncEventRoomWithD1,
} from "@/features/events/service";
import { isEventPublished } from "@/features/events/validation";
import { buildExpenseBoardNotificationEmail } from "@/features/expenses/emails";
import { expenseClaims, expenseReceipts } from "@/features/expenses/schema";
import { renderExpenseClaimPdfForClaim } from "@/features/expenses/service";
import { MAX_BOARD_EMAIL_PDF_BYTES } from "@/features/expenses/validation";
import {
  authRateLimit,
  user as authUsers,
  session,
  verification,
  webauthnChallenges,
} from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { isPlaceholderEmail, sendEmail } from "@/platform/email";
import {
  buildBookingConfirmationEmail,
  buildEventSignupManagementEmail,
} from "@/platform/email/templates";
import { getAssociationConfig, type PlatformEnv, resolveTrustedSiteOrigin } from "@/platform/env";
import { pickLocalizedText } from "@/platform/i18n";
import { notifyOperationalAlert, scrubPiiFromAlertText } from "@/platform/observability/alerts";
import {
  deleteMediaObjectsBestEffort,
  hasB2Credentials,
  type StorageVisibility,
} from "@/platform/storage";
import {
  claimQueueJob,
  completeQueueJob,
  QUEUE_JOB_RETRY_DELAY_SECONDS,
  releaseQueueJobClaim,
} from "./idempotency";
import { buildOutboxRetentionCleanupStmt, drainJobOutbox } from "./outbox";
import { enqueueJob } from "./producer";
import { jobIdempotency } from "./schema";
import { PlatformJobSchema } from "./types";

const JOB_IDEMPOTENCY_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const OUTBOX_DRAIN_CRON = "*/5 * * * *";

async function releaseQueueJobClaimSafely(
  env: PlatformEnv,
  jobIdentity: { jobType: string; messageId: string },
): Promise<void> {
  try {
    await releaseQueueJobClaim(env, jobIdentity);
  } catch (releaseError) {
    console.error(
      JSON.stringify({
        level: "error",
        event: "queue.claim_release_failed",
        association: env.ASSOCIATION_ID,
        jobType: jobIdentity.jobType,
        messageId: jobIdentity.messageId,
        error: scrubPiiFromAlertText(
          releaseError instanceof Error ? releaseError.message : String(releaseError),
        ),
      }),
    );
  }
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
      switch (job.type) {
        case "email.send": {
          const jobIdentity = { jobType: job.type, messageId: messageKey };
          const claim = await claimQueueJob(env, jobIdentity);
          if (claim === "completed") {
            console.info(
              JSON.stringify({
                level: "info",
                event: "job.email.skipped_duplicate",
                association: env.ASSOCIATION_ID,
                messageId: message.id,
                locale: job.locale,
              }),
            );
            break;
          }
          if (claim === "in_progress") {
            message.retry({ delaySeconds: QUEUE_JOB_RETRY_DELAY_SECONDS });
            continue;
          }

          let delivery: Awaited<ReturnType<typeof sendEmail>>;
          try {
            delivery = await sendEmail(env, {
              to: job.to,
              subject: job.subject,
              textBody: job.textBody,
              htmlBody: job.htmlBody,
              calendar: job.calendar,
            });
          } catch (error) {
            try {
              await releaseQueueJobClaim(env, jobIdentity);
            } catch (releaseError) {
              console.error(
                JSON.stringify({
                  level: "error",
                  event: "job.email.claim_release_failed",
                  association: env.ASSOCIATION_ID,
                  messageId: message.id,
                  error: scrubPiiFromAlertText(
                    releaseError instanceof Error ? releaseError.message : String(releaseError),
                  ),
                }),
              );
            }
            throw error;
          }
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
              await completeQueueJob(env, jobIdentity);
              break;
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
              await releaseQueueJobClaim(env, jobIdentity);
              message.retry();
              continue;
            }
            await completeQueueJob(env, jobIdentity);
            break;
          }
          await completeQueueJob(env, jobIdentity);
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
          break;
        }
        case "event.send_management_link": {
          if (!getAssociationConfig(env).features.events) {
            break;
          }
          const jobIdentity = { jobType: job.type, messageId: messageKey };
          const claim = await claimQueueJob(env, jobIdentity);
          if (claim === "completed") {
            break;
          }
          if (claim === "in_progress") {
            message.retry({ delaySeconds: QUEUE_JOB_RETRY_DELAY_SECONDS });
            continue;
          }
          try {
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

              const validAttendees = matchingAttendees.filter(
                (row) => !isPlaceholderEmail(row.email),
              );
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
                  const trustedOrigin = resolveTrustedSiteOrigin(
                    env,
                    association.siteUrl,
                    job.originUrl,
                  );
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
                  outboxId: `derived:${job.type}:${messageKey}`,
                });
              }
            }
          } catch (error) {
            await releaseQueueJobClaimSafely(env, jobIdentity);
            throw error;
          }
          await completeQueueJob(env, jobIdentity);
          break;
        }
        case "billing.create_event_invoice": {
          if (
            !getAssociationConfig(env).features.billing ||
            !getAssociationConfig(env).features.events
          ) {
            break;
          }
          const outcome = await createInvoiceForAttendee(
            env,
            job.eventId,
            job.attendeeId,
            job.locale,
          );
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
          break;
        }
        case "event.reconcile_room": {
          await syncEventRoomWithD1(env, job.storageEventId, {
            throwOnError: true,
            dropAttendeeNrs: job.dropAttendeeNrs,
          });
          break;
        }
        case "alumni.sync_sheet": {
          if (!getAssociationConfig(env).features.alumni) {
            break;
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
            break;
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
            break;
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
                  and(
                    eq(alumniSubmissions.id, job.alumniRecordId),
                    isNull(alumniSubmissions.syncedAt),
                  ),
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
            break;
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
          message.retry();
          continue;
        }
        case "alumni.send_update_token": {
          if (!getAssociationConfig(env).features.alumni) {
            break;
          }
          const jobIdentity = { jobType: job.type, messageId: messageKey };
          const claim = await claimQueueJob(env, jobIdentity);
          if (claim === "completed") {
            break;
          }
          if (claim === "in_progress") {
            message.retry({ delaySeconds: QUEUE_JOB_RETRY_DELAY_SECONDS });
            continue;
          }
          let lookup: Awaited<ReturnType<typeof lookupAlumniEmailInDirectory>>;
          try {
            lookup = await lookupAlumniEmailInDirectory(env, job.email);
          } catch (error) {
            await releaseQueueJobClaimSafely(env, jobIdentity);
            throw error;
          }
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
              await releaseQueueJobClaimSafely(env, jobIdentity);
              message.retry();
              continue;
            }
            await completeQueueJob(env, jobIdentity);
            break;
          }
          if (!lookup.found) {
            console.info(
              JSON.stringify({
                level: "info",
                event: "job.alumni.token_email_skipped_unknown_email",
                association: env.ASSOCIATION_ID,
              }),
            );
            await completeQueueJob(env, jobIdentity);
            break;
          }
          const association = getAssociationConfig(env);
          const updateEmail = buildAlumniUpdateTokenEmail({
            association,
            to: job.email,
            token: job.token,
          });
          try {
            await enqueueJob(env, {
              type: "email.send",
              to: updateEmail.to,
              subject: updateEmail.subject,
              textBody: updateEmail.textBody,
              htmlBody: updateEmail.htmlBody,
              locale: updateEmail.locale,
              outboxId: `derived:${job.type}:${messageKey}`,
            });
          } catch (error) {
            await releaseQueueJobClaimSafely(env, jobIdentity);
            throw error;
          }
          await completeQueueJob(env, jobIdentity);
          break;
        }
        case "booking.confirmation": {
          if (!getAssociationConfig(env).features.booking) {
            break;
          }
          if (isPlaceholderEmail(job.bookerEmail)) {
            break;
          }
          const jobIdentity = { jobType: job.type, messageId: messageKey };
          const claim = await claimQueueJob(env, jobIdentity);
          if (claim === "completed") {
            break;
          }
          if (claim === "in_progress") {
            message.retry({ delaySeconds: QUEUE_JOB_RETRY_DELAY_SECONDS });
            continue;
          }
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
          try {
            await enqueueJob(env, {
              type: "email.send",
              to: job.bookerEmail,
              calendar: { bookingId: job.bookingId, content: job.icsContent },
              subject: confirmationEmail.subject,
              textBody: confirmationEmail.textBody,
              htmlBody: confirmationEmail.htmlBody,
              locale: confirmationEmail.locale,
              outboxId: `derived:${job.type}:${messageKey}`,
            });
          } catch (error) {
            await releaseQueueJobClaimSafely(env, jobIdentity);
            throw error;
          }
          await completeQueueJob(env, jobIdentity);
          break;
        }
        case "expense.notify_board": {
          const association = getAssociationConfig(env);
          if (!association.features.expenses || !association.email) {
            break;
          }
          const jobIdentity = { jobType: job.type, messageId: messageKey };
          const claimState = await claimQueueJob(env, jobIdentity);
          if (claimState === "completed") {
            break;
          }
          if (claimState === "in_progress") {
            message.retry({ delaySeconds: QUEUE_JOB_RETRY_DELAY_SECONDS });
            continue;
          }

          try {
            const db = createDb(env.DB);
            const [claimRows, receipts] = await db.batch([
              db.select().from(expenseClaims).where(eq(expenseClaims.id, job.claimId)).limit(1),
              db.select().from(expenseReceipts).where(eq(expenseReceipts.claimId, job.claimId)),
            ]);
            const claim = claimRows[0];
            if (!claim) {
              await completeQueueJob(env, jobIdentity);
              break;
            }

            let submitterName = "";
            if (claim.submittedById) {
              const userRows = await db
                .select({ name: authUsers.name, username: authUsers.username })
                .from(authUsers)
                .where(eq(authUsers.id, claim.submittedById))
                .limit(1);
              submitterName = userRows[0]?.name?.trim() || userRows[0]?.username?.trim() || "";
            }

            const baseUrl = resolveTrustedSiteOrigin(env, association.siteUrl, job.originUrl);
            const adminUrl = `${baseUrl}/admin/expenses/${encodeURIComponent(claim.id)}`;
            const ref = claim.legacyId != null ? String(claim.legacyId) : claim.id.slice(0, 8);

            let pdfBytes: Uint8Array | null = null;
            try {
              const rendered = await renderExpenseClaimPdfForClaim(env, claim, receipts, {
                embedReceiptImages: true,
              });
              if (rendered && rendered.byteLength <= MAX_BOARD_EMAIL_PDF_BYTES) {
                pdfBytes = rendered;
              }
            } catch (renderError) {
              console.error(
                JSON.stringify({
                  level: "error",
                  event: "job.expense.board_pdf_render_failed",
                  association: env.ASSOCIATION_ID,
                  claimId: claim.id,
                  error: scrubPiiFromAlertText(
                    renderError instanceof Error ? renderError.message : String(renderError),
                  ),
                }),
              );
            }

            const emailWithAttachment = buildExpenseBoardNotificationEmail({
              association,
              claim,
              submitterName,
              adminUrl,
              attached: pdfBytes !== null,
            });
            const delivery = await sendEmail(env, {
              to: emailWithAttachment.to,
              subject: emailWithAttachment.subject,
              textBody: emailWithAttachment.textBody,
              ...(pdfBytes
                ? {
                    attachments: [
                      {
                        filename: `kostnadsersattning-${ref}.pdf`,
                        contentType: "application/pdf",
                        content: pdfBytes,
                      },
                    ],
                  }
                : {}),
            });

            if (!delivery.ok && delivery.reason === "retryable") {
              await releaseQueueJobClaimSafely(env, jobIdentity);
              message.retry();
              continue;
            }

            // If sending with attachment was rejected, fall back to a link-only email so the board still learns of the claim.
            if (!delivery.ok && pdfBytes !== null && delivery.reason === "rejected") {
              const fallbackEmail = buildExpenseBoardNotificationEmail({
                association,
                claim,
                submitterName,
                adminUrl,
                attached: false,
              });
              const fallbackDelivery = await sendEmail(env, {
                to: fallbackEmail.to,
                subject: fallbackEmail.subject,
                textBody: fallbackEmail.textBody,
              });
              if (!fallbackDelivery.ok && fallbackDelivery.reason === "retryable") {
                await releaseQueueJobClaimSafely(env, jobIdentity);
                message.retry();
                continue;
              }
            }

            await completeQueueJob(env, jobIdentity);
          } catch (error) {
            await releaseQueueJobClaimSafely(env, jobIdentity);
            throw error;
          }
          break;
        }
      }
      message.ack();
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

/**
 * Handles Cloudflare Cron Triggers (daily membership expiry reminders,
 * stale verification token cleanup, scheduled content checks).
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

    // Best-effort cleanup of abandoned presigned uploads that expired without finalizing.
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
      db.delete(webauthnChallenges).where(lt(webauthnChallenges.expiresAt, now)),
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
