import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Users } from "lucide-react";
import * as React from "react";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import {
  EMPTY_MEMBERSHIP_TYPE_DRAFT,
  type MembershipTypeDraft,
  MembershipTypeFields,
} from "@/features/members/MembershipTypeFields";
import { createMembershipTypeAdminFn } from "@/features/members/products-server-fns";

export const Route = createFileRoute("/admin/membership-types/new")({
  loader: ({ context }) => {
    const permissions = context.adminAccess.permissions;
    if (!permissions.includes("members.membership_type.view")) return null;
    return { canAdd: permissions.includes("members.membership_type.add") };
  },
  component: AdminMembershipTypeNewPage,
});

function AdminMembershipTypeNewPage() {
  const data = Route.useLoaderData();
  const navigate = useNavigate();
  const [draft, setDraft] = React.useState<MembershipTypeDraft>(EMPTY_MEMBERSHIP_TYPE_DRAFT);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  function patchDraft(patch: Partial<MembershipTypeDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  }

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const result = await createMembershipTypeAdminFn({
        data: {
          name: draft.name,
          permissionProfile: draft.permissionProfile,
        },
      });
      if (!result.ok) {
        setError("A membership type with that name already exists.");
        return;
      }
      await navigate({
        to: "/admin/membership-types/$typeId",
        params: { typeId: result.id },
      });
    } catch {
      setError("Could not create the membership type.");
    } finally {
      setBusy(false);
    }
  }

  const back = (
    <Link
      to="/admin/membership-types"
      className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
    >
      <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All membership types")}
    </Link>
  );

  if (!data?.canAdd) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Community"
          icon={<Users className="h-7 w-7" />}
          title="New membership type"
          back={back}
        />
        <AdminNotice tone="error">
          {translateAdminPhrase(
            data
              ? "You do not have permission to create membership types."
              : "You do not have permission to view membership types.",
          )}
        </AdminNotice>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Community"
        icon={<Users className="h-7 w-7" />}
        title="New membership type"
        description="Create a member category and choose its permission profile."
        back={back}
      />

      <form onSubmit={create}>
        <AdminSection
          icon={<Users className="h-4 w-4" />}
          title="Membership type"
          description="Name and the permission profile that controls member-facing access."
          footer={
            <div className="ml-auto flex gap-2">
              <Link to="/admin/membership-types" className="admin-secondary-button">
                {adminCancelLabel()}
              </Link>
              <Button type="submit" disabled={busy}>
                {busy
                  ? translateAdminPhrase("Creating...")
                  : translateAdminPhrase("Create membership type")}
              </Button>
            </div>
          }
        >
          {error ? (
            <div className="mb-4">
              <AdminNotice tone="error">{error}</AdminNotice>
            </div>
          ) : null}
          <MembershipTypeFields
            value={draft}
            onChange={patchDraft}
            idPrefix="new-membership-type"
          />
        </AdminSection>
      </form>
    </div>
  );
}
