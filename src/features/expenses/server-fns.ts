import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { user } from "@/platform/auth/schema";
import {
  getCurrentActor,
  requireAnyPermission,
  requirePermission,
  UnauthorizedError,
} from "@/platform/auth/session";
import { createDb } from "@/platform/database";
import { getAssociationConfig, getEnv, resolveTrustedSiteOrigin } from "@/platform/env";
import { canAccessAdmin, hasAnyPermission } from "@/platform/permissions";
import { bytesToBase64 } from "@/platform/security/encoding";
import {
  createPresignedDownloadUrl,
  getMediaObject,
  hasB2Credentials,
  isSafeStorageKey,
} from "@/platform/storage";
import { consumeVerifiedUpload } from "@/platform/storage/uploads";
import { expenseSignatures } from "./schema";
import {
  bulkDecideExpenseClaims,
  bulkMarkExpenseClaimsPaid,
  bulkSignExpenseClaims,
  createExpenseSignatureAdmin,
  decideExpenseClaim,
  deleteExpenseClaimAdmin,
  deleteExpenseSignatureAdmin,
  getActiveExpenseSignature,
  getExpenseClaimWithReceipts,
  getExpenseSignatureAdmin,
  listExpenseClaimsForMemberPage,
  listExpenseClaimsForReviewAdminPage,
  listExpenseSignaturesAdmin,
  markExpenseClaimPaid,
  renderExpenseClaimPdfForClaim,
  renderExpenseSignaturePreviewPdf,
  resetExpenseClaimToPending,
  signExpenseClaim,
  submitExpenseClaim,
  unpayExpenseClaim,
  unsignExpenseClaim,
  updateExpenseClaimAdmin,
  updateExpenseSignatureAdmin,
} from "./service";
import {
  ExpenseAdminUpdateSchema,
  ExpenseClaimInputSchema,
  ExpenseDecisionInputSchema,
  ExpensePaidInputSchema,
  ExpenseSignatureCreateSchema,
  ExpenseSignatureUpdateSchema,
  getExpenseStage,
  MAX_SIGNATURE_SCALE,
  MIN_SIGNATURE_SCALE,
} from "./validation";

const nativeFetchReference = globalThis.fetch;

export const listOwnExpenseClaimsPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) =>
    z.object({ page: z.number().int().min(1).optional() }).parse(input ?? {}),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const association = getAssociationConfig(env);
    if (!association.features.expenses) {
      return {
        enabled: false as const,
        claims: [],
        canReview: false as const,
        page: 1,
        pageSize: 50,
        totalCount: 0,
        totalPages: 1,
      };
    }
    const headers = getRequestHeaders();
    const current = await getCurrentActor(env, headers).catch(() => null);
    if (!current) {
      return {
        enabled: true as const,
        claims: null,
        canReview: false as const,
        page: 1,
        pageSize: 50,
        totalCount: 0,
        totalPages: 1,
      };
    }
    const canReview =
      canAccessAdmin(current.actor) &&
      hasAnyPermission(current.actor, [
        "expenses.claim.view",
        "expenses.claim.change",
        "expenses.claim.review",
        "expenses.claim.sign",
      ]);

    // Parity with PR #1285: public /expenses/ always shows only the logged-in member's own claims.
    // Board/treasurer review happens in /admin/expenses.
    const result = await listExpenseClaimsForMemberPage(env, current.actor.id, data.page ?? 1);
    return {
      enabled: true as const,
      canReview,
      page: result.page,
      pageSize: result.pageSize,
      totalCount: result.totalCount,
      totalPages: result.totalPages,
      claims: result.claims.map((claim) => ({
        id: claim.id,
        legacyId: claim.legacyId,
        recipientName: claim.recipientName,
        description: claim.description,
        amountCents: claim.amountCents,
        paymentMethod: claim.paymentMethod,
        status: claim.status,
        stage: getExpenseStage(claim),
        reviewedAt: claim.reviewedAt,
        paidAt: claim.paidAt,
        createdAt: claim.createdAt,
      })),
    };
  });

const ReceiptInputSchema = z.object({
  storageKey: z
    .string()
    .trim()
    .refine((value) => isSafeStorageKey(value, "expenses/receipts/"), {
      message: "Invalid receipt storage key.",
    }),
  sizeBytes: z.number().int().positive(),
});

const SubmitExpenseSchema = ExpenseClaimInputSchema.extend({
  receipts: z.array(ReceiptInputSchema).min(1).max(10),
});

export const checkExpenseSubmitAccessFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  if (!getAssociationConfig(env).features.expenses) {
    return { enabled: false as const, authenticated: false as const };
  }
  const current = await getCurrentActor(env, getRequestHeaders()).catch(() => null);
  return { enabled: true as const, authenticated: Boolean(current) };
});

