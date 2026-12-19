import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import {
  buildConditionalRawOutboxInsert,
  buildOutboxInsertStmt,
  dispatchOutboxEntriesFastPath,
  prepareOutboxEntry,
} from "@/platform/jobs/outbox";
import { headMediaObject, isSafeStorageKey } from "@/platform/storage";
import { normalizeMimeType, UPLOAD_SCOPE_POLICIES } from "@/platform/storage/uploads";
import { expenseClaims, expenseReceipts } from "../schema";
import {
  canTransitionExpenseStatus,
  type ExpenseAdminUpdateInput,
  ExpenseAdminUpdateSchema,
  type ExpenseClaimInput,
  ExpenseClaimInputSchema,
  type ExpenseDecisionInput,
  ExpenseDecisionInputSchema,
  formatIban,
  MAX_RECEIPT_BYTES,
  MAX_TOTAL_RECEIPT_BYTES,
  parseIsoDateNotFuture,
  validateExpenseReceipts,
} from "../validation";
import {
  buildConditionalExpenseAuditLogStmt,
  canUsePrivateB2,
  deletePrivateObjectBestEffort,
  prepareMemberDecisionEmailOutboxEntry,
  writeExpenseAuditLog,
} from "./shared";

export async function submitExpenseClaim(
  env: PlatformEnv,
  submittedById: string,
  rawInput: ExpenseClaimInput,
  receipts: Array<{ storageKey: string; sizeBytes: number }> = [],
  options?: { originUrl?: string },
) {
  const association = getAssociationConfig(env);
  if (!association.features.expenses) {
    return { ok: false as const, code: "expenses_disabled" as const };
  }

  const receiptCheck = validateExpenseReceipts(receipts);
  if (!receiptCheck.ok) {
    return receiptCheck;
  }

  const storageKeys = receipts.map((r) => r.storageKey);
  if (new Set(storageKeys).size !== storageKeys.length) {
    return { ok: false as const, code: "duplicate_receipt_key" as const };
  }

  for (const r of receipts) {
    if (!isSafeStorageKey(r.storageKey, "expenses/receipts/")) {
      return { ok: false as const, code: "invalid_receipt_key" as const };
    }
  }

  const input = ExpenseClaimInputSchema.parse(rawInput);
  const db = createDb(env.DB);
  if (receipts.length > 0) {
    const existingReceipts = await db
      .select({ storageKey: expenseReceipts.storageKey })
      .from(expenseReceipts)
      .where(inArray(expenseReceipts.storageKey, storageKeys))
      .limit(1);
    if (existingReceipts.length > 0) {
      return { ok: false as const, code: "duplicate_receipt_key" as const };
    }
  }

  const verifiedReceipts: Array<{ storageKey: string; sizeBytes: number }> = [];
  if (receipts.length > 0 && canUsePrivateB2(env)) {
    let verifiedTotalBytes = 0;
    for (const r of receipts) {
      let head: Awaited<ReturnType<typeof headMediaObject>>;
      try {
        head = await headMediaObject(env, "private", r.storageKey);
      } catch {
        return { ok: false as const, code: "receipt_verification_failed" as const };
      }
      if (!head) {
        return { ok: false as const, code: "receipt_not_found" as const };
      }
      if (head.contentType !== null) {
        const actualMime = normalizeMimeType(head.contentType);
        if (!UPLOAD_SCOPE_POLICIES.expenses.allowedContentTypes.has(actualMime)) {
          return { ok: false as const, code: "invalid_receipt_type" as const };
        }
      }
      const verifiedSize = head.contentLength;
      if (verifiedSize === null || verifiedSize <= 0) {
        return { ok: false as const, code: "invalid_receipt_size" as const };
      }
      if (verifiedSize > MAX_RECEIPT_BYTES) {
        return { ok: false as const, code: "receipt_too_large" as const };
      }
      verifiedTotalBytes += verifiedSize;
      if (verifiedTotalBytes > MAX_TOTAL_RECEIPT_BYTES) {
        return { ok: false as const, code: "total_receipts_too_large" as const };
      }
      verifiedReceipts.push({ storageKey: r.storageKey, sizeBytes: verifiedSize });
    }
  } else {
    verifiedReceipts.push(...receipts);
  }

  const now = new Date();
  const claimId = crypto.randomUUID();
  const bankAccount = input.paymentMethod === "bank" ? formatIban(input.bankAccount) : "";

  const claimInsert = db.insert(expenseClaims).values({
    id: claimId,
    submittedById,
    recipientName: input.recipientName,
    description: input.description,
    amountCents: input.amountCents,
    paymentMethod: input.paymentMethod,
    bankAccount,
    status: "pending",
    decisionNote: "",
    createdAt: now,
  });

  const boardNotifyEntry = prepareOutboxEntry(
    {
      type: "expense.notify_board",
      claimId,
      originUrl: options?.originUrl,
    },
    { now },
  );

  try {
    const receiptInserts = verifiedReceipts.map((r) =>
      db.insert(expenseReceipts).values({
        id: crypto.randomUUID(),
        claimId,
        storageKey: r.storageKey,
        sizeBytes: r.sizeBytes,
        createdAt: now,
      }),
    );
    await db.batch([claimInsert, ...receiptInserts, buildOutboxInsertStmt(db, boardNotifyEntry)]);
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false as const, code: "duplicate_receipt_key" as const };
    }
    throw error;
  }

  await dispatchOutboxEntriesFastPath(env, [boardNotifyEntry], { now });

  return { ok: true as const, claimId };
}

