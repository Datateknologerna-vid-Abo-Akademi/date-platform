import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Search, Shield } from "lucide-react";
import * as React from "react";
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
import { listPermissionCataloguePageFn } from "@/platform/permissions/server-fns";

type PermissionsSearch = {
  q?: string;
  area?: string;
  kind?: "action" | "scope";
  page?: number;
};

function kindTone(kind: string): "warning" | "neutral" {
  if (kind === "scope") return "warning";
  return "neutral";
}

export const Route = createFileRoute("/admin/settings/permissions")({
  validateSearch: (search: Record<string, unknown>): PermissionsSearch => {
    const out: PermissionsSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (typeof search.area === "string" && search.area.trim()) out.area = search.area.trim();
    if (search.kind === "action" || search.kind === "scope") {
      out.kind = search.kind;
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
    area: search.area,
    kind: search.kind ?? "all",
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    if (!context.adminAccess.permissions.includes("system.permission.view")) return null;
    const directory = await listPermissionCataloguePageFn({
      data: { ...deps, pageSize: 25 },
    });
    return { directory };
  },
  component: AdminSettingsPermissionsPage,
});

function AdminSettingsPermissionsPage() {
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
          You do not have permission to view the permission catalogue.
        </p>
      </div>
    );
  }

  const { directory } = data;

  function updateSearch(patch: Partial<PermissionsSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: PermissionsSearch = { ...prev, ...patch };
        if (resetPage) delete next.page;
        if (!next.q) delete next.q;
        if (!next.area) delete next.area;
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
    ...(search.area
      ? [
          {
            key: "area",
            label: `Area: ${search.area}`,
            onRemove: () => updateSearch({ area: undefined }),
          },
        ]
      : []),
    ...(search.kind
      ? [
          {
            key: "kind",
            label: `Kind: ${search.kind}`,
            onRemove: () => updateSearch({ kind: undefined }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Settings"
        icon={<Shield className="h-7 w-7" />}
        title="Permission catalogue"
        description="Read-only registry of all implemented permissions and which groups currently grant them."
      />

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="permission-catalogue-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="permission-catalogue-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder="Search permission key, label, description, or area"
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "permission" : "permissions"}`}
        filters={
          <>
            <label className="admin-label" htmlFor="permission-area-filter">
              Area
              <select
                id="permission-area-filter"
                className="admin-input h-9 py-0"
                value={search.area ?? "all"}
                onChange={(event) =>
                  updateSearch({
                    area: event.target.value === "all" ? undefined : event.target.value,
                  })
                }
              >
                <option value="all">All areas</option>
                {directory.areas.map((area) => (
                  <option key={area} value={area}>
                    {area}
                  </option>
                ))}
              </select>
            </label>
            <label className="admin-label" htmlFor="permission-kind-filter">
              Kind
              <select
                id="permission-kind-filter"
                className="admin-input h-9 py-0"
                value={search.kind ?? "all"}
                onChange={(event) =>
                  updateSearch({
                    kind:
                      event.target.value === "action" || event.target.value === "scope"
                        ? event.target.value
                        : undefined,
                  })
                }
              >
                <option value="all">All kinds</option>
                <option value="action">{translateAdminPhrase("Action")}</option>
                <option value="scope">Scope</option>
              </select>
            </label>
          </>
        }
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      <section className="admin-section overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-sm font-semibold text-stone-900">
            {translateAdminPhrase("Permissions")}
          </h2>
          <p className="text-xs text-stone-500">
            Group links open the group change page where the permission can be managed.
          </p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<Shield className="h-5 w-5" />}
            title="No permissions match these filters"
            description="Try a different search or clear the filters."
            action={
              activeFilters.length > 0 ? <AdminClearFiltersButton onClick={clearFilters} /> : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm md:min-w-[760px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-5 py-3">
                    {translateAdminPhrase("Permission")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    Area
                  </th>
                  <th scope="col" className="px-5 py-3">
                    {translateAdminPhrase("Groups")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((entry) => (
                  <tr key={entry.key} className="hover:bg-stone-50/80">
                    <td className="px-5 py-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-stone-900">{entry.label}</span>
                        <code className="rounded bg-stone-100 px-1.5 py-0.5 text-[11px] text-stone-700">
                          {entry.key}
                        </code>
                        <AdminStatusBadge tone={kindTone(entry.kind)}>
                          {entry.kind}
                        </AdminStatusBadge>
                      </div>
                      <p className="mt-1 text-xs text-stone-600">{entry.description}</p>
                      <p className="mt-1 text-xs text-stone-500 md:hidden">Area: {entry.area}</p>
                    </td>
                    <td className="hidden px-4 py-4 text-xs text-stone-600 md:table-cell">
                      {entry.area}
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {entry.groups.length === 0 ? (
                          <span className="text-xs text-stone-400">No groups</span>
                        ) : (
                          entry.groups.map((group) => (
                            <Link
                              key={group.id}
                              to="/admin/settings/groups/$groupId"
                              params={{ groupId: group.id }}
                              className="rounded-full border border-stone-200 bg-white px-2.5 py-0.5 text-xs font-medium text-stone-700 hover:bg-stone-50"
                            >
                              {group.name}
                            </Link>
                          ))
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
          itemLabel="permissions"
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
