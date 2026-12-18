import {
  createFileRoute,
  getRouteApi,
  Link,
  notFound,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { ArrowLeft, Award, Eye, Plus, Users } from "lucide-react";
import * as React from "react";
import {
  AdminDangerZone,
  AdminDeleteAction,
  AdminNotice,
  AdminPageHeader,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { type AdminLanguage, LanguageTabs } from "@/components/admin/language-tabs";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import { FunctionariesSectionNav } from "@/features/functionaries/FunctionariesSectionNav";
import {
  type FunctionaryRoleDraft,
  FunctionaryRoleFields,
} from "@/features/functionaries/FunctionaryRoleFields";
import {
  deleteFunctionaryAssignmentAdminFn,
  deleteFunctionaryRoleAdminFn,
  getFunctionaryRoleAdminFn,
  listFunctionaryAssignmentsAdminPageFn,
  updateFunctionaryRoleAdminFn,
} from "@/features/functionaries/server-fns";

const functionariesRouteApi = getRouteApi("/admin/functionaries");

type RoleAdmin = NonNullable<Awaited<ReturnType<typeof getFunctionaryRoleAdminFn>>>;
type RoleAssignmentsPage = Awaited<ReturnType<typeof listFunctionaryAssignmentsAdminPageFn>>;
type RoleDetailData = {
  role: RoleAdmin;
  assignments: RoleAssignmentsPage | null;
  permissions: {
    canChange: boolean;
    canDelete: boolean;
    canViewAssignments: boolean;
    canAddAssignment: boolean;
    canDeleteAssignment: boolean;
  };
};

const TITLE_BY_LANGUAGE: Record<AdminLanguage, "titleSv" | "titleEn" | "titleFi"> = {
  sv: "titleSv",
  en: "titleEn",
  fi: "titleFi",
};

const LANGUAGE_LABEL: Record<AdminLanguage, string> = { sv: "SV", en: "EN", fi: "FI" };

export const Route = createFileRoute("/admin/functionaries/$roleId")({
  remountDeps: ({ params }) => params,
  loader: async ({ params, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("functionaries.role.view")) return null;
    const canViewAssignments = permissions.has("functionaries.assignment.view");
    const [role, assignments] = await Promise.all([
      getFunctionaryRoleAdminFn({ data: { id: params.roleId } }),
      canViewAssignments
        ? listFunctionaryAssignmentsAdminPageFn({
            data: { roleId: params.roleId, pageSize: 100 },
          }).catch(() => null)
        : Promise.resolve(null),
    ]);
    if (!role) throw notFound();
    return {
      role,
      assignments,
      permissions: {
        canChange: permissions.has("functionaries.role.change"),
        canDelete: permissions.has("functionaries.role.delete"),
        canViewAssignments,
        canAddAssignment: permissions.has("functionaries.assignment.add"),
        canDeleteAssignment: permissions.has("functionaries.assignment.delete"),
      },
    };
  },
  component: AdminFunctionaryRolePage,
  notFoundComponent: FunctionaryRoleNotFound,
});

function FunctionaryRoleNotFound() {
  return (
    <div className="admin-section p-8 text-center">
      <p className="text-sm font-semibold text-stone-900">Role not found</p>
      <p className="mt-1 text-xs text-stone-500">
        This role may have been deleted or the link is out of date.
      </p>
      <Link to="/admin/functionaries" className="admin-secondary-button mt-4">
        <ArrowLeft className="h-4 w-4" /> {translateAdminPhrase("All roles")}
      </Link>
    </div>
  );
}

function AdminFunctionaryRolePage() {
  const data = Route.useLoaderData();
  if (!data) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Community"
          icon={<Award className="h-7 w-7" />}
          title="Functionary role"
          back={
            <Link
              to="/admin/functionaries"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All roles")}
            </Link>
          }
        />
        <AdminNotice tone="error">
          You do not have permission to view functionary roles.
        </AdminNotice>
      </div>
    );
  }
  return <FunctionaryRoleDetailView data={data} />;
}

