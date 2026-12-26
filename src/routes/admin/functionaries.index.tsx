import { createFileRoute, getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { Award, Plus } from "lucide-react";
import { AdminAccessDenied, AdminSearchForm } from "@/components/admin/admin-chrome";
import { FunctionariesSectionNav } from "@/components/admin/admin-section-navs";
import {
  ADMIN_COUNT_LINK_CLASS,
  AdminClearFiltersButton,
  AdminEmptyState,
  AdminFilterBar,
  AdminPageHeader,
  AdminPagination,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { onAdminRowClick } from "@/components/admin/clickable-row";
import { parseAdminPageParam, useAdminListSearch } from "@/components/admin/list-search";
import { translateAdminPhrase } from "@/features/admin/copy";
import { listFunctionaryRolesAdminPageFn } from "@/features/functionaries/server-fns";

type RoleListSearch = {
  q?: string;
  section?: "board" | "tutor" | "other";
  status?: "active" | "inactive";
  page?: number;
};

const functionariesRouteApi = getRouteApi("/admin/functionaries");

export const Route = createFileRoute("/admin/functionaries/")({
  validateSearch: (search: Record<string, unknown>): RoleListSearch => {
    const out: RoleListSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (search.section === "board" || search.section === "tutor" || search.section === "other") {
      out.section = search.section;
    }
    if (search.status === "active" || search.status === "inactive") {
      out.status = search.status;
    }
    const page = parseAdminPageParam(search.page);
    if (page) out.page = page;
    return out;
  },
  loaderDeps: ({ search }) => ({
    query: search.q,
    section: search.section ?? "all",
    status: search.status ?? "all",
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("functionaries.role.view")) return null;
    const directory = await listFunctionaryRolesAdminPageFn({
      data: { ...deps, pageSize: 25 },
    });
    return {
      directory,
      canAddRole: permissions.has("functionaries.role.add"),
      canViewAssignments: permissions.has("functionaries.assignment.view"),
    };
  },
  component: AdminFunctionaryRolesPage,
});

function AdminFunctionaryRolesPage() {
  const data = Route.useLoaderData();
  const access = functionariesRouteApi.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const { queryInput, setQueryInput, updateSearch, submitSearch, clearFilters } =
    useAdminListSearch<RoleListSearch>({
      search,
      setSearch: (updater) => {
        void navigate({ search: updater });
      },
    });

  if (!data) {
    return (
      <AdminAccessDenied
        variant="card"
        message="You do not have permission to view functionary roles."
      />
    );
  }

  const { directory, canAddRole, canViewAssignments } = data;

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
    ...(search.section
      ? [
          {
            key: "section",
            label: `Section: ${
              search.section === "board"
                ? "Board"
                : search.section === "tutor"
                  ? "Tutor"
                  : "Functionary"
            }`,
            onRemove: () => updateSearch({ section: undefined }),
          },
        ]
      : []),
    ...(search.status
      ? [
          {
            key: "status",
            label: `${translateAdminPhrase("Status")}: ${translateAdminPhrase(
              search.status === "active" ? "Active" : "Inactive",
            )}`,
            onRemove: () => updateSearch({ status: undefined }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Community"
        icon={<Award className="h-7 w-7" />}
        title="Functionaries"
        description="Manage board, tutor, and committee roles, yearly assignments, and per-member functionary history."
        actions={
          canAddRole ? (
            <Link to="/admin/functionaries/new" className="admin-primary-button">
              <Plus className="h-4 w-4" /> {translateAdminPhrase("New role")}
            </Link>
          ) : null
        }
      />
      <FunctionariesSectionNav active="roles" {...access} />

      <AdminFilterBar
        search={
          <AdminSearchForm
            id="functionary-role-search"
            value={queryInput}
            onChange={setQueryInput}
            onSubmit={submitSearch}
            placeholder="Search role title"
          />
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "role" : "roles"}`}
        filters={
          <>
            <label className="admin-label" htmlFor="functionary-role-section">
              {translateAdminPhrase("Section")}
              <select
                id="functionary-role-section"
                className="admin-input h-9 py-0"
                value={search.section ?? "all"}
                onChange={(event) =>
                  updateSearch({
                    section:
                      event.target.value === "board" ||
                      event.target.value === "tutor" ||
                      event.target.value === "other"
                        ? event.target.value
                        : undefined,
                  })
                }
              >
                <option value="all">All sections</option>
                <option value="board">{translateAdminPhrase("Board")}</option>
                <option value="tutor">{translateAdminPhrase("Tutor")}</option>
                <option value="other">{translateAdminPhrase("Functionary")}</option>
              </select>
            </label>
            <label className="admin-label" htmlFor="functionary-role-status">
              {translateAdminPhrase("Status")}
              <select
                id="functionary-role-status"
                className="admin-input h-9 py-0"
                value={search.status ?? "all"}
                onChange={(event) =>
                  updateSearch({
                    status:
                      event.target.value === "active" || event.target.value === "inactive"
                        ? event.target.value
                        : undefined,
                  })
                }
              >
                <option value="all">{translateAdminPhrase("All statuses")}</option>
                <option value="active">{translateAdminPhrase("Active")}</option>
                <option value="inactive">{translateAdminPhrase("Inactive")}</option>
              </select>
            </label>
          </>
        }
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      <section className="admin-section overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-sm font-semibold text-stone-900">{translateAdminPhrase("Roles")}</h2>
          <p className="text-xs text-stone-500">
            Open a role to edit its titles, public section, and sort order.
          </p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<Award className="h-5 w-5" />}
            title={
              activeFilters.length > 0 ? "No roles match these filters" : "No roles defined yet"
            }
            description={
              activeFilters.length > 0
                ? "Try a different search or clear the filters."
                : "Create a role, then assign it to members and other people for each year."
            }
            action={
              activeFilters.length > 0 ? (
                <AdminClearFiltersButton onClick={clearFilters} />
              ) : canAddRole ? (
                <Link to="/admin/functionaries/new" className="admin-primary-button">
                  <Plus className="h-4 w-4" /> {translateAdminPhrase("New role")}
                </Link>
              ) : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm md:min-w-[660px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-5 py-3">
                    {translateAdminPhrase("Role")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Sort order")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Assignments")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Section")}
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    {translateAdminPhrase("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((role) => (
                  <tr
                    key={role.id}
                    className="cursor-pointer hover:bg-stone-50/80"
                    onClick={(event) =>
                      onAdminRowClick(event, () => {
                        void navigate({
                          to: "/admin/functionaries/$roleId",
                          params: { roleId: role.id },
                        });
                      })
                    }
                  >
                    <td className="px-5 py-4">
                      <Link
                        to="/admin/functionaries/$roleId"
                        params={{ roleId: role.id }}
                        className="font-semibold text-stone-900 hover:underline"
                      >
                        {role.titleSv}
                      </Link>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 md:hidden">
                        <AdminStatusBadge tone={role.isBoard ? "info" : "neutral"}>
                          {role.isBoard ? "Board" : "Not board"}
                        </AdminStatusBadge>
                        <AdminStatusBadge tone={role.isTutor ? "warning" : "neutral"}>
                          {role.isTutor ? "Tutor" : "Not tutor"}
                        </AdminStatusBadge>
                        {!role.isActive ? (
                          <AdminStatusBadge tone="neutral">
                            {translateAdminPhrase("Inactive")}
                          </AdminStatusBadge>
                        ) : null}
                        {canViewAssignments ? (
                          <Link
                            to="/admin/functionaries/assignments"
                            search={{ roleId: role.id }}
                            className={ADMIN_COUNT_LINK_CLASS}
                          >
                            {role.assignmentCount}{" "}
                            {role.assignmentCount === 1 ? "assignment" : "assignments"}
                          </Link>
                        ) : (
                          <span className="text-xs text-stone-500">
                            {role.assignmentCount}{" "}
                            {role.assignmentCount === 1 ? "assignment" : "assignments"}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="hidden px-4 py-4 font-mono text-xs text-stone-600 md:table-cell">
                      {role.sortOrder}
                    </td>
                    <td className="hidden px-4 py-4 text-stone-600 md:table-cell">
                      {canViewAssignments ? (
                        <Link
                          to="/admin/functionaries/assignments"
                          search={{ roleId: role.id }}
                          className={ADMIN_COUNT_LINK_CLASS}
                          title={`View assignments for ${role.titleSv}`}
                        >
                          {role.assignmentCount}
                        </Link>
                      ) : (
                        role.assignmentCount
                      )}
                    </td>
                    <td className="hidden px-4 py-4 md:table-cell">
                      <div className="flex flex-wrap gap-1.5">
                        {role.isBoard ? (
                          <AdminStatusBadge tone="info">
                            {translateAdminPhrase("Board")}
                          </AdminStatusBadge>
                        ) : null}
                        {role.isTutor ? (
                          <AdminStatusBadge tone="warning">
                            {translateAdminPhrase("Tutor")}
                          </AdminStatusBadge>
                        ) : null}
                        {!role.isBoard && !role.isTutor ? (
                          <AdminStatusBadge tone="neutral">
                            {translateAdminPhrase("Functionary")}
                          </AdminStatusBadge>
                        ) : null}
                        {!role.isActive ? (
                          <AdminStatusBadge tone="neutral">
                            {translateAdminPhrase("Inactive")}
                          </AdminStatusBadge>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex justify-end">
                        <Link
                          to="/admin/functionaries/$roleId"
                          params={{ roleId: role.id }}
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
          itemLabel="roles"
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
