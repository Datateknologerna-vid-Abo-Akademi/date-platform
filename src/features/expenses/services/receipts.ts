import { and, eq, inArray } from "drizzle-orm";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { headMediaObject, isSafeStorageKey } from "@/platform/storage";
import { normalizeMimeType, UPLOAD_SCOPE_POLICIES } from "@/platform/storage/uploads";
import { expenseClaims, expenseReceipts } from "../schema";
import { MAX_RECEIPT_BYTES, MAX_RECEIPTS_PER_CLAIM, MAX_TOTAL_RECEIPT_BYTES } from "../validation";
import {
  buildConditionalExpenseAuditLogStmt,
  canUsePrivateB2,
  deletePrivateObjectBestEffort,
} from "./shared";

export type AdminAddExpenseReceiptsErrorCode =
  | "expenses_disabled"
  | "not_found"
  | "signed_claim_locked"
  | "paid_claim_locked"
  | "no_receipts"
  | "too_many_receipts"
  | "receipt_too_large"
  | "total_receipts_too_large"
  | "invalid_receipt_key"
  | "duplicate_receipt_key"
  | "receipt_verification_failed"
  | "receipt_not_found"
  | "invalid_receipt_type"
  | "invalid_receipt_size";

export async function adminAddExpenseReceipts(
  env: PlatformEnv,
  claimId: string,
  actorId: string,
  receipts: Array<{ storageKey: string; sizeBytes: number }>,
): Promise<
  { ok: true; addedIds: string[] } | { ok: false; code: AdminAddExpenseReceiptsErrorCode }
> {
  if (!getAssociationConfig(env).features.expenses) {
    return { ok: false, code: "expenses_disabled" };
  }
  if (receipts.length === 0) {
    return { ok: false, code: "no_receipts" };
  }
  if (receipts.length > MAX_RECEIPTS_PER_CLAIM) {
    return { ok: false, code: "too_many_receipts" };
  }

  const storageKeys = receipts.map((r) => r.storageKey);
  if (new Set(storageKeys).size !== storageKeys.length) {
    return { ok: false, code: "duplicate_receipt_key" };
  }
  for (const r of receipts) {
    if (!isSafeStorageKey(r.storageKey, "expenses/receipts/")) {
      return { ok: false, code: "invalid_receipt_key" };
    }
    if (!Number.isFinite(r.sizeBytes) || r.sizeBytes <= 0) {
      return { ok: false, code: "invalid_receipt_size" };
    }
    if (r.sizeBytes > MAX_RECEIPT_BYTES) {
      return { ok: false, code: "receipt_too_large" };
    }
  }

  const db = createDb(env.DB);
  const [claimRows, existingReceipts, duplicateKeys] = await db.batch([
    db.select().from(expenseClaims).where(eq(expenseClaims.id, claimId)).limit(1),
    db
      .select({ id: expenseReceipts.id, sizeBytes: expenseReceipts.sizeBytes })
      .from(expenseReceipts)
      .where(eq(expenseReceipts.claimId, claimId)),
    db
      .select({ storageKey: expenseReceipts.storageKey })
      .from(expenseReceipts)
      .where(inArray(expenseReceipts.storageKey, storageKeys))
      .limit(1),
  ]);

  const claim = claimRows[0];
  if (!claim) {
    return { ok: false, code: "not_found" };
  }
  if (claim.paidAt !== null) {
    return { ok: false, code: "paid_claim_locked" };
  }
  if (claim.treasurerSignatureDate !== null || claim.signedById !== null) {
    return { ok: false, code: "signed_claim_locked" };
  }
  if (duplicateKeys.length > 0) {
    return { ok: false, code: "duplicate_receipt_key" };
  }
  if (existingReceipts.length + receipts.length > MAX_RECEIPTS_PER_CLAIM) {
    return { ok: false, code: "too_many_receipts" };
  }

  const existingTotalBytes = existingReceipts.reduce((sum, row) => sum + row.sizeBytes, 0);
  const verifiedReceipts: Array<{ storageKey: string; sizeBytes: number }> = [];

  if (canUsePrivateB2(env)) {
    let combinedBytes = existingTotalBytes;
    for (const r of receipts) {
      let head: Awaited<ReturnType<typeof headMediaObject>>;
      try {
        head = await headMediaObject(env, "private", r.storageKey);
      } catch {
        return { ok: false, code: "receipt_verification_failed" };
      }
      if (!head) {
        return { ok: false, code: "receipt_not_found" };
      }
      if (head.contentType !== null) {
        const actualMime = normalizeMimeType(head.contentType);
        if (!UPLOAD_SCOPE_POLICIES.expenses.allowedContentTypes.has(actualMime)) {
          return { ok: false, code: "invalid_receipt_type" };
        }
      }
      const verifiedSize = head.contentLength;
      if (verifiedSize === null || verifiedSize <= 0) {
        return { ok: false, code: "invalid_receipt_size" };
      }
      if (verifiedSize > MAX_RECEIPT_BYTES) {
        return { ok: false, code: "receipt_too_large" };
      }
      combinedBytes += verifiedSize;
      if (combinedBytes > MAX_TOTAL_RECEIPT_BYTES) {
        return { ok: false, code: "total_receipts_too_large" };
      }
      verifiedReceipts.push({ storageKey: r.storageKey, sizeBytes: verifiedSize });
    }
  } else {
    const newTotalBytes = receipts.reduce((sum, r) => sum + r.sizeBytes, 0);
    if (existingTotalBytes + newTotalBytes > MAX_TOTAL_RECEIPT_BYTES) {
      return { ok: false, code: "total_receipts_too_large" };
    }
    verifiedReceipts.push(...receipts);
  }

  const now = new Date();
  const nowMs = now.getTime();
  const addedIds: string[] = [];
  const insertStmts: D1PreparedStatement[] = [];
  for (const r of verifiedReceipts) {
    const receiptId = crypto.randomUUID();
    addedIds.push(receiptId);
    insertStmts.push(
      env.DB.prepare(
        `INSERT INTO expense_receipts (id, claim_id, storage_key, size_bytes, created_at)
         SELECT ?, ?, ?, ?, ?
         WHERE EXISTS (
           SELECT 1 FROM expense_claims
           WHERE id = ? AND treasurer_signature_date IS NULL AND signed_by_id IS NULL AND paid_at IS NULL
         )`,
      ).bind(receiptId, claimId, r.storageKey, r.sizeBytes, nowMs, claimId),
    );
  }

  insertStmts.push(
    buildConditionalExpenseAuditLogStmt(env, {
      actorUserId: actorId,
      action: "expenses.receipt.added",
      targetType: "expense_claim",
      targetId: claimId,
      summary: `Attached ${verifiedReceipts.length} receipt(s) to expense claim`,
      details: { addedIds, count: verifiedReceipts.length },
      now,
    }),
  );

  let results: D1Result<Record<string, unknown>>[];
  try {
    results = await env.DB.batch(insertStmts);
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "duplicate_receipt_key" };
    }
    throw error;
  }

  const totalInserted = results
    .slice(0, verifiedReceipts.length)
    .reduce((sum, res) => sum + (res?.meta?.changes ?? 0), 0);
  if (totalInserted === 0) {
    return { ok: false, code: "signed_claim_locked" };
  }

  return { ok: true, addedIds };
}

