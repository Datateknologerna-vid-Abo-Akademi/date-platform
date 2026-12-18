import { and, count, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { user as authUsers } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import { isPlaceholderEmail } from "@/platform/email";
import { getAssociationConfig, type PlatformEnv, resolveTrustedSiteOrigin } from "@/platform/env";
import { enqueueJob } from "@/platform/jobs/producer";
import { adminAuditLog } from "@/platform/permissions/schema";
import {
  createPresignedDownloadUrl,
  deleteMediaObject,
  getMediaObject,
  headMediaObject,
  isSafeStorageKey,
  putMediaObject,
} from "@/platform/storage";
import { normalizeMimeType, UPLOAD_SCOPE_POLICIES } from "@/platform/storage/uploads";
import { buildExpenseDecisionEmail } from "./emails";
import { resolveExpenseFormLogo } from "./form-assets";
import {
  detectEmbeddableImageMime,
  type ExpensePdfReceiptInput,
  type ExpensePdfSignatureImage,
  generateExpenseClaimPdf,
  generateSampleExpenseSignaturePdf,
  isPdfMagicBytes,
} from "./pdf";
import { expenseClaims, expenseReceipts, expenseSignatures } from "./schema";
import {
  canTransitionExpenseStatus,
  DEFAULT_SIGNATURE_SCALE,
  type ExpenseAdminUpdateInput,
  ExpenseAdminUpdateSchema,
  type ExpenseClaimInput,
  ExpenseClaimInputSchema,
  type ExpenseDecisionInput,
  ExpenseDecisionInputSchema,
  type ExpensePaidInput,
  ExpensePaidInputSchema,
  type ExpenseSignatureCreateInput,
  ExpenseSignatureCreateSchema,
  type ExpenseSignatureUpdateInput,
  ExpenseSignatureUpdateSchema,
  type ExpenseStage,
  formatIban,
  getExpenseStage,
  MAX_RECEIPT_BYTES,
  MAX_SIGNATURE_BYTES,
  MAX_SIGNATURE_SCALE,
  MAX_TOTAL_RECEIPT_BYTES,
  MIN_SIGNATURE_SCALE,
  parseIsoDateNotFuture,
  validateExpenseReceipts,
} from "./validation";

const nativeFetchReference = globalThis.fetch;

function canUsePrivateB2(env: PlatformEnv): boolean {
  const hasB2Credentials = Boolean(env.B2_ACCESS_KEY_ID && env.B2_SECRET_ACCESS_KEY);
  const skipB2InDefaultTest =
    import.meta.env.MODE === "test" && globalThis.fetch === nativeFetchReference;
  return hasB2Credentials && !skipB2InDefaultTest;
}

async function writeExpenseAuditLog(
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

async function enqueueMemberDecisionEmailBestEffort(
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

async function loadSignatureImageFromB2(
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

  try {
    if (verifiedReceipts.length > 0) {
      const receiptInserts = verifiedReceipts.map((r) =>
        db.insert(expenseReceipts).values({
          id: crypto.randomUUID(),
          claimId,
          storageKey: r.storageKey,
          sizeBytes: r.sizeBytes,
          createdAt: now,
        }),
      );
      await db.batch([claimInsert, ...receiptInserts]);
    } else {
      await claimInsert;
    }
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false as const, code: "duplicate_receipt_key" as const };
    }
    throw error;
  }

  try {
    await enqueueJob(env, {
      type: "expense.notify_board",
      claimId,
      originUrl: options?.originUrl,
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        level: "error",
        event: "expense.board_notification_enqueue_failed",
        association: env.ASSOCIATION_ID,
        claimId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }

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

  const reviewedAt = nextStatus === "pending" ? null : (options?.decisionDate ?? new Date());
  const decisionNote = nextStatus === "pending" ? "" : (options?.decisionNote?.trim() ?? "");

  const updated = await db
    .update(expenseClaims)
    .set({
      status: nextStatus,
      reviewedById: nextStatus === "pending" ? null : reviewerId,
      reviewedAt,
      decisionNote,
    })
    .where(
      and(
        eq(expenseClaims.id, claimId),
        isNull(expenseClaims.treasurerSignatureDate),
        isNull(expenseClaims.paidAt),
        nextStatus === "approved"
          ? or(isNull(expenseClaims.submittedById), ne(expenseClaims.submittedById, reviewerId))
          : undefined,
      ),
    )
    .returning({ id: expenseClaims.id });

  if (updated.length === 0) {
    return { ok: false as const, code: "signed_claim_locked" as const };
  }

  await writeExpenseAuditLog(env, {
    actorUserId: reviewerId,
    action: `expenses.claim.${nextStatus}`,
    targetType: "expense_claim",
    targetId: claimId,
    summary: `Expense claim set to ${nextStatus}`,
    details: {
      decisionNote: decisionNote || undefined,
      reviewedAt: reviewedAt ? reviewedAt.toISOString().slice(0, 10) : null,
    },
  });

  if ((nextStatus === "approved" || nextStatus === "rejected") && reviewedAt) {
    await enqueueMemberDecisionEmailBestEffort(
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
    );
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

  const updated = await db
    .update(expenseClaims)
    .set({
      status: input.decision,
      reviewedById: reviewerId,
      reviewedAt: decisionDate,
      decisionNote: input.decisionNote.trim(),
    })
    .where(
      and(
        eq(expenseClaims.id, claimId),
        eq(expenseClaims.status, "pending"),
        isNull(expenseClaims.treasurerSignatureDate),
        isNull(expenseClaims.paidAt),
        input.decision === "approved"
          ? or(isNull(expenseClaims.submittedById), ne(expenseClaims.submittedById, reviewerId))
          : undefined,
      ),
    )
    .returning({ id: expenseClaims.id });

  if (updated.length === 0) {
    const latest = await db.query.expenseClaims.findFirst({ where: eq(expenseClaims.id, claimId) });
    if (!latest) return { ok: false, code: "not_found" };
    if (latest.paidAt !== null) return { ok: false, code: "paid_claim_locked" };
    if (latest.treasurerSignatureDate !== null) return { ok: false, code: "signed_claim_locked" };
    return { ok: false, code: "not_pending" };
  }

  await writeExpenseAuditLog(env, {
    actorUserId: reviewerId,
    action: `expenses.claim.${input.decision}`,
    targetType: "expense_claim",
    targetId: claimId,
    summary: `Expense claim ${input.decision} (${input.decisionDate})`,
    details: {
      decisionDate: input.decisionDate,
      decisionNote: input.decisionNote.trim() || undefined,
    },
  });

  await enqueueMemberDecisionEmailBestEffort(
    env,
    {
      id: existing.id,
      legacyId: existing.legacyId,
      submittedById: existing.submittedById,
      recipientName: existing.recipientName,
      amountCents: existing.amountCents,
      status: input.decision,
      reviewedAt: decisionDate,
      decisionNote: input.decisionNote.trim(),
    },
    options?.originUrl,
  );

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

  const updated = await db
    .update(expenseClaims)
    .set({
      status: "pending",
      reviewedById: null,
      reviewedAt: null,
      decisionNote: "",
    })
    .where(
      and(
        eq(expenseClaims.id, claimId),
        ne(expenseClaims.status, "pending"),
        isNull(expenseClaims.treasurerSignatureDate),
        isNull(expenseClaims.paidAt),
      ),
    )
    .returning({ id: expenseClaims.id });

  if (updated.length === 0) {
    return { ok: false, code: "signed_claim_locked" };
  }

  await writeExpenseAuditLog(env, {
    actorUserId: actorId,
    action: "expenses.claim.reset_pending",
    targetType: "expense_claim",
    targetId: claimId,
    summary: "Expense claim reset to pending",
    details: { previousStatus: existing.status },
  });

  return { ok: true };
}

export type ExpenseClaimRecord = typeof expenseClaims.$inferSelect;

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

  if (!isLocalPreviewWithoutB2) {
    try {
      const pdfBuffer = new ArrayBuffer(pdfBytes.byteLength);
      new Uint8Array(pdfBuffer).set(pdfBytes);
      await putMediaObject(env, "private", pdfKey, pdfBuffer, "application/pdf");
    } catch (error) {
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

  let updated: Array<{ id: string }>;
  try {
    updated = await db
      .update(expenseClaims)
      .set({
        signatureId,
        signedById: treasurerId,
        treasurerSignatureDate: now,
        pdfStorageKey: storedPdfKey,
      })
      .where(
        and(
          eq(expenseClaims.id, claimId),
          eq(expenseClaims.status, "approved"),
          isNull(expenseClaims.treasurerSignatureDate),
          isNull(expenseClaims.paidAt),
          eq(expenseClaims.amountCents, existing.amountCents),
          eq(expenseClaims.recipientName, existing.recipientName),
          eq(expenseClaims.paymentMethod, existing.paymentMethod),
          eq(expenseClaims.bankAccount, existing.bankAccount),
          eq(expenseClaims.description, existing.description),
          or(isNull(expenseClaims.submittedById), ne(expenseClaims.submittedById, treasurerId)),
        ),
      )
      .returning({ id: expenseClaims.id });
  } catch (error) {
    await deleteStoredPdfBestEffort(env, claimId, pdfKey);
    throw error;
  }

  if (updated.length === 0) {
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

  await writeExpenseAuditLog(env, {
    actorUserId: treasurerId,
    action: "expenses.claim.signed",
    targetType: "expense_claim",
    targetId: claimId,
    summary: `Expense claim signed with ${activeSignature.name}`,
    details: { signatureId, pdfStorageKey: pdfKey },
  });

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

async function deleteStoredPdfBestEffort(env: PlatformEnv, claimId: string, pdfKey: string) {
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

async function deletePrivateObjectBestEffort(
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

export type MarkPaidErrorCode =
  "expenses_disabled" | "not_found" | "not_signed" | "already_paid" | "invalid_paid_date";

export async function markExpenseClaimPaid(
  env: PlatformEnv,
  claimId: string,
  actorId: string,
  rawInput: ExpensePaidInput,
): Promise<{ ok: true } | { ok: false; code: MarkPaidErrorCode }> {
  if (!getAssociationConfig(env).features.expenses) {
    return { ok: false, code: "expenses_disabled" };
  }
  const parsed = ExpensePaidInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return { ok: false, code: "invalid_paid_date" };
  }
  const paidAt = parseIsoDateNotFuture(parsed.data.paidDate);
  if (!paidAt) {
    return { ok: false, code: "invalid_paid_date" };
  }

  const db = createDb(env.DB);
  const existing = await db.query.expenseClaims.findFirst({
    where: eq(expenseClaims.id, claimId),
  });
  if (!existing) {
    return { ok: false, code: "not_found" };
  }
  if (existing.paidAt !== null) {
    return { ok: false, code: "already_paid" };
  }
  if (existing.treasurerSignatureDate === null && existing.signedById === null) {
    return { ok: false, code: "not_signed" };
  }

  const updated = await db
    .update(expenseClaims)
    .set({ paidAt })
    .where(
      and(
        eq(expenseClaims.id, claimId),
        isNull(expenseClaims.paidAt),
        or(isNotNull(expenseClaims.treasurerSignatureDate), isNotNull(expenseClaims.signedById)),
      ),
    )
    .returning({ id: expenseClaims.id });

  if (updated.length === 0) {
    const latest = await db.query.expenseClaims.findFirst({ where: eq(expenseClaims.id, claimId) });
    if (!latest) return { ok: false, code: "not_found" };
    if (latest.paidAt !== null) return { ok: false, code: "already_paid" };
    return { ok: false, code: "not_signed" };
  }

  await writeExpenseAuditLog(env, {
    actorUserId: actorId,
    action: "expenses.claim.paid",
    targetType: "expense_claim",
    targetId: claimId,
    summary: `Expense claim marked paid (${parsed.data.paidDate})`,
    details: { paidDate: parsed.data.paidDate },
  });

  return { ok: true };
}

export async function bulkMarkExpenseClaimsPaid(
  env: PlatformEnv,
  claimIds: string[],
  actorId: string,
  rawInput: ExpensePaidInput,
) {
  const uniqueIds = Array.from(new Set(claimIds.filter(Boolean))).slice(0, 100);
  const parsed = ExpensePaidInputSchema.safeParse(rawInput);
  if (!parsed.success || !parseIsoDateNotFuture(parsed.data.paidDate)) {
    return { ok: false as const, code: "invalid_paid_date" as const };
  }

  const updatedIds: string[] = [];
  const skipped: Array<{ claimId: string; code: MarkPaidErrorCode }> = [];
  for (const claimId of uniqueIds) {
    const res = await markExpenseClaimPaid(env, claimId, actorId, parsed.data);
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

export async function unpayExpenseClaim(
  env: PlatformEnv,
  claimId: string,
  actorId: string,
): Promise<{ ok: true } | { ok: false; code: "expenses_disabled" | "not_found" | "not_paid" }> {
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
  if (existing.paidAt === null) {
    return { ok: false, code: "not_paid" };
  }

  const updated = await db
    .update(expenseClaims)
    .set({ paidAt: null })
    .where(and(eq(expenseClaims.id, claimId), isNotNull(expenseClaims.paidAt)))
    .returning({ id: expenseClaims.id });

  if (updated.length === 0) {
    return { ok: false, code: "not_paid" };
  }

  await writeExpenseAuditLog(env, {
    actorUserId: actorId,
    action: "expenses.claim.unpaid",
    targetType: "expense_claim",
    targetId: claimId,
    summary: "Payment undone on expense claim",
  });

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

  const deleted = await db
    .delete(expenseClaims)
    .where(
      and(
        eq(expenseClaims.id, claimId),
        isNull(expenseClaims.treasurerSignatureDate),
        isNull(expenseClaims.paidAt),
      ),
    )
    .returning({ id: expenseClaims.id });
  if (deleted.length === 0) {
    return { ok: false, code: "signed_claim_locked" };
  }

  for (const receipt of receipts) {
    await deletePrivateObjectBestEffort(env, "expenses/receipts/", receipt.storageKey, claimId);
  }
  if (existing.pdfStorageKey) {
    await deletePrivateObjectBestEffort(env, "expenses/pdfs/", existing.pdfStorageKey, claimId);
  }

  await writeExpenseAuditLog(env, {
    actorUserId: actorId,
    action: "expenses.claim.deleted",
    targetType: "expense_claim",
    targetId: claimId,
    summary: `Expense claim deleted (${existing.recipientName}, ${(existing.amountCents / 100).toFixed(2)} EUR)`,
  });

  return { ok: true };
}

export const EXPENSE_CLAIMS_FOR_MEMBER_DEFAULT_LIMIT = 200;
export const EXPENSE_CLAIMS_FOR_MEMBER_MAX_LIMIT = 500;

export async function listExpenseClaimsForMember(
  env: PlatformEnv,
  userId: string,
  limit = EXPENSE_CLAIMS_FOR_MEMBER_DEFAULT_LIMIT,
) {
  if (!getAssociationConfig(env).features.expenses) return [];
  const db = createDb(env.DB);
  const requestedLimit = Number.isFinite(limit)
    ? Math.trunc(limit)
    : EXPENSE_CLAIMS_FOR_MEMBER_DEFAULT_LIMIT;
  const safeLimit = Math.min(Math.max(requestedLimit, 1), EXPENSE_CLAIMS_FOR_MEMBER_MAX_LIMIT);
  return db
    .select()
    .from(expenseClaims)
    .where(eq(expenseClaims.submittedById, userId))
    .orderBy(desc(expenseClaims.createdAt))
    .limit(safeLimit);
}

export async function listExpenseClaimsForMemberPage(
  env: PlatformEnv,
  userId: string,
  requestedPage = 1,
  pageSize = 50,
) {
  if (!getAssociationConfig(env).features.expenses) {
    return { claims: [], totalCount: 0, page: 1, pageSize, totalPages: 1 };
  }
  const db = createDb(env.DB);
  const safeRequestedPage = Math.max(1, requestedPage);
  const buildClaimsQuery = (offset: number) =>
    db
      .select()
      .from(expenseClaims)
      .where(eq(expenseClaims.submittedById, userId))
      .orderBy(desc(expenseClaims.createdAt))
      .limit(pageSize)
      .offset(offset);
  const [countRows, initialClaims] = await db.batch([
    db
      .select({ total: count() })
      .from(expenseClaims)
      .where(eq(expenseClaims.submittedById, userId)),
    buildClaimsQuery((safeRequestedPage - 1) * pageSize),
  ]);
  const totalCount = Number(countRows[0]?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(safeRequestedPage, totalPages);
  const claims =
    page === safeRequestedPage || totalCount === 0
      ? initialClaims
      : await buildClaimsQuery((page - 1) * pageSize);
  return { claims, totalCount, page, pageSize, totalPages };
}

export async function getExpenseClaimWithReceipts(env: PlatformEnv, claimId: string) {
  if (!getAssociationConfig(env).features.expenses) return null;
  const db = createDb(env.DB);
  const [claimRows, receipts] = await db.batch([
    db.select().from(expenseClaims).where(eq(expenseClaims.id, claimId)).limit(1),
    db
      .select()
      .from(expenseReceipts)
      .where(eq(expenseReceipts.claimId, claimId))
      .orderBy(desc(expenseReceipts.createdAt)),
  ]);
  const claim = claimRows[0];
  if (!claim) return null;
  return { claim, receipts };
}

export async function listExpenseClaimsForReview(env: PlatformEnv, limit = 200) {
  if (!getAssociationConfig(env).features.expenses) return [];
  const db = createDb(env.DB);
  return db
    .select({
      id: expenseClaims.id,
      recipientName: expenseClaims.recipientName,
      description: expenseClaims.description,
      amountCents: expenseClaims.amountCents,
      paymentMethod: expenseClaims.paymentMethod,
      bankAccount: expenseClaims.bankAccount,
      status: expenseClaims.status,
      reviewedAt: expenseClaims.reviewedAt,
      decisionNote: expenseClaims.decisionNote,
      signatureId: expenseClaims.signatureId,
      createdAt: expenseClaims.createdAt,
      signedById: expenseClaims.signedById,
      treasurerSignatureDate: expenseClaims.treasurerSignatureDate,
      paidAt: expenseClaims.paidAt,
      submitterName: authUsers.name,
      submitterEmail: authUsers.email,
    })
    .from(expenseClaims)
    .leftJoin(authUsers, eq(authUsers.id, expenseClaims.submittedById))
    .orderBy(desc(expenseClaims.createdAt))
    .limit(limit);
}

export type ExpenseClaimReviewAdminListParams = {
  query?: string;
  archive?: "unpaid" | "paid" | "all";
  stage?: "all" | ExpenseStage;
  status?: "all" | "pending" | "approved" | "rejected";
  signed?: "all" | "signed" | "unsigned";
  page?: number;
  pageSize?: number;
};

export async function listExpenseClaimsForReviewAdminPage(
  env: PlatformEnv,
  params: ExpenseClaimReviewAdminListParams = {},
) {
  const pageSize = Math.min(Math.max(params.pageSize ?? 25, 1), 100);
  if (!getAssociationConfig(env).features.expenses) {
    return {
      items: [],
      totalCount: 0,
      page: 1,
      pageSize,
      totalPages: 1,
      counts: { unpaid: 0, paid: 0, all: 0 },
      activeSignature: null as { id: string; name: string; scale: number } | null,
    };
  }
  const db = createDb(env.DB);
  const requestedPage = Math.max(params.page ?? 1, 1);
  const archive = params.archive ?? "unpaid";
  const conditions = [];

  if (archive === "unpaid") {
    conditions.push(isNull(expenseClaims.paidAt));
  } else if (archive === "paid") {
    conditions.push(isNotNull(expenseClaims.paidAt));
  }

  const needle = params.query?.trim().toLowerCase();
  if (needle) {
    const pattern = `%${needle}%`;
    conditions.push(
      sql`(LOWER(${expenseClaims.description}) LIKE ${pattern} OR LOWER(${expenseClaims.recipientName}) LIKE ${pattern} OR LOWER(${authUsers.name}) LIKE ${pattern} OR LOWER(${authUsers.email}) LIKE ${pattern})`,
    );
  }
  if (params.stage && params.stage !== "all") {
    if (params.stage === "paid") {
      conditions.push(isNotNull(expenseClaims.paidAt));
    } else if (params.stage === "signed") {
      conditions.push(
        and(
          isNull(expenseClaims.paidAt),
          or(isNotNull(expenseClaims.signedById), isNotNull(expenseClaims.treasurerSignatureDate)),
        ),
      );
    } else if (params.stage === "approved") {
      conditions.push(
        and(
          isNull(expenseClaims.paidAt),
          isNull(expenseClaims.signedById),
          isNull(expenseClaims.treasurerSignatureDate),
          eq(expenseClaims.status, "approved"),
        ),
      );
    } else if (params.stage === "rejected") {
      conditions.push(and(isNull(expenseClaims.paidAt), eq(expenseClaims.status, "rejected")));
    } else if (params.stage === "pending") {
      conditions.push(and(isNull(expenseClaims.paidAt), eq(expenseClaims.status, "pending")));
    }
  }
  if (params.status && params.status !== "all") {
    conditions.push(eq(expenseClaims.status, params.status));
  }
  if (params.signed === "signed") {
    conditions.push(
      or(isNotNull(expenseClaims.signedById), isNotNull(expenseClaims.treasurerSignatureDate)),
    );
  } else if (params.signed === "unsigned") {
    conditions.push(
      and(isNull(expenseClaims.signedById), isNull(expenseClaims.treasurerSignatureDate)),
    );
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
  const join = eq(expenseClaims.submittedById, authUsers.id);
  const buildItemsQuery = (offset: number) =>
    db
      .select({
        id: expenseClaims.id,
        legacyId: expenseClaims.legacyId,
        submittedById: expenseClaims.submittedById,
        recipientName: expenseClaims.recipientName,
        description: expenseClaims.description,
        amountCents: expenseClaims.amountCents,
        paymentMethod: expenseClaims.paymentMethod,
        bankAccount: expenseClaims.bankAccount,
        status: expenseClaims.status,
        reviewedAt: expenseClaims.reviewedAt,
        decisionNote: expenseClaims.decisionNote,
        signatureId: expenseClaims.signatureId,
        createdAt: expenseClaims.createdAt,
        signedById: expenseClaims.signedById,
        treasurerSignatureDate: expenseClaims.treasurerSignatureDate,
        paidAt: expenseClaims.paidAt,
        pdfStorageKey: expenseClaims.pdfStorageKey,
        submitterName: authUsers.name,
        submitterEmail: authUsers.email,
      })
      .from(expenseClaims)
      .leftJoin(authUsers, join)
      .where(whereClause)
      .orderBy(desc(expenseClaims.createdAt))
      .limit(pageSize)
      .offset(offset);

  const [countRows, unpaidCountRows, paidCountRows, activeSigRows, initialItems] = await db.batch([
    db.select({ total: count() }).from(expenseClaims).leftJoin(authUsers, join).where(whereClause),
    db.select({ total: count() }).from(expenseClaims).where(isNull(expenseClaims.paidAt)),
    db.select({ total: count() }).from(expenseClaims).where(isNotNull(expenseClaims.paidAt)),
    db
      .select({
        id: expenseSignatures.id,
        name: expenseSignatures.name,
        scale: expenseSignatures.scale,
      })
      .from(expenseSignatures)
      .where(eq(expenseSignatures.isActive, true))
      .orderBy(desc(expenseSignatures.updatedAt))
      .limit(1),
    buildItemsQuery((requestedPage - 1) * pageSize),
  ]);

  const totalCount = Number(countRows[0]?.total ?? 0);
  const unpaidCount = Number(unpaidCountRows[0]?.total ?? 0);
  const paidCount = Number(paidCountRows[0]?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const rawItems =
    page === requestedPage || totalCount === 0
      ? initialItems
      : await buildItemsQuery((page - 1) * pageSize);

  const items = rawItems.map((item) => ({
    ...item,
    stage: getExpenseStage(item),
  }));

  return {
    items,
    totalCount,
    page,
    pageSize,
    totalPages,
    counts: {
      unpaid: unpaidCount,
      paid: paidCount,
      all: unpaidCount + paidCount,
    },
    activeSignature: activeSigRows[0] ?? null,
  };
}

export async function listExpenseClaimsForReviewPage(
  env: PlatformEnv,
  requestedPage = 1,
  pageSize = 50,
) {
  if (!getAssociationConfig(env).features.expenses) {
    return { claims: [], totalCount: 0, page: 1, pageSize, totalPages: 1 };
  }
  const db = createDb(env.DB);
  const safeRequestedPage = Math.max(1, requestedPage);
  const buildClaimsQuery = (offset: number) =>
    db
      .select({
        id: expenseClaims.id,
        recipientName: expenseClaims.recipientName,
        description: expenseClaims.description,
        amountCents: expenseClaims.amountCents,
        paymentMethod: expenseClaims.paymentMethod,
        bankAccount: expenseClaims.bankAccount,
        status: expenseClaims.status,
        createdAt: expenseClaims.createdAt,
        signedById: expenseClaims.signedById,
        treasurerSignatureDate: expenseClaims.treasurerSignatureDate,
        paidAt: expenseClaims.paidAt,
        submitterName: authUsers.name,
        submitterEmail: authUsers.email,
      })
      .from(expenseClaims)
      .leftJoin(authUsers, eq(authUsers.id, expenseClaims.submittedById))
      .orderBy(desc(expenseClaims.createdAt))
      .limit(pageSize)
      .offset(offset);
  const [countRows, initialClaims] = await db.batch([
    db.select({ total: count() }).from(expenseClaims),
    buildClaimsQuery((safeRequestedPage - 1) * pageSize),
  ]);
  const totalCount = Number(countRows[0]?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(safeRequestedPage, totalPages);
  const claims =
    page === safeRequestedPage || totalCount === 0
      ? initialClaims
      : await buildClaimsQuery((page - 1) * pageSize);
  return { claims, totalCount, page, pageSize, totalPages };
}

// ============================================================================
// Treasurer Signatures
// ============================================================================

export async function listExpenseSignaturesAdmin(env: PlatformEnv) {
  if (!getAssociationConfig(env).features.expenses) {
    return [];
  }
  const db = createDb(env.DB);
  const [signatures, usageRows] = await db.batch([
    db
      .select({
        id: expenseSignatures.id,
        name: expenseSignatures.name,
        storageKey: expenseSignatures.storageKey,
        scale: expenseSignatures.scale,
        isActive: expenseSignatures.isActive,
        createdById: expenseSignatures.createdById,
        createdByName: authUsers.name,
        createdAt: expenseSignatures.createdAt,
        updatedAt: expenseSignatures.updatedAt,
      })
      .from(expenseSignatures)
      .leftJoin(authUsers, eq(authUsers.id, expenseSignatures.createdById))
      .orderBy(desc(expenseSignatures.isActive), desc(expenseSignatures.createdAt)),
    db
      .select({
        signatureId: expenseClaims.signatureId,
        claimCount: count(),
      })
      .from(expenseClaims)
      .where(isNotNull(expenseClaims.signatureId))
      .groupBy(expenseClaims.signatureId),
  ]);

  const countBySig = new Map<string, number>();
  for (const row of usageRows) {
    if (row.signatureId) {
      countBySig.set(row.signatureId, Number(row.claimCount ?? 0));
    }
  }

  const hasB2Creds = Boolean(env.B2_ACCESS_KEY_ID && env.B2_SECRET_ACCESS_KEY);
  return Promise.all(
    signatures.map(async (sig) => ({
      ...sig,
      claimCount: countBySig.get(sig.id) ?? 0,
      imageUrl:
        hasB2Creds && isSafeStorageKey(sig.storageKey, "expenses/signatures/")
          ? await createPresignedDownloadUrl(env, sig.storageKey, 300)
          : null,
    })),
  );
}

export async function getExpenseSignatureAdmin(env: PlatformEnv, signatureId: string) {
  if (!getAssociationConfig(env).features.expenses) {
    return null;
  }
  const db = createDb(env.DB);
  const [sigRows, usageRows] = await db.batch([
    db
      .select({
        id: expenseSignatures.id,
        name: expenseSignatures.name,
        storageKey: expenseSignatures.storageKey,
        scale: expenseSignatures.scale,
        isActive: expenseSignatures.isActive,
        createdById: expenseSignatures.createdById,
        createdByName: authUsers.name,
        createdAt: expenseSignatures.createdAt,
        updatedAt: expenseSignatures.updatedAt,
      })
      .from(expenseSignatures)
      .leftJoin(authUsers, eq(authUsers.id, expenseSignatures.createdById))
      .where(eq(expenseSignatures.id, signatureId))
      .limit(1),
    db
      .select({ total: count() })
      .from(expenseClaims)
      .where(eq(expenseClaims.signatureId, signatureId)),
  ]);
  const sig = sigRows[0];
  if (!sig) return null;
  const hasB2Creds = Boolean(env.B2_ACCESS_KEY_ID && env.B2_SECRET_ACCESS_KEY);
  return {
    ...sig,
    claimCount: Number(usageRows[0]?.total ?? 0),
    imageUrl:
      hasB2Creds && isSafeStorageKey(sig.storageKey, "expenses/signatures/")
        ? await createPresignedDownloadUrl(env, sig.storageKey, 300)
        : null,
  };
}

export async function createExpenseSignatureAdmin(
  env: PlatformEnv,
  actorId: string,
  rawInput: ExpenseSignatureCreateInput,
): Promise<
  | { ok: true; signatureId: string }
  | {
      ok: false;
      code:
        | "expenses_disabled"
        | "invalid_storage_key"
        | "duplicate_storage_key"
        | "signature_not_found"
        | "signature_too_large"
        | "signature_verification_failed";
    }
> {
  if (!getAssociationConfig(env).features.expenses) {
    return { ok: false, code: "expenses_disabled" };
  }
  const input = ExpenseSignatureCreateSchema.parse(rawInput);
  if (!isSafeStorageKey(input.storageKey, "expenses/signatures/")) {
    return { ok: false, code: "invalid_storage_key" };
  }

  if (canUsePrivateB2(env)) {
    let head: Awaited<ReturnType<typeof headMediaObject>>;
    try {
      head = await headMediaObject(env, "private", input.storageKey);
    } catch {
      return { ok: false, code: "signature_verification_failed" };
    }
    if (!head) {
      return { ok: false, code: "signature_not_found" };
    }
    if (head.contentLength === null || head.contentLength <= 0) {
      return { ok: false, code: "signature_not_found" };
    }
    if (head.contentLength > MAX_SIGNATURE_BYTES) {
      return { ok: false, code: "signature_too_large" };
    }
  }

  const db = createDb(env.DB);
  const now = new Date();
  const signatureId = crypto.randomUUID();

  try {
    const insertStmt = db.insert(expenseSignatures).values({
      id: signatureId,
      name: input.name,
      storageKey: input.storageKey,
      scale: input.scale,
      isActive: input.isActive,
      createdById: actorId,
      createdAt: now,
      updatedAt: now,
    });
    if (input.isActive) {
      await db.batch([
        db
          .update(expenseSignatures)
          .set({ isActive: false, updatedAt: now })
          .where(eq(expenseSignatures.isActive, true)),
        insertStmt,
      ]);
    } else {
      await insertStmt;
    }
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "duplicate_storage_key" };
    }
    throw error;
  }

  await writeExpenseAuditLog(env, {
    actorUserId: actorId,
    action: "expenses.signature.created",
    targetType: "expense_signature",
    targetId: signatureId,
    summary: `Treasurer signature created: ${input.name}`,
    details: { scale: input.scale, isActive: input.isActive },
  });

  return { ok: true, signatureId };
}

export async function updateExpenseSignatureAdmin(
  env: PlatformEnv,
  signatureId: string,
  actorId: string,
  rawInput: ExpenseSignatureUpdateInput,
): Promise<
  | { ok: true }
  | {
      ok: false;
      code:
        | "expenses_disabled"
        | "not_found"
        | "signature_in_use"
        | "invalid_storage_key"
        | "duplicate_storage_key"
        | "signature_not_found"
        | "signature_too_large"
        | "signature_verification_failed";
    }
> {
  if (!getAssociationConfig(env).features.expenses) {
    return { ok: false, code: "expenses_disabled" };
  }
  const input = ExpenseSignatureUpdateSchema.parse(rawInput);
  const db = createDb(env.DB);
  const [existingRows, usageRows] = await db.batch([
    db.select().from(expenseSignatures).where(eq(expenseSignatures.id, signatureId)).limit(1),
    db
      .select({ total: count() })
      .from(expenseClaims)
      .where(eq(expenseClaims.signatureId, signatureId)),
  ]);
  const existing = existingRows[0];
  if (!existing) {
    return { ok: false, code: "not_found" };
  }
  const claimCount = Number(usageRows[0]?.total ?? 0);
  const nextStorageKey = input.storageKey?.trim() || existing.storageKey;
  const imageChanged = nextStorageKey !== existing.storageKey;
  const scaleChanged = input.scale !== existing.scale;

  if (claimCount > 0 && (imageChanged || scaleChanged)) {
    return { ok: false, code: "signature_in_use" };
  }

  if (imageChanged) {
    if (!isSafeStorageKey(nextStorageKey, "expenses/signatures/")) {
      return { ok: false, code: "invalid_storage_key" };
    }
    if (canUsePrivateB2(env)) {
      let head: Awaited<ReturnType<typeof headMediaObject>>;
      try {
        head = await headMediaObject(env, "private", nextStorageKey);
      } catch {
        return { ok: false, code: "signature_verification_failed" };
      }
      if (!head || head.contentLength === null || head.contentLength <= 0) {
        return { ok: false, code: "signature_not_found" };
      }
      if (head.contentLength > MAX_SIGNATURE_BYTES) {
        return { ok: false, code: "signature_too_large" };
      }
    }
  }

  const now = new Date();
  const notInUseGuard = sql`NOT EXISTS (SELECT 1 FROM ${expenseClaims} WHERE ${expenseClaims.signatureId} = ${signatureId})`;
  const updateWhere =
    imageChanged || scaleChanged
      ? and(eq(expenseSignatures.id, signatureId), notInUseGuard)
      : eq(expenseSignatures.id, signatureId);
  const updateStmt = db
    .update(expenseSignatures)
    .set({
      name: input.name,
      storageKey: nextStorageKey,
      scale: input.scale,
      isActive: input.isActive,
      updatedAt: now,
    })
    .where(updateWhere)
    .returning({ id: expenseSignatures.id });

  let updatedRows: Array<{ id: string }>;
  try {
    if (input.isActive) {
      const deactivateWhere =
        imageChanged || scaleChanged
          ? and(
              eq(expenseSignatures.isActive, true),
              ne(expenseSignatures.id, signatureId),
              notInUseGuard,
            )
          : and(eq(expenseSignatures.isActive, true), ne(expenseSignatures.id, signatureId));
      const [, updated] = await db.batch([
        db
          .update(expenseSignatures)
          .set({ isActive: false, updatedAt: now })
          .where(deactivateWhere),
        updateStmt,
      ]);
      updatedRows = updated;
    } else {
      updatedRows = await updateStmt;
    }
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return { ok: false, code: "duplicate_storage_key" };
    }
    throw error;
  }

  if (updatedRows.length === 0) {
    return { ok: false, code: imageChanged || scaleChanged ? "signature_in_use" : "not_found" };
  }

  if (imageChanged) {
    await deletePrivateObjectBestEffort(
      env,
      "expenses/signatures/",
      existing.storageKey,
      signatureId,
    );
  }

  await writeExpenseAuditLog(env, {
    actorUserId: actorId,
    action: "expenses.signature.updated",
    targetType: "expense_signature",
    targetId: signatureId,
    summary: `Treasurer signature updated: ${input.name}`,
    details: { scale: input.scale, isActive: input.isActive, imageChanged },
  });

  return { ok: true };
}

export async function deleteExpenseSignatureAdmin(
  env: PlatformEnv,
  signatureId: string,
  actorId: string,
): Promise<
  { ok: true } | { ok: false; code: "expenses_disabled" | "not_found" | "signature_in_use" }
> {
  if (!getAssociationConfig(env).features.expenses) {
    return { ok: false, code: "expenses_disabled" };
  }
  const db = createDb(env.DB);
  const [existingRows, usageRows] = await db.batch([
    db.select().from(expenseSignatures).where(eq(expenseSignatures.id, signatureId)).limit(1),
    db
      .select({ total: count() })
      .from(expenseClaims)
      .where(eq(expenseClaims.signatureId, signatureId)),
  ]);
  const existing = existingRows[0];
  if (!existing) {
    return { ok: false, code: "not_found" };
  }
  if (Number(usageRows[0]?.total ?? 0) > 0) {
    return { ok: false, code: "signature_in_use" };
  }

  try {
    const deleted = await db
      .delete(expenseSignatures)
      .where(eq(expenseSignatures.id, signatureId))
      .returning({ id: expenseSignatures.id });
    if (deleted.length === 0) {
      return { ok: false, code: "not_found" };
    }
  } catch {
    // Foreign key restrict catches any concurrent signing race.
    return { ok: false, code: "signature_in_use" };
  }

  await deletePrivateObjectBestEffort(
    env,
    "expenses/signatures/",
    existing.storageKey,
    signatureId,
  );

  await writeExpenseAuditLog(env, {
    actorUserId: actorId,
    action: "expenses.signature.deleted",
    targetType: "expense_signature",
    targetId: signatureId,
    summary: `Treasurer signature deleted: ${existing.name}`,
  });

  return { ok: true };
}

export async function renderExpenseSignaturePreviewPdf(
  env: PlatformEnv,
  params: {
    signatureId?: string;
    storageKey?: string;
    scale?: number;
    signedByName?: string | null;
  },
): Promise<Uint8Array | null> {
  if (!getAssociationConfig(env).features.expenses) {
    return null;
  }
  const db = createDb(env.DB);
  let effectiveKey = params.storageKey?.trim() || "";
  let effectiveScale = params.scale ?? DEFAULT_SIGNATURE_SCALE;

  if (params.signatureId) {
    const rows = await db
      .select()
      .from(expenseSignatures)
      .where(eq(expenseSignatures.id, params.signatureId))
      .limit(1);
    const sig = rows[0];
    if (!sig) return null;
    if (!effectiveKey) effectiveKey = sig.storageKey;
    if (params.scale === undefined) effectiveScale = sig.scale;
  }

  effectiveScale = Math.min(MAX_SIGNATURE_SCALE, Math.max(MIN_SIGNATURE_SCALE, effectiveScale));
  const signatureImage =
    effectiveKey && isSafeStorageKey(effectiveKey, "expenses/signatures/")
      ? await loadSignatureImageFromB2(env, effectiveKey, effectiveScale)
      : null;

  const association = getAssociationConfig(env);
  return generateSampleExpenseSignaturePdf({
    associationName: association.fullName,
    signedByName: params.signedByName ?? undefined,
    signatureImage,
    formLogo: resolveExpenseFormLogo(association),
    pdfText: association.expensesPdf?.text,
  });
}
