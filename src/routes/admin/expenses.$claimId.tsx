import { createFileRoute, Link, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  ExternalLink,
  FileSignature,
  Receipt,
  RotateCcw,
  Wallet,
  XCircle,
} from "lucide-react";
import * as React from "react";
import { formatAdminDate, formatAdminDateTime } from "@/components/admin/admin-format";
import {
  AdminDangerZone,
  AdminDeleteAction,
  AdminNotice,
  AdminPageHeader,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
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
  resetExpenseClaimToPendingFn,
  signExpenseClaimFn,
  unpayExpenseClaimFn,
  unsignExpenseClaimFn,
  updateExpenseClaimAdminFn,
} from "@/features/expenses/server-fns";
import {
  expenseStageLabel,
  expenseStageTone,
  parsePositiveEurToCents,
} from "@/features/expenses/validation";
import { getActiveLocale } from "@/platform/i18n";

type ClaimDetailResult = Awaited<ReturnType<typeof getExpenseClaimFn>>;
type ClaimDetailData = Extract<ClaimDetailResult, { status: "ok" }> & {
  permissions: {
    canReview: boolean;
    canChange: boolean;
    canSign: boolean;
    canMarkPaid: boolean;
    canDelete: boolean;
  };
};

type ClaimDraft = {
  recipientName: string;
  description: string;
  amountEur: string;
  paymentMethod: "bank" | "cash";
  bankAccount: string;
  decisionNote: string;
};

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

function receiptSize(sizeBytes: number): string {
  if (sizeBytes < 1024) return `${sizeBytes} B`;
  if (sizeBytes < 1024 * 1024) return `${Math.ceil(sizeBytes / 1024)} KB`;
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
}