export async function reviewExpenseClaim(
  env: PlatformEnv,
  claimId: string,
  reviewerId: string,
  nextStatus: "pending" | "approved" | "rejected",
  options?: { decisionDate?: Date; decisionNote?: string; originUrl?: string },
): Promise<
  | { ok: true }
  | {
      ok: false;
      code:
        | "expenses_disabled"
        | "not_found"
        | "signed_claim_locked"
        | "paid_claim_locked"
        | "self_approval_forbidden";
    }
> {
  if (!getAssociationConfig(env).features.expenses) {
    return { ok: false as const, code: "expenses_disabled" as const };
  }
  const db = createDb(env.DB);
  const existing = await db.query.expenseClaims.findFirst({
    where: eq(expenseClaims.id, claimId),
  });
  if (!existing) {
    return { ok: false as const, code: "not_found" as const };
  }
  if (existing.paidAt !== null) {
    return { ok: false as const, code: "paid_claim_locked" as const };
  }
  if (
    !canTransitionExpenseStatus({ isSigned: existing.treasurerSignatureDate !== null, nextStatus })
  ) {
    return { ok: false as const, code: "signed_claim_locked" as const };
  }
  if (
    nextStatus === "approved" &&
    existing.submittedById !== null &&
    existing.submittedById === reviewerId
  ) {
    return { ok: false as const, code: "self_approval_forbidden" as const };
  }

  const now = new Date();
  const reviewedAt = nextStatus === "pending" ? null : (options?.decisionDate ?? now);
  const decisionNote = nextStatus === "pending" ? "" : (options?.decisionNote?.trim() ?? "");
  const reviewedByNext = nextStatus === "pending" ? null : reviewerId;

  const decisionEmailEntry =
    (nextStatus === "approved" || nextStatus === "rejected") && reviewedAt
      ? await prepareMemberDecisionEmailOutboxEntry(
          env,
          {
            id: existing.id,
            legacyId: existing.legacyId,
            submittedById: existing.submittedById,
            recipientName: existing.recipientName,
            amountCents: existing.amountCents,
            status: nextStatus,
            reviewedAt,
            decisionNote,
          },
          options?.originUrl,
          now,
        )
      : null;

  const reviewedAtMs = reviewedAt ? reviewedAt.getTime() : null;
  const updateSql =
    nextStatus === "approved"
      ? `UPDATE expense_claims
         SET status = ?, reviewed_by_id = ?, reviewed_at = ?, decision_note = ?
         WHERE id = ?
           AND treasurer_signature_date IS NULL
           AND paid_at IS NULL
           AND (submitted_by_id IS NULL OR submitted_by_id != ?)`
      : `UPDATE expense_claims
         SET status = ?, reviewed_by_id = ?, reviewed_at = ?, decision_note = ?
         WHERE id = ?
           AND treasurer_signature_date IS NULL
           AND paid_at IS NULL`;
  const updateBindings =
    nextStatus === "approved"
      ? [nextStatus, reviewedByNext, reviewedAtMs, decisionNote, claimId, reviewerId]
      : [nextStatus, reviewedByNext, reviewedAtMs, decisionNote, claimId];
  const existsMatchSql =
    reviewedAtMs !== null
      ? "SELECT 1 FROM expense_claims WHERE id = ? AND status = ? AND reviewed_by_id = ? AND reviewed_at = ? AND decision_note = ? AND treasurer_signature_date IS NULL AND paid_at IS NULL"
      : "SELECT 1 FROM expense_claims WHERE id = ? AND status = ? AND reviewed_by_id IS NULL AND reviewed_at IS NULL AND decision_note = ? AND treasurer_signature_date IS NULL AND paid_at IS NULL";
  const existsMatchBindings =
    reviewedAtMs !== null
      ? [claimId, nextStatus, reviewedByNext, reviewedAtMs, decisionNote]
      : [claimId, nextStatus, decisionNote];

  const batchStmts: D1PreparedStatement[] = [
    env.DB.prepare(updateSql).bind(...updateBindings),
    buildConditionalExpenseAuditLogStmt(
      env,
      {
        actorUserId: reviewerId,
        action: `expenses.claim.${nextStatus}`,
        targetType: "expense_claim",
        targetId: claimId,
        summary: `Expense claim set to ${nextStatus}`,
        details: {
          decisionNote: decisionNote || undefined,
          reviewedAt: reviewedAt ? reviewedAt.toISOString().slice(0, 10) : null,
        },
        now,
      },
      `EXISTS (${existsMatchSql})`,
      existsMatchBindings,
    ),
  ];
  if (decisionEmailEntry) {
    batchStmts.push(
      buildConditionalRawOutboxInsert(env, decisionEmailEntry, existsMatchSql, existsMatchBindings),
    );
  }

  const [updateResult] = await env.DB.batch(batchStmts);
  if (!updateResult?.meta?.changes) {
    return { ok: false as const, code: "signed_claim_locked" as const };
  }

  if (decisionEmailEntry) {
    await dispatchOutboxEntriesFastPath(env, [decisionEmailEntry], { now });
  }

  return { ok: true as const };
}