export const submitExpenseClaimFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => SubmitExpenseSchema.parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const current = await getCurrentActor(env, headers);
    if (!current) {
      throw new UnauthorizedError();
    }
    const association = getAssociationConfig(env);
    const { receipts, ...claim } = data;
    const requireFinalized =
      hasB2Credentials(env) &&
      !(import.meta.env.MODE === "test" && globalThis.fetch === nativeFetchReference);
    if (requireFinalized) {
      for (const receipt of receipts) {
        const verified = await consumeVerifiedUpload(env, {
          scope: "expenses",
          storageKey: receipt.storageKey,
          expectedUserId: current.actor.id,
        });
        if (!verified.ok) {
          return { ok: false as const, code: "receipt_not_finalized" as const };
        }
      }
    }
    return submitExpenseClaim(env, current.actor.id, claim, receipts, {
      originUrl: resolveTrustedSiteOrigin(env, association.siteUrl),
    });
  });

export const getExpenseClaimFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ claimId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    if (!getAssociationConfig(env).features.expenses) {
      return { status: "disabled" as const };
    }
    const headers = getRequestHeaders();
    const current = await getCurrentActor(env, headers).catch(() => null);
    if (!current) {
      return { status: "login_required" as const };
    }
    const canReview =
      canAccessAdmin(current.actor) &&
      hasAnyPermission(current.actor, [
        "expenses.claim.view",
        "expenses.claim.change",
        "expenses.claim.review",
        "expenses.claim.sign",
      ]);
    const result = await getExpenseClaimWithReceipts(env, data.claimId);
    if (!result || (result.claim.submittedById !== current.actor.id && !canReview)) {
      return { status: "not_found" as const };
    }

    const userIds = Array.from(
      new Set(
        [result.claim.submittedById, result.claim.reviewedById, result.claim.signedById].filter(
          (id): id is string => Boolean(id),
        ),
      ),
    );
    const nameMap = new Map<string, string>();
    const db = createDb(env.DB);
    if (userIds.length > 0) {
      const users = await db
        .select({ id: user.id, name: user.name, username: user.username })
        .from(user)
        .where(inArray(user.id, userIds));
      for (const row of users) {
        nameMap.set(row.id, row.name || row.username || row.id);
      }
    }

    let signatureName: string | null = null;
    if (canReview && result.claim.signatureId) {
      const sigRows = await db
        .select({ name: expenseSignatures.name })
        .from(expenseSignatures)
        .where(eq(expenseSignatures.id, result.claim.signatureId))
        .limit(1);
      signatureName = sigRows[0]?.name ?? null;
    }

    const activeSignature = canReview ? await getActiveExpenseSignature(env) : null;

    const hasB2Creds = Boolean(env.B2_ACCESS_KEY_ID && env.B2_SECRET_ACCESS_KEY);
    const receipts = await Promise.all(
      result.receipts.map(async (receipt) => ({
        ...receipt,
        url:
          hasB2Creds && isSafeStorageKey(receipt.storageKey, "expenses/receipts/")
            ? await createPresignedDownloadUrl(env, receipt.storageKey, 300)
            : null,
      })),
    );

    return {
      status: "ok" as const,
      ...result,
      stage: getExpenseStage(result.claim),
      submittedByName: result.claim.submittedById
        ? (nameMap.get(result.claim.submittedById) ?? null)
        : null,
      reviewedByName: result.claim.reviewedById
        ? (nameMap.get(result.claim.reviewedById) ?? null)
        : null,
      signedByName: result.claim.signedById ? (nameMap.get(result.claim.signedById) ?? null) : null,
      signatureName,
      activeSignature: activeSignature
        ? { id: activeSignature.id, name: activeSignature.name, scale: activeSignature.scale }
        : null,
      receipts,
      canReview,
    };
  });

const ExpenseClaimReviewAdminListSchema = z.object({
  query: z.string().trim().max(200).optional(),
  archive: z.enum(["unpaid", "paid", "all"]).optional(),
  stage: z.enum(["all", "pending", "approved", "rejected", "signed", "paid"]).optional(),
  status: z.enum(["all", "pending", "approved", "rejected"]).optional(),
  signed: z.enum(["all", "signed", "unsigned"]).optional(),
  page: z.number().int().min(1).max(10_000).optional(),
  pageSize: z.number().int().min(1).max(100).optional(),
});

export const listExpenseClaimsForReviewAdminPageFn = createServerFn({ method: "GET" })
  .validator((input?: unknown) => ExpenseClaimReviewAdminListSchema.parse(input ?? {}))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requireAnyPermission(env, getRequestHeaders(), [
      "expenses.claim.view",
      "expenses.claim.change",
      "expenses.claim.review",
      "expenses.claim.sign",
    ]);
    return listExpenseClaimsForReviewAdminPage(env, data);
  });

