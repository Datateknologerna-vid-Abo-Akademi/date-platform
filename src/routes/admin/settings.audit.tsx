import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { FileText } from "lucide-react";
import { AdminAccessDenied, AdminSearchForm } from "@/components/admin/admin-chrome";
import { formatAdminDateTime } from "@/components/admin/admin-format";
import {
  AdminClearFiltersButton,
  AdminEmptyState,
  AdminFilterBar,
  AdminPageHeader,
  AdminPagination,
} from "@/components/admin/admin-ui";
import { parseAdminPageParam, useAdminListSearch } from "@/components/admin/list-search";
import { translateAdminPhrase } from "@/features/admin/copy";
import { listAdminAuditLogPageFn } from "@/platform/permissions/server-fns";

type AuditSearch = {
  q?: string;
  action?: string;
  targetType?: string;
  page?: number;
};

export const Route = createFileRoute("/admin/settings/audit")({
  validateSearch: (search: Record<string, unknown>): AuditSearch => {
    const out: AuditSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (typeof search.action === "string" && search.action.trim()) {
      out.action = search.action.trim();
    }
    if (typeof search.targetType === "string" && search.targetType.trim()) {
      out.targetType = search.targetType.trim();
    }
    const page = parseAdminPageParam(search.page);
    if (page) out.page = page;
    return out;
  },
  loaderDeps: ({ search }) => ({
    query: search.q,
    action: search.action,
    targetType: search.targetType,
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    if (!context.adminAccess.permissions.includes("system.audit.view")) return null;
    const directory = await listAdminAuditLogPageFn({
      data: { ...deps, pageSize: 50 },
    });
    return { directory };
  },
  component: AdminSettingsAuditPage,
});

function AdminSettingsAuditPage() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const { queryInput, setQueryInput, updateSearch, submitSearch, clearFilters } =
    useAdminListSearch<AuditSearch>({
      search,
      setSearch: (updater) => {
        void navigate({ search: updater });
      },
    });

  if (!data) {
    return (
      <AdminAccessDenied
        variant="card"
        message="You do not have permission to view the admin audit log."
      />
    );
  }

  const { directory } = data;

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
    ...(search.action
      ? [
          {
            key: "action",
            label: `Action: ${search.action}`,
            onRemove: () => updateSearch({ action: undefined }),
          },
        ]
      : []),
    ...(search.targetType
      ? [
          {
            key: "targetType",
            label: `Target: ${search.targetType}`,
            onRemove: () => updateSearch({ targetType: undefined }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Settings"
        icon={<FileText className="h-7 w-7" />}
        title="Admin audit log"
        description="Immutable log of group, permission, and privilege changes."
      />

      <AdminFilterBar
        search={
          <AdminSearchForm
            id="audit-log-search"
            value={queryInput}
            onChange={setQueryInput}
            onSubmit={submitSearch}
            placeholder="Search summary, action, actor, or target"
          />
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "entry" : "entries"}`}
        filters={
          <>
            <label className="admin-label" htmlFor="audit-action-filter">
              {translateAdminPhrase("Action")}
              <select
                id="audit-action-filter"
                className="admin-input h-9 py-0"
                value={search.action ?? "all"}
                onChange={(event) =>
                  updateSearch({
                    action: event.target.value === "all" ? undefined : event.target.value,
                  })
                }
              >
                <option value="all">All actions</option>
                {directory.actions.map((action) => (
                  <option key={action} value={action}>
                    {action}
                  </option>
                ))}
              </select>
            </label>
            <label className="admin-label" htmlFor="audit-target-filter">
              Target type
              <select
                id="audit-target-filter"
                className="admin-input h-9 py-0"
                value={search.targetType ?? "all"}
                onChange={(event) =>
                  updateSearch({
                    targetType: event.target.value === "all" ? undefined : event.target.value,
                  })
                }
              >
                <option value="all">All targets</option>
                {directory.targetTypes.map((targetType) => (
                  <option key={targetType} value={targetType}>
                    {targetType}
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
            Entries are ordered newest first and cannot be edited or removed here.
          </p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<FileText className="h-5 w-5" />}
            title={
              activeFilters.length > 0
                ? "No audit entries match these filters"
                : "No audit entries yet"
            }
            description={
              activeFilters.length > 0
                ? "Try a different search or clear the filters."
                : "Group, permission, and privilege changes appear here."
            }
            action={
              activeFilters.length > 0 ? <AdminClearFiltersButton onClick={clearFilters} /> : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm md:min-w-[860px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-5 py-3">
                    Time
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Actor
                  </th>
                  <th scope="col" className="px-4 py-3">
                    {translateAdminPhrase("Action")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 lg:table-cell">
                    Target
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
                      {entry.actorName ?? entry.actorEmail ?? "System"}
                    </td>
                    <td className="px-4 py-4">
                      <code className="rounded bg-stone-100 px-1.5 py-0.5 text-xs text-stone-800">
                        {entry.action}
                      </code>
                    </td>
                    <td className="hidden px-4 py-4 text-xs text-stone-600 lg:table-cell">
                      {entry.targetType}
                      <span className="block font-mono text-[11px] text-stone-400">
                        {entry.targetId}
                      </span>
                    </td>
                    <td className="px-5 py-4 text-xs text-stone-700">{entry.summary}</td>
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
