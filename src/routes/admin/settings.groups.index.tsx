import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Plus, Search, Shield, Users } from "lucide-react";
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
import { listStaffGroupsPageFn } from "@/platform/permissions/server-fns";

type StaffGroupsSearch = {
  q?: string;
  kind?: "system" | "custom";
  page?: number;
};

export const Route = createFileRoute("/admin/settings/groups/")({
  validateSearch: (search: Record<string, unknown>): StaffGroupsSearch => {
    const out: StaffGroupsSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (search.kind === "system" || search.kind === "custom") out.kind = search.kind;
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
    if (!permissions.has("system.group.view")) return null;
    const directory = await listStaffGroupsPageFn({
      data: { ...deps, pageSize: 25 },
    });
    return {
      directory,
      canManage: permissions.has("system.group.manage"),
      canViewMembers: permissions.has("members.member.view"),
    };
  },
  component: AdminSettingsGroupsPage,
});

function AdminSettingsGroupsPage() {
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
        <p className="text-sm text-stone-600">You do not have permission to view staff groups.</p>
      </div>
    );
  }

  const { directory, canManage, canViewMembers } = data;

  function updateSearch(patch: Partial<StaffGroupsSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: StaffGroupsSearch = { ...prev, ...patch };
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
            label: `Type: ${search.kind === "system" ? "System groups" : "Custom groups"}`,
            onRemove: () => updateSearch({ kind: undefined }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Settings"
        icon={<Users className="h-7 w-7" />}
        title="Staff groups"
        description="Bundle permissions into editable groups. Changes take effect on the next request."
        actions={
          canManage ? (
            <Link to="/admin/settings/groups/new" className="admin-primary-button">
              <Plus className="h-4 w-4" /> New group
            </Link>
          ) : null
        }
      />

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="staff-group-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="staff-group-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder="Search groups by name or description"
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "group" : "groups"}`}
        filters={
          <label className="admin-label" htmlFor="staff-group-kind-filter">
            {translateAdminPhrase("Type")}
            <select
              id="staff-group-kind-filter"
              className="admin-input h-9 py-0"
              value={search.kind ?? "all"}
              onChange={(event) =>
                updateSearch({
                  kind:
                    event.target.value === "system" || event.target.value === "custom"
                      ? event.target.value
                      : undefined,
                })
              }
            >
              <option value="all">All groups</option>
              <option value="system">System groups</option>
              <option value="custom">Custom groups</option>
            </select>
          </label>
        }
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      <section className="admin-section overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-sm font-semibold text-stone-900">{translateAdminPhrase("Groups")}</h2>
          <p className="text-xs text-stone-500">
            Open a group to edit its name, description, permissions, and members.
          </p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<Users className="h-5 w-5" />}
            title={
              activeFilters.length > 0
                ? "No staff groups match these filters"
                : "No staff groups yet"
            }
            description={
              activeFilters.length > 0
                ? "Try a different search or clear the filters."
                : "Create a staff group to bundle permissions for your team."
            }
            action={
              activeFilters.length > 0 ? (
                <AdminClearFiltersButton onClick={clearFilters} />
              ) : canManage ? (
                <Link to="/admin/settings/groups/new" className="admin-primary-button">
                  <Plus className="h-4 w-4" /> New group
                </Link>
              ) : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm md:min-w-[760px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-5 py-3">
                    {translateAdminPhrase("Group")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Members")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Permissions")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Type")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 lg:table-cell">
                    Legacy ID
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    {translateAdminPhrase("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((group) => (
                  <tr
                    key={group.id}
                    className="cursor-pointer hover:bg-stone-50/80"
                    onClick={(event) =>
                      onAdminRowClick(event, () => {
                        void navigate({
                          to: "/admin/settings/groups/$groupId",
                          params: { groupId: group.id },
                        });
                      })
                    }
                  >
                    <td className="px-5 py-4">
                      <Link
                        to="/admin/settings/groups/$groupId"
                        params={{ groupId: group.id }}
                        className="font-semibold text-stone-900 hover:underline"
                      >
                        {group.name}
                      </Link>
                      {group.description ? (
                        <p className="mt-0.5 text-xs text-stone-500">{group.description}</p>
                      ) : null}
                      <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-stone-500 md:hidden">
                        <span>{group.isSystem ? "System group" : "Custom group"}</span>
                        <span>·</span>
                        {canViewMembers ? (
                          <Link
                            to="/admin/members"
                            search={{ group: group.name }}
                            className={ADMIN_COUNT_LINK_CLASS}
                          >
                            {group.memberCount} {group.memberCount === 1 ? "member" : "members"}
                          </Link>
                        ) : (
                          <Link
                            to="/admin/settings/groups/$groupId"
                            params={{ groupId: group.id }}
                            hash="group-members"
                            className={ADMIN_COUNT_LINK_CLASS}
                          >
                            {group.memberCount} {group.memberCount === 1 ? "member" : "members"}
                          </Link>
                        )}
                        <span>·</span>
                        <Link
                          to="/admin/settings/groups/$groupId"
                          params={{ groupId: group.id }}
                          search={{ selectedOnly: true }}
                          hash="group-permissions"
                          className={ADMIN_COUNT_LINK_CLASS}
                        >
                          {group.permissionCount}{" "}
                          {group.permissionCount === 1 ? "permission" : "permissions"}
                        </Link>
                      </p>
                    </td>
                    <td className="hidden px-4 py-4 md:table-cell">
                      {canViewMembers ? (
                        <Link
                          to="/admin/members"
                          search={{ group: group.name }}
                          className={ADMIN_COUNT_LINK_CLASS}
                          title={`View members in ${group.name}`}
                        >
                          <Users className="h-3.5 w-3.5 text-stone-400" />
                          {group.memberCount}
                        </Link>
                      ) : (
                        <Link
                          to="/admin/settings/groups/$groupId"
                          params={{ groupId: group.id }}
                          hash="group-members"
                          className={ADMIN_COUNT_LINK_CLASS}
                          title={`View members in ${group.name}`}
                        >
                          <Users className="h-3.5 w-3.5 text-stone-400" />
                          {group.memberCount}
                        </Link>
                      )}
                    </td>
                    <td className="hidden px-4 py-4 md:table-cell">
                      <Link
                        to="/admin/settings/groups/$groupId"
                        params={{ groupId: group.id }}
                        search={{ selectedOnly: true }}
                        hash="group-permissions"
                        className={ADMIN_COUNT_LINK_CLASS}
                        title={`View granted permissions for ${group.name}`}
                      >
                        <Shield className="h-3.5 w-3.5 text-stone-400" />
                        {group.permissionCount}
                      </Link>
                    </td>
                    <td className="hidden px-4 py-4 md:table-cell">
                      <AdminStatusBadge tone={group.isSystem ? "warning" : "neutral"}>
                        {group.isSystem ? "System" : "Custom"}
                      </AdminStatusBadge>
                    </td>
                    <td className="hidden px-4 py-4 font-mono text-xs text-stone-500 lg:table-cell">
                      {group.legacyId ?? "-"}
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex justify-end">
                        <Link
                          to="/admin/settings/groups/$groupId"
                          params={{ groupId: group.id }}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                        >
                          {canManage ? "Edit" : "View"}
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
          itemLabel="groups"
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
