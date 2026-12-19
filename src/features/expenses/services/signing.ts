import { and, desc, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { user as authUsers, verification } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { getMediaObject, isSafeStorageKey, putMediaObject } from "@/platform/storage";
import { resolveExpenseFormLogo } from "../form-assets";
import {
  detectEmbeddableImageMime,
  type ExpensePdfReceiptInput,
  type ExpensePdfSignatureImage,
  generateExpenseClaimPdf,
  isPdfMagicBytes,
} from "../pdf";
import { expenseClaims, expenseReceipts, expenseSignatures } from "../schema";
import {
  buildConditionalExpenseAuditLogStmt,
  canUsePrivateB2,
  deleteStoredPdfBestEffort,
  type ExpenseClaimRecord,
  loadSignatureImageFromB2,
  writeExpenseAuditLog,
} from "./shared";

export async function renderExpenseClaimPdfForClaim(
  env: PlatformEnv,
  claim: ExpenseClaimRecord,
  receipts: ReadonlyArray<
    Pick<typeof expenseReceipts.$inferSelect, "storageKey" | "sizeBytes"> &
      Partial<Pick<typeof expenseReceipts.$inferSelect, "id" | "legacyId">>
  >,
  options?: {
    signedById?: string;
    treasurerSignatureDate?: Date;
    signatureId?: string | null;
    embedReceiptImages?: boolean;
  },
) {
  const association = getAssociationConfig(env);
  if (!association.features.expenses) {
    return null;
  }
  const db = createDb(env.DB);
  const effectiveSignedById = options?.signedById ?? claim.signedById;
  const effectiveSignatureDate = options?.treasurerSignatureDate ?? claim.treasurerSignatureDate;
  const effectiveSignatureId =
    options?.signatureId !== undefined ? options.signatureId : claim.signatureId;

  const userIds = Array.from(
    new Set([claim.submittedById, effectiveSignedById].filter((id): id is string => Boolean(id))),
  );
  const nameById = new Map<string, string>();
  if (userIds.length > 0) {
    const users = await db
      .select({ id: authUsers.id, name: authUsers.name })
      .from(authUsers)
      .where(inArray(authUsers.id, userIds));
    for (const row of users) {
      nameById.set(row.id, row.name);
    }
  }

  let signatureImage: ExpensePdfSignatureImage | null = null;
  if (effectiveSignatureDate && effectiveSignatureId) {
    const sigRows = await db
      .select()
      .from(expenseSignatures)
      .where(eq(expenseSignatures.id, effectiveSignatureId))
      .limit(1);
    const sig = sigRows[0];
    if (sig && canUsePrivateB2(env)) {
      signatureImage = await loadSignatureImageFromB2(env, sig.storageKey, sig.scale);
      if (!signatureImage) {
        // A PDF that says the claim is signed must carry the signature image rather than
        // storing a document with a blank signature line (parity with legacy PR #1285).
        throw new Error(`Could not load treasurer signature image for signature ${sig.id}`);
      }
    }
  }

  const shouldEmbedReceipts = options?.embedReceiptImages ?? true;
  const pdfReceipts: ExpensePdfReceiptInput[] = [];
  for (const receipt of receipts) {
    const isPdf = /\.pdf$/i.test(receipt.storageKey);
    if (
      shouldEmbedReceipts &&
      canUsePrivateB2(env) &&
      isSafeStorageKey(receipt.storageKey, "expenses/receipts/")
    ) {
      try {
        const resp = await getMediaObject(env, "private", receipt.storageKey);
        if (!resp) {
          pdfReceipts.push({
            id: receipt.id,
            legacyId: receipt.legacyId,
            storageKey: receipt.storageKey,
            sizeBytes: receipt.sizeBytes,
            isPdf,
            loadError: true,
          });
          continue;
        }
        const bytes = new Uint8Array(await resp.arrayBuffer());
        if (isPdf) {
          if (isPdfMagicBytes(bytes)) {
            pdfReceipts.push({
              id: receipt.id,
              legacyId: receipt.legacyId,
              storageKey: receipt.storageKey,
              sizeBytes: receipt.sizeBytes,
              isPdf: true,
              pdfBytes: bytes,
              mimeType: "application/pdf",
            });
          } else {
            pdfReceipts.push({
              id: receipt.id,
              legacyId: receipt.legacyId,
              storageKey: receipt.storageKey,
              sizeBytes: receipt.sizeBytes,
              isPdf: true,
              loadError: true,
            });
          }
          continue;
        }
        const mimeType = detectEmbeddableImageMime(bytes);
        if (mimeType) {
          pdfReceipts.push({
            id: receipt.id,
            legacyId: receipt.legacyId,
            storageKey: receipt.storageKey,
            sizeBytes: receipt.sizeBytes,
            isPdf: false,
            imageBytes: bytes,
            mimeType,
          });
        } else {
          pdfReceipts.push({
            id: receipt.id,
            legacyId: receipt.legacyId,
            storageKey: receipt.storageKey,
            sizeBytes: receipt.sizeBytes,
            isPdf: false,
            loadError: true,
          });
        }
        continue;
      } catch {
        pdfReceipts.push({
          id: receipt.id,
          legacyId: receipt.legacyId,
          storageKey: receipt.storageKey,
          sizeBytes: receipt.sizeBytes,
          isPdf,
          loadError: true,
        });
        continue;
      }
    }
    pdfReceipts.push({
      id: receipt.id,
      legacyId: receipt.legacyId,
      storageKey: receipt.storageKey,
      sizeBytes: receipt.sizeBytes,
      isPdf,
    });
  }

  return generateExpenseClaimPdf({
    claimId: claim.id,
    associationName: association.fullName,
    recipientName: claim.recipientName,
    submittedByName: claim.submittedById ? nameById.get(claim.submittedById) : undefined,
    description: claim.description,
    amountCents: claim.amountCents,
    paymentMethod: claim.paymentMethod,
    bankAccount: claim.bankAccount,
    status: claim.status,
    createdAt: claim.createdAt,
    reviewedAt: claim.reviewedAt,
    decisionNote: claim.decisionNote,
    signedByName: effectiveSignedById ? (nameById.get(effectiveSignedById) ?? null) : null,
    treasurerSignatureDate: effectiveSignatureDate,
    signatureImage,
    paidAt: claim.paidAt,
    formLogo: resolveExpenseFormLogo(association),
    pdfText: association.expensesPdf?.text,
    receipts: pdfReceipts,
  });
}

export async function renderExpenseClaimPdf(
  env: PlatformEnv,
  claimId: string,
  options?: {
    signedById?: string;
    treasurerSignatureDate?: Date;
    signatureId?: string | null;
    embedReceiptImages?: boolean;
  },
) {
  if (!getAssociationConfig(env).features.expenses) {
    return null;
  }
  const db = createDb(env.DB);
  const [claimRows, receipts] = await db.batch([
    db.select().from(expenseClaims).where(eq(expenseClaims.id, claimId)).limit(1),
    db.select().from(expenseReceipts).where(eq(expenseReceipts.claimId, claimId)),
  ]);
  const claim = claimRows[0];
  if (!claim) return null;
  return renderExpenseClaimPdfForClaim(env, claim, receipts, options);
}

export async function getActiveExpenseSignature(env: PlatformEnv) {
  const db = createDb(env.DB);
  const rows = await db
    .select()
    .from(expenseSignatures)
    .where(eq(expenseSignatures.isActive, true))
    .orderBy(desc(expenseSignatures.updatedAt))
    .limit(1);
  return rows[0] ?? null;
}

export type SignExpenseErrorCode =
  | "expenses_disabled"
  | "not_found"
  | "not_approved"
  | "already_signed"
  | "paid_claim_locked"
  | "claim_modified"
  | "self_sign_forbidden"
  | "no_active_signature"
  | "pdf_render_failed"
  | "pdf_upload_failed";

export async function signExpenseClaim(
  env: PlatformEnv,
  claimId: string,
  treasurerId: string,
): Promise<
  | { ok: true; pdfStorageKey: string; pdfBytes: Uint8Array; signatureId: string }
  | { ok: false; code: SignExpenseErrorCode }
> {
  if (!getAssociationConfig(env).features.expenses) {
    return { ok: false, code: "expenses_disabled" };
  }
  const db = createDb(env.DB);
  const [existingRows, activeSignature] = await Promise.all([
    db.select().from(expenseClaims).where(eq(expenseClaims.id, claimId)).limit(1),
    getActiveExpenseSignature(env),
  ]);
  const existing = existingRows[0];
  if (!existing) {
    return { ok: false, code: "not_found" };
  }
  if (existing.submittedById !== null && existing.submittedById === treasurerId) {
    return { ok: false, code: "self_sign_forbidden" };
  }
  if (existing.paidAt !== null) {
    return { ok: false, code: "paid_claim_locked" };
  }
  if (existing.treasurerSignatureDate !== null) {
    return { ok: false, code: "already_signed" };
  }
  if (existing.status !== "approved") {
    return { ok: false, code: "not_approved" };
  }
  if (!activeSignature) {
    return { ok: false, code: "no_active_signature" };
  }

  const now = new Date();
  const signatureId = activeSignature.id;
  const pdfKey = `expenses/pdfs/${now.getUTCFullYear()}/${claimId}-${crypto.randomUUID()}.pdf`;

  let pdfBytes: Uint8Array;
  try {
    const receipts = await db
      .select()
      .from(expenseReceipts)
      .where(eq(expenseReceipts.claimId, claimId));
    const rendered = await renderExpenseClaimPdfForClaim(env, existing, receipts, {
      signedById: treasurerId,
      treasurerSignatureDate: now,
      signatureId,
      embedReceiptImages: true,
    });
    if (!rendered) {
      return { ok: false, code: "not_found" };
    }
    pdfBytes = rendered;
  } catch (error) {
    console.error(
      JSON.stringify({
        level: "error",
        event: "expense.sign_pdf_render_failed",
        association: env.ASSOCIATION_ID,
        claimId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return { ok: false, code: "pdf_render_failed" };
  }

  const isLocalPreviewWithoutB2 =
    !canUsePrivateB2(env) &&
    typeof env.PUBLIC_SITE_URL === "string" &&
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(env.PUBLIC_SITE_URL);

  const pendingPdfMarkerId = `upload_key:private:${pdfKey}`;
  if (!isLocalPreviewWithoutB2) {
    // Track the uploaded PDF in `verification` before PUT so a Worker crash or
    // failed cleanup cannot leave an orphaned PDF object in B2.
    await db
      .insert(verification)
      .values({
        id: pendingPdfMarkerId,
        identifier: "upload_pending_key",
        value: JSON.stringify({ visibility: "private", key: pdfKey }),
        expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .catch(() => undefined);

    try {
      const pdfBuffer = new ArrayBuffer(pdfBytes.byteLength);
      new Uint8Array(pdfBuffer).set(pdfBytes);
      await putMediaObject(env, "private", pdfKey, pdfBuffer, "application/pdf");
    } catch (error) {
      await db
        .delete(verification)
        .where(eq(verification.id, pendingPdfMarkerId))
        .catch(() => undefined);
      console.error(
        JSON.stringify({
          level: "error",
          event: "expense.sign_pdf_upload_failed",
          association: env.ASSOCIATION_ID,
          claimId,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return { ok: false, code: "pdf_upload_failed" };
    }
  }

  const storedPdfKey = isLocalPreviewWithoutB2 ? null : pdfKey;
  const nowMs = now.getTime();
  const signedMatchSql =
    "SELECT 1 FROM expense_claims WHERE id = ? AND signature_id = ? AND signed_by_id = ? AND treasurer_signature_date = ?";
  const signedMatchBindings = [claimId, signatureId, treasurerId, nowMs];

  const signUpdateStmt = env.DB.prepare(
    `UPDATE expense_claims
     SET signature_id = ?, signed_by_id = ?, treasurer_signature_date = ?, pdf_storage_key = ?
     WHERE id = ?
       AND status = 'approved'
       AND treasurer_signature_date IS NULL
       AND paid_at IS NULL
       AND amount_cents = ?
       AND recipient_name = ?
       AND payment_method = ?
       AND bank_account = ?
       AND description = ?
       AND (submitted_by_id IS NULL OR submitted_by_id != ?)`,
  ).bind(
    signatureId,
    treasurerId,
    nowMs,
    storedPdfKey,
    claimId,
    existing.amountCents,
    existing.recipientName,
    existing.paymentMethod,
    existing.bankAccount,
    existing.description,
    treasurerId,
  );

  const batchStmts: D1PreparedStatement[] = [
    signUpdateStmt,
    buildConditionalExpenseAuditLogStmt(
      env,
      {
        actorUserId: treasurerId,
        action: "expenses.claim.signed",
        targetType: "expense_claim",
        targetId: claimId,
        summary: `Expense claim signed with ${activeSignature.name}`,
        details: { signatureId, pdfStorageKey: pdfKey },
        now,
      },
      `EXISTS (${signedMatchSql})`,
      signedMatchBindings,
    ),
  ];
  if (!isLocalPreviewWithoutB2) {
    batchStmts.push(
      env.DB.prepare(
        `DELETE FROM verification
         WHERE id = ? AND EXISTS (${signedMatchSql})`,
      ).bind(pendingPdfMarkerId, ...signedMatchBindings),
    );
  }

  let updateResult: D1Result | undefined;
  try {
    [updateResult] = await env.DB.batch(batchStmts);
  } catch (error) {
    await deleteStoredPdfBestEffort(env, claimId, pdfKey);
    throw error;
  }

  if (!updateResult?.meta?.changes) {
    await deleteStoredPdfBestEffort(env, claimId, pdfKey);
    const latest = await db.query.expenseClaims.findFirst({
      where: eq(expenseClaims.id, claimId),
    });
    if (!latest) return { ok: false, code: "not_found" };
    if (latest.paidAt !== null) return { ok: false, code: "paid_claim_locked" };
    if (latest.treasurerSignatureDate !== null) return { ok: false, code: "already_signed" };
    if (latest.status !== "approved") return { ok: false, code: "not_approved" };
    return { ok: false, code: "claim_modified" };
  }

  return { ok: true, pdfStorageKey: pdfKey, pdfBytes, signatureId };
}

export async function bulkSignExpenseClaims(
  env: PlatformEnv,
  claimIds: string[],
  treasurerId: string,
) {
  const uniqueIds = Array.from(new Set(claimIds.filter(Boolean))).slice(0, 100);
  const updatedIds: string[] = [];
  const skipped: Array<{ claimId: string; code: SignExpenseErrorCode }> = [];
  for (const claimId of uniqueIds) {
    const res = await signExpenseClaim(env, claimId, treasurerId);
    if (res.ok) {
      updatedIds.push(claimId);
    } else {
      skipped.push({ claimId, code: res.code });
    }
  }
  return {
    ok: true as const,
    updatedCount: updatedIds.length,
    skippedCount: skipped.length,
    updatedIds,
    skipped,
  };
}

export async function unsignExpenseClaim(
  env: PlatformEnv,
  claimId: string,
  actorId?: string,
): Promise<
  | { ok: true }
  | { ok: false; code: "expenses_disabled" | "not_found" | "not_signed" | "paid_claim_locked" }
> {
  if (!getAssociationConfig(env).features.expenses) {
    return { ok: false, code: "expenses_disabled" };
  }
  const db = createDb(env.DB);
  const existing = await db.query.expenseClaims.findFirst({
    where: eq(expenseClaims.id, claimId),
  });
  if (!existing) {
    return { ok: false, code: "not_found" };
  }
  if (existing.paidAt !== null) {
    return { ok: false, code: "paid_claim_locked" };
  }
  if (existing.treasurerSignatureDate === null && existing.signedById === null) {
    return { ok: false, code: "not_signed" };
  }
  const pdfKeyMatch =
    existing.pdfStorageKey === null
      ? isNull(expenseClaims.pdfStorageKey)
      : eq(expenseClaims.pdfStorageKey, existing.pdfStorageKey);
  const updated = await db
    .update(expenseClaims)
    .set({
      signatureId: null,
      signedById: null,
      treasurerSignatureDate: null,
      pdfStorageKey: null,
    })
    .where(
      and(
        eq(expenseClaims.id, claimId),
        isNull(expenseClaims.paidAt),
        pdfKeyMatch,
        or(isNotNull(expenseClaims.signedById), isNotNull(expenseClaims.treasurerSignatureDate)),
      ),
    )
    .returning({ id: expenseClaims.id });
  if (updated.length === 0) {
    const latest = await db.query.expenseClaims.findFirst({ where: eq(expenseClaims.id, claimId) });
    if (latest?.paidAt !== null && latest) {
      return { ok: false, code: "paid_claim_locked" };
    }
    return { ok: false, code: "not_signed" };
  }
  if (existing.pdfStorageKey && isSafeStorageKey(existing.pdfStorageKey, "expenses/pdfs/")) {
    await deleteStoredPdfBestEffort(env, claimId, existing.pdfStorageKey);
  }
  if (actorId) {
    await writeExpenseAuditLog(env, {
      actorUserId: actorId,
      action: "expenses.claim.unsigned",
      targetType: "expense_claim",
      targetId: claimId,
      summary: "Treasurer signature removed from expense claim",
    });
  }
  return { ok: true };
}
