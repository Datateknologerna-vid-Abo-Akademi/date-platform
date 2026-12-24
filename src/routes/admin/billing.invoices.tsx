import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { Download, Receipt, Trash2 } from "lucide-react";
import * as React from "react";
import { AdminAccessDenied, AdminBackLink, AdminSearchForm } from "@/components/admin/admin-chrome";
import { formatAdminDate } from "@/components/admin/admin-format";
import {
  AdminClearFiltersButton,
  AdminEmptyState,
  AdminFilterBar,
  AdminNotice,
  AdminPageHeader,
  AdminPagination,
} from "@/components/admin/admin-ui";
import { parseAdminPageParam, useAdminListSearch } from "@/components/admin/list-search";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { Button } from "@/components/ui/button";
import { translateAdminPhrase } from "@/features/admin/copy";
import { formatFinnishReferenceNumber } from "@/features/billing/reference";
import {
  deleteBillingInvoiceAdminFn,
  exportBillingInvoicesCsvAdminFn,
  listBillingInvoiceEventOptionsAdminFn,
  listBillingInvoicesAdminPageFn,
} from "@/features/billing/server-fns";
import { downloadCsvFile } from "@/lib/csv-download";

type InvoicesSearch = {
  q?: string;
  eventId?: string;
  page?: number;
};

export const Route = createFileRoute("/admin/billing/invoices")({
  validateSearch: (search: Record<string, unknown>): InvoicesSearch => {
    const out: InvoicesSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (typeof search.eventId === "string" && search.eventId.trim()) {
      out.eventId = search.eventId.trim();
    }
    const page =
      typeof search.page === "string" && !/^\d+$/.test(search.page)
        ? undefined
        : parseAdminPageParam(search.page);
    if (page) out.page = page;
    return out;
  },
  loaderDeps: ({ search }) => ({
    query: search.q,
    eventId: search.eventId,
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("billing.invoice.view")) return null;
    const [directory, events] = await Promise.all([
      listBillingInvoicesAdminPageFn({ data: { ...deps, pageSize: 25 } }),
      listBillingInvoiceEventOptionsAdminFn(),
    ]);
    return {
      directory,
      events,
      canViewConfig: permissions.has("billing.config.view"),
      canExport: permissions.has("billing.config.view") && permissions.has("billing.invoice.view"),
      canDelete: permissions.has("billing.config.delete"),
    };
  },
  component: AdminBillingInvoicesPage,
});