export const reviewExpenseClaimFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        claimId: z.string().min(1),
        status: z.enum(["pending", "approved", "rejected"]),
        decisionNote: z.string().trim().max(2000).optional(),
      })
      .superRefine((data, ctx) => {
        if (data.status === "rejected" && !(data.decisionNote && data.decisionNote.length > 0)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["decisionNote"],
            message: "Rejection requires a reason.",
          });
        }
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const { actor } = await requireAnyPermission(env, headers, [
      "expenses.claim.review",
      "expenses.claim.change",
    ]);
    if (data.status === "pending") {
      return resetExpenseClaimToPending(env, data.claimId, actor.id);
    }
    const association = getAssociationConfig(env);
    return decideExpenseClaim(
      env,
      data.claimId,
      actor.id,
      {
        decision: data.status,
        decisionDate: new Date().toISOString().slice(0, 10),
        decisionNote: data.decisionNote ?? "",
      },
      { originUrl: resolveTrustedSiteOrigin(env, association.siteUrl) },
    );
  });

export const decideExpenseClaimFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    ExpenseDecisionInputSchema.and(z.object({ claimId: z.string().min(1) })).parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const { actor } = await requireAnyPermission(env, headers, [
      "expenses.claim.review",
      "expenses.claim.change",
    ]);
    const association = getAssociationConfig(env);
    return decideExpenseClaim(
      env,
      data.claimId,
      actor.id,
      {
        decision: data.decision,
        decisionDate: data.decisionDate,
        decisionNote: data.decisionNote,
      },
      { originUrl: resolveTrustedSiteOrigin(env, association.siteUrl) },
    );
  });

export const bulkDecideExpenseClaimsFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    ExpenseDecisionInputSchema.and(
      z.object({ claimIds: z.array(z.string().min(1)).min(1).max(100) }),
    ).parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const headers = getRequestHeaders();
    const { actor } = await requireAnyPermission(env, headers, [
      "expenses.claim.review",
      "expenses.claim.change",
    ]);
    const association = getAssociationConfig(env);
    return bulkDecideExpenseClaims(
      env,
      data.claimIds,
      actor.id,
      {
        decision: data.decision,
        decisionDate: data.decisionDate,
        decisionNote: data.decisionNote,
      },
      { originUrl: resolveTrustedSiteOrigin(env, association.siteUrl) },
    );
  });

export const resetExpenseClaimToPendingFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ claimId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requireAnyPermission(env, getRequestHeaders(), [
      "expenses.claim.review",
      "expenses.claim.change",
    ]);
    return resetExpenseClaimToPending(env, data.claimId, actor.id);
  });

export const signExpenseClaimFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ claimId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "expenses.claim.sign");
    const result = await signExpenseClaim(env, data.claimId, actor.id);
    if (!result.ok) {
      return result;
    }
    return { ok: true as const, pdfStorageKey: result.pdfStorageKey };
  });

export const bulkSignExpenseClaimsFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ claimIds: z.array(z.string().min(1)).min(1).max(100) }).parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "expenses.claim.sign");
    return bulkSignExpenseClaims(env, data.claimIds, actor.id);
  });

export const unsignExpenseClaimFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ claimId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "expenses.claim.sign");
    return unsignExpenseClaim(env, data.claimId, actor.id);
  });

export const markExpenseClaimPaidFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    ExpensePaidInputSchema.extend({ claimId: z.string().min(1) }).parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "expenses.claim.sign");
    return markExpenseClaimPaid(env, data.claimId, actor.id, { paidDate: data.paidDate });
  });

export const bulkMarkExpenseClaimsPaidFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    ExpensePaidInputSchema.extend({
      claimIds: z.array(z.string().min(1)).min(1).max(100),
    }).parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "expenses.claim.sign");
    return bulkMarkExpenseClaimsPaid(env, data.claimIds, actor.id, { paidDate: data.paidDate });
  });

export const unpayExpenseClaimFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ claimId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "expenses.claim.sign");
    return unpayExpenseClaim(env, data.claimId, actor.id);
  });

export const updateExpenseClaimAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    ExpenseAdminUpdateSchema.and(z.object({ claimId: z.string().min(1) })).parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "expenses.claim.change");
    const { claimId, ...claim } = data;
    return updateExpenseClaimAdmin(env, claimId, claim, actor.id);
  });

export const deleteExpenseClaimAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ claimId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(env, getRequestHeaders(), "expenses.claim.delete");
    return deleteExpenseClaimAdmin(env, data.claimId, actor.id);
  });

