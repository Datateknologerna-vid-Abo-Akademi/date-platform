import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { CreditCard, Plus, Search } from "lucide-react";
import * as React from "react";
import {
  ADMIN_COUNT_LINK_CLASS,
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
import { listSubscriptionsAdminPageFn } from "@/features/members/products-server-fns";
import { subscriptionExpiryLabel } from "@/features/members/SubscriptionFields";

type SubscriptionsSearch = {
  q?: string;
  expiry?: "expiring" | "lifetime";
  page?: number;
};

export const Route = createFileRoute("/admin/subscriptions/")({
  validateSearch: (search: Record<string, unknown>): SubscriptionsSearch => {
    const out: SubscriptionsSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (search.expiry === "expiring" || search.expiry === "lifetime") {
      out.expiry = search.expiry;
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
    expiry: search.expiry ?? "all",
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("members.subscription.view")) return null;
    const directory = await listSubscriptionsAdminPageFn({
      data: { ...deps, pageSize: 25 },
    });
    return {
      directory,
      canAdd: permissions.has("members.subscription.add"),
      canViewPayments: permissions.has("members.payment.view"),
    };
  },
  component: AdminSubscriptionsPage,
});

function AdminSubscriptionsPage() {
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
          {translateAdminPhrase("You do not have permission to view subscription plans.")}
        </p>
      </div>
    );
  }

  const { directory, canAdd, canViewPayments } = data;

  function updateSearch(patch: Partial<SubscriptionsSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: SubscriptionsSearch = { ...prev, ...patch };
        if (resetPage) delete next.page;
        if (!next.q) delete next.q;
        if (!next.expiry) delete next.expiry;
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
    ...(search.expiry
      ? [
          {
            key: "expiry",
            label: translateAdminPhrase("Expiry: {expiry}").replace(
              "{expiry}",
              translateAdminPhrase(
                search.expiry === "expiring" ? "Expiring plans" : "Lifetime plans",
              ),
            ),
            onRemove: () => updateSearch({ expiry: undefined }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Community"
        icon={<CreditCard className="h-7 w-7" />}
        title={translateAdminPhrase("Subscriptions")}
        description={translateAdminPhrase("Manage membership fee plans and renewal periods.")}
        actions={
          canAdd ? (
            <Link to="/admin/subscriptions/new" className="admin-primary-button">
              <Plus className="h-4 w-4" /> {translateAdminPhrase("New subscription")}
            </Link>
          ) : null
        }
      />

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="subscription-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="subscription-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder={translateAdminPhrase("Search subscription plan name")}
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={translateAdminPhrase(
          directory.totalCount === 1 ? "{count} plan" : "{count} plans",
        ).replace("{count}", String(directory.totalCount))}
        filters={
          <label className="admin-label" htmlFor="subscription-expiry-filter">
            {translateAdminPhrase("Expiry")}
            <select
              id="subscription-expiry-filter"
              className="admin-input h-9 py-0"
              value={search.expiry ?? "all"}
              onChange={(event) =>
                updateSearch({
                  expiry:
                    event.target.value === "expiring" || event.target.value === "lifetime"
                      ? event.target.value
                      : undefined,
                })
              }
            >
              <option value="all">{translateAdminPhrase("All plans")}</option>
              <option value="expiring">{translateAdminPhrase("Expiring plans")}</option>
              <option value="lifetime">{translateAdminPhrase("Lifetime plans")}</option>
            </select>
          </label>
        }
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      <section className="admin-section overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-sm font-semibold text-stone-900">
            {translateAdminPhrase("All subscription plans")}
          </h2>
          <p className="text-xs text-stone-500">
            {translateAdminPhrase("Open a plan to edit its price, expiry, and renewal period.")}
          </p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<CreditCard className="h-5 w-5" />}
            title={
              activeFilters.length > 0
                ? translateAdminPhrase("No subscription plans match these filters")
                : translateAdminPhrase("No subscription plans yet")
            }
            description={
              activeFilters.length > 0
                ? translateAdminPhrase("Try a different search or clear the filters.")
                : translateAdminPhrase(
                    "Create plans so members can pay membership fees and renewals.",
                  )
            }
            action={
              activeFilters.length > 0 ? (
                <AdminClearFiltersButton onClick={clearFilters} />
              ) : canAdd ? (
                <Link to="/admin/subscriptions/new" className="admin-primary-button">
                  <Plus className="h-4 w-4" /> {translateAdminPhrase("New subscription")}
                </Link>
              ) : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm md:min-w-[720px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-5 py-3">
                    {translateAdminPhrase("Plan")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Price")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Expiry")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Payments")}
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    {translateAdminPhrase("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((plan) => (
                  <tr
                    key={plan.id}
                    className="cursor-pointer hover:bg-stone-50/80"
                    onClick={(event) =>
                      onAdminRowClick(event, () => {
                        void navigate({
                          to: "/admin/subscriptions/$subscriptionId",
                          params: { subscriptionId: plan.id },
                        });
                      })
                    }
                  >
                    <td className="px-5 py-4">
                      <Link
                        to="/admin/subscriptions/$subscriptionId"
                        params={{ subscriptionId: plan.id }}
                        className="font-semibold text-stone-900 hover:underline"
                      >
                        {plan.name}
                      </Link>
                      <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-stone-500 md:hidden">
                        <span>
                          {(plan.priceCents / 100).toFixed(2)} {translateAdminPhrase("EUR")}
                        </span>
                        <span>·</span>
                        <span>{subscriptionExpiryLabel(plan)}</span>
                        <span>·</span>
                        {canViewPayments ? (
                          <Link
                            to="/admin/payments"
                            search={{ q: plan.name }}
                            className={ADMIN_COUNT_LINK_CLASS}
                          >
                            {translateAdminPhrase(
                              plan.paymentCount === 1 ? "{count} payment" : "{count} payments",
                            ).replace("{count}", String(plan.paymentCount))}
                          </Link>
                        ) : (
                          <span>
                            {translateAdminPhrase(
                              plan.paymentCount === 1 ? "{count} payment" : "{count} payments",
                            ).replace("{count}", String(plan.paymentCount))}
                          </span>
                        )}
                      </p>
                    </td>
                    <td className="hidden px-4 py-4 text-stone-600 md:table-cell">
                      {(plan.priceCents / 100).toFixed(2)} {translateAdminPhrase("EUR")}
                    </td>
                    <td className="hidden px-4 py-4 md:table-cell">
                      <AdminStatusBadge tone={plan.doesExpire ? "neutral" : "info"}>
                        {subscriptionExpiryLabel(plan)}
                      </AdminStatusBadge>
                    </td>
                    <td className="hidden px-4 py-4 text-stone-600 md:table-cell">
                      {canViewPayments ? (
                        <Link
                          to="/admin/payments"
                          search={{ q: plan.name }}
                          className={ADMIN_COUNT_LINK_CLASS}
                          title={`View payments for ${plan.name}`}
                        >
                          {plan.paymentCount}
                        </Link>
                      ) : (
                        plan.paymentCount
                      )}
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex justify-end">
                        <Link
                          to="/admin/subscriptions/$subscriptionId"
                          params={{ subscriptionId: plan.id }}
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
          itemLabel={translateAdminPhrase("plans")}
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
