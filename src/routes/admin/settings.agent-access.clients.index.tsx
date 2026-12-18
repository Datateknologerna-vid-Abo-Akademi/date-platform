import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { KeyRound, Plus, Search } from "lucide-react";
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
import { listOauthClientsAdminPageFn } from "@/features/agentaccess/server-fns";

type OauthClientsSearch = {
  q?: string;
  kind?: "public" | "confidential";
  page?: number;
};

export const Route = createFileRoute("/admin/settings/agent-access/clients/")({
  validateSearch: (search: Record<string, unknown>): OauthClientsSearch => {
    const out: OauthClientsSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (search.kind === "public" || search.kind === "confidential") out.kind = search.kind;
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
    kind: search.kind ?? "all",
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("agentaccess.client.view")) return null;
    const directory = await listOauthClientsAdminPageFn({
      data: { ...deps, pageSize: 25 },
    });
    return {
      directory,
      canAdd: permissions.has("agentaccess.client.add"),
      canChange: permissions.has("agentaccess.client.change"),
      canViewTokens: permissions.has("agentaccess.token.view"),
      canViewAudit: permissions.has("agentaccess.audit.view"),
    };
  },
  component: AdminAgentClientsPage,
});

function AdminAgentClientsPage() {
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
        <p className="text-sm text-stone-600">You do not have permission to view OAuth clients.</p>
      </div>
    );
  }

  const { directory, canAdd, canChange, canViewTokens, canViewAudit } = data;

  function updateSearch(patch: Partial<OauthClientsSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: OauthClientsSearch = { ...prev, ...patch };
        if (resetPage) delete next.page;
        if (!next.q) delete next.q;
        if (!next.kind) delete next.kind;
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
            label: `Search: ${search.q}`,
            onRemove: () => {
              setQueryInput("");
              updateSearch({ q: undefined });
            },
          },
        ]
      : []),
    ...(search.kind
      ? [
          {
            key: "kind",
            label: `Type: ${search.kind === "public" ? "Public" : "Confidential"}`,
            onRemove: () => updateSearch({ kind: undefined }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Settings"
        icon={<KeyRound className="h-7 w-7" />}
        title="OAuth clients"
        description="Manage OAuth 2.1 PKCE clients, redirect URIs, and allowed scopes."
        actions={
          <>
            {canViewTokens ? (
              <Link to="/admin/settings/agent-access/tokens" className="admin-secondary-button">
                Tokens
              </Link>
            ) : null}
            {canViewAudit ? (
              <Link to="/admin/settings/agent-access/audit" className="admin-secondary-button">
                {translateAdminPhrase("Audit log")}
              </Link>
            ) : null}
            <Link to="/admin/settings/agent-access/settings" className="admin-secondary-button">
              {translateAdminPhrase("Registration settings")}
            </Link>
            {canAdd ? (
              <Link to="/admin/settings/agent-access/clients/new" className="admin-primary-button">
                <Plus className="h-4 w-4" /> New client
              </Link>
            ) : null}
          </>
        }
      />

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="oauth-client-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="oauth-client-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder="Search client name or ID"
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "client" : "clients"}`}
        filters={
          <label className="admin-label" htmlFor="oauth-client-kind-filter">
            {translateAdminPhrase("Type")}
            <select
              id="oauth-client-kind-filter"
              className="admin-input h-9 py-0"
              value={search.kind ?? "all"}
              onChange={(event) =>
                updateSearch({
                  kind:
                    event.target.value === "public" || event.target.value === "confidential"
                      ? event.target.value
                      : undefined,
                })
              }
            >
              <option value="all">All clients</option>
              <option value="public">Public PKCE</option>
              <option value="confidential">Confidential</option>
            </select>
          </label>
        }
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      <section className="admin-section overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-sm font-semibold text-stone-900">Clients</h2>
          <p className="text-xs text-stone-500">
            Open a client to edit its name, redirect URIs, scopes, or client type.
          </p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<KeyRound className="h-5 w-5" />}
            title={
              activeFilters.length > 0
                ? "No OAuth clients match these filters"
                : "No OAuth clients yet"
            }
            description={
              activeFilters.length > 0
                ? "Try a different search or clear the filters."
                : "Register a client so an MCP tool or desktop app can request member authorization."
            }
            action={
              activeFilters.length > 0 ? (
                <AdminClearFiltersButton onClick={clearFilters} />
              ) : canAdd ? (
                <Link
                  to="/admin/settings/agent-access/clients/new"
                  className="admin-primary-button"
                >
                  <Plus className="h-4 w-4" /> New client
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
                    Client
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Type")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 lg:table-cell">
                    {translateAdminPhrase("Scopes")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 xl:table-cell">
                    Redirect URIs
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    Created
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    {translateAdminPhrase("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((client) => (
                  <tr
                    key={client.id}
                    className="cursor-pointer hover:bg-stone-50/80"
                    onClick={(event) =>
                      onAdminRowClick(event, () => {
                        void navigate({
                          to: "/admin/settings/agent-access/clients/$clientId",
                          params: { clientId: client.id },
                        });
                      })
                    }
                  >
                    <td className="px-5 py-4">
                      <Link
                        to="/admin/settings/agent-access/clients/$clientId"
                        params={{ clientId: client.id }}
                        className="font-semibold text-stone-900 hover:underline"
                      >
                        {client.name}
                      </Link>
                      <p className="mt-0.5 font-mono text-xs break-all text-stone-500">
                        {client.clientId}
                      </p>
                      <p className="mt-1 text-xs text-stone-500 md:hidden">
                        {client.isPublic ? "Public PKCE" : "Confidential"} ·{" "}
                        {client.allowedScopes.length}{" "}
                        {client.allowedScopes.length === 1 ? "scope" : "scopes"} ·{" "}
                        {client.redirectUris.length}{" "}
                        {client.redirectUris.length === 1 ? "redirect URI" : "redirect URIs"}
                      </p>
                    </td>
                    <td className="hidden px-4 py-4 md:table-cell">
                      <AdminStatusBadge tone={client.isPublic ? "info" : "neutral"}>
                        {client.isPublic ? "Public PKCE" : "Confidential"}
                      </AdminStatusBadge>
                    </td>
                    <td className="hidden px-4 py-4 text-xs text-stone-600 lg:table-cell">
                      {client.allowedScopes.join(", ") || "No scopes"}
                    </td>
                    <td className="hidden px-4 py-4 text-xs text-stone-600 xl:table-cell">
                      {client.redirectUris.length}
                    </td>
                    <td className="hidden px-4 py-4 text-xs text-stone-500 md:table-cell">
                      {formatAdminDate(client.createdAt)}
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex justify-end">
                        <Link
                          to="/admin/settings/agent-access/clients/$clientId"
                          params={{ clientId: client.id }}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                        >
                          {canChange ? "Edit" : "View"}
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
          itemLabel="clients"
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
