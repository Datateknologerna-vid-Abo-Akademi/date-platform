import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { FileText } from "lucide-react";
import { AdminAccessDenied, AdminSearchForm } from "@/components/admin/admin-chrome";
import { formatAdminDateTime } from "@/components/admin/admin-format";
import {
  AdminClearFiltersButton,
  AdminEmptyState,
  AdminFilterBar,
  AdminPageHeader,
  AdminPagination,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { parseAdminPageParam, useAdminListSearch } from "@/components/admin/list-search";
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
    const page = parseAdminPageParam(search.page);
    if (page) out.page = page;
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
  const { queryInput, setQueryInput, updateSearch, submitSearch, clearFilters } =
    useAdminListSearch<AgentAuditSearch>({
      search,
      setSearch: (updater) => {
        void navigate({ search: updater });
      },
    });

  if (!data) {
    return (
      <AdminAccessDenied
        variant="card"
        message="You do not have permission to view the agent audit log."
      />
    );
  }

  const { directory, canViewClients, canViewTokens } = data;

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
          <AdminSearchForm
            id="agent-audit-search"
            value={queryInput}
            onChange={setQueryInput}
            onSubmit={submitSearch}
            placeholder="Search tool, action, outcome, summary, or actor"
          />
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
