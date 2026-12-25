import { Link, useRouter } from "@tanstack/react-router";
import { Receipt } from "lucide-react";
import * as React from "react";
import { AdminSection } from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import { updateExpenseClaimAdminFn } from "@/features/expenses/server-fns";
import { parsePositiveEurToCents } from "@/features/expenses/validation";
import type { ClaimDetailData, ClaimDraft } from "./expenses-admin-types";

export function ExpenseClaimEditForm({
  claim,
  isDecided,
  busy,
  onBusyChange,
  onNotice,
  onError,
}: {
  claim: ClaimDetailData["claim"];
  isDecided: boolean;
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
  onNotice: (notice: { tone: "success" | "error"; message: string } | null) => void;
  onError: (error: string | null) => void;
}) {
  const router = useRouter();
  const [draft, setDraft] = React.useState<ClaimDraft>(() => ({
    recipientName: claim.recipientName,
    description: claim.description,
    amountEur: (claim.amountCents / 100).toFixed(2),
    paymentMethod: claim.paymentMethod === "cash" ? "cash" : "bank",
    bankAccount: claim.bankAccount ?? "",
    decisionNote: claim.decisionNote ?? "",
  }));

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

  function patchDraft(patch: Partial<ClaimDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    onError(null);
  }

  async function saveClaim(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onNotice(null);
    onError(null);
    const amountCents = parsePositiveEurToCents(draft.amountEur);
    if (amountCents === null) {
      onError("Enter a valid positive amount in EUR.");
      return;
    }
    onBusyChange(true);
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
          onError("Undo payment and remove the signature before editing this claim.");
        } else if (result.code === "signed_claim_locked") {
          onError("Unsign this claim before editing its values.");
        } else if (result.code === "rejection_note_required") {
          onError("A rejected claim must keep a reason.");
        } else if (result.code === "expenses_disabled") {
          onError("Expense claims are disabled for this association.");
        } else {
          onError("Expense claim not found.");
        }
        return;
      }
      await router.invalidate();
      onNotice({ tone: "success", message: "Expense claim saved." });
    } catch {
      onError("Could not save the expense claim.");
    } finally {
      onBusyChange(false);
    }
  }

  return (
    <form onSubmit={(event) => void saveClaim(event)}>
      <AdminSection
        tourId="expense-edit-form"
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
  );
}