export type AdminDeleteExpenseReceiptErrorCode =
  "expenses_disabled" | "not_found" | "signed_claim_locked" | "paid_claim_locked";

export async function adminDeleteExpenseReceipt(
  env: PlatformEnv,
  claimId: string,
  receiptId: string,
  actorId: string,
): Promise<{ ok: true } | { ok: false; code: AdminDeleteExpenseReceiptErrorCode }> {
  if (!getAssociationConfig(env).features.expenses) {
    return { ok: false, code: "expenses_disabled" };
  }
  const db = createDb(env.DB);
  const [claimRows, receiptRows] = await db.batch([
    db.select().from(expenseClaims).where(eq(expenseClaims.id, claimId)).limit(1),
    db
      .select()
      .from(expenseReceipts)
      .where(and(eq(expenseReceipts.id, receiptId), eq(expenseReceipts.claimId, claimId)))
      .limit(1),
  ]);
  const claim = claimRows[0];
  const receipt = receiptRows[0];
  if (!claim || !receipt) {
    return { ok: false, code: "not_found" };
  }
  if (claim.paidAt !== null) {
    return { ok: false, code: "paid_claim_locked" };
  }
  if (claim.treasurerSignatureDate !== null || claim.signedById !== null) {
    return { ok: false, code: "signed_claim_locked" };
  }

  const now = new Date();
  const deleteStmt = env.DB.prepare(
    `DELETE FROM expense_receipts
     WHERE id = ? AND claim_id = ?
       AND EXISTS (
         SELECT 1 FROM expense_claims
         WHERE id = ? AND treasurer_signature_date IS NULL AND signed_by_id IS NULL AND paid_at IS NULL
       )`,
  ).bind(receiptId, claimId, claimId);

  const [deleteResult] = await env.DB.batch([
    deleteStmt,
    buildConditionalExpenseAuditLogStmt(env, {
      actorUserId: actorId,
      action: "expenses.receipt.deleted",
      targetType: "expense_claim",
      targetId: claimId,
      summary: "Removed receipt from unsigned expense claim",
      details: { receiptId, sizeBytes: receipt.sizeBytes },
      now,
    }),
  ]);

  if (!deleteResult?.meta?.changes) {
    return { ok: false, code: "signed_claim_locked" };
  }

  await deletePrivateObjectBestEffort(env, "expenses/receipts/", receipt.storageKey, claimId);
  return { ok: true };
}
