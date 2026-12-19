import { and, count, desc, eq, isNotNull, ne, sql } from "drizzle-orm";
import { user as authUsers } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { isUniqueConstraintError } from "@/platform/database/errors";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { createPresignedDownloadUrl, headMediaObject, isSafeStorageKey } from "@/platform/storage";
import { resolveExpenseFormLogo } from "../form-assets";
import { generateSampleExpenseSignaturePdf } from "../pdf";
import { expenseClaims, expenseSignatures } from "../schema";
import {
  DEFAULT_SIGNATURE_SCALE,
  type ExpenseSignatureCreateInput,
  ExpenseSignatureCreateSchema,
  type ExpenseSignatureUpdateInput,
  ExpenseSignatureUpdateSchema,
  MAX_SIGNATURE_BYTES,
  MAX_SIGNATURE_SCALE,
  MIN_SIGNATURE_SCALE,
} from "../validation";
import {
  canUsePrivateB2,
  deletePrivateObjectBestEffort,
  loadSignatureImageFromB2,
  writeExpenseAuditLog,
} from "./shared";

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
