import { eq } from "drizzle-orm";
import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { expenseClaims } from "../schema";
import {
  type ExpensePaidInput,
  ExpensePaidInputSchema,
  parseIsoDateNotFuture,
} from "../validation";
import { buildConditionalExpenseAuditLogStmt } from "./shared";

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

  const now = new Date();
  const paidAtMs = paidAt.getTime();
  const [updateResult] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE expense_claims
       SET paid_at = ?
       WHERE id = ?
         AND paid_at IS NULL
         AND (treasurer_signature_date IS NOT NULL OR signed_by_id IS NOT NULL)`,
    ).bind(paidAtMs, claimId),
    buildConditionalExpenseAuditLogStmt(
      env,
      {
        actorUserId: actorId,
        action: "expenses.claim.paid",
        targetType: "expense_claim",
        targetId: claimId,
        summary: `Expense claim marked paid (${parsed.data.paidDate})`,
        details: { paidDate: parsed.data.paidDate },
        now,
      },
      "EXISTS (SELECT 1 FROM expense_claims WHERE id = ? AND paid_at = ?)",
      [claimId, paidAtMs],
    ),
  ]);

  if (!updateResult?.meta?.changes) {
    const latest = await db.query.expenseClaims.findFirst({ where: eq(expenseClaims.id, claimId) });
    if (!latest) return { ok: false, code: "not_found" };
    if (latest.paidAt !== null) return { ok: false, code: "already_paid" };
    return { ok: false, code: "not_signed" };
  }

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

  const now = new Date();
  const [updateResult] = await env.DB.batch([
    env.DB.prepare(
      `UPDATE expense_claims
       SET paid_at = NULL
       WHERE id = ? AND paid_at IS NOT NULL`,
    ).bind(claimId),
    buildConditionalExpenseAuditLogStmt(
      env,
      {
        actorUserId: actorId,
        action: "expenses.claim.unpaid",
        targetType: "expense_claim",
        targetId: claimId,
        summary: "Payment undone on expense claim",
        now,
      },
      "EXISTS (SELECT 1 FROM expense_claims WHERE id = ? AND paid_at IS NULL)",
      [claimId],
    ),
  ]);

  if (!updateResult?.meta?.changes) {
    return { ok: false, code: "not_paid" };
  }

  return { ok: true };
}
