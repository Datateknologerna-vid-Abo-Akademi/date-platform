import type { SupportedLocale } from "@associations/schema";
import { useRouter } from "@tanstack/react-router";
import { CheckCircle2, FileSignature, RotateCcw, Wallet, XCircle } from "lucide-react";
import * as React from "react";
import { AdminNotice, AdminSection } from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import type { ExpenseStepAction } from "@/features/expenses/components/ExpenseStepPanel";
import {
  resetExpenseClaimToPendingFn,
  unpayExpenseClaimFn,
  unsignExpenseClaimFn,
} from "@/features/expenses/server-fns";
import type { ExpenseStage } from "@/features/expenses/validation";
import type { ClaimDetailData } from "./expenses-admin-types";

export function ExpenseClaimNextStepSection({
  stage,
  permissions,
  locale,
  busy,
  onSelectStep,
}: {
  stage: ExpenseStage;
  permissions: ClaimDetailData["permissions"];
  locale: SupportedLocale;
  busy: boolean;
  onSelectStep: (action: ExpenseStepAction) => void;
}) {
  const hasNextStep =
    (stage === "pending" && permissions.canReview) ||
    (stage === "approved" && permissions.canSign) ||
    (stage === "signed" && permissions.canMarkPaid);

  if (!hasNextStep) {
    return null;
  }

  return (
    <AdminSection
      tourId="expense-workflow"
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
            <Button type="button" disabled={busy} onClick={() => onSelectStep("approve")}>
              <CheckCircle2 className="h-4 w-4" />
              {translateAdminPhrase("Approve")}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="text-red-700 hover:bg-red-50"
              disabled={busy}
              onClick={() => onSelectStep("reject")}
            >
              <XCircle className="h-4 w-4" />
              {translateAdminPhrase("Reject")}
            </Button>
          </>
        ) : null}
        {stage === "approved" && permissions.canSign ? (
          <Button type="button" disabled={busy} onClick={() => onSelectStep("sign")}>
            <FileSignature className="h-4 w-4" />
            {translateAdminPhrase("Sign claim")}
          </Button>
        ) : null}
        {stage === "signed" && permissions.canMarkPaid ? (
          <Button type="button" disabled={busy} onClick={() => onSelectStep("mark_paid")}>
            <Wallet className="h-4 w-4" />
            {translateAdminPhrase("Mark paid")}
          </Button>
        ) : null}
      </div>
    </AdminSection>
  );
}

export function ExpenseClaimUndoSection({
  claimId,
  isPaid,
  isSigned,
  isDecided,
  permissions,
  busy,
  onBusyChange,
  onNotice,
  onError,
}: {
  claimId: string;
  isPaid: boolean;
  isSigned: boolean;
  isDecided: boolean;
  permissions: ClaimDetailData["permissions"];
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
  onNotice: (notice: { tone: "success" | "error"; message: string } | null) => void;
  onError: (error: string | null) => void;
}) {
  const router = useRouter();
  const [confirmUndo, setConfirmUndo] = React.useState<null | "reset_pending" | "unsign" | "unpay">(
    null,
  );

  const hasUndoStep =
    (isPaid && permissions.canMarkPaid) ||
    (!isPaid && isSigned && permissions.canSign) ||
    (!isPaid && !isSigned && isDecided && permissions.canReview);

  async function runUndo(kind: "reset_pending" | "unsign" | "unpay") {
    onNotice(null);
    onError(null);
    onBusyChange(true);
    try {
      if (kind === "unpay") {
        const result = await unpayExpenseClaimFn({ data: { claimId } });
        if (!result.ok) {
          onError("Could not undo payment on this claim.");
          return;
        }
        setConfirmUndo(null);
        await router.invalidate();
        onNotice({ tone: "success", message: "Payment undone." });
        return;
      }
      if (kind === "unsign") {
        const result = await unsignExpenseClaimFn({ data: { claimId } });
        if (!result.ok) {
          onError(
            result.code === "paid_claim_locked"
              ? "Undo payment before removing the signature."
              : "Could not remove the signature.",
          );
          return;
        }
        setConfirmUndo(null);
        await router.invalidate();
        onNotice({ tone: "success", message: "Signature cleared." });
        return;
      }
      const result = await resetExpenseClaimToPendingFn({ data: { claimId } });
      if (!result.ok) {
        onError(
          result.code === "signed_claim_locked" || result.code === "paid_claim_locked"
            ? "Remove the signature before resetting this claim to pending."
            : "Could not reset this claim to pending.",
        );
        return;
      }
      setConfirmUndo(null);
      await router.invalidate();
      onNotice({ tone: "success", message: "Claim reset to pending." });
    } catch {
      onError("Could not undo this step.");
    } finally {
      onBusyChange(false);
    }
  }

  return (
    <>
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
          tourId="expense-undo"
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
    </>
  );
}