export type ExpenseDecisionErrorCode =
  | "expenses_disabled"
  | "not_found"
  | "not_pending"
  | "signed_claim_locked"
  | "paid_claim_locked"
  | "self_approval_forbidden"
  | "invalid_decision_date"
  | "rejection_note_required";

export async function decideExpenseClaim(
  env: PlatformEnv,
  claimId: string,
  reviewerId: string,
  rawInput: ExpenseDecisionInput,
  options?: { originUrl?: string },
): Promise<{ ok: true } | { ok: false; code: ExpenseDecisionErrorCode }> {
  if (!getAssociationConfig(env).features.expenses) {
    return { ok: false, code: "expenses_disabled" };
  }
  const parsed = ExpenseDecisionInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    const hasNoteIssue = parsed.error.issues.some((issue) => issue.path.includes("decisionNote"));
    return { ok: false, code: hasNoteIssue ? "rejection_note_required" : "invalid_decision_date" };
  }
  const input = parsed.data;
  const decisionDate = parseIsoDateNotFuture(input.decisionDate);
  if (!decisionDate) {
    return { ok: false, code: "invalid_decision_date" };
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
  if (existing.treasurerSignatureDate !== null || existing.signedById !== null) {
    return { ok: false, code: "signed_claim_locked" };
  }
  if (existing.status !== "pending") {
    return { ok: false, code: "not_pending" };
  }
  if (
    input.decision === "approved" &&
    existing.submittedById !== null &&
    existing.submittedById === reviewerId
  ) {
    return { ok: false, code: "self_approval_forbidden" };
  }

  const now = new Date();
  const cleanDecisionNote = input.decisionNote.trim();
  const decisionEmailEntry = await prepareMemberDecisionEmailOutboxEntry(
    env,
    {
      id: existing.id,
      legacyId: existing.legacyId,
      submittedById: existing.submittedById,
      recipientName: existing.recipientName,
      amountCents: existing.amountCents,
      status: input.decision,
      reviewedAt: decisionDate,
      decisionNote: cleanDecisionNote,
    },
    options?.originUrl,
    now,
  );

  const decisionDateMs = decisionDate.getTime();
  const updateSql =
    input.decision === "approved"
      ? `UPDATE expense_claims
         SET status = ?, reviewed_by_id = ?, reviewed_at = ?, decision_note = ?
         WHERE id = ?
           AND status = 'pending'
           AND treasurer_signature_date IS NULL
           AND paid_at IS NULL
           AND (submitted_by_id IS NULL OR submitted_by_id != ?)`
      : `UPDATE expense_claims
         SET status = ?, reviewed_by_id = ?, reviewed_at = ?, decision_note = ?
         WHERE id = ?
           AND status = 'pending'
           AND treasurer_signature_date IS NULL
           AND paid_at IS NULL`;
  const updateBindings =
    input.decision === "approved"
      ? [input.decision, reviewerId, decisionDateMs, cleanDecisionNote, claimId, reviewerId]
      : [input.decision, reviewerId, decisionDateMs, cleanDecisionNote, claimId];
  const existsMatchSql =
    "SELECT 1 FROM expense_claims WHERE id = ? AND status = ? AND reviewed_by_id = ? AND reviewed_at = ? AND decision_note = ? AND treasurer_signature_date IS NULL AND paid_at IS NULL";
  const existsMatchBindings = [
    claimId,
    input.decision,
    reviewerId,
    decisionDateMs,
    cleanDecisionNote,
  ];

  const batchStmts: D1PreparedStatement[] = [
    env.DB.prepare(updateSql).bind(...updateBindings),
    buildConditionalExpenseAuditLogStmt(
      env,
      {
        actorUserId: reviewerId,
        action: `expenses.claim.${input.decision}`,
        targetType: "expense_claim",
        targetId: claimId,
        summary: `Expense claim ${input.decision} (${input.decisionDate})`,
        details: {
          decisionDate: input.decisionDate,
          decisionNote: cleanDecisionNote || undefined,
        },
        now,
      },
      `EXISTS (${existsMatchSql})`,
      existsMatchBindings,
    ),
  ];
  if (decisionEmailEntry) {
    batchStmts.push(
      buildConditionalRawOutboxInsert(env, decisionEmailEntry, existsMatchSql, existsMatchBindings),
    );
  }

  const [updateResult] = await env.DB.batch(batchStmts);
  if (!updateResult?.meta?.changes) {
    const latest = await db.query.expenseClaims.findFirst({ where: eq(expenseClaims.id, claimId) });
    if (!latest) return { ok: false, code: "not_found" };
    if (latest.paidAt !== null) return { ok: false, code: "paid_claim_locked" };
    if (latest.treasurerSignatureDate !== null) return { ok: false, code: "signed_claim_locked" };
    return { ok: false, code: "not_pending" };
  }

  if (decisionEmailEntry) {
    await dispatchOutboxEntriesFastPath(env, [decisionEmailEntry], { now });
  }

  return { ok: true };
}

