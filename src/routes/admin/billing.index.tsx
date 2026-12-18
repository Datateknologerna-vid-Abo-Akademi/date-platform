import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { Download, FileSpreadsheet, Plus, Search } from "lucide-react";
import * as React from "react";
import { formatAdminDate } from "@/components/admin/admin-format";
import {
  ADMIN_COUNT_LINK_CLASS,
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
  exportBillingInvoicesCsvAdminFn,
  listBillingConfigsAdminPageFn,
} from "@/features/billing/server-fns";
import { downloadCsvFile } from "@/lib/csv-download";

type BillingSearch = {
  q?: string;
  integration?: "invoice" | "stripe";
  page?: number;
};

export const Route = createFileRoute("/admin/billing/")({
  validateSearch: (search: Record<string, unknown>): BillingSearch => {
    const out: BillingSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (search.integration === "invoice" || search.integration === "stripe") {
      out.integration = search.integration;
    }
    const rawPage =
      typeof search.page === "number"
        ? search.page
        : typeof search.page === "string"
          ? /^\d+$/.test(search.page)
            ? Number.parseInt(search.page, 10)
            : Number.NaN
          : Number.NaN;
    if (Number.isFinite(rawPage) && rawPage >= 2) out.page = Math.floor(rawPage);
    return out;
  },
  loaderDeps: ({ search }) => ({
    query: search.q,
    integration: search.integration ?? "all",
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("billing.config.view")) {
      if (permissions.has("billing.invoice.view")) {
        throw redirect({ to: "/admin/billing/invoices" });
      }
      return null;
    }
    const directory = await listBillingConfigsAdminPageFn({
      data: { ...deps, pageSize: 25 },
    });
    return {
      directory,
      canAdd: permissions.has("billing.config.add"),
      canViewInvoices: permissions.has("billing.invoice.view"),
    };
  },
  component: AdminBillingPage,
});

function integrationLabel(value: string): string {
  return value === "stripe" ? "Stripe" : "Invoice (Finnish ref)";
}

