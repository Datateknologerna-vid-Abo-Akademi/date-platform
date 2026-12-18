import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { Ban, KeyRound, Search } from "lucide-react";
import * as React from "react";
import { formatAdminDateTime } from "@/components/admin/admin-format";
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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import {
  listAgentTokensAdminPageFn,
  revokeAgentTokenAdminFn,
} from "@/features/agentaccess/server-fns";

type TokensSearch = {
  q?: string;
  status?: "active" | "revoked" | "expired";
  page?: number;
};

function statusTone(status: string): "success" | "neutral" | "warning" {
  if (status === "active") return "success";
  if (status === "expired") return "warning";
  return "neutral";
}

export const Route = createFileRoute("/admin/settings/agent-access/tokens")({
  validateSearch: (search: Record<string, unknown>): TokensSearch => {
    const out: TokensSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (search.status === "active" || search.status === "revoked" || search.status === "expired") {
      out.status = search.status;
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
    status: search.status ?? "all",
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("agentaccess.token.view")) return null;
    const directory = await listAgentTokensAdminPageFn({
      data: { ...deps, pageSize: 25 },
    });
    return {
      directory,
      canRevoke: permissions.has("agentaccess.token.revoke"),
      canViewClients: permissions.has("agentaccess.client.view"),
      canViewAudit: permissions.has("agentaccess.audit.view"),
    };
  },
  component: AdminAgentTokensPage,
});

function AdminAgentTokensPage() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const router = useRouter();
  const [queryInput, setQueryInput] = React.useState(search.q ?? "");
  const [confirmRevokeId, setConfirmRevokeId] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  React.useEffect(() => {
    setQueryInput(search.q ?? "");
  }, [search.q]);

  if (!data) {
    return (
      <div className="admin-section p-5">
        <p className="text-sm text-stone-600">You do not have permission to view agent tokens.</p>
      </div>
    );
  }

  const { directory, canRevoke, canViewClients, canViewAudit } = data;

  function updateSearch(patch: Partial<TokensSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: TokensSearch = { ...prev, ...patch };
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

  async function revoke(tokenId: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await revokeAgentTokenAdminFn({ data: { tokenId } });
      setConfirmRevokeId(null);
      if (!res.ok) {
        setError("Token was already revoked or not found.");
        return;
      }
      setNotice("Agent token revoked.");
      await router.invalidate();
    } catch {
      setError("Could not revoke the token.");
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
    ...(search.status
      ? [
          {
            key: "status",
            label: `Status: ${search.status}`,
            onRemove: () => updateSearch({ status: undefined }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Settings"
        icon={<KeyRound className="h-7 w-7" />}
        title="Agent tokens"
        description="Personal access tokens and OAuth bearer tokens issued across members."
        actions={
          <>
            {canViewClients ? (
              <Link to="/admin/settings/agent-access/clients" className="admin-secondary-button">
                {translateAdminPhrase("OAuth clients")}
              </Link>
            ) : null}
            {canViewAudit ? (
              <Link to="/admin/settings/agent-access/audit" className="admin-secondary-button">
                {translateAdminPhrase("Audit log")}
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
      {notice ? (
        <AdminNotice tone="success" onDismiss={() => setNotice(null)}>
          {notice}
        </AdminNotice>
      ) : null}

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="agent-token-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="agent-token-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder="Search token, client, or member"
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "token" : "tokens"}`}
        filters={
          <label className="admin-label" htmlFor="agent-token-status-filter">
            {translateAdminPhrase("Status")}
            <select
              id="agent-token-status-filter"
              className="admin-input h-9 py-0"
              value={search.status ?? "all"}
              onChange={(event) =>
                updateSearch({
                  status:
                    event.target.value === "active" ||
                    event.target.value === "revoked" ||
                    event.target.value === "expired"
                      ? event.target.value
                      : undefined,
                })
              }
            >
              <option value="all">All tokens</option>
              <option value="active">{translateAdminPhrase("Active")}</option>
              <option value="revoked">Revoked</option>
              <option value="expired">Expired</option>
            </select>
          </label>
        }
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      <section className="admin-section overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-sm font-semibold text-stone-900">Issued tokens</h2>
          <p className="text-xs text-stone-500">
            Revoked tokens stop working immediately. Expired and revoked tokens remain listed for
            auditability.
          </p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<KeyRound className="h-5 w-5" />}
            title={
              activeFilters.length > 0
                ? "No agent tokens match these filters"
                : "No agent tokens have been issued"
            }
            description={
              activeFilters.length > 0
                ? "Try a different search or clear the filters."
                : "Tokens appear here when members create personal access tokens or authorize OAuth clients."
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
                    Token
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Member")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 lg:table-cell">
                    {translateAdminPhrase("Scopes")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Status")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 lg:table-cell">
                    Expires
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    {translateAdminPhrase("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((token) => (
                  <tr key={token.id} className="hover:bg-stone-50/80">
                    <td className="px-5 py-4">
                      <p className="font-semibold text-stone-900">{token.name}</p>
                      <p className="font-mono text-[11px] break-all text-stone-500">
                        {token.tokenPrefix}...
                        {token.clientId ? ` (${token.clientId})` : ""}
                      </p>
                      <p className="mt-1 text-xs text-stone-500 md:hidden">
                        {token.memberName ?? token.memberUsername ?? token.userId} · {token.status}{" "}
                        · {token.scopes.join(", ") || "No scopes"}
                      </p>
                    </td>
                    <td className="hidden px-4 py-4 text-xs text-stone-700 md:table-cell">
                      {token.memberName ?? token.memberUsername ?? token.userId}
                    </td>
                    <td className="hidden px-4 py-4 font-mono text-xs break-words text-stone-600 lg:table-cell">
                      {token.scopes.join(", ") || "No scopes"}
                    </td>
                    <td className="hidden px-4 py-4 md:table-cell">
                      <AdminStatusBadge tone={statusTone(token.status)}>
                        {token.status === "active"
                          ? "Active"
                          : token.status === "expired"
                            ? "Expired"
                            : "Revoked"}
                      </AdminStatusBadge>
                    </td>
                    <td className="hidden px-4 py-4 text-xs text-stone-500 lg:table-cell">
                      {token.expiresAt ? formatAdminDateTime(token.expiresAt) : "Never"}
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex justify-end">
                        {token.status !== "revoked" && canRevoke ? (
                          confirmRevokeId === token.id ? (
                            <div className="flex items-center gap-1">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="text-red-700 hover:bg-red-50"
                                disabled={busy}
                                onClick={() => void revoke(token.id)}
                              >
                                Confirm revoke
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={busy}
                                onClick={() => setConfirmRevokeId(null)}
                              >
                                {translateAdminPhrase("Cancel")}
                              </Button>
                            </div>
                          ) : (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => setConfirmRevokeId(token.id)}
                            >
                              <Ban className="h-3.5 w-3.5" /> Revoke
                            </Button>
                          )
                        ) : (
                          <span className="text-xs text-stone-400">-</span>
                        )}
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
          itemLabel="tokens"
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
