import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { FileText, Search } from "lucide-react";
import * as React from "react";
import { formatAdminDateTime } from "@/components/admin/admin-format";
import {
  AdminClearFiltersButton,
  AdminEmptyState,
  AdminFilterBar,
  AdminPageHeader,
  AdminPagination,
  AdminSearchButton,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { listAgentAuditLogsAdminPageFn } from "@/features/agentaccess/server-fns";

type AgentAuditSearch = {
  q?: string;
  outcome?: string;
  toolName?: string;
  page?: number;
};

export const Route = createFileRoute("/admin/settings/agent-access/audit")({
  validateSearch: (search: Record<string, unknown>): AgentAuditSearch => {
    const out: AgentAuditSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (typeof search.outcome === "string" && search.outcome.trim()) {
      out.outcome = search.outcome.trim();
    }
    if (typeof search.toolName === "string" && search.toolName.trim()) {
      out.toolName = search.toolName.trim();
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
    outcome: search.outcome,
    toolName: search.toolName,
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("agentaccess.audit.view")) return null;
    const directory = await listAgentAuditLogsAdminPageFn({
      data: { ...deps, pageSize: 25 },
    });
    return {
      directory,
      canViewClients: permissions.has("agentaccess.client.view"),
      canViewTokens: permissions.has("agentaccess.token.view"),
    };
  },
  component: AdminAgentAuditPage,
});

function AdminAgentAuditPage() {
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
          You do not have permission to view the agent audit log.
        </p>
      </div>
    );
  }

  const { directory, canViewClients, canViewTokens } = data;

  function updateSearch(patch: Partial<AgentAuditSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: AgentAuditSearch = { ...prev, ...patch };
        if (resetPage) delete next.page;
        if (!next.q) delete next.q;
        if (!next.outcome) delete next.outcome;
        if (!next.toolName) delete next.toolName;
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
    ...(search.outcome
      ? [
          {
            key: "outcome",
            label: `Outcome: ${search.outcome}`,
            onRemove: () => updateSearch({ outcome: undefined }),
          },
        ]
      : []),
    ...(search.toolName
      ? [
          {
            key: "toolName",
            label: `Tool: ${search.toolName}`,
            onRemove: () => updateSearch({ toolName: undefined }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Settings"
        icon={<FileText className="h-7 w-7" />}
        title="Agent audit log"
        description="Sanitized log of MCP tool invocations and administrative token actions."
        actions={
          <>
            {canViewClients ? (
              <Link to="/admin/settings/agent-access/clients" className="admin-secondary-button">
                {translateAdminPhrase("OAuth clients")}
              </Link>
            ) : null}
            {canViewTokens ? (
              <Link to="/admin/settings/agent-access/tokens" className="admin-secondary-button">
                {translateAdminPhrase("Agent tokens")}
              </Link>
            ) : null}
          </>
        }
      />

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="agent-audit-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="agent-audit-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder="Search tool, action, outcome, summary, or actor"
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "entry" : "entries"}`}
        filters={
          <>
            <label className="admin-label" htmlFor="agent-audit-outcome-filter">
              Outcome
              <select
                id="agent-audit-outcome-filter"
                className="admin-input h-9 py-0"
                value={search.outcome ?? "all"}
                onChange={(event) =>
                  updateSearch({
                    outcome: event.target.value === "all" ? undefined : event.target.value,
                  })
                }
              >
                <option value="all">All outcomes</option>
                {directory.outcomes.map((outcome) => (
                  <option key={outcome} value={outcome}>
                    {outcome}
                  </option>
                ))}
              </select>
            </label>
            <label className="admin-label" htmlFor="agent-audit-tool-filter">
              Tool
              <select
                id="agent-audit-tool-filter"
                className="admin-input h-9 py-0"
                value={search.toolName ?? "all"}
                onChange={(event) =>
                  updateSearch({
                    toolName: event.target.value === "all" ? undefined : event.target.value,
                  })
                }
              >
                <option value="all">All tools</option>
                <option value="token.revoke">token.revoke</option>
                {directory.tools
                  .filter((tool) => tool !== "token.revoke")
                  .map((tool) => (
                    <option key={tool} value={tool}>
                      {tool}
                    </option>
                  ))}
              </select>
            </label>
          </>
        }
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      <section className="admin-section overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-sm font-semibold text-stone-900">Audit entries</h2>
          <p className="text-xs text-stone-500">
            Entries are ordered newest first and cannot be edited here.
          </p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<FileText className="h-5 w-5" />}
            title={
              activeFilters.length > 0
                ? "No agent audit entries match these filters"
                : "No agent audit entries recorded yet"
            }
            description={
              activeFilters.length > 0
                ? "Try a different search or clear the filters."
                : "MCP tool calls and token actions appear here."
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
                    Time
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Actor
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Tool
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Action")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    Outcome
                  </th>
                  <th scope="col" className="px-5 py-3">
                    Summary
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((entry) => (
                  <tr key={entry.id} className="hover:bg-stone-50/80">
                    <td className="px-5 py-4 text-xs whitespace-nowrap text-stone-500">
                      {formatAdminDateTime(entry.createdAt)}
                    </td>
                    <td className="px-4 py-4 text-xs text-stone-700">
                      {entry.memberName ?? entry.memberUsername ?? entry.userId}
                    </td>
                    <td className="px-4 py-4 font-mono text-xs text-stone-700">{entry.toolName}</td>
                    <td className="hidden px-4 py-4 text-xs text-stone-600 md:table-cell">
                      {entry.action}
                    </td>
                    <td className="hidden px-4 py-4 md:table-cell">
                      <AdminStatusBadge tone={entry.outcome === "ok" ? "success" : "warning"}>
                        {entry.outcome}
                      </AdminStatusBadge>
                    </td>
                    <td className="max-w-sm px-5 py-4 font-mono text-[11px] break-words text-stone-600">
                      {entry.summary}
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
          itemLabel="entries"
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
