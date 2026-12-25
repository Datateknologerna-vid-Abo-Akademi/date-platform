import { createFileRoute, getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { Award } from "lucide-react";
import * as React from "react";
import { AdminAccessDenied, AdminBackLink } from "@/components/admin/admin-chrome";
import { FunctionariesSectionNav } from "@/components/admin/admin-section-navs";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import type { AdminLanguage } from "@/components/admin/language-tabs";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { Button } from "@/components/ui/button";
import { adminCancelLabel } from "@/features/admin/copy";
import {
  EMPTY_FUNCTIONARY_ROLE_DRAFT,
  type FunctionaryRoleDraft,
  FunctionaryRoleFields,
} from "@/features/functionaries/FunctionaryRoleFields";
import { createFunctionaryRoleAdminFn } from "@/features/functionaries/server-fns";

const functionariesRouteApi = getRouteApi("/admin/functionaries");

export const Route = createFileRoute("/admin/functionaries/new")({
  loader: ({ context }) => ({
    canAddRole: context.adminAccess.permissions.includes("functionaries.role.add"),
  }),
  component: AdminFunctionaryRoleNewPage,
});

function AdminFunctionaryRoleNewPage() {
  const { canAddRole } = Route.useLoaderData();
  const access = functionariesRouteApi.useLoaderData();
  const navigate = useNavigate();
  const [draft, setDraft] = React.useState<FunctionaryRoleDraft>(EMPTY_FUNCTIONARY_ROLE_DRAFT);
  const [activeLanguage, setActiveLanguage] = React.useState<AdminLanguage>("sv");
  const { error, setError, busy, run } = useAdminFormAction();

  function patchDraft(patch: Partial<FunctionaryRoleDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  }

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!draft.titleSv.trim()) {
      setActiveLanguage("sv");
      setError("Enter the Swedish role title before creating the role.");
      return;
    }
    const sortOrder = Number.parseInt(draft.sortOrder, 10);
    if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 10_000) {
      setError("Sort order must be a whole number between 0 and 10000.");
      return;
    }
    await run(
      async () => {
        const result = await createFunctionaryRoleAdminFn({
          data: {
            titleSv: draft.titleSv,
            titleEn: draft.titleEn.trim() || undefined,
            titleFi: draft.titleFi.trim() || undefined,
            isBoard: draft.isBoard,
            isTutor: draft.isTutor,
            isActive: draft.isActive,
            sortOrder,
          },
        });
        await navigate({
          to: "/admin/functionaries/$roleId",
          params: { roleId: result.id },
        });
      },
      { errorMessage: "Could not create the role." },
    );
  }

  const back = <AdminBackLink to="/admin/functionaries" label="All roles" />;

  if (!canAddRole) {
    return (
      <AdminAccessDenied
        eyebrow="Community"
        icon={<Award className="h-7 w-7" />}
        title="New role"
        back={back}
        message="You do not have permission to create functionary roles."
      />
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Community"
        icon={<Award className="h-7 w-7" />}
        title="New role"
        description="Add a board, tutor, or committee role that can be assigned for each year."
        back={back}
      />
      <FunctionariesSectionNav active="roles" {...access} />

      <form onSubmit={create}>
        <AdminSection
          icon={<Award className="h-4 w-4" />}
          title="Role details"
          description="Title in each language, public section, and list order."
          footer={
            <div className="ml-auto flex gap-2">
              <Link to="/admin/functionaries" className="admin-secondary-button">
                {adminCancelLabel()}
              </Link>
              <Button type="submit" disabled={busy}>
                {busy ? "Creating..." : "Create role"}
              </Button>
            </div>
          }
        >
          {error ? (
            <div className="mb-4">
              <AdminNotice tone="error">{error}</AdminNotice>
            </div>
          ) : null}
          <FunctionaryRoleFields
            value={draft}
            onChange={patchDraft}
            activeLanguage={activeLanguage}
            onLanguageChange={(language) => {
              setActiveLanguage(language);
              if (language === "sv") setError(null);
            }}
            idPrefix="new-role"
          />
        </AdminSection>
      </form>
    </div>
  );
}
