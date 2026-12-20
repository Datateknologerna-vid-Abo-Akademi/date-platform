import { eq } from "drizzle-orm";
import { user as authUsers } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { sendEmail } from "@/platform/email";
import { getAssociationConfig, resolveTrustedSiteOrigin } from "@/platform/env";
import {
  type QueueJobContext,
  type QueueJobOutcome,
  runIdempotentQueueJob,
} from "@/platform/jobs/handler-utils";
import type { ExpenseBoardNotificationJob } from "@/platform/jobs/types";
import { scrubPiiFromAlertText } from "@/platform/observability/alerts";
import { buildExpenseBoardNotificationEmail } from "./emails";
import { expenseClaims, expenseReceipts } from "./schema";
import { renderExpenseClaimPdfForClaim } from "./service";
import { MAX_BOARD_EMAIL_PDF_BYTES } from "./validation";

export async function handleExpenseNotifyBoardJob(
  job: ExpenseBoardNotificationJob,
  context: QueueJobContext,
): Promise<QueueJobOutcome> {
  const { env } = context;
  const association = getAssociationConfig(env);
  if (!association.features.expenses || !association.email) {
    return "ack";
  }

  return runIdempotentQueueJob(context, job.type, async () => {
    const db = createDb(env.DB);
    const [claimRows, receipts] = await db.batch([
      db.select().from(expenseClaims).where(eq(expenseClaims.id, job.claimId)).limit(1),
      db.select().from(expenseReceipts).where(eq(expenseReceipts.claimId, job.claimId)),
    ]);
    const claim = claimRows[0];
    if (!claim) {
      return "complete";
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
      return "retry";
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
        return "retry";
      }
    }

    return "complete";
  });
}
