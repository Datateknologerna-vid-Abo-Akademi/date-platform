import { createFileRoute, Link, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowLeft, Users } from "lucide-react";
import * as React from "react";
import {
  ADMIN_COUNT_LINK_CLASS,
  AdminDangerZone,
  AdminDeleteAction,
  AdminNotice,
  AdminPageHeader,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import {
  type MembershipTypeDraft,
  MembershipTypeFields,
  PERMISSION_PROFILE_OPTIONS,
} from "@/features/members/MembershipTypeFields";
import {
  deleteMembershipTypeAdminFn,
  getMembershipTypeAdminFn,
  updateMembershipTypeAdminFn,
} from "@/features/members/products-server-fns";

type MembershipTypeAdmin = NonNullable<Awaited<ReturnType<typeof getMembershipTypeAdminFn>>>;
type MembershipTypeDetailData = {
  type: MembershipTypeAdmin;
  permissions: { canChange: boolean; canDelete: boolean; canViewMembers: boolean };
};

export const Route = createFileRoute("/admin/membership-types/$typeId")({
  remountDeps: ({ params }) => params,
  loader: async ({ params, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("members.membership_type.view")) return null;
    const type = await getMembershipTypeAdminFn({ data: { id: params.typeId } });
    if (!type) throw notFound();
    return {
      type,
      permissions: {
        canChange: permissions.has("members.membership_type.change"),
        canDelete: permissions.has("members.membership_type.delete"),
        canViewMembers: permissions.has("members.member.view"),
      },
    };
  },
  component: AdminMembershipTypePage,
  notFoundComponent: MembershipTypeNotFound,
});

function MembershipTypeNotFound() {
  return (
    <div className="admin-section p-8 text-center">
      <p className="text-sm font-semibold text-stone-900">
        {translateAdminPhrase("Membership type not found")}
      </p>
      <p className="mt-1 text-xs text-stone-500">
        {translateAdminPhrase(
          "This membership type may have been deleted or the link is out of date.",
        )}
      </p>
      <Link to="/admin/membership-types" className="admin-secondary-button mt-4">
        <ArrowLeft className="h-4 w-4" /> {translateAdminPhrase("All membership types")}
      </Link>
    </div>
  );
}

function AdminMembershipTypePage() {
  const data = Route.useLoaderData();
  if (!data) {
    return (
      <div className="space-y-5">
        <AdminNotice tone="error">
          {translateAdminPhrase("You do not have permission to view membership types.")}
        </AdminNotice>
      </div>
    );
  }
  return <MembershipTypeDetailView data={data} />;
}

function profileLabel(profile: string): string {
  const label =
    PERMISSION_PROFILE_OPTIONS.find((option) => option.value === profile)?.label ?? profile;
  return translateAdminPhrase(label);
}

function MembershipTypeDetailView({ data }: { data: MembershipTypeDetailData }) {
  const { type, permissions } = data;
  const router = useRouter();
  const navigate = useNavigate();
  const [draft, setDraft] = React.useState<MembershipTypeDraft>(() => ({
    name: type.name,
    permissionProfile: type.permissionProfile as MembershipTypeDraft["permissionProfile"],
  }));
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  function patchDraft(patch: Partial<MembershipTypeDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setError(null);
    setSaving(true);
    try {
      const result = await updateMembershipTypeAdminFn({
        data: {
          id: type.id,
          name: draft.name,
          permissionProfile: draft.permissionProfile,
        },
      });
      if (!result.ok) {
        setError(
          result.code === "duplicate_name"
            ? "A membership type with that name already exists."
            : "The membership type could not be found.",
        );
        return;
      }
      await router.invalidate();
      setNotice({ tone: "success", message: "Membership type saved." });
    } catch {
      setError("Could not save the membership type.");
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    setNotice(null);
    setError(null);
    try {
      const result = await deleteMembershipTypeAdminFn({ data: { id: type.id } });
      if (!result.ok) {
        setError(
          result.code === "in_use"
            ? translateAdminPhrase(
                result.memberCount === 1
                  ? "Cannot delete: {count} member still uses this membership type. Reassign them first."
                  : "Cannot delete: {count} members still use this membership type. Reassign them first.",
              ).replace("{count}", String(result.memberCount))
            : translateAdminPhrase("The membership type could not be found."),
        );
        return;
      }
      await navigate({ to: "/admin/membership-types" });
    } catch {
      setError("Could not delete the membership type.");
    }
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Community"
        icon={<Users className="h-7 w-7" />}
        title={type.name}
        badge={
          <AdminStatusBadge tone="neutral">{profileLabel(type.permissionProfile)}</AdminStatusBadge>
        }
        description={translateAdminPhrase(
          type.memberCount === 1
            ? "{count} member uses this membership type"
            : "{count} members use this membership type",
        ).replace("{count}", String(type.memberCount))}
        back={
          <Link
            to="/admin/membership-types"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All membership types")}
          </Link>
        }
        actions={
          permissions.canViewMembers ? (
            <Link
              to="/admin/members"
              search={{ type: type.name }}
              className="admin-secondary-button"
            >
              View members
            </Link>
          ) : null
        }
      />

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
          {translateAdminPhrase(
            "You have view access only. Ask a staff member with membership type change permission to edit this type.",
          )}
        </AdminNotice>
      ) : null}

      {permissions.canChange ? (
        <form onSubmit={save}>
          <AdminSection
            icon={<Users className="h-4 w-4" />}
            title="Membership type"
            description="Name and the permission profile that controls member-facing access."
            footer={
              <div className="ml-auto flex gap-2">
                <Link to="/admin/membership-types" className="admin-secondary-button">
                  {adminCancelLabel()}
                </Link>
                <Button type="submit" disabled={saving}>
                  {saving
                    ? translateAdminPhrase("Saving...")
                    : translateAdminPhrase("Save membership type")}
                </Button>
              </div>
            }
          >
            <MembershipTypeFields value={draft} onChange={patchDraft} />
          </AdminSection>
        </form>
      ) : (
        <AdminSection
          icon={<Users className="h-4 w-4" />}
          title="Membership type"
          description="You have view access to this membership type."
        >
          <dl className="grid gap-4 sm:grid-cols-2">
            <div>
              <dt className="admin-label">{translateAdminPhrase("Name")}</dt>
              <dd className="text-sm text-stone-700">{type.name}</dd>
            </div>
            <div>
              <dt className="admin-label">{translateAdminPhrase("Permission profile")}</dt>
              <dd className="text-sm text-stone-700">{profileLabel(type.permissionProfile)}</dd>
            </div>
            <div>
              <dt className="admin-label">{translateAdminPhrase("Members using this type")}</dt>
              <dd className="text-sm text-stone-700">
                {permissions.canViewMembers ? (
                  <Link
                    to="/admin/members"
                    search={{ type: type.name }}
                    className={ADMIN_COUNT_LINK_CLASS}
                  >
                    {type.memberCount}
                  </Link>
                ) : (
                  type.memberCount
                )}
              </dd>
            </div>
          </dl>
        </AdminSection>
      )}

      {permissions.canDelete && type.memberCount > 0 ? (
        <AdminNotice tone="info">
          {translateAdminPhrase(
            type.memberCount === 1
              ? "This membership type is used by {count} member. Reassign them before deleting it."
              : "This membership type is used by {count} members. Reassign them before deleting it.",
          ).replace("{count}", String(type.memberCount))}
        </AdminNotice>
      ) : null}

      {permissions.canDelete && type.memberCount === 0 ? (
        <AdminDangerZone
          description="Deleting a membership type cannot be undone."
          action={
            <AdminDeleteAction
              label="Delete membership type"
              confirmLabel="Delete membership type"
              prompt="Permanently delete this membership type?"
              onConfirm={remove}
            />
          }
        />
      ) : null}
    </div>
  );
}
