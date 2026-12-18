import { createFileRoute, getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Users } from "lucide-react";
import * as React from "react";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import { AdminMemberPicker } from "@/components/admin/member-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { adminCancelLabel, translateAdminPhrase } from "@/features/admin/copy";
import { FunctionariesSectionNav } from "@/features/functionaries/FunctionariesSectionNav";
import {
  addFunctionaryAssignmentAdminFn,
  listFunctionaryAssignmentOptionsAdminFn,
} from "@/features/functionaries/server-fns";
import { functionaryYear } from "@/features/functionaries/validation";

const functionariesRouteApi = getRouteApi("/admin/functionaries");

export const Route = createFileRoute("/admin/functionaries/assignments/new")({
  loader: async ({ context }) => {
    const canAddAssignment = context.adminAccess.permissions.includes(
      "functionaries.assignment.add",
    );
    const options = canAddAssignment
      ? await listFunctionaryAssignmentOptionsAdminFn({
          data: { includeMembers: true, includeRolesAndYears: true },
        }).catch(() => ({
          roles: [],
          members: [],
          years: [],
        }))
      : { roles: [], members: [], years: [] };
    return { canAddAssignment, options, defaultYear: functionaryYear() };
  },
  component: AdminFunctionaryAssignmentNewPage,
});

function AdminFunctionaryAssignmentNewPage() {
  const { canAddAssignment, options, defaultYear } = Route.useLoaderData();
  const access = functionariesRouteApi.useLoaderData();
  const navigate = useNavigate();
  const [roleId, setRoleId] = React.useState(options.roles[0]?.id ?? "");
  const [userId, setUserId] = React.useState("");
  const [displayName, setDisplayName] = React.useState("");
  const [year, setYear] = React.useState(String(defaultYear));
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  async function addAssignment(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (!roleId) {
      setError("Create a role before adding assignments.");
      return;
    }
    const parsedYear = Number.parseInt(year, 10);
    if (!Number.isInteger(parsedYear) || parsedYear < 1900 || parsedYear > 3000) {
      setError("Year must be a whole number between 1900 and 3000.");
      return;
    }
    if (!displayName.trim()) {
      setError("Enter the display name shown for this assignment.");
      return;
    }
    setBusy(true);
    try {
      const result = await addFunctionaryAssignmentAdminFn({
        data: {
          roleId,
          userId: userId || null,
          displayName: displayName.trim(),
          year: parsedYear,
        },
      });
      if (!result.ok) {
        setError(
          result.code === "invalid_reference"
            ? "The selected role or member no longer exists."
            : "The member already has this role for that year.",
        );
        return;
      }
      await navigate({
        to: "/admin/functionaries/assignments",
        search: { year: parsedYear },
      });
    } catch {
      setError(
        "Could not add the assignment. The member may already have this role for that year.",
      );
    } finally {
      setBusy(false);
    }
  }

  const back = (
    <Link
      to="/admin/functionaries/assignments"
      className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
    >
      <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("Assignments")}
    </Link>
  );

  if (!canAddAssignment) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Community"
          icon={<Users className="h-7 w-7" />}
          title="Add assignment"
          back={back}
        />
        <AdminNotice tone="error">
          You do not have permission to add functionary assignments.
        </AdminNotice>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Community"
        icon={<Users className="h-7 w-7" />}
        title="Add assignment"
        description="Record one person in one role for one year. Add the same role again in another year when it continues."
        back={back}
      />
      <FunctionariesSectionNav active="assignments" {...access} />

      {options.roles.length === 0 ? (
        <AdminNotice tone="info">
          Create a role before adding assignments.{" "}
          <Link to="/admin/functionaries/new" className="font-semibold underline">
            Create a role
          </Link>
        </AdminNotice>
      ) : null}

      <form onSubmit={addAssignment}>
        <AdminSection
          icon={<Users className="h-4 w-4" />}
          title="Assignment details"
          description="Role, optional linked member, display name, and year."
          footer={
            <div className="ml-auto flex gap-2">
              <Link to="/admin/functionaries/assignments" className="admin-secondary-button">
                {adminCancelLabel()}
              </Link>
              <Button type="submit" disabled={busy || options.roles.length === 0}>
                {busy ? "Adding..." : "Add assignment"}
              </Button>
            </div>
          }
        >
          {error ? (
            <div className="mb-4">
              <AdminNotice tone="error">{error}</AdminNotice>
            </div>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="admin-label" htmlFor="new-assignment-role">
              {translateAdminPhrase("Role")}
              <select
                id="new-assignment-role"
                className="admin-input"
                value={roleId}
                onChange={(event) => setRoleId(event.target.value)}
                required
              >
                {options.roles.map((role) => (
                  <option key={role.id} value={role.id}>
                    {role.titleSv}
                  </option>
                ))}
              </select>
            </label>
            <div className="admin-label">
              <label htmlFor="new-assignment-member">Member (optional)</label>
              <AdminMemberPicker
                id="new-assignment-member"
                value={userId}
                initialMembers={options.members}
                placeholderOption="No linked member"
                onChange={(id, found) => {
                  setUserId(id);
                  if (found && !displayName.trim()) setDisplayName(found.name);
                }}
              />
              <span className="admin-help">
                Link a member account to show the assignment in that member&apos;s history.
              </span>
            </div>
            <label className="admin-label" htmlFor="new-assignment-name">
              {translateAdminPhrase("Display name")}
              <Input
                id="new-assignment-name"
                required
                maxLength={160}
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                placeholder="Ada Lovelace"
              />
              <span className="admin-help">Shown on the public functionaries page.</span>
            </label>
            <label className="admin-label" htmlFor="new-assignment-year">
              {translateAdminPhrase("Year")}
              <Input
                id="new-assignment-year"
                type="number"
                min={1900}
                max={3000}
                required
                value={year}
                onChange={(event) => setYear(event.target.value)}
              />
              <span className="admin-help">The calendar year for this assignment.</span>
            </label>
          </div>
        </AdminSection>
      </form>
    </div>
  );
}
