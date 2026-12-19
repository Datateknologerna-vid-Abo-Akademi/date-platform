import { eq } from "drizzle-orm";
import { user as authUsers } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { isPlaceholderEmail } from "@/platform/email";
import { getAssociationConfig, type PlatformEnv, resolveTrustedSiteOrigin } from "@/platform/env";
import { type PreparedOutboxEntry, prepareOutboxEntry } from "@/platform/jobs/outbox";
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

/**
 * Builds an `admin_audit_log` insert statement to run immediately after a
 * conditional UPDATE/DELETE inside the same `env.DB.batch([...])`. Uses SQLite
 * `changes() > 0` so a lost concurrent race never writes a duplicate audit row.
 */
export function buildConditionalExpenseAuditLogStmt(
  env: Pick<PlatformEnv, "DB">,
  params: {
    actorUserId: string | null;
    action: string;
    targetType: "expense_claim" | "expense_signature";
    targetId: string;
    summary: string;
    details?: Record<string, unknown>;
    now?: Date;
  },
): D1PreparedStatement {
  const createdMs = (params.now ?? new Date()).getTime();
  return env.DB.prepare(
    `INSERT INTO admin_audit_log (
       id, actor_user_id, action, target_type, target_id, summary, details_json, created_at
     )
     SELECT ?,
            CASE WHEN ? IS NOT NULL AND EXISTS (SELECT 1 FROM user WHERE id = ?) THEN ? ELSE NULL END,
            ?, ?, ?, ?, ?, ?
     WHERE changes() > 0`,
  ).bind(
    crypto.randomUUID(),
    params.actorUserId,
    params.actorUserId,
    params.actorUserId,
    params.action,
    params.targetType,
    params.targetId,
    params.summary,
    params.details ? JSON.stringify(params.details) : null,
    createdMs,
  );
}

export async function prepareMemberDecisionEmailOutboxEntry(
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
  now = new Date(),
): Promise<PreparedOutboxEntry | null> {
  if (!claim.submittedById) return null;
  try {
    const db = createDb(env.DB);
    const submitter = await db
      .select({ email: authUsers.email })
      .from(authUsers)
      .where(eq(authUsers.id, claim.submittedById))
      .limit(1);
    const email = submitter[0]?.email?.trim();
    if (!email || isPlaceholderEmail(email)) return null;
    const association = getAssociationConfig(env);
    const base = resolveTrustedSiteOrigin(env, association.siteUrl, originUrl);
    const message = buildExpenseDecisionEmail({
      association,
      to: email,
      claim,
      claimUrl: `${base}/expenses/${encodeURIComponent(claim.id)}`,
    });
    return prepareOutboxEntry(
      {
        type: "email.send",
        to: message.to,
        subject: message.subject,
        textBody: message.textBody,
        locale: message.locale,
      },
      {
        id: `expense:decision:${claim.id}:${claim.status}:${claim.reviewedAt.getTime()}`,
        now,
      },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        level: "error",
        event: "expense.decision_email_prepare_failed",
        association: env.ASSOCIATION_ID,
        claimId: claim.id,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return null;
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
