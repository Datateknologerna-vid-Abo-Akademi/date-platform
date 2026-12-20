import { createFileRoute, Link, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowLeft, Download, Receipt } from "lucide-react";
import * as React from "react";
import {
  AdminDangerZone,
  AdminDeleteAction,
  AdminNotice,
  AdminPageHeader,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { translateAdminPhrase } from "@/features/admin/copy";
import { ExpenseClaimEditForm } from "@/features/expenses/admin/ExpenseClaimEditForm";
import { ExpenseClaimSummarySection } from "@/features/expenses/admin/ExpenseClaimSummarySection";
import {
  ExpenseClaimNextStepSection,
  ExpenseClaimUndoSection,
} from "@/features/expenses/admin/ExpenseClaimWorkflowPanels";
import type { ClaimDetailData } from "@/features/expenses/admin/expenses-admin-types";
import {
  type ExpenseStepAction,
  ExpenseStepPanel,
} from "@/features/expenses/components/ExpenseStepPanel";
import {
  decideExpenseClaimFn,
  deleteExpenseClaimAdminFn,
  downloadExpensePdfFn,
  getExpenseClaimFn,
  markExpenseClaimPaidFn,
  signExpenseClaimFn,
} from "@/features/expenses/server-fns";
import { expenseStageLabel, expenseStageTone } from "@/features/expenses/validation";
import { getActiveLocale } from "@/platform/i18n";

export const Route = createFileRoute("/admin/expenses/$claimId")({
  remountDeps: ({ params }) => params,
  loader: async ({ params, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    const canView =
      permissions.has("expenses.claim.view") ||
      permissions.has("expenses.claim.change") ||
      permissions.has("expenses.claim.review") ||
      permissions.has("expenses.claim.sign");
    if (!canView) return null;
    const result = await getExpenseClaimFn({ data: { claimId: params.claimId } });
    if (result.status !== "ok") throw notFound();
    return {
      ...result,
      permissions: {
        canReview:
          permissions.has("expenses.claim.review") || permissions.has("expenses.claim.change"),
        canChange: permissions.has("expenses.claim.change"),
        canSign: permissions.has("expenses.claim.sign"),
        canMarkPaid: permissions.has("expenses.claim.sign"),
        canDelete: permissions.has("expenses.claim.delete"),
      },
    };
  },
  component: AdminExpenseClaimPage,
  notFoundComponent: ExpenseClaimNotFound,
});

function ExpenseClaimNotFound() {
  return (
    <div className="admin-section p-8 text-center">
      <p className="text-sm font-semibold text-stone-900">Expense claim not found</p>
      <p className="mt-1 text-xs text-stone-500">
        This claim may have been removed or the link is out of date.
      </p>
      <Link to="/admin/expenses" className="admin-secondary-button mt-4">
        <ArrowLeft className="h-4 w-4" /> {translateAdminPhrase("All claims")}
      </Link>
    </div>
  );
}

function AdminExpenseClaimPage() {
  const data = Route.useLoaderData();
  if (!data) {
    return (
      <div className="space-y-5">
        <AdminNotice tone="error">
          {translateAdminPhrase("You do not have permission to view expense claims.")}
        </AdminNotice>
      </div>
    );
  }
  return <ExpenseClaimDetailView data={data} />;
}

function ExpenseClaimDetailView({ data }: { data: ClaimDetailData }) {
  const { claim, permissions, stage } = data;
  const router = useRouter();
  const navigate = useNavigate();
  const locale = getActiveLocale();
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [activeStep, setActiveStep] = React.useState<ExpenseStepAction | null>(null);

  const isPaid = claim.paidAt !== null;
  const isSigned = claim.signedById !== null || claim.treasurerSignatureDate !== null;
  const isDecided = claim.status === "approved" || claim.status === "rejected";

  async function submitDecision(params: {
    decision: "approved" | "rejected";
    decisionDate: string;
    decisionNote: string;
  }) {
    setNotice(null);
    setError(null);
    setBusy(true);
    try {
      const result = await decideExpenseClaimFn({
        data: { claimId: claim.id, ...params },
      });
      if (!result.ok) {
        if (result.code === "self_approval_forbidden") {
          setError("You cannot approve an expense claim you submitted yourself.");
        } else if (result.code === "rejection_note_required") {
          setError("Enter a reason when rejecting a claim.");
        } else if (result.code === "invalid_decision_date") {
          setError("Enter a valid decision date (not in the future).");
        } else if (result.code === "signed_claim_locked" || result.code === "paid_claim_locked") {
          setError("This claim is locked and must be unlocked in reverse order first.");
        } else if (result.code === "not_pending") {
          setError("This claim already has a recorded decision.");
        } else {
          setError("Could not update the expense claim.");
        }
        return;
      }
      setActiveStep(null);
      await router.invalidate();
      setNotice({
        tone: "success",
        message: params.decision === "approved" ? "Claim approved." : "Claim rejected.",
      });
    } catch {
      setError("Could not update the expense claim.");
    } finally {
      setBusy(false);
    }
  }

  async function submitSign() {
    setNotice(null);
    setError(null);
    setBusy(true);
    try {
      const result = await signExpenseClaimFn({ data: { claimId: claim.id } });
      if (!result.ok) {
        if (result.code === "no_active_signature") {
          setError(
            "No active treasurer signature is configured. Upload and activate a signature before signing claims.",
          );
        } else if (result.code === "self_sign_forbidden") {
          setError("You cannot sign an expense claim you submitted yourself.");
        } else if (result.code === "not_approved") {
          setError("Approve the expense claim before signing it.");
        } else if (result.code === "already_signed") {
          setError("This claim has already been signed.");
        } else if (result.code === "claim_modified") {
          setError("This claim changed while signing. Refresh and try again.");
        } else if (result.code === "pdf_render_failed") {
          setError("Could not generate the signed PDF. The claim was not signed.");
        } else if (result.code === "pdf_upload_failed") {
          setError("Could not store the signed PDF. The claim was not signed, please try again.");
        } else {
          setError("Could not sign the expense claim.");
        }
        return;
      }
      setActiveStep(null);
      await router.invalidate();
      setNotice({ tone: "success", message: "Claim signed." });
    } catch {
      setError("Could not sign the expense claim.");
    } finally {
      setBusy(false);
    }
  }

  async function submitPaid(params: { paidDate: string }) {
    setNotice(null);
    setError(null);
    setBusy(true);
    try {
      const result = await markExpenseClaimPaidFn({
        data: { claimId: claim.id, paidDate: params.paidDate },
      });
      if (!result.ok) {
        if (result.code === "not_signed") {
          setError("Sign the claim before marking it paid.");
        } else if (result.code === "already_paid") {
          setError("This claim is already marked as paid.");
        } else if (result.code === "invalid_paid_date") {
          setError("Enter a valid payment date (not in the future).");
        } else {
          setError("Could not mark the claim as paid.");
        }
        return;
      }
      setActiveStep(null);
      await router.invalidate();
      setNotice({ tone: "success", message: "Claim marked as paid." });
    } catch {
      setError("Could not mark the claim as paid.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteClaim() {
    setNotice(null);
    setError(null);
    setBusy(true);
    try {
      const result = await deleteExpenseClaimAdminFn({ data: { claimId: claim.id } });
      if (!result.ok) {
        setError(
          result.code === "paid_claim_locked" || result.code === "signed_claim_locked"
            ? "Undo payment and remove the signature before deleting this claim."
            : "Could not delete this expense claim.",
        );
        return;
      }
      await navigate({ to: "/admin/expenses" });
    } finally {
      setBusy(false);
    }
  }

  async function downloadPdf() {
    setNotice(null);
    setError(null);
    setBusy(true);
    try {
      const result = await downloadExpensePdfFn({ data: { claimId: claim.id } });
      if (!result) {
        setError("The PDF is not available.");
        return;
      }
      const bytes = Uint8Array.from(atob(result.base64), (char) => char.charCodeAt(0));
      const blob = new Blob([bytes], { type: "application/pdf" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `expense-claim-${claim.id}.pdf`;
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      setError("Could not download the expense PDF.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Finance"
        icon={<Receipt className="h-7 w-7" />}
        title={claim.description}
        literalTitle
        badge={
          <AdminStatusBadge tone={expenseStageTone(stage)}>
            {expenseStageLabel(stage)}
          </AdminStatusBadge>
        }
        description={`${claim.recipientName} · ${(claim.amountCents / 100).toFixed(2)} EUR · ${translateAdminPhrase("Submitted by").toLowerCase()} ${data.submittedByName ?? "unknown member"}`}
        back={
          <Link
            to="/admin/expenses"
            search={isPaid ? { archive: "paid" } : {}}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" />{" "}
            {isPaid ? translateAdminPhrase("Paid archive") : translateAdminPhrase("All claims")}
          </Link>
        }
        actions={
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => void downloadPdf()}
          >
            <Download className="h-4 w-4" /> PDF
          </Button>
        }
      />

      {notice ? (
        <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.message}
        </AdminNotice>
      ) : null}
      {error ? (
        <AdminNotice tone="error" onDismiss={() => setError(null)}>
          {error}
        </AdminNotice>
      ) : null}

      <ExpenseClaimNextStepSection
        stage={stage}
        permissions={permissions}
        locale={locale}
        busy={busy}
        onSelectStep={setActiveStep}
      />

      {activeStep ? (
        <ExpenseStepPanel
          action={activeStep}
          target={{
            ids: [claim.id],
            summaryLabel: `${claim.recipientName} · ${(claim.amountCents / 100).toFixed(2)} EUR`,
          }}
          activeSignatureName={data.activeSignature?.name ?? null}
          busy={busy}
          onCancel={() => setActiveStep(null)}
          onSubmitDecision={submitDecision}
          onSubmitSign={submitSign}
          onSubmitPaid={submitPaid}
        />
      ) : null}

      <ExpenseClaimSummarySection data={data} isSigned={isSigned} />

      {permissions.canChange && !isSigned && !isPaid ? (
        <ExpenseClaimEditForm
          claim={claim}
          isDecided={isDecided}
          busy={busy}
          onBusyChange={setBusy}
          onNotice={setNotice}
          onError={setError}
        />
      ) : null}

      <ExpenseClaimUndoSection
        claimId={claim.id}
        isPaid={isPaid}
        isSigned={isSigned}
        isDecided={isDecided}
        permissions={permissions}
        busy={busy}
        onBusyChange={setBusy}
        onNotice={setNotice}
        onError={setError}
      />

      {permissions.canDelete && !isSigned && !isPaid ? (
        <AdminDangerZone
          description="Deleting an unsigned expense claim permanently removes its record and uploaded receipts."
          action={
            <AdminDeleteAction
              label="Delete claim"
              confirmLabel="Delete claim"
              prompt="Permanently delete this expense claim and its receipts?"
              disabled={busy}
              onConfirm={deleteClaim}
            />
          }
        />
      ) : null}
    </div>
  );
}
