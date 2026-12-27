import { createFileRoute, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { Download, Receipt } from "lucide-react";
import * as React from "react";
import {
  AdminAccessDenied,
  AdminBackLink,
  createAdminNotFound,
} from "@/components/admin/admin-chrome";
import {
  AdminDangerZone,
  AdminDeleteAction,
  AdminNotice,
  AdminPageHeader,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { Button } from "@/components/ui/button";
import { translateAdminPhrase } from "@/features/admin/copy";
import { ExpenseClaimEditForm } from "@/features/expenses/admin/ExpenseClaimEditForm";
import { ExpenseClaimReceiptsSection } from "@/features/expenses/admin/ExpenseClaimReceiptsSection";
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
  notFoundComponent: createAdminNotFound({
    title: "Expense claim not found",
    description: "This claim may have been removed or the link is out of date.",
    backTo: "/admin/expenses",
    backLabel: "All claims",
  }),
});

function AdminExpenseClaimPage() {
  const data = Route.useLoaderData();
  if (!data) {
    return <AdminAccessDenied message="You do not have permission to view expense claims." />;
  }
  return <ExpenseClaimDetailView data={data} />;
}

function ExpenseClaimDetailView({ data }: { data: ClaimDetailData }) {
  const { claim, permissions, stage } = data;
  const router = useRouter();
  const navigate = useNavigate();
  const locale = getActiveLocale();
  const { notice, setNotice, error, setError, busy, setBusy, run } = useAdminFormAction({
    invalidate: () => router.invalidate(),
  });
  const [activeStep, setActiveStep] = React.useState<ExpenseStepAction | null>(null);

  const isPaid = claim.paidAt !== null;
  const isSigned = claim.signedById !== null || claim.treasurerSignatureDate !== null;
  const isDecided = claim.status === "approved" || claim.status === "rejected";

  async function submitDecision(params: {
    decision: "approved" | "rejected";
    decisionDate: string;
    decisionNote: string;
  }) {
    await run(
      async () => {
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
          return false;
        }
        setActiveStep(null);
        return true;
      },
      {
        invalidate: true,
        successMessage: (ok) =>
          ok ? (params.decision === "approved" ? "Claim approved." : "Claim rejected.") : null,
        errorMessage: "Could not update the expense claim.",
      },
    );
  }

  async function submitSign() {
    await run(
      async () => {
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
          return false;
        }
        setActiveStep(null);
        return true;
      },
      {
        invalidate: true,
        successMessage: (ok) => (ok ? "Claim signed." : null),
        errorMessage: "Could not sign the expense claim.",
      },
    );
  }

  async function submitPaid(params: { paidDate: string }) {
    await run(
      async () => {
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
          return false;
        }
        setActiveStep(null);
        return true;
      },
      {
        invalidate: true,
        successMessage: (ok) => (ok ? "Claim marked as paid." : null),
        errorMessage: "Could not mark the claim as paid.",
      },
    );
  }

  async function deleteClaim() {
    await run(
      async () => {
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
      },
      { errorMessage: "Could not delete this expense claim." },
    );
  }

  async function downloadPdf() {
    await run(
      async () => {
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
      },
      { errorMessage: "Could not download the expense PDF." },
    );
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
          <AdminBackLink
            to="/admin/expenses"
            search={isPaid ? { archive: "paid" } : {}}
            label={isPaid ? "Paid archive" : "All claims"}
          />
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

      <ExpenseClaimReceiptsSection
        claimId={claim.id}
        receipts={data.receipts}
        canEditReceipts={permissions.canChange && !isSigned && !isPaid}
        busy={busy}
        onBusyChange={setBusy}
        onNotice={setNotice}
        onError={setError}
      />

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
