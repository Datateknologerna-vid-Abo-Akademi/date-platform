import { createFileRoute, getRouteApi, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowLeft, Plus, Search, Users } from "lucide-react";
import * as React from "react";
import {
  AdminClearFiltersButton,
  AdminDeleteAction,
  AdminEmptyState,
  AdminFilterBar,
  AdminNotice,
  AdminPageHeader,
  AdminPagination,
  AdminSearchButton,
} from "@/components/admin/admin-ui";
import { AdminMemberPicker } from "@/components/admin/member-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { FunctionariesSectionNav } from "@/features/functionaries/FunctionariesSectionNav";
import {
  deleteFunctionaryAssignmentAdminFn,
  listFunctionaryAssignmentOptionsAdminFn,
  listFunctionaryAssignmentsAdminPageFn,
  updateFunctionaryAssignmentAdminFn,
} from "@/features/functionaries/server-fns";
import { functionarySectionLabel } from "@/features/functionaries/validation";

type AssignmentsSearch = {
  q?: string;
  roleId?: string;
  year?: number;
  page?: number;
};

const functionariesRouteApi = getRouteApi("/admin/functionaries");

export const Route = createFileRoute("/admin/functionaries/assignments/")({
  validateSearch: (search: Record<string, unknown>): AssignmentsSearch => {
    const out: AssignmentsSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (typeof search.roleId === "string" && search.roleId.trim())
      out.roleId = search.roleId.trim();
    const rawYear =
      typeof search.year === "number"
        ? search.year
        : typeof search.year === "string"
          ? Number.parseInt(search.year, 10)
          : Number.NaN;
    if (Number.isFinite(rawYear) && rawYear >= 1900 && rawYear <= 3000) {
      out.year = Math.floor(rawYear);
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
    roleId: search.roleId,
    year: search.year,
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("functionaries.assignment.view")) return null;
    const canAddAssignment = permissions.has("functionaries.assignment.add");
    const canViewMembers = permissions.has("members.member.view");
    const [directory, options] = await Promise.all([
      listFunctionaryAssignmentsAdminPageFn({ data: { ...deps, pageSize: 25 } }),
      listFunctionaryAssignmentOptionsAdminFn({
        data: { includeMembers: canAddAssignment && canViewMembers },
      }),
    ]);
    return {
      directory,
      options,
      canAddAssignment,
      canDeleteAssignment: permissions.has("functionaries.assignment.delete"),
      canViewMembers,
    };
  },
  component: AdminFunctionaryAssignmentsPage,
});

