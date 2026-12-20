import type { SupportedLocale } from "@associations/schema";
import type {
  ExpenseStepAction,
  ExpenseStepTarget,
} from "@/features/expenses/components/ExpenseStepPanel";
import type {
  getExpenseClaimFn,
  listExpenseClaimsForReviewAdminPageFn,
} from "@/features/expenses/server-fns";
import type { ExpenseStage } from "@/features/expenses/validation";

export type ExpensesSearch = {
  q?: string;
  archive?: "paid" | "all";
  stage?: ExpenseStage;
  status?: "pending" | "approved" | "rejected";
  signed?: "signed" | "unsigned";
  page?: number;
};

export type ExpenseDirectory = Awaited<ReturnType<typeof listExpenseClaimsForReviewAdminPageFn>>;

export type ExpenseListPermissions = {
  canReview: boolean;
  canSign: boolean;
  canMarkPaid: boolean;
};

export type ActiveExpenseStep = {
  action: ExpenseStepAction;
  target: ExpenseStepTarget;
  isBulk: boolean;
};

export type ExpenseListNotice = {
  tone: "success" | "error";
  message: string;
  showPaidArchiveLink?: boolean;
};

type ClaimDetailResult = Awaited<ReturnType<typeof getExpenseClaimFn>>;

export type ClaimDetailData = Extract<ClaimDetailResult, { status: "ok" }> & {
  permissions: {
    canReview: boolean;
    canChange: boolean;
    canSign: boolean;
    canMarkPaid: boolean;
    canDelete: boolean;
  };
};

export type ClaimDraft = {
  recipientName: string;
  description: string;
  amountEur: string;
  paymentMethod: "bank" | "cash";
  bankAccount: string;
  decisionNote: string;
};

export function formatBulkExpenseSummary(
  locale: SupportedLocale,
  actionLabel: string,
  updatedCount: number,
  skippedCount: number,
): string {
  if (locale === "sv") {
    return skippedCount > 0
      ? `${actionLabel}: ${updatedCount} uppdaterade, ${skippedCount} hoppades över (fel skede eller egna utlägg).`
      : `${actionLabel}: ${updatedCount} uppdaterade.`;
  }
  if (locale === "fi") {
    return skippedCount > 0
      ? `${actionLabel}: ${updatedCount} päivitetty, ${skippedCount} ohitettu (väärä vaihe tai oma hakemus).`
      : `${actionLabel}: ${updatedCount} päivitetty.`;
  }
  return skippedCount > 0
    ? `${actionLabel}: ${updatedCount} updated, ${skippedCount} skipped (not in eligible stage or self-submitted).`
    : `${actionLabel}: ${updatedCount} updated.`;
}
