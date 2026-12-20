import type { SupportedLocale } from "@associations/schema";
import { Link } from "@tanstack/react-router";
import { Receipt } from "lucide-react";
import { formatAdminDate, formatAdminDateTime } from "@/components/admin/admin-format";
import {
  AdminClearFiltersButton,
  AdminEmptyState,
  AdminPagination,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { onAdminRowClick } from "@/components/admin/clickable-row";
import { Button } from "@/components/ui/button";
import { translateAdminPhrase } from "@/features/admin/copy";
import { expenseStageLabel, expenseStageTone } from "@/features/expenses/validation";
import type {
  ActiveExpenseStep,
  ExpenseDirectory,
  ExpenseListPermissions,
} from "./expenses-admin-types";

export function ExpensesClaimsTable({
  directory,
  permissions,
  currentArchive,
  locale,
  hasActiveFilters,
  selectedIds,
  allVisibleSelected,
  busy,
  onClearFilters,
  onToggleRow,
  onToggleAllVisible,
  onOpenClaim,
  onStartStep,
  onPageChange,
}: {
  directory: ExpenseDirectory;
  permissions: ExpenseListPermissions;
  currentArchive: "unpaid" | "paid" | "all";
  locale: SupportedLocale;
  hasActiveFilters: boolean;
  selectedIds: string[];
  allVisibleSelected: boolean;
  busy: boolean;
  onClearFilters: () => void;
  onToggleRow: (claimId: string) => void;
  onToggleAllVisible: () => void;
  onOpenClaim: (claimId: string) => void;
  onStartStep: (step: ActiveExpenseStep) => void;
  onPageChange: (page: number) => void;
}) {
  const canRunAnyStep = permissions.canReview || permissions.canSign || permissions.canMarkPaid;

  return (
    <section className="admin-section overflow-hidden">
      <div className="border-b border-[var(--border)] px-5 py-4">
        <h2 className="text-sm font-semibold text-stone-900">
          {currentArchive === "paid"
            ? translateAdminPhrase("Paid archive")
            : translateAdminPhrase("Claims")}
        </h2>
        <p className="text-xs text-stone-500">
          {locale === "sv"
            ? "Stegen följer ordningen Väntar -> Godkänd -> Signerad -> Betald. Markera flera rader för massåtgärder eller klicka på ett utlägg för detaljer och ångra-steg."
            : locale === "fi"
              ? "Vaiheet etenevät järjestyksessä Odottaa -> Hyväksytty -> Allekirjoitettu -> Maksettu. Valitse useita rivejä massatoimintoja varten tai avaa korvaus nähdäksesi tiedot."
              : "Claims move through Pending -> Approved -> Signed -> Paid. Select rows for bulk steps or open a claim for details and undo steps."}
        </p>
      </div>

      {directory.items.length === 0 ? (
        <AdminEmptyState
          icon={<Receipt className="h-5 w-5" />}
          title={
            hasActiveFilters
              ? "No expense claims match these filters"
              : currentArchive === "paid"
                ? "No paid expense claims yet"
                : currentArchive === "unpaid"
                  ? "No unpaid expense claims"
                  : "No expense claims yet"
          }
          description={
            hasActiveFilters
              ? "Try a different search or clear the filters."
              : "Claims appear here when members submit expenses through the public form."
          }
          action={hasActiveFilters ? <AdminClearFiltersButton onClick={onClearFilters} /> : null}
        />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm md:min-w-[860px]">
            <thead>
              <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                {canRunAnyStep ? (
                  <th scope="col" className="w-10 px-4 py-3">
                    <input
                      type="checkbox"
                      aria-label={translateAdminPhrase("Selected claims")}
                      checked={allVisibleSelected}
                      onChange={onToggleAllVisible}
                      className="h-4 w-4 rounded border-stone-300"
                    />
                  </th>
                ) : null}
                <th scope="col" className="px-4 py-3">
                  {translateAdminPhrase("Claim")}
                </th>
                <th scope="col" className="hidden px-4 py-3 md:table-cell">
                  {translateAdminPhrase("Amount")}
                </th>
                <th scope="col" className="hidden px-4 py-3 md:table-cell">
                  {translateAdminPhrase("Submitted")}
                </th>
                <th scope="col" className="hidden px-4 py-3 md:table-cell">
                  {translateAdminPhrase("Stage")}
                </th>
                <th scope="col" className="px-5 py-3 text-right">
                  {translateAdminPhrase("Next step")}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {directory.items.map((claim) => {
                const stage = claim.stage;
                const checked = selectedIds.includes(claim.id);
                const shortSummary = `${claim.recipientName} · ${(claim.amountCents / 100).toFixed(2)} EUR`;
                return (
                  <tr
                    key={claim.id}
                    className="cursor-pointer hover:bg-stone-50/80"
                    onClick={(event) => onAdminRowClick(event, () => onOpenClaim(claim.id))}
                  >
                    {canRunAnyStep ? (
                      <td className="px-4 py-4" data-no-row-click>
                        <input
                          type="checkbox"
                          aria-label={claim.description}
                          checked={checked}
                          onChange={() => onToggleRow(claim.id)}
                          className="h-4 w-4 rounded border-stone-300"
                        />
                      </td>
                    ) : null}
                    <td className="px-4 py-4">
                      <Link
                        to="/admin/expenses/$claimId"
                        params={{ claimId: claim.id }}
                        className="font-semibold text-stone-900 hover:underline"
                      >
                        {claim.description}
                      </Link>
                      <p className="mt-0.5 text-xs text-stone-500">
                        {claim.recipientName}
                        {claim.submitterName ? ` · ${claim.submitterName}` : ""}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-stone-500 md:hidden">
                        <AdminStatusBadge tone={expenseStageTone(stage)}>
                          {expenseStageLabel(stage)}
                        </AdminStatusBadge>
                        <span>
                          {(claim.amountCents / 100).toFixed(2)} {translateAdminPhrase("EUR")}
                        </span>
                      </div>
                    </td>
                    <td className="hidden px-4 py-4 tabular-nums text-stone-600 md:table-cell">
                      {(claim.amountCents / 100).toFixed(2)} {translateAdminPhrase("EUR")}
                    </td>
                    <td className="hidden px-4 py-4 text-xs text-stone-500 md:table-cell">
                      {formatAdminDateTime(claim.createdAt)}
                    </td>
                    <td className="hidden px-4 py-4 md:table-cell">
                      <div className="flex flex-col items-start gap-1">
                        <AdminStatusBadge tone={expenseStageTone(stage)}>
                          {expenseStageLabel(stage)}
                        </AdminStatusBadge>
                        {claim.paidAt ? (
                          <span className="text-[11px] text-stone-500">
                            {formatAdminDate(claim.paidAt)}
                          </span>
                        ) : claim.treasurerSignatureDate ? (
                          <span className="text-[11px] text-stone-500">
                            {formatAdminDate(claim.treasurerSignatureDate)}
                          </span>
                        ) : claim.reviewedAt ? (
                          <span className="text-[11px] text-stone-500">
                            {formatAdminDate(claim.reviewedAt)}
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {stage === "pending" && permissions.canReview ? (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() =>
                                onStartStep({
                                  action: "approve",
                                  isBulk: false,
                                  target: { ids: [claim.id], summaryLabel: shortSummary },
                                })
                              }
                            >
                              {translateAdminPhrase("Approve")}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="text-red-700 hover:bg-red-50"
                              disabled={busy}
                              onClick={() =>
                                onStartStep({
                                  action: "reject",
                                  isBulk: false,
                                  target: { ids: [claim.id], summaryLabel: shortSummary },
                                })
                              }
                            >
                              {translateAdminPhrase("Reject")}
                            </Button>
                          </>
                        ) : null}
                        {stage === "approved" && permissions.canSign ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() =>
                              onStartStep({
                                action: "sign",
                                isBulk: false,
                                target: { ids: [claim.id], summaryLabel: shortSummary },
                              })
                            }
                          >
                            {translateAdminPhrase("Sign")}
                          </Button>
                        ) : null}
                        {stage === "signed" && permissions.canMarkPaid ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() =>
                              onStartStep({
                                action: "mark_paid",
                                isBulk: false,
                                target: { ids: [claim.id], summaryLabel: shortSummary },
                              })
                            }
                          >
                            {translateAdminPhrase("Mark paid")}
                          </Button>
                        ) : null}
                        <Link
                          to="/admin/expenses/$claimId"
                          params={{ claimId: claim.id }}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                        >
                          {permissions.canReview
                            ? translateAdminPhrase("Review")
                            : translateAdminPhrase("View")}
                        </Link>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <AdminPagination
        page={directory.page}
        totalPages={directory.totalPages}
        totalCount={directory.totalCount}
        itemLabel="claims"
        onPrevious={() => onPageChange(directory.page - 1)}
        onNext={() => onPageChange(directory.page + 1)}
      />
    </section>
  );
}
