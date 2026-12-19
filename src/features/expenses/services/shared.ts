import { eq } from "drizzle-orm";
import { user as authUsers } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { isPlaceholderEmail } from "@/platform/email";
import { getAssociationConfig, type PlatformEnv, resolveTrustedSiteOrigin } from "@/platform/env";
import { enqueueJob } from "@/platform/jobs/producer";
import { adminAuditLog } from "@/platform/permissions/schema";
import { deleteMediaObject, getMediaObject, isSafeStorageKey } from "@/platform/storage";
import { buildExpenseDecisionEmail } from "../emails";
import { detectEmbeddableImageMime, type ExpensePdfSignatureImage } from "../pdf";
import type { expenseClaims } from "../schema";

export type ExpenseClaimRecord = typeof expenseClaims.$inferSelect;

const nativeFetchReference = globalThis.fetch;

export function canUsePrivateB2(env: PlatformEnv): boolean {
  const hasB2Credentials = Boolean(env.B2_ACCESS_KEY_ID && env.B2_SECRET_ACCESS_KEY);
  const skipB2InDefaultTest =
    import.meta.env.MODE === "test" && globalThis.fetch === nativeFetchReference;
  return hasB2Credentials && !skipB2InDefaultTest;
}

export async function writeExpenseAuditLog(
  env: PlatformEnv,
  params: {
    actorUserId: string | null;
    action: string;
    targetType: "expense_claim" | "expense_signature";
    targetId: string;
    summary: string;
    details?: Record<string, unknown>;
  },
): Promise<void> {
  try {
    const db = createDb(env.DB);
    await db.insert(adminAuditLog).values({
      id: crypto.randomUUID(),
      actorUserId: params.actorUserId,
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId,
      summary: params.summary,
      detailsJson: params.details ? JSON.stringify(params.details) : null,
      createdAt: new Date(),
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        level: "error",
        event: "expense.audit_log_failed",
        association: env.ASSOCIATION_ID,
        action: params.action,
        targetId: params.targetId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}

export async function enqueueMemberDecisionEmailBestEffort(
  env: PlatformEnv,
  claim: {
    id: string;
    legacyId?: number | null;
    submittedById: string | null;
    recipientName: string;
    amountCents: number;
    status: "approved" | "rejected";
    reviewedAt: Date;
    decisionNote: string;
  },
  originUrl?: string,
): Promise<void> {
  if (!claim.submittedById) return;
  try {
    const db = createDb(env.DB);
    const submitter = await db
      .select({ email: authUsers.email })
      .from(authUsers)
      .where(eq(authUsers.id, claim.submittedById))
      .limit(1);
    const email = submitter[0]?.email?.trim();
    if (!email || isPlaceholderEmail(email)) return;
    const association = getAssociationConfig(env);
    const base = resolveTrustedSiteOrigin(env, association.siteUrl, originUrl);
    const message = buildExpenseDecisionEmail({
      association,
      to: email,
      claim,
      claimUrl: `${base}/expenses/${encodeURIComponent(claim.id)}`,
    });
    await enqueueJob(env, {
      type: "email.send",
      to: message.to,
      subject: message.subject,
      textBody: message.textBody,
      locale: message.locale,
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        level: "error",
        event: "expense.decision_email_enqueue_failed",
        association: env.ASSOCIATION_ID,
        claimId: claim.id,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}

export async function loadSignatureImageFromB2(
  env: PlatformEnv,
  storageKey: string,
  scale: number,
): Promise<ExpensePdfSignatureImage | null> {
  if (!canUsePrivateB2(env)) return null;
  if (!isSafeStorageKey(storageKey, "expenses/signatures/")) return null;
  try {
    const response = await getMediaObject(env, "private", storageKey);
    if (!response) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength === 0) return null;
    const mimeType = detectEmbeddableImageMime(bytes);
    if (!mimeType) return null;
    return { bytes, mimeType, scale };
  } catch {
    return null;
  }
}

export async function deleteStoredPdfBestEffort(env: PlatformEnv, claimId: string, pdfKey: string) {
  if (!env.B2_ACCESS_KEY_ID || !env.B2_SECRET_ACCESS_KEY) return;
  if (!isSafeStorageKey(pdfKey, "expenses/pdfs/")) return;
  try {
    await deleteMediaObject(env, "private", pdfKey);
  } catch (error) {
    console.error(
      JSON.stringify({
        level: "error",
        event: "expense.pdf_delete_failed",
        association: env.ASSOCIATION_ID,
        claimId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}

export async function deletePrivateObjectBestEffort(
  env: PlatformEnv,
  prefix: "expenses/receipts/" | "expenses/signatures/" | "expenses/pdfs/",
  key: string,
  targetId: string,
) {
  if (!env.B2_ACCESS_KEY_ID || !env.B2_SECRET_ACCESS_KEY) return;
  if (!isSafeStorageKey(key, prefix)) return;
  try {
    await deleteMediaObject(env, "private", key);
  } catch (error) {
    console.error(
      JSON.stringify({
        level: "error",
        event: "expense.object_delete_failed",
        association: env.ASSOCIATION_ID,
        targetId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}
