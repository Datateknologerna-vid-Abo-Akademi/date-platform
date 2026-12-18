import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { CreditCard, Plus, Search } from "lucide-react";
import * as React from "react";
import { formatAdminDate } from "@/components/admin/admin-format";
import {
  AdminClearFiltersButton,
  AdminEmptyState,
  AdminFilterBar,
  AdminPageHeader,
  AdminPagination,
  AdminSearchButton,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { onAdminRowClick } from "@/components/admin/clickable-row";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { listSubscriptionPaymentsAdminPageFn } from "@/features/members/products-server-fns";

type PaymentsSearch = {
  q?: string;
  status?: "active" | "expired";
  page?: number;
};

export const Route = createFileRoute("/admin/payments/")({
  validateSearch: (search: Record<string, unknown>): PaymentsSearch => {
    const out: PaymentsSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (search.status === "active" || search.status === "expired") out.status = search.status;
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
    status: search.status ?? "all",
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("members.payment.view")) return null;
    const directory = await listSubscriptionPaymentsAdminPageFn({
      data: { ...deps, pageSize: 25 },
    });
    return {
      directory,
      canAdd: permissions.has("members.payment.add"),
    };
  },
  component: AdminPaymentsPage,
});

function AdminPaymentsPage() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const [queryInput, setQueryInput] = React.useState(search.q ?? "");

  React.useEffect(() => {
    setQueryInput(search.q ?? "");
  }, [search.q]);

  if (!data) {
    return (
      <div className="admin-section p-5">
        <p className="text-sm text-stone-600">
          {translateAdminPhrase("You do not have permission to view subscription payments.")}
        </p>
      </div>
    );
  }

  const { directory, canAdd } = data;

  function updateSearch(patch: Partial<PaymentsSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: PaymentsSearch = { ...prev, ...patch };
        if (resetPage) delete next.page;
        if (!next.q) delete next.q;
        if (!next.status) delete next.status;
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

  const activeFilters = [
    ...(search.q
      ? [
          {
            key: "q",
            label: translateAdminPhrase("Search: {query}").replace("{query}", search.q),
            onRemove: () => {
              setQueryInput("");
              updateSearch({ q: undefined });
            },
          },
        ]
      : []),
    ...(search.status
      ? [
          {
            key: "status",
            label: translateAdminPhrase("Status: {status}").replace(
              "{status}",
              translateAdminPhrase(search.status === "active" ? "Active" : "Expired"),
            ),
            onRemove: () => updateSearch({ status: undefined }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Community"
        icon={<CreditCard className="h-7 w-7" />}
        title="Subscription payments"
        description="Record and manage paid membership subscriptions for voting eligibility."
        actions={
          canAdd ? (
            <Link to="/admin/payments/new" className="admin-primary-button">
              <Plus className="h-4 w-4" /> {translateAdminPhrase("Record payment")}
            </Link>
          ) : null
        }
      />

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="payment-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="payment-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder={translateAdminPhrase("Search member or subscription")}
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={translateAdminPhrase(
          directory.totalCount === 1 ? "{count} payment" : "{count} payments",
        ).replace("{count}", String(directory.totalCount))}
        filters={
          <label className="admin-label" htmlFor="payment-status-filter">
            {translateAdminPhrase("Status")}
            <select
              id="payment-status-filter"
              className="admin-input h-9 py-0"
              value={search.status ?? "all"}
              onChange={(event) =>
                updateSearch({
                  status:
                    event.target.value === "active" || event.target.value === "expired"
                      ? event.target.value
                      : undefined,
                })
              }
            >
              <option value="all">{translateAdminPhrase("All payments")}</option>
              <option value="active">{translateAdminPhrase("Active")}</option>
              <option value="expired">{translateAdminPhrase("Expired")}</option>
            </select>
          </label>
        }
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      <section className="admin-section overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-sm font-semibold text-stone-900">
            {translateAdminPhrase("Payments")}
          </h2>
          <p className="text-xs text-stone-500">
            {translateAdminPhrase("Open a payment to edit its paid date, expiry, and amount.")}
          </p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<CreditCard className="h-5 w-5" />}
            title={
              activeFilters.length > 0
                ? "No payments match these filters"
                : "No subscription payments yet"
            }
            description={
              activeFilters.length > 0
                ? "Try a different search or clear the filters."
                : "Record a payment to grant membership voting eligibility."
            }
            action={
              activeFilters.length > 0 ? (
                <AdminClearFiltersButton onClick={clearFilters} />
              ) : canAdd ? (
                <Link to="/admin/payments/new" className="admin-primary-button">
                  <Plus className="h-4 w-4" /> {translateAdminPhrase("Record payment")}
                </Link>
              ) : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm md:min-w-[920px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-5 py-3">
                    {translateAdminPhrase("Member")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 lg:table-cell">
                    {translateAdminPhrase("Subscription")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Paid")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 lg:table-cell">
                    {translateAdminPhrase("Amount")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Expires")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Status")}
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    {translateAdminPhrase("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((payment) => (
                  <tr
                    key={payment.id}
                    className="cursor-pointer hover:bg-stone-50/80"
                    onClick={(event) =>
                      onAdminRowClick(event, () => {
                        void navigate({
                          to: "/admin/payments/$paymentId",
                          params: { paymentId: payment.id },
                        });
                      })
                    }
                  >
                    <td className="px-5 py-4">
                      <Link
                        to="/admin/members/$memberId"
                        params={{ memberId: payment.userId }}
                        className="font-semibold text-stone-900 hover:underline"
                      >
                        {payment.memberName}
                      </Link>
                      <p className="mt-0.5 text-xs break-all text-stone-500">
                        {payment.memberEmail}
                      </p>
                      <p className="mt-1 text-xs text-stone-500 md:hidden">
                        {payment.subscriptionName} · {formatAdminDate(payment.datePaid)} ·{" "}
                        {payment.dateExpires
                          ? formatAdminDate(payment.dateExpires)
                          : translateAdminPhrase("Lifetime")}{" "}
                        · {translateAdminPhrase(payment.isActive ? "Active" : "Expired")}
                      </p>
                    </td>
                    <td className="hidden px-4 py-4 text-xs text-stone-700 lg:table-cell">
                      {payment.subscriptionName} ({(payment.priceCents / 100).toFixed(2)} EUR)
                    </td>
                    <td className="hidden px-4 py-4 text-xs text-stone-600 md:table-cell">
                      {formatAdminDate(payment.datePaid)}
                    </td>
                    <td className="hidden px-4 py-4 text-xs text-stone-600 lg:table-cell">
                      {payment.amountPaidCents === null
                        ? translateAdminPhrase("Not recorded")
                        : `${(payment.amountPaidCents / 100).toFixed(2)} EUR`}
                    </td>
                    <td className="hidden px-4 py-4 text-xs text-stone-600 md:table-cell">
                      {payment.dateExpires
                        ? formatAdminDate(payment.dateExpires)
                        : translateAdminPhrase("Lifetime")}
                    </td>
                    <td className="hidden px-4 py-4 md:table-cell">
                      <AdminStatusBadge tone={payment.isActive ? "success" : "neutral"}>
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${payment.isActive ? "bg-emerald-500" : "bg-stone-400"}`}
                        />
                        {payment.isActive ? "Active" : "Expired"}
                      </AdminStatusBadge>
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex justify-end">
                        <Link
                          to="/admin/payments/$paymentId"
                          params={{ paymentId: payment.id }}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                        >
                          {translateAdminPhrase("Edit")}
                        </Link>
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
          itemLabel="payments"
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
