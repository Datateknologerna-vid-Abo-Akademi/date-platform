import { CheckCircle2, FileSignature, Wallet, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { translateAdminPhrase } from "@/features/admin/copy";
import type { ActiveExpenseStep, ExpenseListPermissions } from "./expenses-admin-types";

export function ExpensesBulkActionsBar({
  selectedIds,
  permissions,
  busy,
  onClearSelection,
  onStartStep,
}: {
  selectedIds: string[];
  permissions: ExpenseListPermissions;
  busy: boolean;
  onClearSelection: () => void;
  onStartStep: (step: ActiveExpenseStep) => void;
}) {
  const canRunAnyStep = permissions.canReview || permissions.canSign || permissions.canMarkPaid;
  if (!canRunAnyStep || selectedIds.length === 0) {
    return null;
  }

  const summaryLabel = `${selectedIds.length} ${translateAdminPhrase("Claims").toLowerCase()}`;

  return (
    <div className="admin-section flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div className="flex items-center gap-2 text-xs font-semibold text-stone-700">
        <span>
          {selectedIds.length} {translateAdminPhrase("Selected claims").toLowerCase()}
        </span>
        <button
          type="button"
          className="font-normal text-stone-500 underline hover:text-stone-800"
          onClick={onClearSelection}
        >
          {translateAdminPhrase("Clear selection")}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {permissions.canReview ? (
          <>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() =>
                onStartStep({
                  action: "approve",
                  isBulk: true,
                  target: { ids: selectedIds, summaryLabel },
                })
              }
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {translateAdminPhrase("Approve")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() =>
                onStartStep({
                  action: "reject",
                  isBulk: true,
                  target: { ids: selectedIds, summaryLabel },
                })
              }
            >
              <XCircle className="h-3.5 w-3.5" />
              {translateAdminPhrase("Reject")}
            </Button>
          </>
        ) : null}
        {permissions.canSign ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() =>
              onStartStep({
                action: "sign",
                isBulk: true,
                target: { ids: selectedIds, summaryLabel },
              })
            }
          >
            <FileSignature className="h-3.5 w-3.5" />
            {translateAdminPhrase("Sign")}
          </Button>
        ) : null}
        {permissions.canMarkPaid ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() =>
              onStartStep({
                action: "mark_paid",
                isBulk: true,
                target: { ids: selectedIds, summaryLabel },
              })
            }
          >
            <Wallet className="h-3.5 w-3.5" />
            {translateAdminPhrase("Mark paid")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
