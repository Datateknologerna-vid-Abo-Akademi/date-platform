import { inArray } from "drizzle-orm";
import { chunkGdprValues, type GdprExportContext } from "@/platform/gdpr/types";
import { expenseClaims } from "./schema";

export interface GdprExpenseClaimRow {
  id: string;
  recipientName: string;
  amountCents: number;
  status: string;
  createdAt: Date;
}

export async function exportExpensesGdprData(
  ctx: GdprExportContext,
): Promise<GdprExpenseClaimRow[]> {
  const userIdChunks = chunkGdprValues(ctx.subject.userIds, 50);
  if (userIdChunks.length === 0) return [];

  const results = await Promise.all(
    userIdChunks.map((chunk) =>
      ctx.db
        .select({
          id: expenseClaims.id,
          recipientName: expenseClaims.recipientName,
          amountCents: expenseClaims.amountCents,
          status: expenseClaims.status,
          createdAt: expenseClaims.createdAt,
        })
        .from(expenseClaims)
        .where(inArray(expenseClaims.submittedById, chunk)),
    ),
  );
  return results.flat();
}