function FunctionaryRoleDetailView({ data }: { data: RoleDetailData }) {
  const { role, assignments, permissions } = data;
  const access = functionariesRouteApi.useLoaderData();
  const router = useRouter();
  const navigate = useNavigate();
  const [deletingAssignmentId, setDeletingAssignmentId] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState<FunctionaryRoleDraft>(() => ({
    titleSv: role.titleSv,
    titleEn: role.titleEn ?? "",
    titleFi: role.titleFi ?? "",
    sortOrder: String(role.sortOrder),
    isBoard: role.isBoard,
    isTutor: role.isTutor,
  }));
  const [activeLanguage, setActiveLanguage] = React.useState<AdminLanguage>("sv");
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  function patchDraft(patch: Partial<FunctionaryRoleDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setError(null);
    if (!draft.titleSv.trim()) {
      setActiveLanguage("sv");
      setError("Enter the Swedish role title before saving.");
      return;
    }
    const sortOrder = Number.parseInt(draft.sortOrder, 10);
    if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 10_000) {
      setError("Sort order must be a whole number between 0 and 10000.");
      return;
    }
    setSaving(true);
    try {
      const result = await updateFunctionaryRoleAdminFn({
        data: {
          id: role.id,
          titleSv: draft.titleSv,
          titleEn: draft.titleEn.trim(),
          titleFi: draft.titleFi.trim(),
          isBoard: draft.isBoard,
          isTutor: draft.isTutor,
          sortOrder,
        },
      });
      if (!result.ok) {
        setError("The role could not be found.");
        return;
      }
      await router.invalidate();
      setNotice({ tone: "success", message: "Role saved." });
    } catch {
      setError("Could not save the role.");
    } finally {
      setSaving(false);
    }
  }

  async function deleteAssignment(assignmentId: string) {
    setNotice(null);
    setError(null);
    setDeletingAssignmentId(assignmentId);
    try {
      const result = await deleteFunctionaryAssignmentAdminFn({ data: { id: assignmentId } });
      if (!result.ok) {
        setError("The assignment could not be found.");
        return;
      }
      await router.invalidate();
      setNotice({ tone: "success", message: "Assignment deleted." });
    } catch {
      setError("Could not delete the assignment.");
    } finally {
      setDeletingAssignmentId(null);
    }
  }

  async function deleteRole() {
    setNotice(null);
    setError(null);
    try {
      const result = await deleteFunctionaryRoleAdminFn({ data: { id: role.id } });
      if (!result.ok) {
        setError("The role could not be found.");
        return;
      }
      await navigate({ to: "/admin/functionaries" });
    } catch {
      setError("Could not delete the role.");
    }
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Community"
        icon={<Award className="h-7 w-7" />}
        title={role.titleSv}
        badge={
          <>
            {role.isBoard ? (
              <AdminStatusBadge tone="info">{translateAdminPhrase("Board")}</AdminStatusBadge>
            ) : null}
            {role.isTutor ? (
              <AdminStatusBadge tone="warning">{translateAdminPhrase("Tutor")}</AdminStatusBadge>
            ) : null}
            {!role.isBoard && !role.isTutor ? (
              <AdminStatusBadge tone="neutral">
                {translateAdminPhrase("Functionary")}
              </AdminStatusBadge>
            ) : null}
          </>
        }
        description={`Sort order ${role.sortOrder} · ${role.assignmentCount} ${role.assignmentCount === 1 ? "assignment" : "assignments"}`}
        back={
          <Link
            to="/admin/functionaries"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All roles")}
          </Link>
        }
      />
      <FunctionariesSectionNav active="roles" {...access} />

      {notice ? (
        <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.message}
        </AdminNotice>
      ) : null}
      {error ? (
        <AdminNotice tone="error" onDismiss={() => setError(null)}>
          {error}
        </AdminNotice>
      ) : null}
      {!permissions.canChange ? (
        <AdminNotice tone="info">
          You have view access only. Ask a staff member with role change permission to edit this
          role.
        </AdminNotice>
      ) : null}

      {permissions.canChange ? (
        <form onSubmit={save}>
          <AdminSection
            icon={<Award className="h-4 w-4" />}
            title="Role details"
            description="Title in each language, public section, and list order."
            footer={
              <div className="ml-auto flex gap-2">
                <Link to="/admin/functionaries" className="admin-secondary-button">
                  {adminCancelLabel()}
                </Link>
                <Button type="submit" disabled={saving}>
                  {saving ? "Saving..." : "Save role"}
                </Button>
              </div>
            }
          >
            <FunctionaryRoleFields
              value={draft}
              onChange={patchDraft}
              activeLanguage={activeLanguage}
              onLanguageChange={setActiveLanguage}
              idPrefix="role"
            />
          </AdminSection>
        </form>
      ) : (
        <AdminSection
          icon={<Eye className="h-4 w-4" />}
          title="Role"
          description="You have view access to this role."
        >
          <div className="space-y-4">
            <div>
              <span className="admin-label">Role title</span>
              <LanguageTabs
                label={translateAdminPhrase("Title language")}
                languages={["sv", "en", "fi"]}
                active={activeLanguage}
                onChange={setActiveLanguage}
                filled={{
                  sv: Boolean(role.titleSv),
                  en: Boolean(role.titleEn),
                  fi: Boolean(role.titleFi),
                }}
              />
              <p className="mt-3 text-sm font-semibold text-stone-900">
                {role[TITLE_BY_LANGUAGE[activeLanguage]] ?? "Not set"}
              </p>
              <p className="mt-1 text-xs text-stone-500">{LANGUAGE_LABEL[activeLanguage]} title</p>
            </div>
            <dl className="grid gap-4 border-t border-[var(--border)] pt-4 sm:grid-cols-3">
              <div>
                <dt className="admin-label">{translateAdminPhrase("Sort order")}</dt>
                <dd className="text-sm text-stone-700">{role.sortOrder}</dd>
              </div>
              <div>
                <dt className="admin-label">Board role</dt>
                <dd className="text-sm text-stone-700">{role.isBoard ? "Yes" : "No"}</dd>
              </div>
              <div>
                <dt className="admin-label">Tutor role</dt>
                <dd className="text-sm text-stone-700">{role.isTutor ? "Yes" : "No"}</dd>
              </div>
            </dl>
          </div>
        </AdminSection>
      )}

      {permissions.canViewAssignments && assignments ? (
        <AdminSection
          icon={<Users className="h-4 w-4" />}
          title={`Assignments (${assignments.totalCount})`}
          description="People who hold or have held this functionary role."
          footer={
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <Link
                to="/admin/functionaries/assignments"
                search={{ roleId: role.id }}
                className="text-xs font-semibold text-stone-700 hover:underline"
              >
                {translateAdminPhrase("Manage in Assignments")}
              </Link>
              {permissions.canAddAssignment ? (
                <Link to="/admin/functionaries/assignments/new" className="admin-secondary-button">
                  <Plus className="h-3.5 w-3.5" /> {translateAdminPhrase("Add assignment")}
                </Link>
              ) : null}
            </div>
          }
        >
          {assignments.items.length === 0 ? (
            <p className="text-sm text-stone-500">No assignments recorded for this role yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                    <th scope="col" className="py-2 pr-4">
                      {translateAdminPhrase("Person")}
                    </th>
                    <th scope="col" className="px-4 py-2">
                      {translateAdminPhrase("Year")}
                    </th>
                    {permissions.canDeleteAssignment ? (
                      <th scope="col" className="py-2 pl-4 text-right">
                        {translateAdminPhrase("Actions")}
                      </th>
                    ) : null}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {assignments.items.map((entry) => (
                    <tr key={entry.id}>
                      <td className="py-2.5 pr-4">
                        <p className="font-medium text-stone-900">{entry.displayName}</p>
                        {entry.userId ? (
                          <Link
                            to="/admin/members/$memberId"
                            params={{ memberId: entry.userId }}
                            className="text-xs text-stone-500 underline underline-offset-2 hover:text-stone-900"
                          >
                            {entry.memberEmail ?? entry.userId}
                          </Link>
                        ) : (
                          <span className="text-xs text-stone-400">Unlinked member</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-xs text-stone-600">{entry.year}</td>
                      {permissions.canDeleteAssignment ? (
                        <td className="py-2.5 pl-4 text-right">
                          <div className="flex justify-end">
                            <AdminDeleteAction
                              layout="inline"
                              label={translateAdminPhrase("Delete")}
                              confirmLabel={translateAdminPhrase("Confirm")}
                              prompt="Delete assignment?"
                              disabled={deletingAssignmentId !== null}
                              onConfirm={() => deleteAssignment(entry.id)}
                            />
                          </div>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </AdminSection>
      ) : null}

      {permissions.canDelete ? (
        <AdminDangerZone
          description={`Deleting this role removes all assignments for it in every year${role.assignmentCount > 0 ? ` (${role.assignmentCount} currently recorded)` : ""}. This cannot be undone.`}
          action={
            <AdminDeleteAction
              label="Delete role"
              confirmLabel="Delete role"
              prompt="Permanently delete this role and all its assignments in every year? This cannot be undone."
              onConfirm={deleteRole}
            />
          }
        />
      ) : null}
    </div>
  );
}
