import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { CheckCircle2, FileSignature, Receipt, Search, Wallet, XCircle } from "lucide-react";
import * as React from "react";
import { formatAdminDate, formatAdminDateTime } from "@/components/admin/admin-format";
import {
  AdminClearFiltersButton,
  AdminEmptyState,
  AdminFilterBar,
  AdminNotice,
  AdminPageHeader,
  AdminPagination,
  AdminSearchButton,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { onAdminRowClick } from "@/components/admin/clickable-row";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import {
  type ExpenseStepAction,
  ExpenseStepPanel,
  type ExpenseStepTarget,
} from "@/features/expenses/components/ExpenseStepPanel";
import {
  bulkDecideExpenseClaimsFn,
  bulkMarkExpenseClaimsPaidFn,
  bulkSignExpenseClaimsFn,
  decideExpenseClaimFn,
  listExpenseClaimsForReviewAdminPageFn,
  markExpenseClaimPaidFn,
  signExpenseClaimFn,
} from "@/features/expenses/server-fns";
import {
  type ExpenseStage,
  expenseStageLabel,
  expenseStageTone,
  expenseStatusLabel,
} from "@/features/expenses/validation";
import { getActiveLocale } from "@/platform/i18n";

type ExpensesSearch = {
  q?: string;
  archive?: "paid" | "all";
  stage?: ExpenseStage;
  status?: "pending" | "approved" | "rejected";
  signed?: "signed" | "unsigned";
  page?: number;
};

export const Route = createFileRoute("/admin/expenses/")({
  validateSearch: (search: Record<string, unknown>): ExpensesSearch => {
    const out: ExpensesSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (search.archive === "paid" || search.archive === "all") {
      out.archive = search.archive;
    }
    if (
      search.stage === "pending" ||
      search.stage === "approved" ||
      search.stage === "rejected" ||
      search.stage === "signed" ||
      search.stage === "paid"
    ) {
      out.stage = search.stage;
    }
    if (
      search.status === "pending" ||
      search.status === "approved" ||
      search.status === "rejected"
    ) {
      out.status = search.status;
    }
    if (search.signed === "signed" || search.signed === "unsigned") {
      out.signed = search.signed;
    }
    const rawPage =
      typeof search.page === "number"
        ? search.page
        : typeof search.page === "string"
          ? Number.parseInt(search.page, 10)
          : Number.NaN;
    if (Number.isFinite(rawPage) && rawPage >= 2) out.page = Math.floor(rawPage);
    return out;
  },
  loaderDeps: ({ search }) => ({
    query: search.q,
    archive: search.archive ?? "unpaid",
    stage: search.stage ?? "all",
    status: search.status ?? "all",
    signed: search.signed ?? "all",
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    const canView =
      permissions.has("expenses.claim.view") ||
      permissions.has("expenses.claim.change") ||
      permissions.has("expenses.claim.review") ||
      permissions.has("expenses.claim.sign");
    if (!canView) return null;
    const directory = await listExpenseClaimsForReviewAdminPageFn({
      data: { ...deps, pageSize: 25 },
    });
    return {
      directory,
      permissions: {
        canReview:
          permissions.has("expenses.claim.review") || permissions.has("expenses.claim.change"),
        canSign: permissions.has("expenses.claim.sign"),
        canMarkPaid: permissions.has("expenses.claim.sign"),
      },
    };
  },
  component: AdminExpensesPage,
});

function AdminExpensesPage() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const router = useRouter();
  const locale = getActiveLocale();
  const [queryInput, setQueryInput] = React.useState(search.q ?? "");
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [activeStep, setActiveStep] = React.useState<{
    action: ExpenseStepAction;
    target: ExpenseStepTarget;
    isBulk: boolean;
  } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
    showPaidArchiveLink?: boolean;
  } | null>(null);

  React.useEffect(() => {
    setQueryInput(search.q ?? "");
  }, [search.q]);

  const currentArchive = search.archive ?? "unpaid";
  const pageItemKey = (data?.directory.items ?? []).map((item) => item.id).join(",");

  React.useEffect(() => {
    const validIds = new Set(pageItemKey ? pageItemKey.split(",") : []);
    setSelectedIds((prev) => prev.filter((id) => validIds.has(id)));
  }, [pageItemKey]);

  if (!data) {
    return (
      <div className="admin-section p-5">
        <p className="text-sm text-stone-600">
          {translateAdminPhrase("You do not have permission to view expense claims.")}
        </p>
      </div>
    );
  }

  const { directory, permissions } = data;
  const allVisibleSelected =
    directory.items.length > 0 && directory.items.every((item) => selectedIds.includes(item.id));

  function updateSearch(patch: Partial<ExpensesSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: ExpensesSearch = { ...prev, ...patch };
        if (resetPage) delete next.page;
        if (!next.q) delete next.q;
        if (!next.archive) delete next.archive;
        if (!next.stage) delete next.stage;
        if (!next.status) delete next.status;
        if (!next.signed) delete next.signed;
        if (!next.page || next.page <= 1) delete next.page;
        return next;
      },
    });
  }

  function submitSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    updateSearch({ q: queryInput.trim() || undefined });
  }

  function clearFilters() {
    setQueryInput("");
    void navigate({
      search: () => (search.archive ? { archive: search.archive } : {}),
    });
  }

  function toggleRow(claimId: string) {
    setSelectedIds((prev) =>
      prev.includes(claimId) ? prev.filter((id) => id !== claimId) : [...prev, claimId],
    );
  }

  function toggleAllVisible() {
    if (allVisibleSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(directory.items.map((item) => item.id));
    }
  }

  function formatBulkSummary(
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

  async function handleStepDecision(params: {
    decision: "approved" | "rejected";
    decisionDate: string;
    decisionNote: string;
  }) {
    if (!activeStep) return;
    setBusy(true);
    setNotice(null);
    try {
      if (activeStep.isBulk) {
        const res = await bulkDecideExpenseClaimsFn({
          data: { claimIds: activeStep.target.ids, ...params },
        });
        if (!res.ok) {
          setNotice({ tone: "error", message: "Could not record the decision." });
          return;
        }
        setActiveStep(null);
        setSelectedIds([]);
        await router.invalidate();
        setNotice({
          tone: "success",
          message: formatBulkSummary(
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
          setNotice({ tone: "error", message: msg });
          return;
        }
        setActiveStep(null);
        await router.invalidate();
        setNotice({
          tone: "success",
          message: params.decision === "approved" ? "Claim approved." : "Claim rejected.",
        });
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleStepSign() {
    if (!activeStep) return;
    setBusy(true);
    setNotice(null);
    try {
      if (activeStep.isBulk) {
        const res = await bulkSignExpenseClaimsFn({
          data: { claimIds: activeStep.target.ids },
        });
        if (
          res.updatedCount === 0 &&
          res.skipped.some((entry) => entry.code === "no_active_signature")
        ) {
          setNotice({
            tone: "error",
            message:
              "No active treasurer signature is configured. Upload and activate a signature before signing claims.",
          });
          return;
        }
        setActiveStep(null);
        setSelectedIds([]);
        await router.invalidate();
        setNotice({
          tone: "success",
          message: formatBulkSummary(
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
          setNotice({ tone: "error", message: msg });
          return;
        }
        setActiveStep(null);
        await router.invalidate();
        setNotice({ tone: "success", message: "Claim signed." });
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleStepPaid(params: { paidDate: string }) {
    if (!activeStep) return;
    setBusy(true);
    setNotice(null);
    try {
      if (activeStep.isBulk) {
        const res = await bulkMarkExpenseClaimsPaidFn({
          data: { claimIds: activeStep.target.ids, paidDate: params.paidDate },
        });
        if (!res.ok) {
          setNotice({ tone: "error", message: "Enter a valid payment date (not in the future)." });
          return;
        }
        setActiveStep(null);
        setSelectedIds([]);
        await router.invalidate();
        setNotice({
          tone: "success",
          message: formatBulkSummary(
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
          setNotice({ tone: "error", message: msg });
          return;
        }
        setActiveStep(null);
        await router.invalidate();
        setNotice({
          tone: "success",
          message: "Claim marked paid and moved to the paid archive.",
          showPaidArchiveLink: currentArchive === "unpaid",
        });
      }
    } finally {
      setBusy(false);
    }
  }

  const activeFilters = [
    ...(search.q
      ? [
          {
            key: "q",
            label: `Search: ${search.q}`,
            onRemove: () => {
              setQueryInput("");
              updateSearch({ q: undefined });
            },
          },
        ]
      : []),
    ...(search.stage
      ? [
          {
            key: "stage",
            label: `${translateAdminPhrase("Stage")}: ${translateAdminPhrase(expenseStageLabel(search.stage))}`,
            onRemove: () => updateSearch({ stage: undefined }),
          },
        ]
      : []),
    ...(search.status
      ? [
          {
            key: "status",
            label: `Status: ${expenseStatusLabel(search.status)}`,
            onRemove: () => updateSearch({ status: undefined }),
          },
        ]
      : []),
    ...(search.signed
      ? [
          {
            key: "signed",
            label: `Signing: ${search.signed === "signed" ? "Signed" : "Unsigned"}`,
            onRemove: () => updateSearch({ signed: undefined }),
          },
        ]
      : []),
  ];

  const canRunAnyStep = permissions.canReview || permissions.canSign || permissions.canMarkPaid;

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Finance"
        icon={<Receipt className="h-7 w-7" />}
        title="Expense claims"
        description="Review member expense claims, receipts, and treasurer signatures."
      />

      <div
        role="tablist"
        aria-label={translateAdminPhrase("Claims")}
        className="flex flex-wrap items-center gap-2"
      >
        {(
          [
            {
              key: "unpaid" as const,
              label: translateAdminPhrase("Unpaid"),
              count: directory.counts.unpaid,
            },
            {
              key: "paid" as const,
              label: translateAdminPhrase("Paid"),
              count: directory.counts.paid,
            },
            {
              key: "all" as const,
              label: translateAdminPhrase("All"),
              count: directory.counts.all,
            },
          ] as const
        ).map((tab) => {
          const active = currentArchive === tab.key;
          const nextSearch: ExpensesSearch = { ...search };
          delete nextSearch.page;
          if (tab.key === "unpaid") delete nextSearch.archive;
          else nextSearch.archive = tab.key;
          return (
            <Link
              key={tab.key}
              to="/admin/expenses"
              search={nextSearch}
              role="tab"
              aria-selected={active}
              onClick={() => {
                setSelectedIds([]);
                setActiveStep(null);
              }}
              className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                active
                  ? "border-[var(--foreground)] bg-[var(--foreground)] text-[var(--background)]"
                  : "border-[var(--border)] bg-white text-stone-700 hover:bg-stone-50"
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10px] tabular-nums ${
                  active
                    ? "bg-[var(--background)]/20 text-[var(--background)]"
                    : "bg-stone-100 text-stone-600"
                }`}
              >
                {tab.count}
              </span>
            </Link>
          );
        })}
      </div>

      {notice ? (
        <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{notice.message}</span>
            {notice.showPaidArchiveLink ? (
              <button
                type="button"
                className="font-semibold underline"
                onClick={() => updateSearch({ archive: "paid" })}
              >
                {translateAdminPhrase("Open paid archive")}
              </button>
            ) : null}
          </div>
        </AdminNotice>
      ) : null}

      {activeStep ? (
        <ExpenseStepPanel
          action={activeStep.action}
          target={activeStep.target}
          activeSignatureName={directory.activeSignature?.name ?? null}
          busy={busy}
          onCancel={() => setActiveStep(null)}
          onSubmitDecision={handleStepDecision}
          onSubmitSign={handleStepSign}
          onSubmitPaid={handleStepPaid}
        />
      ) : null}

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="expense-claim-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="expense-claim-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder={translateAdminPhrase("Search description, recipient, or submitter")}
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "claim" : "claims"}`}
        filters={
          <>
            <label className="admin-label" htmlFor="expense-filter-stage">
              {translateAdminPhrase("Stage")}
              <select
                id="expense-filter-stage"
                className="admin-input h-9 py-0"
                value={search.stage ?? "all"}
                onChange={(event) =>
                  updateSearch({
                    stage:
                      event.target.value === "pending" ||
                      event.target.value === "approved" ||
                      event.target.value === "rejected" ||
                      event.target.value === "signed" ||
                      event.target.value === "paid"
                        ? event.target.value
                        : undefined,
                  })
                }
              >
                <option value="all">{translateAdminPhrase("All stages")}</option>
                <option value="pending">{translateAdminPhrase("Pending")}</option>
                <option value="approved">{translateAdminPhrase("Approved")}</option>
                <option value="rejected">{translateAdminPhrase("Rejected")}</option>
                <option value="signed">{translateAdminPhrase("Signed")}</option>
                <option value="paid">{translateAdminPhrase("Paid")}</option>
              </select>
            </label>
            <label className="admin-label" htmlFor="expense-filter-status">
              {translateAdminPhrase("Status")}
              <select
                id="expense-filter-status"
                className="admin-input h-9 py-0"
                value={search.status ?? "all"}
                onChange={(event) =>
                  updateSearch({
                    status:
                      event.target.value === "pending" ||
                      event.target.value === "approved" ||
                      event.target.value === "rejected"
                        ? event.target.value
                        : undefined,
                  })
                }
              >
                <option value="all">{translateAdminPhrase("All statuses")}</option>
                <option value="pending">{translateAdminPhrase("Pending")}</option>
                <option value="approved">{translateAdminPhrase("Approved")}</option>
                <option value="rejected">{translateAdminPhrase("Rejected")}</option>
              </select>
            </label>
            <label className="admin-label" htmlFor="expense-filter-signed">
              {translateAdminPhrase("Signing")}
              <select
                id="expense-filter-signed"
                className="admin-input h-9 py-0"
                value={search.signed ?? "all"}
                onChange={(event) =>
                  updateSearch({
                    signed:
                      event.target.value === "signed" || event.target.value === "unsigned"
                        ? event.target.value
                        : undefined,
                  })
                }
              >
                <option value="all">{translateAdminPhrase("All claims")}</option>
                <option value="unsigned">{translateAdminPhrase("Unsigned")}</option>
                <option value="signed">{translateAdminPhrase("Signed")}</option>
              </select>
            </label>
          </>
        }
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      {canRunAnyStep && selectedIds.length > 0 ? (
        <div className="admin-section flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-stone-700">
            <span>
              {selectedIds.length} {translateAdminPhrase("Selected claims").toLowerCase()}
            </span>
            <button
              type="button"
              className="font-normal text-stone-500 underline hover:text-stone-800"
              onClick={() => setSelectedIds([])}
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
                    setActiveStep({
                      action: "approve",
                      isBulk: true,
                      target: {
                        ids: selectedIds,
                        summaryLabel: `${selectedIds.length} ${translateAdminPhrase("Claims").toLowerCase()}`,
                      },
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
                    setActiveStep({
                      action: "reject",
                      isBulk: true,
                      target: {
                        ids: selectedIds,
                        summaryLabel: `${selectedIds.length} ${translateAdminPhrase("Claims").toLowerCase()}`,
                      },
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
                  setActiveStep({
                    action: "sign",
                    isBulk: true,
                    target: {
                      ids: selectedIds,
                      summaryLabel: `${selectedIds.length} ${translateAdminPhrase("Claims").toLowerCase()}`,
                    },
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
                  setActiveStep({
                    action: "mark_paid",
                    isBulk: true,
                    target: {
                      ids: selectedIds,
                      summaryLabel: `${selectedIds.length} ${translateAdminPhrase("Claims").toLowerCase()}`,
                    },
                  })
                }
              >
                <Wallet className="h-3.5 w-3.5" />
                {translateAdminPhrase("Mark paid")}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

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
              activeFilters.length > 0
                ? "No expense claims match these filters"
                : currentArchive === "paid"
                  ? "No paid expense claims yet"
                  : currentArchive === "unpaid"
                    ? "No unpaid expense claims"
                    : "No expense claims yet"
            }
            description={
              activeFilters.length > 0
                ? "Try a different search or clear the filters."
                : "Claims appear here when members submit expenses through the public form."
            }
            action={
              activeFilters.length > 0 ? <AdminClearFiltersButton onClick={clearFilters} /> : null
            }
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
                        onChange={toggleAllVisible}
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
                      onClick={(event) =>
                        onAdminRowClick(event, () => {
                          void navigate({
                            to: "/admin/expenses/$claimId",
                            params: { claimId: claim.id },
                          });
                        })
                      }
                    >
                      {canRunAnyStep ? (
                        <td className="px-4 py-4" data-no-row-click>
                          <input
                            type="checkbox"
                            aria-label={claim.description}
                            checked={checked}
                            onChange={() => toggleRow(claim.id)}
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
                                  setActiveStep({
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
                                  setActiveStep({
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
                                setActiveStep({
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
                                setActiveStep({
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
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
