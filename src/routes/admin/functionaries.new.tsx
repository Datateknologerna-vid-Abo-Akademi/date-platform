import { createFileRoute, getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Award } from "lucide-react";
import * as React from "react";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import type { AdminLanguage } from "@/components/admin/language-tabs";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import { FunctionariesSectionNav } from "@/features/functionaries/FunctionariesSectionNav";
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
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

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
    setBusy(true);
    try {
      const result = await createFunctionaryRoleAdminFn({
        data: {
          titleSv: draft.titleSv,
          titleEn: draft.titleEn.trim() || undefined,
          titleFi: draft.titleFi.trim() || undefined,
          isBoard: draft.isBoard,
          isTutor: draft.isTutor,
          sortOrder,
        },
      });
      await navigate({
        to: "/admin/functionaries/$roleId",
        params: { roleId: result.id },
      });
    } catch {
      setError("Could not create the role.");
    } finally {
      setBusy(false);
    }
  }

  const back = (
    <Link
      to="/admin/functionaries"
      className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
    >
      <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All roles")}
    </Link>
  );

  if (!canAddRole) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Community"
          icon={<Award className="h-7 w-7" />}
          title="New role"
          back={back}
        />
        <AdminNotice tone="error">
          You do not have permission to create functionary roles.
        </AdminNotice>
      </div>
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