export async function bulkDecideExpenseClaims(
  env: PlatformEnv,
  claimIds: string[],
  reviewerId: string,
  rawInput: ExpenseDecisionInput,
  options?: { originUrl?: string },
) {
  const uniqueIds = Array.from(new Set(claimIds.filter(Boolean))).slice(0, 100);
  const parsed = ExpenseDecisionInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    const hasNoteIssue = parsed.error.issues.some((issue) => issue.path.includes("decisionNote"));
    return {
      ok: false as const,
      code: (hasNoteIssue ? "rejection_note_required" : "invalid_decision_date") as
        | "rejection_note_required"
        | "invalid_decision_date",
    };
  }
  if (!parseIsoDateNotFuture(parsed.data.decisionDate)) {
    return { ok: false as const, code: "invalid_decision_date" as const };
  }

  const updatedIds: string[] = [];
  const skipped: Array<{ claimId: string; code: ExpenseDecisionErrorCode }> = [];
  for (const claimId of uniqueIds) {
    const res = await decideExpenseClaim(env, claimId, reviewerId, parsed.data, options);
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

export async function resetExpenseClaimToPending(
  env: PlatformEnv,
  claimId: string,
  actorId: string,
): Promise<
  | { ok: true }
  | {
      ok: false;
      code:
        | "expenses_disabled"
        | "not_found"
        | "already_pending"
        | "signed_claim_locked"
        | "paid_claim_locked";
    }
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
  if (existing.treasurerSignatureDate !== null || existing.signedById !== null) {
    return { ok: false, code: "signed_claim_locked" };
  }
  if (existing.status === "pending") {
    return { ok: false, code: "already_pending" };
  }

  const now = new Date();
  const [updateResult] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE expense_claims
       SET status = 'pending', reviewed_by_id = NULL, reviewed_at = NULL, decision_note = ''
       WHERE id = ?
         AND status != 'pending'
         AND treasurer_signature_date IS NULL
         AND paid_at IS NULL`,
    ).bind(claimId),
    buildConditionalExpenseAuditLogStmt(
      env,
      {
        actorUserId: actorId,
        action: "expenses.claim.reset_pending",
        targetType: "expense_claim",
        targetId: claimId,
        summary: "Expense claim reset to pending",
        details: { previousStatus: existing.status },
        now,
      },
      "EXISTS (SELECT 1 FROM expense_claims WHERE id = ? AND status = 'pending' AND treasurer_signature_date IS NULL AND paid_at IS NULL)",
      [claimId],
    ),
  ]);

  if (!updateResult?.meta?.changes) {
    return { ok: false, code: "signed_claim_locked" };
  }

  return { ok: true };
}

export async function updateExpenseClaimAdmin(
  env: PlatformEnv,
  claimId: string,
  rawInput: ExpenseAdminUpdateInput,
  actorId?: string,
): Promise<
  | { ok: true }
  | {
      ok: false;
      code:
        | "expenses_disabled"
        | "not_found"
        | "signed_claim_locked"
        | "paid_claim_locked"
        | "rejection_note_required";
    }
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
  if (existing.treasurerSignatureDate !== null) {
    return { ok: false, code: "signed_claim_locked" };
  }
  const input = ExpenseAdminUpdateSchema.parse(rawInput);
  const nextDecisionNote =
    input.decisionNote !== undefined ? input.decisionNote.trim() : existing.decisionNote;
  if (existing.status === "rejected" && input.decisionNote !== undefined && !nextDecisionNote) {
    return { ok: false, code: "rejection_note_required" };
  }

  const bankAccount = input.paymentMethod === "bank" ? formatIban(input.bankAccount) : "";
  const financialChangedSql = sql`(${expenseClaims.amountCents} <> ${input.amountCents} OR ${expenseClaims.recipientName} <> ${input.recipientName} OR ${expenseClaims.paymentMethod} <> ${input.paymentMethod} OR ${expenseClaims.bankAccount} <> ${bankAccount})`;
  const shouldResetApprovalSql = sql`(${expenseClaims.status} = 'approved' AND ${financialChangedSql})`;

  const updated = await db
    .update(expenseClaims)
    .set({
      recipientName: input.recipientName,
      description: input.description,
      amountCents: input.amountCents,
      paymentMethod: input.paymentMethod,
      bankAccount,
      decisionNote: sql`CASE WHEN ${shouldResetApprovalSql} THEN '' ELSE ${nextDecisionNote} END`,
      status: sql`CASE WHEN ${shouldResetApprovalSql} THEN 'pending' ELSE ${expenseClaims.status} END`,
      reviewedById: sql`CASE WHEN ${shouldResetApprovalSql} THEN NULL ELSE ${expenseClaims.reviewedById} END`,
      reviewedAt: sql`CASE WHEN ${shouldResetApprovalSql} THEN NULL ELSE ${expenseClaims.reviewedAt} END`,
    })
    .where(
      and(
        eq(expenseClaims.id, claimId),
        isNull(expenseClaims.treasurerSignatureDate),
        isNull(expenseClaims.paidAt),
      ),
    )
    .returning({ id: expenseClaims.id });
  if (updated.length === 0) {
    return { ok: false, code: "signed_claim_locked" };
  }
  if (actorId) {
    await writeExpenseAuditLog(env, {
      actorUserId: actorId,
      action: "expenses.claim.updated",
      targetType: "expense_claim",
      targetId: claimId,
      summary: "Expense claim details updated",
    });
  }
  return { ok: true };
}

export async function deleteExpenseClaimAdmin(
  env: PlatformEnv,
  claimId: string,
  actorId: string,
): Promise<
  | { ok: true }
  | {
      ok: false;
      code: "expenses_disabled" | "not_found" | "signed_claim_locked" | "paid_claim_locked";
    }
> {
  if (!getAssociationConfig(env).features.expenses) {
    return { ok: false, code: "expenses_disabled" };
  }
  const db = createDb(env.DB);
  const [claimRows, receipts] = await db.batch([
    db.select().from(expenseClaims).where(eq(expenseClaims.id, claimId)).limit(1),
    db.select().from(expenseReceipts).where(eq(expenseReceipts.claimId, claimId)),
  ]);
  const existing = claimRows[0];
  if (!existing) {
    return { ok: false, code: "not_found" };
  }
  if (existing.paidAt !== null) {
    return { ok: false, code: "paid_claim_locked" };
  }
  if (existing.treasurerSignatureDate !== null || existing.signedById !== null) {
    return { ok: false, code: "signed_claim_locked" };
  }

  const now = new Date();
  const deleteClaimStmt = env.DB.prepare(
    `DELETE FROM expense_claims
     WHERE id = ?
       AND treasurer_signature_date IS NULL
       AND paid_at IS NULL`,
  ).bind(claimId);
  const [deleteResult] = await env.DB.batch([
    deleteClaimStmt,
    buildConditionalExpenseAuditLogStmt(
      env,
      {
        actorUserId: actorId,
        action: "expenses.claim.deleted",
        targetType: "expense_claim",
        targetId: claimId,
        summary: `Expense claim deleted (${existing.recipientName}, ${(existing.amountCents / 100).toFixed(2)} EUR)`,
        now,
      },
      "NOT EXISTS (SELECT 1 FROM expense_claims WHERE id = ?)",
      [claimId],
    ),
  ]);
  if (!deleteResult?.meta?.changes) {
    return { ok: false, code: "signed_claim_locked" };
  }

  for (const receipt of receipts) {
    await deletePrivateObjectBestEffort(env, "expenses/receipts/", receipt.storageKey, claimId);
  }
  if (existing.pdfStorageKey) {
    await deletePrivateObjectBestEffort(env, "expenses/pdfs/", existing.pdfStorageKey, claimId);
  }

  return { ok: true };
}
