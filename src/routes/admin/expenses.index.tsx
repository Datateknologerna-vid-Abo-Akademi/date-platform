import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Receipt, Search } from "lucide-react";
import * as React from "react";
import {
  AdminFilterBar,
  AdminNotice,
  AdminPageHeader,
  AdminSearchButton,
} from "@/components/admin/admin-ui";
import { parseAdminPageParam, useAdminListSearch } from "@/components/admin/list-search";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { ExpenseListStepPanel } from "@/features/expenses/admin/ExpenseListStepPanel";
import { ExpensesBulkActionsBar } from "@/features/expenses/admin/ExpensesBulkActionsBar";
import { ExpensesClaimsTable } from "@/features/expenses/admin/ExpensesClaimsTable";
import {
  buildExpenseActiveFilters,
  ExpensesArchiveTabs,
  ExpensesFilterControls,
} from "@/features/expenses/admin/ExpensesFilterControls";
import type {
  ActiveExpenseStep,
  ExpenseListNotice,
  ExpensesSearch,
} from "@/features/expenses/admin/expenses-admin-types";
import { listExpenseClaimsForReviewAdminPageFn } from "@/features/expenses/server-fns";
import { getActiveLocale } from "@/platform/i18n";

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
    const page = parseAdminPageParam(search.page);
    if (page) out.page = page;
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
  const locale = getActiveLocale();
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [activeStep, setActiveStep] = React.useState<ActiveExpenseStep | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [notice, setNotice] = React.useState<ExpenseListNotice | null>(null);

  const { queryInput, setQueryInput, updateSearch, submitSearch } =
    useAdminListSearch<ExpensesSearch>({
      search,
      setSearch: (updater) => {
        void navigate({ search: updater });
      },
    });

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

  function clearFilters() {
    setQueryInput("");
    updateSearch({
      q: undefined,
      stage: undefined,
      status: undefined,
      signed: undefined,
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

  const activeFilters = buildExpenseActiveFilters(search, {
    onClearQuery: () => {
      setQueryInput("");
      updateSearch({ q: undefined });
    },
    onUpdate: (patch) => updateSearch(patch),
  });

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Finance"
        icon={<Receipt className="h-7 w-7" />}
        title="Expense claims"
        description="Review member expense claims, receipts, and treasurer signatures."
      />

      <ExpensesArchiveTabs
        search={search}
        currentArchive={currentArchive}
        counts={directory.counts}
        onSelectTab={() => {
          setSelectedIds([]);
          setActiveStep(null);
        }}
      />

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
        <ExpenseListStepPanel
          activeStep={activeStep}
          activeSignatureName={directory.activeSignature?.name ?? null}
          currentArchive={currentArchive}
          locale={locale}
          busy={busy}
          onBusyChange={setBusy}
          onNotice={setNotice}
          onClose={() => setActiveStep(null)}
          onClearSelection={() => setSelectedIds([])}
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
          <ExpensesFilterControls search={search} onUpdate={(patch) => updateSearch(patch)} />
        }
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      <ExpensesBulkActionsBar
        selectedIds={selectedIds}
        permissions={permissions}
        busy={busy}
        onClearSelection={() => setSelectedIds([])}
        onStartStep={setActiveStep}
      />

      <ExpensesClaimsTable
        directory={directory}
        permissions={permissions}
        currentArchive={currentArchive}
        locale={locale}
        hasActiveFilters={activeFilters.length > 0}
        selectedIds={selectedIds}
        allVisibleSelected={allVisibleSelected}
        busy={busy}
        onClearFilters={clearFilters}
        onToggleRow={toggleRow}
        onToggleAllVisible={toggleAllVisible}
        onOpenClaim={(claimId) => {
          void navigate({
            to: "/admin/expenses/$claimId",
            params: { claimId },
          });
        }}
        onStartStep={setActiveStep}
        onPageChange={(page) => updateSearch({ page }, false)}
      />
    </div>
  );
}