function AdminBillingPage() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const [queryInput, setQueryInput] = React.useState(search.q ?? "");
  const [error, setError] = React.useState<string | null>(null);
  const [exporting, setExporting] = React.useState<string | null>(null);

  React.useEffect(() => {
    setQueryInput(search.q ?? "");
  }, [search.q]);

  if (!data) {
    return (
      <div className="admin-section p-5">
        <p className="text-sm text-stone-600">
          You do not have permission to view billing configurations.
        </p>
      </div>
    );
  }

  const { directory, canAdd, canViewInvoices } = data;

  function updateSearch(patch: Partial<BillingSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: BillingSearch = { ...prev, ...patch };
        if (resetPage) delete next.page;
        if (!next.q) delete next.q;
        if (!next.integration) delete next.integration;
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
    void navigate({ search: () => ({}) });
  }

  async function downloadCsv(eventId: string) {
    setError(null);
    setExporting(eventId);
    try {
      const csv = await exportBillingInvoicesCsvAdminFn({ data: eventId });
      downloadCsvFile(csv, `invoices-${eventId}.csv`);
    } catch {
      setError("Could not export invoice CSV.");
    } finally {
      setExporting(null);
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
    ...(search.integration
      ? [
          {
            key: "integration",
            label: `Integration: ${search.integration === "stripe" ? "Stripe" : "Invoice"}`,
            onRemove: () => updateSearch({ integration: undefined }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Finance"
        icon={<FileSpreadsheet className="h-7 w-7" />}
        title="Event billing"
        description="Configure event invoice pricing, Finnish 7-3-1 reference number billing, and CSV exports."
        actions={
          <>
            {canViewInvoices ? (
              <Link to="/admin/billing/invoices" className="admin-secondary-button">
                {translateAdminPhrase("Invoices")}
              </Link>
            ) : null}
            {canAdd ? (
              <Link to="/admin/billing/new" className="admin-primary-button">
                <Plus className="h-4 w-4" /> New configuration
              </Link>
            ) : null}
          </>
        }
      />

      {error ? (
        <AdminNotice tone="error" onDismiss={() => setError(null)}>
          {error}
        </AdminNotice>
      ) : null}

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="billing-config-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="billing-config-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder="Search event"
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "configuration" : "configurations"}`}
        filters={
          <label className="admin-label" htmlFor="billing-integration-filter">
            {translateAdminPhrase("Integration")}
            <select
              id="billing-integration-filter"
              className="admin-input h-9 py-0"
              value={search.integration ?? "all"}
              onChange={(event) =>
                updateSearch({
                  integration:
                    event.target.value === "invoice" || event.target.value === "stripe"
                      ? event.target.value
                      : undefined,
                })
              }
            >
              <option value="all">All integrations</option>
              <option value="invoice">Invoice (Finnish ref)</option>
              <option value="stripe">Stripe</option>
            </select>
          </label>
        }
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      <section className="admin-section overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-stone-900">
            <FileSpreadsheet className="h-4 w-4" />
            Configured events
          </h2>
          <p className="text-xs text-stone-500">
            Open a configuration to edit pricing, due date, or the price selector.
          </p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<FileSpreadsheet className="h-5 w-5" />}
            title={
              activeFilters.length > 0
                ? "No billing configurations match these filters"
                : "No billing configurations yet"
            }
            description={
              activeFilters.length > 0
                ? "Try a different search or clear the filters."
                : "Configure an event to issue invoices with Finnish reference numbers."
            }
            action={
              activeFilters.length > 0 ? (
                <AdminClearFiltersButton onClick={clearFilters} />
              ) : canAdd ? (
                <Link to="/admin/billing/new" className="admin-primary-button">
                  <Plus className="h-4 w-4" /> New configuration
                </Link>
              ) : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm md:min-w-[860px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-5 py-3">
                    {translateAdminPhrase("Event")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Integration")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    Base price
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    Due date
                  </th>
                  {canViewInvoices ? (
                    <th scope="col" className="hidden px-4 py-3 md:table-cell">
                      {translateAdminPhrase("Invoices")}
                    </th>
                  ) : null}
                  <th scope="col" className="px-5 py-3 text-right">
                    {translateAdminPhrase("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((config) => (
                  <tr
                    key={config.id}
                    className="cursor-pointer hover:bg-stone-50/80"
                    onClick={(event) =>
                      onAdminRowClick(event, () => {
                        void navigate({
                          to: "/admin/billing/$eventId",
                          params: { eventId: config.eventId },
                        });
                      })
                    }
                  >
                    <td className="px-5 py-4">
                      <Link
                        to="/admin/billing/$eventId"
                        params={{ eventId: config.eventId }}
                        className="font-semibold text-stone-900 hover:underline"
                      >
                        {config.eventTitleSv}
                      </Link>
                      <p className="mt-0.5 text-xs text-stone-500">
                        {formatAdminDate(config.eventDateStart)}
                      </p>
                      <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-stone-500 md:hidden">
                        <span>{integrationLabel(config.integrationType)}</span>
                        <span>·</span>
                        <span>
                          {(config.basePriceCents / 100).toFixed(2)} {config.currency}
                        </span>
                        <span>· due {formatAdminDate(config.dueDate)}</span>
                        {canViewInvoices ? (
                          <>
                            <span>·</span>
                            <Link
                              to="/admin/billing/invoices"
                              search={{ eventId: config.eventId }}
                              className={ADMIN_COUNT_LINK_CLASS}
                            >
                              {config.invoiceCount}{" "}
                              {config.invoiceCount === 1 ? "invoice" : "invoices"}
                            </Link>
                          </>
                        ) : null}
                      </p>
                    </td>
                    <td className="hidden px-4 py-4 md:table-cell">
                      <AdminStatusBadge
                        tone={config.integrationType === "stripe" ? "info" : "neutral"}
                      >
                        {integrationLabel(config.integrationType)}
                      </AdminStatusBadge>
                    </td>
                    <td className="hidden px-4 py-4 font-mono text-xs text-stone-600 md:table-cell">
                      {(config.basePriceCents / 100).toFixed(2)} {config.currency}
                    </td>
                    <td className="hidden px-4 py-4 text-xs text-stone-600 md:table-cell">
                      {formatAdminDate(config.dueDate)}
                    </td>
                    {canViewInvoices ? (
                      <td className="hidden px-4 py-4 md:table-cell">
                        <Link
                          to="/admin/billing/invoices"
                          search={{ eventId: config.eventId }}
                          className={ADMIN_COUNT_LINK_CLASS}
                          title={`View invoices for ${config.eventTitleSv}`}
                        >
                          {config.invoiceCount}
                        </Link>
                      </td>
                    ) : null}
                    <td className="px-5 py-4">
                      <div className="flex items-center justify-end gap-1.5">
                        <Link
                          to="/admin/billing/$eventId"
                          params={{ eventId: config.eventId }}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                        >
                          {translateAdminPhrase("Edit")}
                        </Link>
                        {canViewInvoices ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={exporting === config.eventId}
                            onClick={() => void downloadCsv(config.eventId)}
                          >
                            <Download className="h-3.5 w-3.5" /> CSV
                          </Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <AdminPagination
          page={directory.page}
          totalPages={directory.totalPages}
          totalCount={directory.totalCount}
          itemLabel="configurations"
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