function ExpenseClaimDetailView({ data }: { data: ClaimDetailData }) {
  const { claim, receipts, permissions, stage } = data;
  const router = useRouter();
  const navigate = useNavigate();
  const locale = getActiveLocale();
  const [draft, setDraft] = React.useState<ClaimDraft>(() => ({
    recipientName: claim.recipientName,
    description: claim.description,
    amountEur: (claim.amountCents / 100).toFixed(2),
    paymentMethod: claim.paymentMethod === "cash" ? "cash" : "bank",
    bankAccount: claim.bankAccount ?? "",
    decisionNote: claim.decisionNote ?? "",
  }));
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [activeStep, setActiveStep] = React.useState<ExpenseStepAction | null>(null);
  const [confirmUndo, setConfirmUndo] = React.useState<null | "reset_pending" | "unsign" | "unpay">(
    null,
  );

  React.useEffect(() => {
    setDraft({
      recipientName: claim.recipientName,
      description: claim.description,
      amountEur: (claim.amountCents / 100).toFixed(2),
      paymentMethod: claim.paymentMethod === "cash" ? "cash" : "bank",
      bankAccount: claim.bankAccount ?? "",
      decisionNote: claim.decisionNote ?? "",
    });
  }, [
    claim.amountCents,
    claim.bankAccount,
    claim.decisionNote,
    claim.description,
    claim.paymentMethod,
    claim.recipientName,
  ]);

  const isPaid = claim.paidAt !== null;
  const isSigned = claim.signedById !== null || claim.treasurerSignatureDate !== null;
  const isDecided = claim.status === "approved" || claim.status === "rejected";

  function patchDraft(patch: Partial<ClaimDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  }

  async function saveClaim(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setError(null);
    const amountCents = parsePositiveEurToCents(draft.amountEur);
    if (amountCents === null) {
      setError("Enter a valid positive amount in EUR.");
      return;
    }
    setBusy(true);
    try {
      const result = await updateExpenseClaimAdminFn({
        data: {
          claimId: claim.id,
          recipientName: draft.recipientName,
          description: draft.description,
          amountCents,
          paymentMethod: draft.paymentMethod,
          bankAccount: draft.paymentMethod === "bank" ? draft.bankAccount : "",
          ...(isDecided ? { decisionNote: draft.decisionNote } : {}),
        },
      });
      if (!result.ok) {
        if (result.code === "paid_claim_locked") {
          setError("Undo payment and remove the signature before editing this claim.");
        } else if (result.code === "signed_claim_locked") {
          setError("Unsign this claim before editing its values.");
        } else if (result.code === "rejection_note_required") {
          setError("A rejected claim must keep a reason.");
        } else if (result.code === "expenses_disabled") {
          setError("Expense claims are disabled for this association.");
        } else {
          setError("Expense claim not found.");
        }
        return;
      }
      await router.invalidate();
      setNotice({ tone: "success", message: "Expense claim saved." });
    } catch {
      setError("Could not save the expense claim.");
    } finally {
      setBusy(false);
    }
  }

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

  async function runUndo(kind: "reset_pending" | "unsign" | "unpay") {
    setNotice(null);
    setError(null);
    setBusy(true);
    try {
      if (kind === "unpay") {
        const result = await unpayExpenseClaimFn({ data: { claimId: claim.id } });
        if (!result.ok) {
          setError("Could not undo payment on this claim.");
          return;
        }
        setConfirmUndo(null);
        await router.invalidate();
        setNotice({ tone: "success", message: "Payment undone." });
        return;
      }
      if (kind === "unsign") {
        const result = await unsignExpenseClaimFn({ data: { claimId: claim.id } });
        if (!result.ok) {
          setError(
            result.code === "paid_claim_locked"
              ? "Undo payment before removing the signature."
              : "Could not remove the signature.",
          );
          return;
        }
        setConfirmUndo(null);
        await router.invalidate();
        setNotice({ tone: "success", message: "Signature cleared." });
        return;
      }
      const result = await resetExpenseClaimToPendingFn({ data: { claimId: claim.id } });
      if (!result.ok) {
        setError(
          result.code === "signed_claim_locked" || result.code === "paid_claim_locked"
            ? "Remove the signature before resetting this claim to pending."
            : "Could not reset this claim to pending.",
        );
        return;
      }
      setConfirmUndo(null);
      await router.invalidate();
      setNotice({ tone: "success", message: "Claim reset to pending." });
    } catch {
      setError("Could not undo this step.");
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

  const hasNextStep =
    (stage === "pending" && permissions.canReview) ||
    (stage === "approved" && permissions.canSign) ||
    (stage === "signed" && permissions.canMarkPaid);

  const hasUndoStep =
    (isPaid && permissions.canMarkPaid) ||
    (!isPaid && isSigned && permissions.canSign) ||
    (!isPaid && !isSigned && isDecided && permissions.canReview);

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

      {hasNextStep ? (
        <AdminSection
          icon={<FileSignature className="h-4 w-4" />}
          title="Next step"
          description={
            stage === "pending"
              ? locale === "sv"
                ? "Registrera styrelsens beslut och datum. Medlemmen meddelas automatiskt via e-post."
                : locale === "fi"
                  ? "Kirjaa hallituksen päätös ja päivämäärä. Jäsenelle lähetetään sähköposti-ilmoitus."
                  : "Record the board decision and date. The member is notified by email."
              : stage === "approved"
                ? locale === "sv"
                  ? "Signera den godkända kostnadsersättningen och generera den låsta PDF-blanketten."
                  : locale === "fi"
                    ? "Allekirjoita hyväksytty kulukorvaus ja luo lukittu PDF-lomake."
                    : "Sign the approved claim and generate the locked PDF form."
                : locale === "sv"
                  ? "Markera kostnadsersättningen som utbetald för att flytta den till betalda arkivet."
                  : locale === "fi"
                    ? "Merkitse kulukorvaus maksetuksi siirtääksesi sen maksettujen arkistoon."
                    : "Mark the claim as paid to move it into the paid archive."
          }
        >
          <div className="flex flex-wrap items-center gap-2">
            {stage === "pending" && permissions.canReview ? (
              <>
                <Button type="button" disabled={busy} onClick={() => setActiveStep("approve")}>
                  <CheckCircle2 className="h-4 w-4" />
                  {translateAdminPhrase("Approve")}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="text-red-700 hover:bg-red-50"
                  disabled={busy}
                  onClick={() => setActiveStep("reject")}
                >
                  <XCircle className="h-4 w-4" />
                  {translateAdminPhrase("Reject")}
                </Button>
              </>
            ) : null}
            {stage === "approved" && permissions.canSign ? (
              <Button type="button" disabled={busy} onClick={() => setActiveStep("sign")}>
                <FileSignature className="h-4 w-4" />
                {translateAdminPhrase("Sign claim")}
              </Button>
            ) : null}
            {stage === "signed" && permissions.canMarkPaid ? (
              <Button type="button" disabled={busy} onClick={() => setActiveStep("mark_paid")}>
                <Wallet className="h-4 w-4" />
                {translateAdminPhrase("Mark paid")}
              </Button>
            ) : null}
          </div>
        </AdminSection>
      ) : null}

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

      <AdminSection
        icon={<Receipt className="h-4 w-4" />}
        title="Claim details"
        description="What was submitted, by whom, and its review, signing, and payment state."
      >
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <dt className="admin-label">{translateAdminPhrase("Recipient")}</dt>
            <dd className="text-sm text-stone-700">{claim.recipientName}</dd>
          </div>
          <div>
            <dt className="admin-label">{translateAdminPhrase("Amount")}</dt>
            <dd className="text-sm tabular-nums text-stone-700">
              {(claim.amountCents / 100).toFixed(2)} {translateAdminPhrase("EUR")}
            </dd>
          </div>
          <div>
            <dt className="admin-label">{translateAdminPhrase("Payment method")}</dt>
            <dd className="text-sm text-stone-700">
              {claim.paymentMethod === "cash"
                ? translateAdminPhrase("Cash")
                : translateAdminPhrase("Bank transfer")}
            </dd>
          </div>
          <div>
            <dt className="admin-label">{translateAdminPhrase("Bank account")}</dt>
            <dd className="text-sm break-words text-stone-700">
              {claim.bankAccount || translateAdminPhrase("Not provided")}
            </dd>
          </div>
          <div>
            <dt className="admin-label">{translateAdminPhrase("Submitted by")}</dt>
            <dd className="text-sm text-stone-700">{data.submittedByName ?? "Unknown member"}</dd>
          </div>
          <div>
            <dt className="admin-label">{translateAdminPhrase("Submitted at")}</dt>
            <dd className="text-sm text-stone-700">{formatAdminDateTime(claim.createdAt)}</dd>
          </div>
          <div>
            <dt className="admin-label">{translateAdminPhrase("Decision date")}</dt>
            <dd className="text-sm text-stone-700">
              {claim.reviewedAt
                ? `${formatAdminDate(claim.reviewedAt)}${data.reviewedByName ? ` · ${data.reviewedByName}` : ""}`
                : translateAdminPhrase("Not reviewed yet")}
            </dd>
          </div>
          <div>
            <dt className="admin-label">{translateAdminPhrase("Signed")}</dt>
            <dd className="text-sm text-stone-700">
              {isSigned
                ? [
                    claim.treasurerSignatureDate
                      ? formatAdminDate(claim.treasurerSignatureDate)
                      : translateAdminPhrase("Signed"),
                    data.signedByName,
                    data.signatureName ? `(${data.signatureName})` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : translateAdminPhrase("Not signed")}
            </dd>
          </div>
          <div>
            <dt className="admin-label">{translateAdminPhrase("Paid at")}</dt>
            <dd className="text-sm text-stone-700">
              {claim.paidAt ? formatAdminDate(claim.paidAt) : translateAdminPhrase("Not paid")}
            </dd>
          </div>
          {claim.decisionNote ? (
            <div className="sm:col-span-2 lg:col-span-3">
              <dt className="admin-label">{translateAdminPhrase("Reason / motivation")}</dt>
              <dd className="text-sm whitespace-pre-wrap text-stone-700">{claim.decisionNote}</dd>
            </div>
          ) : null}
          <div className="sm:col-span-2 lg:col-span-3">
            <dt className="admin-label">{translateAdminPhrase("Description")}</dt>
            <dd className="text-sm whitespace-pre-wrap text-stone-700">{claim.description}</dd>
          </div>
        </dl>
      </AdminSection>

      <AdminSection
        icon={<Receipt className="h-4 w-4" />}
        title="Receipts"
        description="Receipts submitted with this claim open through short-lived download links."
      >
        {receipts.length === 0 ? (
          <p className="text-sm text-stone-500">{translateAdminPhrase("No receipts attached.")}</p>
        ) : (
          <ul className="divide-y divide-[var(--border)]">
            {receipts.map((receipt) => (
              <li
                key={receipt.id}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
              >
                <span className="text-stone-700">
                  {formatAdminDateTime(receipt.createdAt)} · {receiptSize(receipt.sizeBytes)}
                </span>
                {receipt.url ? (
                  <a
                    href={receipt.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-stone-700 hover:underline"
                  >
                    <ExternalLink className="h-3.5 w-3.5" /> {translateAdminPhrase("Open receipt")}
                  </a>
                ) : (
                  <span className="text-xs text-stone-400">
                    {translateAdminPhrase("Receipt unavailable")}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </AdminSection>

      {permissions.canChange && !isSigned && !isPaid ? (
        <form onSubmit={(event) => void saveClaim(event)}>
          <AdminSection
            icon={<Receipt className="h-4 w-4" />}
            title="Edit claim"
            description="Correct claim values before signing. Changing financial fields on an approved claim resets it to pending."
            footer={
              <div className="ml-auto flex gap-2">
                <Link to="/admin/expenses" className="admin-secondary-button">
                  {adminCancelLabel()}
                </Link>
                <Button type="submit" disabled={busy}>
                  {busy ? "Saving..." : translateAdminPhrase("Save claim")}
                </Button>
              </div>
            }
          >
            <div className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="admin-label" htmlFor="claim-recipient">
                  {translateAdminPhrase("Recipient")}
                  <Input
                    id="claim-recipient"
                    required
                    value={draft.recipientName}
                    onChange={(event) => patchDraft({ recipientName: event.target.value })}
                  />
                </label>
                <label className="admin-label" htmlFor="claim-amount">
                  {translateAdminPhrase("Amount")} ({translateAdminPhrase("EUR")})
                  <Input
                    id="claim-amount"
                    required
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={draft.amountEur}
                    onChange={(event) => patchDraft({ amountEur: event.target.value })}
                  />
                </label>
              </div>
              <label className="admin-label" htmlFor="claim-description">
                {translateAdminPhrase("Description")}
                <textarea
                  id="claim-description"
                  required
                  rows={3}
                  className="admin-input"
                  value={draft.description}
                  onChange={(event) => patchDraft({ description: event.target.value })}
                />
              </label>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="admin-label" htmlFor="claim-method">
                  {translateAdminPhrase("Payment method")}
                  <select
                    id="claim-method"
                    className="admin-input"
                    value={draft.paymentMethod}
                    onChange={(event) =>
                      patchDraft({ paymentMethod: event.target.value === "cash" ? "cash" : "bank" })
                    }
                  >
                    <option value="bank">{translateAdminPhrase("Bank transfer")}</option>
                    <option value="cash">{translateAdminPhrase("Cash")}</option>
                  </select>
                </label>
                {draft.paymentMethod === "bank" ? (
                  <label className="admin-label" htmlFor="claim-bank">
                    {translateAdminPhrase("Bank account")}
                    <Input
                      id="claim-bank"
                      required
                      value={draft.bankAccount}
                      onChange={(event) => patchDraft({ bankAccount: event.target.value })}
                      placeholder="FI00 1234 5678 9012 34"
                    />
                  </label>
                ) : null}
              </div>
              {isDecided ? (
                <label className="admin-label" htmlFor="claim-decision-note">
                  {translateAdminPhrase("Reason / motivation")}
                  <textarea
                    id="claim-decision-note"
                    rows={2}
                    maxLength={2000}
                    required={claim.status === "rejected"}
                    className="admin-input"
                    value={draft.decisionNote}
                    onChange={(event) => patchDraft({ decisionNote: event.target.value })}
                  />
                </label>
              ) : null}
            </div>
          </AdminSection>
        </form>
      ) : null}

      {isPaid ? (
        <AdminNotice tone="info">
          This claim is marked as paid and locked. Undo payment and remove the signature before
          editing its values.
        </AdminNotice>
      ) : isSigned ? (
        <AdminNotice tone="info">
          This claim is signed and locked. Remove the signature before editing its values.
        </AdminNotice>
      ) : !permissions.canChange ? (
        <AdminNotice tone="info">
          You cannot edit claim values. Workflow actions are available if your role permits them.
        </AdminNotice>
      ) : null}

      {hasUndoStep ? (
        <AdminSection
          icon={<RotateCcw className="h-4 w-4" />}
          title="Undo steps"
          description="Steps are undone in reverse order: undo payment first, then remove signature, then reset to pending."
        >
          <div className="flex flex-wrap items-center gap-2">
            {isPaid && permissions.canMarkPaid ? (
              confirmUndo === "unpay" ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    className="border-red-300 text-red-700 hover:bg-red-50"
                    disabled={busy}
                    onClick={() => void runUndo("unpay")}
                  >
                    {translateAdminPhrase("Undo payment")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => setConfirmUndo(null)}
                  >
                    {adminCancelLabel()}
                  </Button>
                  <span className="text-xs text-stone-500">
                    Moves this claim back to the unpaid list while keeping the signed PDF.
                  </span>
                </>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  className="text-red-700 hover:bg-red-50"
                  disabled={busy}
                  onClick={() => setConfirmUndo("unpay")}
                >
                  <RotateCcw className="h-4 w-4" /> {translateAdminPhrase("Undo payment")}
                </Button>
              )
            ) : null}

            {!isPaid && isSigned && permissions.canSign ? (
              confirmUndo === "unsign" ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    className="border-red-300 text-red-700 hover:bg-red-50"
                    disabled={busy}
                    onClick={() => void runUndo("unsign")}
                  >
                    {translateAdminPhrase("Remove signature")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => setConfirmUndo(null)}
                  >
                    {adminCancelLabel()}
                  </Button>
                  <span className="text-xs text-stone-500">
                    Clears the treasurer signature, deletes the stored signed PDF, and unlocks the
                    claim.
                  </span>
                </>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  className="text-red-700 hover:bg-red-50"
                  disabled={busy}
                  onClick={() => setConfirmUndo("unsign")}
                >
                  <RotateCcw className="h-4 w-4" /> {translateAdminPhrase("Remove signature")}
                </Button>
              )
            ) : null}

            {!isPaid && !isSigned && isDecided && permissions.canReview ? (
              confirmUndo === "reset_pending" ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    className="border-red-300 text-red-700 hover:bg-red-50"
                    disabled={busy}
                    onClick={() => void runUndo("reset_pending")}
                  >
                    {translateAdminPhrase("Reset to pending")}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => setConfirmUndo(null)}
                  >
                    {adminCancelLabel()}
                  </Button>
                  <span className="text-xs text-stone-500">
                    Clears the board decision, decision date, and motivation.
                  </span>
                </>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  className="text-red-700 hover:bg-red-50"
                  disabled={busy}
                  onClick={() => setConfirmUndo("reset_pending")}
                >
                  <RotateCcw className="h-4 w-4" /> {translateAdminPhrase("Reset to pending")}
                </Button>
              )
            ) : null}
          </div>
        </AdminSection>
      ) : null}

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
