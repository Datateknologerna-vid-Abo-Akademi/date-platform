import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Users } from "lucide-react";
import * as React from "react";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import { createStaffGroupFn } from "@/platform/permissions/server-fns";

export const Route = createFileRoute("/admin/settings/groups/new")({
  loader: ({ context }) => {
    const permissions = context.adminAccess.permissions;
    if (!permissions.includes("system.group.view")) return null;
    return { canManage: permissions.includes("system.group.manage") };
  },
  component: AdminStaffGroupNewPage,
});

function AdminStaffGroupNewPage() {
  const data = Route.useLoaderData();
  const navigate = useNavigate();
  const [name, setName] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const created = await createStaffGroupFn({
        data: {
          name: name.trim(),
          description: description.trim(),
          permissionKeys: [],
        },
      });
      await navigate({
        to: "/admin/settings/groups/$groupId",
        params: { groupId: created.id },
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create group.");
    } finally {
      setBusy(false);
    }
  }

  const back = (
    <Link
      to="/admin/settings/groups"
      className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
    >
      <ArrowLeft className="h-3.5 w-3.5" /> All groups
    </Link>
  );

  if (!data?.canManage) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Settings"
          icon={<Users className="h-7 w-7" />}
          title="New staff group"
          back={back}
        />
        <AdminNotice tone="error">
          {data
            ? "You do not have permission to create staff groups."
            : "You do not have permission to view staff groups."}
        </AdminNotice>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Settings"
        icon={<Users className="h-7 w-7" />}
        title="New staff group"
        description="Create a group, then choose its permissions and members on the change page."
        back={back}
      />

      <form onSubmit={create}>
        <AdminSection
          icon={<Users className="h-4 w-4" />}
          title="Group details"
          description="Name and description. Granting any action permission on the next screen gives members access to the control panel."
          footer={
            <div className="ml-auto flex gap-2">
              <Link to="/admin/settings/groups" className="admin-secondary-button">
                {adminCancelLabel()}
              </Link>
              <Button type="submit" disabled={busy}>
                {busy ? "Creating..." : "Create group"}
              </Button>
            </div>
          }
        >
          {error ? (
            <div className="mb-4">
              <AdminNotice tone="error">{error}</AdminNotice>
            </div>
          ) : null}
          <div className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="admin-label" htmlFor="new-staff-group-name">
                {translateAdminPhrase("Name")}
                <Input
                  id="new-staff-group-name"
                  required
                  maxLength={120}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="e.g. Styrelse, Webmaster, Eventkommitte"
                />
              </label>
              <label className="admin-label" htmlFor="new-staff-group-description">
                {translateAdminPhrase("Description")}
                <Input
                  id="new-staff-group-description"
                  maxLength={500}
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="What this group is responsible for"
                />
              </label>
            </div>
          </div>
        </AdminSection>
      </form>
    </div>
  );
}