export const downloadExpensePdfFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ claimId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    if (!getAssociationConfig(env).features.expenses) {
      return null;
    }
    await requireAnyPermission(env, getRequestHeaders(), [
      "expenses.claim.view",
      "expenses.claim.change",
      "expenses.claim.review",
      "expenses.claim.sign",
    ]);
    const result = await getExpenseClaimWithReceipts(env, data.claimId);
    if (!result) {
      return null;
    }
    const hasB2Credentials = Boolean(env.B2_ACCESS_KEY_ID && env.B2_SECRET_ACCESS_KEY);
    const skipB2Read = import.meta.env.MODE === "test" && globalThis.fetch === nativeFetchReference;
    if (
      result.claim.pdfStorageKey &&
      isSafeStorageKey(result.claim.pdfStorageKey, "expenses/pdfs/") &&
      hasB2Credentials &&
      !skipB2Read
    ) {
      try {
        const storedResponse = await getMediaObject(env, "private", result.claim.pdfStorageKey);
        if (storedResponse) {
          const storedBytes = new Uint8Array(await storedResponse.arrayBuffer());
          if (storedBytes.byteLength > 0) {
            return { base64: bytesToBase64(storedBytes) };
          }
        }
      } catch {
        // Fall back to re-rendering if reading the stored PDF fails.
      }
    }
    const bytes = await renderExpenseClaimPdfForClaim(env, result.claim, result.receipts, {
      embedReceiptImages: true,
    });
    return bytes ? { base64: bytesToBase64(bytes) } : null;
  });

// ============================================================================
// Treasurer Signatures Admin Server Functions
// ============================================================================

export const listExpenseSignaturesAdminFn = createServerFn({ method: "GET" }).handler(async () => {
  const env = getEnv();
  await requirePermission(env, getRequestHeaders(), "expenses.signature.view");
  return listExpenseSignaturesAdmin(env);
});

export const getExpenseSignatureAdminFn = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ signatureId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    await requirePermission(env, getRequestHeaders(), "expenses.signature.view");
    return getExpenseSignatureAdmin(env, data.signatureId);
  });

export const createExpenseSignatureAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => ExpenseSignatureCreateSchema.parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(
      env,
      getRequestHeaders(),
      "expenses.signature.change",
    );
    const requireFinalized =
      hasB2Credentials(env) &&
      !(import.meta.env.MODE === "test" && globalThis.fetch === nativeFetchReference);
    if (requireFinalized) {
      const verified = await consumeVerifiedUpload(env, {
        scope: "expense_signatures",
        storageKey: data.storageKey,
        expectedUserId: actor.id,
      });
      if (!verified.ok) {
        return { ok: false as const, code: "signature_not_finalized" as const };
      }
    }
    return createExpenseSignatureAdmin(env, actor.id, data);
  });

export const updateExpenseSignatureAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    ExpenseSignatureUpdateSchema.extend({ signatureId: z.string().min(1) }).parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(
      env,
      getRequestHeaders(),
      "expenses.signature.change",
    );
    const { signatureId, ...rest } = data;
    const requireFinalized =
      hasB2Credentials(env) &&
      !(import.meta.env.MODE === "test" && globalThis.fetch === nativeFetchReference);
    if (requireFinalized && rest.storageKey) {
      const verified = await consumeVerifiedUpload(env, {
        scope: "expense_signatures",
        storageKey: rest.storageKey,
        expectedUserId: actor.id,
      });
      if (!verified.ok) {
        return { ok: false as const, code: "signature_not_finalized" as const };
      }
    }
    return updateExpenseSignatureAdmin(env, signatureId, actor.id, rest);
  });

export const deleteExpenseSignatureAdminFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ signatureId: z.string().min(1) }).parse(input))
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requirePermission(
      env,
      getRequestHeaders(),
      "expenses.signature.change",
    );
    return deleteExpenseSignatureAdmin(env, data.signatureId, actor.id);
  });

export const previewExpenseSignaturePdfFn = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        signatureId: z.string().min(1).optional(),
        storageKey: z.string().trim().optional(),
        scale: z.number().int().min(MIN_SIGNATURE_SCALE).max(MAX_SIGNATURE_SCALE).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const env = getEnv();
    const { actor } = await requireAnyPermission(env, getRequestHeaders(), [
      "expenses.signature.view",
      "expenses.signature.change",
    ]);
    const db = createDb(env.DB);
    const actorRows = await db
      .select({ name: user.name })
      .from(user)
      .where(eq(user.id, actor.id))
      .limit(1);
    const bytes = await renderExpenseSignaturePreviewPdf(env, {
      signatureId: data.signatureId,
      storageKey: data.storageKey,
      scale: data.scale,
      signedByName: actorRows[0]?.name || undefined,
    });
    return bytes ? { base64: bytesToBase64(bytes) } : null;
  });
