import { and, count, desc, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
import { user as authUsers } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { normalizePagination, runBatchedPaginatedQuery } from "@/platform/database/pagination";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { expenseClaims, expenseReceipts, expenseSignatures } from "../schema";
import { type ExpenseStage, getExpenseStage } from "../validation";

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
  const buildClaimsQuery = (limit: number, offset: number) =>
    db
      .select()
      .from(expenseClaims)
      .where(eq(expenseClaims.submittedById, userId))
      .orderBy(desc(expenseClaims.createdAt))
      .limit(limit)
      .offset(offset);
  const result = await runBatchedPaginatedQuery({
    page: requestedPage,
    pageSize,
    defaultPageSize: 50,
    maxPageSize: Math.max(pageSize, 100),
    fetchInitial: async ({ limit, offset }) => {
      const [countRows, items] = await db.batch([
        db
          .select({ total: count() })
          .from(expenseClaims)
          .where(eq(expenseClaims.submittedById, userId)),
        buildClaimsQuery(limit, offset),
      ]);
      return { totalCount: Number(countRows[0]?.total ?? 0), items };
    },
    fetchPage: ({ limit, offset }) => buildClaimsQuery(limit, offset),
  });
  return {
    claims: result.items,
    totalCount: result.totalCount,
    page: result.page,
    pageSize: result.pageSize,
    totalPages: result.totalPages,
  };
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
  const { pageSize } = normalizePagination(params);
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
  const buildItemsQuery = (limit: number, offset: number) =>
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
      .limit(limit)
      .offset(offset);

  let unpaidCount = 0;
  let paidCount = 0;
  let activeSignature: { id: string; name: string; scale: number } | null = null;
  const result = await runBatchedPaginatedQuery({
    ...params,
    fetchInitial: async ({ limit, offset }) => {
      const [countRows, unpaidCountRows, paidCountRows, activeSigRows, items] = await db.batch([
        db
          .select({ total: count() })
          .from(expenseClaims)
          .leftJoin(authUsers, join)
          .where(whereClause),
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
        buildItemsQuery(limit, offset),
      ]);
      unpaidCount = Number(unpaidCountRows[0]?.total ?? 0);
      paidCount = Number(paidCountRows[0]?.total ?? 0);
      activeSignature = activeSigRows[0] ?? null;
      return { totalCount: Number(countRows[0]?.total ?? 0), items };
    },
    fetchPage: ({ limit, offset }) => buildItemsQuery(limit, offset),
  });

  return {
    ...result,
    items: result.items.map((item) => ({
      ...item,
      stage: getExpenseStage(item),
    })),
    counts: {
      unpaid: unpaidCount,
      paid: paidCount,
      all: unpaidCount + paidCount,
    },
    activeSignature,
  };
}
