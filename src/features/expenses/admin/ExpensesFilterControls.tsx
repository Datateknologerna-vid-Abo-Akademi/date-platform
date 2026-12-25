import { Link } from "@tanstack/react-router";
import { translateAdminPhrase } from "@/features/admin/copy";
import { expenseStageLabel, expenseStatusLabel } from "@/features/expenses/validation";
import type { ExpenseDirectory, ExpensesSearch } from "./expenses-admin-types";

export function buildExpenseActiveFilters(
  search: ExpensesSearch,
  callbacks: {
    onClearQuery: () => void;
    onUpdate: (patch: Partial<ExpensesSearch>) => void;
  },
) {
  return [
    ...(search.q
      ? [
          {
            key: "q",
            label: `Search: ${search.q}`,
            onRemove: callbacks.onClearQuery,
          },
        ]
      : []),
    ...(search.stage
      ? [
          {
            key: "stage",
            label: `${translateAdminPhrase("Stage")}: ${translateAdminPhrase(expenseStageLabel(search.stage))}`,
            onRemove: () => callbacks.onUpdate({ stage: undefined }),
          },
        ]
      : []),
    ...(search.status
      ? [
          {
            key: "status",
            label: `Status: ${expenseStatusLabel(search.status)}`,
            onRemove: () => callbacks.onUpdate({ status: undefined }),
          },
        ]
      : []),
    ...(search.signed
      ? [
          {
            key: "signed",
            label: `Signing: ${search.signed === "signed" ? "Signed" : "Unsigned"}`,
            onRemove: () => callbacks.onUpdate({ signed: undefined }),
          },
        ]
      : []),
  ];
}

export function ExpensesArchiveTabs({
  search,
  currentArchive,
  counts,
  onSelectTab,
}: {
  search: ExpensesSearch;
  currentArchive: "unpaid" | "paid" | "all";
  counts: ExpenseDirectory["counts"];
  onSelectTab: () => void;
}) {
  return (
    <div
      data-admin-tour="expenses-archive-tabs"
      role="tablist"
      aria-label={translateAdminPhrase("Claims")}
      className="flex flex-wrap items-center gap-2"
    >
      {(
        [
          {
            key: "unpaid" as const,
            label: translateAdminPhrase("Unpaid"),
            count: counts.unpaid,
          },
          {
            key: "paid" as const,
            label: translateAdminPhrase("Paid"),
            count: counts.paid,
          },
          {
            key: "all" as const,
            label: translateAdminPhrase("All"),
            count: counts.all,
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
            onClick={onSelectTab}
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
  );
}

export function ExpensesFilterControls({
  search,
  onUpdate,
}: {
  search: ExpensesSearch;
  onUpdate: (patch: Partial<ExpensesSearch>) => void;
}) {
  return (
    <>
      <label className="admin-label" htmlFor="expense-filter-stage">
        {translateAdminPhrase("Stage")}
        <select
          id="expense-filter-stage"
          className="admin-input h-9 py-0"
          value={search.stage ?? "all"}
          onChange={(event) =>
            onUpdate({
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
            onUpdate({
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
            onUpdate({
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
  );
}
