import type { SupportedLocale } from "@associations/schema";
import { useRouter } from "@tanstack/react-router";
import { translateAdminPhrase } from "@/features/admin/copy";
import { ExpenseStepPanel } from "@/features/expenses/components/ExpenseStepPanel";
import {
  bulkDecideExpenseClaimsFn,
  bulkMarkExpenseClaimsPaidFn,
  bulkSignExpenseClaimsFn,
  decideExpenseClaimFn,
  markExpenseClaimPaidFn,
  signExpenseClaimFn,
} from "@/features/expenses/server-fns";
import {
  type ActiveExpenseStep,
  type ExpenseListNotice,
  formatBulkExpenseSummary,
} from "./expenses-admin-types";

export function ExpenseListStepPanel({
  activeStep,
  activeSignatureName,
  currentArchive,
  locale,
  busy,
  onBusyChange,
  onNotice,
  onClose,
  onClearSelection,
}: {
  activeStep: ActiveExpenseStep;
  activeSignatureName: string | null;
  currentArchive: "unpaid" | "paid" | "all";
  locale: SupportedLocale;
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
  onNotice: (notice: ExpenseListNotice | null) => void;
  onClose: () => void;
  onClearSelection: () => void;
}) {
  const router = useRouter();

  async function handleStepDecision(params: {
    decision: "approved" | "rejected";
    decisionDate: string;
    decisionNote: string;
  }) {
    onBusyChange(true);
    onNotice(null);
    try {
      if (activeStep.isBulk) {
        const res = await bulkDecideExpenseClaimsFn({
          data: { claimIds: activeStep.target.ids, ...params },
        });
        if (!res.ok) {
          onNotice({ tone: "error", message: "Could not record the decision." });
          return;
        }
        onClose();
        onClearSelection();
        await router.invalidate();
        onNotice({
          tone: "success",
          message: formatBulkExpenseSummary(
            locale,
            params.decision === "approved"
              ? translateAdminPhrase("Approve")
              : translateAdminPhrase("Reject"),
            res.updatedCount,
            res.skippedCount,
          ),
        });
      } else {
        const claimId = activeStep.target.ids[0];
        if (!claimId) return;
        const res = await decideExpenseClaimFn({ data: { claimId, ...params } });
        if (!res.ok) {
          const msg =
            res.code === "self_approval_forbidden"
              ? "You cannot approve an expense claim you submitted yourself."
              : res.code === "rejection_note_required"
                ? "Enter a reason when rejecting a claim."
                : res.code === "invalid_decision_date"
                  ? "Enter a valid decision date (not in the future)."
                  : "Could not record the decision on this claim.";
          onNotice({ tone: "error", message: msg });
          return;
        }
        onClose();
        await router.invalidate();
        onNotice({
          tone: "success",
          message: params.decision === "approved" ? "Claim approved." : "Claim rejected.",
        });
      }
    } finally {
      onBusyChange(false);
    }
  }

  async function handleStepSign() {
    onBusyChange(true);
    onNotice(null);
    try {
      if (activeStep.isBulk) {
        const res = await bulkSignExpenseClaimsFn({
          data: { claimIds: activeStep.target.ids },
        });
        if (
          res.updatedCount === 0 &&
          res.skipped.some((entry) => entry.code === "no_active_signature")
        ) {
          onNotice({
            tone: "error",
            message:
              "No active treasurer signature is configured. Upload and activate a signature before signing claims.",
          });
          return;
        }
        onClose();
        onClearSelection();
        await router.invalidate();
        onNotice({
          tone: "success",
          message: formatBulkExpenseSummary(
            locale,
            translateAdminPhrase("Sign"),
            res.updatedCount,
            res.skippedCount,
          ),
        });
      } else {
        const claimId = activeStep.target.ids[0];
        if (!claimId) return;
        const res = await signExpenseClaimFn({ data: { claimId } });
        if (!res.ok) {
          const msg =
            res.code === "no_active_signature"
              ? "No active treasurer signature is configured. Upload and activate a signature before signing claims."
              : res.code === "self_sign_forbidden"
                ? "You cannot sign an expense claim you submitted yourself."
                : res.code === "not_approved"
                  ? "Approve the expense claim before signing it."
                  : res.code === "pdf_upload_failed"
                    ? "Could not store the signed PDF. Please try again."
                    : "Could not sign the expense claim.";
          onNotice({ tone: "error", message: msg });
          return;
        }
        onClose();
        await router.invalidate();
        onNotice({ tone: "success", message: "Claim signed." });
      }
    } finally {
      onBusyChange(false);
    }
  }

  async function handleStepPaid(params: { paidDate: string }) {
    onBusyChange(true);
    onNotice(null);
    try {
      if (activeStep.isBulk) {
        const res = await bulkMarkExpenseClaimsPaidFn({
          data: { claimIds: activeStep.target.ids, paidDate: params.paidDate },
        });
        if (!res.ok) {
          onNotice({ tone: "error", message: "Enter a valid payment date (not in the future)." });
          return;
        }
        onClose();
        onClearSelection();
        await router.invalidate();
        onNotice({
          tone: "success",
          message: formatBulkExpenseSummary(
            locale,
            translateAdminPhrase("Mark paid"),
            res.updatedCount,
            res.skippedCount,
          ),
          showPaidArchiveLink: currentArchive === "unpaid" && res.updatedCount > 0,
        });
      } else {
        const claimId = activeStep.target.ids[0];
        if (!claimId) return;
        const res = await markExpenseClaimPaidFn({
          data: { claimId, paidDate: params.paidDate },
        });
        if (!res.ok) {
          const msg =
            res.code === "not_signed"
              ? "Sign the claim before marking it paid."
              : res.code === "invalid_paid_date"
                ? "Enter a valid payment date (not in the future)."
                : "Could not mark the claim as paid.";
          onNotice({ tone: "error", message: msg });
          return;
        }
        onClose();
        await router.invalidate();
        onNotice({
          tone: "success",
          message: "Claim marked paid and moved to the paid archive.",
          showPaidArchiveLink: currentArchive === "unpaid",
        });
      }
    } finally {
      onBusyChange(false);
    }
  }

  return (
    <ExpenseStepPanel
      action={activeStep.action}
      target={activeStep.target}
      activeSignatureName={activeSignatureName}
      busy={busy}
      onCancel={onClose}
      onSubmitDecision={handleStepDecision}
      onSubmitSign={handleStepSign}
      onSubmitPaid={handleStepPaid}
    />
  );
}