function AdminBillingInvoicesPage() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const router = useRouter();
  const { queryInput, setQueryInput, updateSearch, submitSearch, clearFilters } =
    useAdminListSearch<InvoicesSearch>({
      search,
      setSearch: (updater) => {
        void navigate({ search: updater });
      },
    });
  const {
    error,
    setError,
    busy: exporting,
    run,
  } = useAdminFormAction({
    invalidate: () => router.invalidate(),
  });
  const [deletingId, setDeletingId] = React.useState<string | null>(null);

  if (!data) {
    return (
      <AdminAccessDenied variant="card" message="You do not have permission to view invoices." />
    );
  }

  const { directory, events, canViewConfig, canExport, canDelete } = data;

  async function removeInvoice(invoiceId: string, invoiceNumber: string) {
    if (!window.confirm(`Delete invoice ${invoiceNumber}? This cannot be undone.`)) {
      return;
    }
    setDeletingId(invoiceId);
    await run(
      async () => {
        const res = await deleteBillingInvoiceAdminFn({ data: { invoiceId } });
        if (!res.ok) {
          setError("Invoice could not be deleted or no longer exists.");
          return false;
        }
        return true;
      },
      {
        trackBusy: false,
        invalidate: true,
        errorMessage: "Could not delete the invoice. Try again.",
        onAfter: () => setDeletingId(null),
      },
    );
  }

  async function downloadCsv(eventId: string) {
    await run(
      async () => {
        const csv = await exportBillingInvoicesCsvAdminFn({ data: eventId });
        downloadCsvFile(csv, `invoices-${eventId}.csv`);
      },
      { errorMessage: "Could not export invoice CSV." },
    );
  }

  const eventLabel =
    search.eventId !== undefined
      ? (events.find((event) => event.id === search.eventId)?.titleSv ?? search.eventId)
      : null;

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
    ...(search.eventId
      ? [
          {
            key: "eventId",
            label: `Event: ${eventLabel}`,
            onRemove: () => updateSearch({ eventId: undefined }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Finance"
        icon={<Receipt className="h-7 w-7" />}
        title="Invoices"
        description="Search issued invoices and export event billing data."
        back={
          canViewConfig ? <AdminBackLink to="/admin/billing" label="Configurations" /> : undefined
        }
        actions={
          search.eventId && canExport ? (
            <Button
              type="button"
              disabled={exporting}
              onClick={() => void downloadCsv(search.eventId ?? "")}
            >
              <Download className="h-4 w-4" /> {exporting ? "Exporting..." : "Export CSV"}
            </Button>
          ) : null
        }
      />

      {error ? (
        <AdminNotice tone="error" onDismiss={() => setError(null)}>
          {error}
        </AdminNotice>
      ) : null}

      <AdminFilterBar
        search={
          <AdminSearchForm
            id="billing-invoice-search"
            value={queryInput}
            onChange={setQueryInput}
            onSubmit={submitSearch}
            placeholder="Search invoice, reference, attendee, or event"
          />
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "invoice" : "invoices"}`}
        filters={
          <label className="admin-label" htmlFor="billing-invoice-event-filter">
            {translateAdminPhrase("Event")}
            <select
              id="billing-invoice-event-filter"
              className="admin-input h-9 py-0"
              value={search.eventId ?? "all"}
              onChange={(event) =>
                updateSearch({
                  eventId: event.target.value === "all" ? undefined : event.target.value,
                })
              }
            >
              <option value="all">{translateAdminPhrase("All events")}</option>
              {events.map((event) => (
                <option key={event.id} value={event.id}>
                  {event.titleSv}
                </option>
              ))}
            </select>
          </label>
        }
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      <section className="admin-section overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-stone-900">
            <Receipt className="h-4 w-4" /> Issued invoices
          </h2>
          <p className="text-xs text-stone-500">
            Export a filtered event to CSV or remove an individual invoice when needed.
          </p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<Receipt className="h-5 w-5" />}
            title={
              activeFilters.length > 0
                ? "No invoices match these filters"
                : "No invoices issued yet"
            }
            description={
              activeFilters.length > 0
                ? "Try a different search or clear the filters."
                : "Invoices appear here after event registrations are billed."
            }
            action={
              activeFilters.length > 0 ? <AdminClearFiltersButton onClick={clearFilters} /> : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm md:min-w-[900px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-5 py-3">
                    Invoice
                  </th>
                  <th scope="col" className="hidden px-4 py-3 lg:table-cell">
                    {translateAdminPhrase("Event")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    Attendee
                  </th>
                  <th scope="col" className="hidden px-4 py-3 lg:table-cell">
                    Reference
                  </th>
                  <th scope="col" className="hidden px-4 py-3 lg:table-cell">
                    {translateAdminPhrase("Amount")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 xl:table-cell">
                    Issued
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    Due
                  </th>
                  {canDelete ? (
                    <th scope="col" className="px-5 py-3 text-right">
                      {translateAdminPhrase("Actions")}
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((invoice) => (
                  <tr key={invoice.id} className="hover:bg-stone-50/80">
                    <td className="px-5 py-4">
                      <p className="font-mono text-xs font-semibold text-stone-900">
                        {invoice.invoiceNumber}
                      </p>
                      <p className="mt-1 text-xs text-stone-500 md:hidden">
                        {invoice.eventTitleSv} · {invoice.attendeeName} {invoice.attendeeLastName} ·{" "}
                        {(invoice.amountCents / 100).toFixed(2)} {invoice.currency} · due{" "}
                        {formatAdminDate(invoice.dueDate)}
                      </p>
                    </td>
                    <td className="hidden px-4 py-4 text-stone-700 lg:table-cell">
                      {invoice.eventTitleSv}
                    </td>
                    <td className="hidden px-4 py-4 md:table-cell">
                      <p className="font-medium text-stone-900">
                        {invoice.attendeeName} {invoice.attendeeLastName}
                      </p>
                      <p className="text-xs break-all text-stone-500">{invoice.attendeeEmail}</p>
                    </td>
                    <td className="hidden px-4 py-4 font-mono text-xs text-stone-700 lg:table-cell">
                      {formatFinnishReferenceNumber(invoice.referenceNumber)}
                    </td>
                    <td className="hidden px-4 py-4 font-mono text-xs text-stone-700 lg:table-cell">
                      {(invoice.amountCents / 100).toFixed(2)} {invoice.currency}
                    </td>
                    <td className="hidden px-4 py-4 text-xs text-stone-600 xl:table-cell">
                      {formatAdminDate(invoice.invoiceDate)}
                    </td>
                    <td className="hidden px-4 py-4 text-xs text-stone-600 md:table-cell">
                      {formatAdminDate(invoice.dueDate)}
                    </td>
                    {canDelete ? (
                      <td className="px-5 py-4 text-right">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={deletingId === invoice.id}
                          onClick={() => void removeInvoice(invoice.id, invoice.invoiceNumber)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          {translateAdminPhrase("Delete")}
                        </Button>
                      </td>
                    ) : null}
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
          itemLabel="invoices"
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