function AdminFunctionaryAssignmentsPage() {
  const data = Route.useLoaderData();
  const access = functionariesRouteApi.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const router = useRouter();
  const [queryInput, setQueryInput] = React.useState(search.q ?? "");
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [editDraft, setEditDraft] = React.useState<{
    roleId: string;
    userId: string;
    displayName: string;
    year: string;
  }>({ roleId: "", userId: "", displayName: "", year: "" });

  React.useEffect(() => {
    setQueryInput(search.q ?? "");
  }, [search.q]);

  if (!data) {
    return (
      <div className="admin-section p-5">
        <p className="text-sm text-stone-600">
          You do not have permission to view functionary assignments.
        </p>
      </div>
    );
  }

  const { directory, options, canAddAssignment, canDeleteAssignment, canViewMembers } = data;

  function updateSearch(patch: Partial<AssignmentsSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: AssignmentsSearch = { ...prev, ...patch };
        if (resetPage) delete next.page;
        if (!next.q) delete next.q;
        if (!next.roleId) delete next.roleId;
        if (!next.year) delete next.year;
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

  function startEditing(entry: (typeof directory.items)[number]) {
    setNotice(null);
    setEditingId(entry.id);
    setEditDraft({
      roleId: entry.roleId,
      userId: entry.userId ?? "",
      displayName: entry.displayName,
      year: String(entry.year),
    });
  }

  function cancelEditing() {
    setEditingId(null);
  }

  async function saveAssignment(entryId: string) {
    setNotice(null);
    const parsedYear = Number.parseInt(editDraft.year, 10);
    if (!Number.isInteger(parsedYear) || parsedYear < 1900 || parsedYear > 3000) {
      setNotice({ tone: "error", message: "Year must be a whole number between 1900 and 3000." });
      return;
    }
    if (!editDraft.displayName.trim()) {
      setNotice({ tone: "error", message: "Enter the display name shown for this assignment." });
      return;
    }
    if (!editDraft.roleId) {
      setNotice({ tone: "error", message: "Select a role before saving." });
      return;
    }
    setBusyId(entryId);
    try {
      const result = await updateFunctionaryAssignmentAdminFn({
        data: {
          id: entryId,
          roleId: editDraft.roleId,
          userId: editDraft.userId || null,
          displayName: editDraft.displayName.trim(),
          year: parsedYear,
        },
      });
      if (!result.ok) {
        setNotice({
          tone: "error",
          message:
            result.code === "duplicate_assignment"
              ? "The member already has this role for that year."
              : result.code === "invalid_reference"
                ? "The selected role or member no longer exists."
                : "The assignment could not be found.",
        });
        return;
      }
      setEditingId(null);
      await router.invalidate();
      setNotice({ tone: "success", message: "Assignment updated." });
    } catch {
      setNotice({ tone: "error", message: "Could not update the assignment." });
    } finally {
      setBusyId(null);
    }
  }

  async function removeAssignment(entry: (typeof directory.items)[number]) {
    setNotice(null);
    setBusyId(entry.id);
    try {
      const result = await deleteFunctionaryAssignmentAdminFn({ data: { id: entry.id } });
      if (!result.ok) {
        setNotice({ tone: "error", message: "The assignment could not be found." });
        return;
      }
      await router.invalidate();
      setNotice({ tone: "success", message: "Assignment deleted." });
    } catch {
      setNotice({ tone: "error", message: "Could not delete the assignment." });
    } finally {
      setBusyId(null);
    }
  }

  const roleTitle = (id: string) => options.roles.find((role) => role.id === id)?.titleSv ?? "Role";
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
    ...(search.roleId
      ? [
          {
            key: "roleId",
            label: `Role: ${roleTitle(search.roleId)}`,
            onRemove: () => updateSearch({ roleId: undefined }),
          },
        ]
      : []),
    ...(search.year
      ? [
          {
            key: "year",
            label: `Year: ${search.year}`,
            onRemove: () => updateSearch({ year: undefined }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Community"
        icon={<Users className="h-7 w-7" />}
        title="Assignments"
        description="Yearly board, tutor, and committee assignments for members and other people."
        back={
          <Link
            to="/admin/functionaries"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("Roles")}
          </Link>
        }
        actions={
          canAddAssignment ? (
            <Link to="/admin/functionaries/assignments/new" className="admin-primary-button">
              <Plus className="h-4 w-4" /> {translateAdminPhrase("Add assignment")}
            </Link>
          ) : null
        }
      />
      <FunctionariesSectionNav active="assignments" {...access} />

      {notice ? (
        <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.message}
        </AdminNotice>
      ) : null}

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="functionary-assignment-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="functionary-assignment-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder={
                  canViewMembers ? "Search name, member email, or role" : "Search name or role"
                }
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "assignment" : "assignments"}`}
        filters={
          <>
            <label className="admin-label" htmlFor="functionary-assignment-role">
              {translateAdminPhrase("Role")}
              <select
                id="functionary-assignment-role"
                className="admin-input h-9 py-0"
                value={search.roleId ?? "all"}
                onChange={(event) =>
                  updateSearch({
                    roleId: event.target.value === "all" ? undefined : event.target.value,
                  })
                }
              >
                <option value="all">{translateAdminPhrase("All roles")}</option>
                {options.roles.map((role) => (
                  <option key={role.id} value={role.id}>
                    {role.titleSv}
                  </option>
                ))}
              </select>
            </label>
            <label className="admin-label" htmlFor="functionary-assignment-year">
              {translateAdminPhrase("Year")}
              <select
                id="functionary-assignment-year"
                className="admin-input h-9 py-0"
                value={search.year ? String(search.year) : "all"}
                onChange={(event) =>
                  updateSearch({
                    year:
                      event.target.value === "all"
                        ? undefined
                        : Number.parseInt(event.target.value, 10),
                  })
                }
              >
                <option value="all">All years</option>
                {options.years.map((year) => (
                  <option key={year} value={String(year)}>
                    {year}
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
          <h2 className="text-sm font-semibold text-stone-900">Functionary assignments</h2>
          <p className="text-xs text-stone-500">
            Assignments are recorded per year. Edit or remove an assignment when details change.
          </p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<Users className="h-5 w-5" />}
            title={
              activeFilters.length > 0 ? "No assignments match these filters" : "No assignments yet"
            }
            description={
              activeFilters.length > 0
                ? "Try a different search or clear the filters."
                : "Assign a role to a member or another person for a year."
            }
            action={
              activeFilters.length > 0 ? (
                <AdminClearFiltersButton onClick={clearFilters} />
              ) : canAddAssignment ? (
                <Link to="/admin/functionaries/assignments/new" className="admin-primary-button">
                  <Plus className="h-4 w-4" /> {translateAdminPhrase("Add assignment")}
                </Link>
              ) : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm md:min-w-[680px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-5 py-3">
                    {translateAdminPhrase("Person")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Role")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Year")}
                  </th>
                  {canAddAssignment || canDeleteAssignment ? (
                    <th scope="col" className="px-5 py-3 text-right">
                      {translateAdminPhrase("Actions")}
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((entry) => {
                  const isEditing = editingId === entry.id;
                  return (
                    <tr key={entry.id} className="hover:bg-stone-50/80">
                      <td className="px-5 py-4">
                        {isEditing ? (
                          <div className="space-y-2">
                            <Input
                              aria-label={translateAdminPhrase("Display name")}
                              value={editDraft.displayName}
                              maxLength={160}
                              onChange={(event) =>
                                setEditDraft((prev) => ({
                                  ...prev,
                                  displayName: event.target.value,
                                }))
                              }
                            />
                            {canViewMembers ? (
                              <AdminMemberPicker
                                id={`edit-assignment-member-${entry.id}`}
                                value={editDraft.userId}
                                initialMembers={options.members}
                                placeholderOption="No linked member"
                                onChange={(id, found) =>
                                  setEditDraft((prev) => ({
                                    ...prev,
                                    userId: id,
                                    displayName: found ? found.name : prev.displayName,
                                  }))
                                }
                              />
                            ) : null}
                            <div className="grid gap-2 md:hidden">
                              <select
                                aria-label={translateAdminPhrase("Role")}
                                className="admin-input h-9 py-0"
                                value={editDraft.roleId}
                                onChange={(event) =>
                                  setEditDraft((prev) => ({
                                    ...prev,
                                    roleId: event.target.value,
                                  }))
                                }
                              >
                                {options.roles.map((role) => (
                                  <option key={role.id} value={role.id}>
                                    {role.titleSv}
                                  </option>
                                ))}
                              </select>
                              <Input
                                aria-label={translateAdminPhrase("Year")}
                                type="number"
                                min={1900}
                                max={3000}
                                value={editDraft.year}
                                onChange={(event) =>
                                  setEditDraft((prev) => ({
                                    ...prev,
                                    year: event.target.value,
                                  }))
                                }
                              />
                            </div>
                          </div>
                        ) : (
                          <>
                            <p className="font-semibold text-stone-900">{entry.displayName}</p>
                            <p className="mt-0.5 text-xs text-stone-500">
                              {entry.userId ? (
                                <Link
                                  to="/admin/members/$memberId"
                                  params={{ memberId: entry.userId }}
                                  className="underline underline-offset-2 hover:text-stone-900"
                                >
                                  {entry.memberEmail ?? entry.userId}
                                </Link>
                              ) : (
                                "Unlinked member"
                              )}
                            </p>
                            <p className="mt-1 text-xs text-stone-500 md:hidden">
                              {entry.roleTitleSv} · {entry.year}
                            </p>
                          </>
                        )}
                      </td>
                      <td className="hidden px-4 py-4 md:table-cell">
                        {isEditing ? (
                          <select
                            aria-label={translateAdminPhrase("Role")}
                            className="admin-input h-9 py-0"
                            value={editDraft.roleId}
                            onChange={(event) =>
                              setEditDraft((prev) => ({ ...prev, roleId: event.target.value }))
                            }
                          >
                            {options.roles.map((role) => (
                              <option key={role.id} value={role.id}>
                                {role.titleSv}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <>
                            <p className="font-medium text-stone-900">{entry.roleTitleSv}</p>
                            <p className="text-xs text-stone-500">
                              {functionarySectionLabel(entry)}
                            </p>
                          </>
                        )}
                      </td>
                      <td className="hidden px-4 py-4 font-mono text-xs text-stone-600 md:table-cell">
                        {isEditing ? (
                          <Input
                            aria-label={translateAdminPhrase("Year")}
                            type="number"
                            min={1900}
                            max={3000}
                            className="w-24"
                            value={editDraft.year}
                            onChange={(event) =>
                              setEditDraft((prev) => ({ ...prev, year: event.target.value }))
                            }
                          />
                        ) : (
                          entry.year
                        )}
                      </td>
                      {canAddAssignment || canDeleteAssignment ? (
                        <td className="px-5 py-4">
                          <div className="flex flex-wrap items-center justify-end gap-2">
                            {isEditing ? (
                              <>
                                <Button
                                  type="button"
                                  size="sm"
                                  disabled={busyId !== null}
                                  onClick={() => void saveAssignment(entry.id)}
                                >
                                  {busyId === entry.id
                                    ? translateAdminPhrase("Saving...")
                                    : translateAdminPhrase("Save")}
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  disabled={busyId !== null}
                                  onClick={cancelEditing}
                                >
                                  {translateAdminPhrase("Cancel")}
                                </Button>
                              </>
                            ) : (
                              <>
                                {canAddAssignment ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={busyId !== null}
                                    onClick={() => startEditing(entry)}
                                  >
                                    {translateAdminPhrase("Edit")}
                                  </Button>
                                ) : null}
                                {canDeleteAssignment ? (
                                  <AdminDeleteAction
                                    layout="inline"
                                    label={translateAdminPhrase("Delete")}
                                    confirmLabel={translateAdminPhrase("Confirm")}
                                    prompt="Delete assignment?"
                                    disabled={busyId !== null}
                                    onConfirm={() => removeAssignment(entry)}
                                  />
                                ) : null}
                              </>
                            )}
                          </div>
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <AdminPagination
          page={directory.page}
          totalPages={directory.totalPages}
          totalCount={directory.totalCount}
          itemLabel="assignments"
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
