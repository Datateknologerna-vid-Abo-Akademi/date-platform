import { and, count, desc, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
import { user as authUsers } from "@/platform/auth/schema";
import { createDb } from "@/platform/database";
import { getAssociationConfig, type PlatformEnv } from "@/platform/env";
import { expenseClaims, expenseReceipts, expenseSignatures } from "../schema";
import { type ExpenseStage, getExpenseStage } from "../validation";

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
