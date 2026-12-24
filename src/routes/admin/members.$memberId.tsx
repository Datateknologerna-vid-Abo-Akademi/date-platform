import { createFileRoute, getRouteApi, Link, notFound, useRouter } from "@tanstack/react-router";
import { ArrowLeft, Check } from "lucide-react";
import * as React from "react";
import { AdminBackLink } from "@/components/admin/admin-chrome";
import { formatAdminDate } from "@/components/admin/admin-format";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { clearAdminAccessCache } from "@/features/admin/access-cache";
import { translateAdminPhrase } from "@/features/admin/copy";
import { listMemberFunctionaryHistoryFn } from "@/features/functionaries/server-fns";
import { MemberGdprAndHistoryPanel } from "@/features/members/admin/MemberGdprAndHistoryPanel";
import { MemberGroupsPermissionsPanel } from "@/features/members/admin/MemberGroupsPermissionsPanel";
import {
  type MemberDetailFormState,
  MemberProfileSection,
} from "@/features/members/admin/MemberProfileSection";
import { MemberSecurityPanel } from "@/features/members/admin/MemberSecurityPanel";
import {
  getAdminMemberFn,
  listMemberAdminOptionsFn,
  updateAdminMemberFn,
} from "@/features/members/server-fns";
import { getDisplayEmail, isPlaceholderEmail } from "@/platform/email/placeholder";
import {
  getMemberEffectivePermissionsFn,
  setMemberGroupsFn,
} from "@/platform/permissions/server-fns";

const rootRouteApi = getRouteApi("__root__");

export const Route = createFileRoute("/admin/members/$memberId")({
  remountDeps: ({ params }) => params,
  loader: async ({ params, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("members.member.view")) return null;
    const canViewFunctionaries = permissions.has("functionaries.assignment.view");
    const canResetPassword = permissions.has("members.member.change");
    const [detail, options, effectivePerms, functionaryHistory] = await Promise.all([
      getAdminMemberFn({ data: params.memberId }),
      listMemberAdminOptionsFn(),
      getMemberEffectivePermissionsFn({ data: params.memberId }),
      canViewFunctionaries
        ? listMemberFunctionaryHistoryFn({ data: params.memberId }).catch(() => null)
        : Promise.resolve(null),
    ]);
    const member = detail.member;
    if (!member) throw notFound();
    return {
      ...detail,
      member,
      options,
      effectivePerms,
      functionaryHistory,
      canViewFunctionaries,
      canResetPassword,
    };
  },
  component: AdminMemberDetailPage,
});

type MemberAdminOptions = Awaited<ReturnType<typeof listMemberAdminOptionsFn>>;
type MemberDetailData = Awaited<ReturnType<typeof getAdminMemberFn>> & {
  member: NonNullable<Awaited<ReturnType<typeof getAdminMemberFn>>["member"]>;
  options: MemberAdminOptions;
  effectivePerms: Awaited<ReturnType<typeof getMemberEffectivePermissionsFn>>;
  functionaryHistory: Awaited<ReturnType<typeof listMemberFunctionaryHistoryFn>> | null;
  canViewFunctionaries: boolean;
  canResetPassword: boolean;
};

function AdminMemberDetailPage() {
  const data = Route.useLoaderData();
  if (!data) {
    return (
      <div className="admin-section p-5">
        <p className="text-sm text-stone-600">You do not have permission to view members.</p>
        <Link to="/admin/members" className="admin-secondary-button mt-4">
          <ArrowLeft className="h-4 w-4" /> {translateAdminPhrase("All members")}
        </Link>
      </div>
    );
  }
  return <AdminMemberDetailView data={data} />;
}

function AdminMemberDetailView({ data }: { data: MemberDetailData }) {
  const {
    member,
    twoFactorSummary,
    canManageAccess,
    canManageGroups,
    canDisable2fa,
    canGdprExport,
    canGdprErase,
    isLifetimeScoped,
    githubLinked,
    githubAvailable,
    options,
    effectivePerms,
    functionaryHistory,
    canViewFunctionaries,
    canResetPassword,
  } = data;
  const { association } = rootRouteApi.useLoaderData();
  const router = useRouter();
  const memberHasPlaceholderEmail = isPlaceholderEmail(member.email);
  const [form, setForm] = React.useState<MemberDetailFormState>(() => ({
    name: member.name,
    email: memberHasPlaceholderEmail ? "" : member.email,
    allowMissingEmail: memberHasPlaceholderEmail,
    username: member.username ?? "",
    isActive: member.isActive,
    selectedGroupIds: effectivePerms.groups.map((g) => g.id),
    membershipTypeId: member.membershipTypeId ?? "",
    yearOfAdmission: member.yearOfAdmission ? String(member.yearOfAdmission) : "",
    archiveAccessEligible: member.archiveAccessEligible ?? false,
    firstName: member.firstName ?? "",
    lastName: member.lastName ?? "",
    phone: member.phone ?? "",
    address: member.address ?? "",
    postalCode: member.postalCode ?? "",
    city: member.city ?? "",
    country: member.country ?? "Finland",
  }));
  const [saved, setSaved] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);
  const { error, setError, busy, setBusy, run } = useAdminFormAction({
    invalidate: () => router.invalidate(),
  });

  function update<K extends keyof MemberDetailFormState>(key: K, value: MemberDetailFormState[K]) {
    setSaved(false);
    setForm((current) => ({ ...current, [key]: value }));
  }

  function toggleDbGroup(groupId: string) {
    setSaved(false);
    setForm((current) => ({
      ...current,
      selectedGroupIds: current.selectedGroupIds.includes(groupId)
        ? current.selectedGroupIds.filter((value) => value !== groupId)
        : [...current.selectedGroupIds, groupId],
    }));
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaved(false);
    await run(
      async () => {
        const result = await updateAdminMemberFn({
          data: {
            memberId: member.id,
            name: form.name,
            email: form.allowMissingEmail ? "" : form.email,
            allowMissingEmail: form.allowMissingEmail,
            username: form.username,
            isActive: form.isActive,
            membershipTypeId: form.membershipTypeId || null,
            yearOfAdmission: form.yearOfAdmission
              ? Number.parseInt(form.yearOfAdmission, 10)
              : null,
            archiveAccessEligible: form.archiveAccessEligible,
            firstName: form.firstName,
            lastName: form.lastName,
            phone: form.phone,
            address: form.address,
            postalCode: form.postalCode,
            city: form.city,
            country: form.country,
          },
        });
        if (!result.ok) {
          setError(
            result.code === "forbidden"
              ? "You do not have permission for that change, or this is the last active superuser."
              : result.code === "duplicate_email"
                ? "That email address is already in use."
                : result.code === "duplicate_username"
                  ? "That username is already in use."
                  : result.code === "missing_email"
                    ? "An email address is required unless the no-email override is enabled."
                    : "Please enter a valid non-placeholder email address.",
          );
          return false;
        }
        if (canManageGroups && !isLifetimeScoped) {
          await setMemberGroupsFn({
            data: { userId: member.id, groupIds: form.selectedGroupIds },
          });
        }
        setSaved(true);
        clearAdminAccessCache();
        return true;
      },
      {
        invalidate: true,
        errorMessage: (err) => (err instanceof Error ? err.message : "Could not save the member."),
      },
    );
  }

  return (
    <form onSubmit={submit} className="space-y-6 pb-10">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <AdminBackLink to="/admin/members" label="All members" />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <h1 className="text-3xl font-semibold tracking-tight text-stone-900">{member.name}</h1>
            <span
              className={`rounded-full px-2.5 py-1 text-[10px] font-semibold ${
                member.isActive ? "bg-emerald-50 text-emerald-700" : "bg-stone-100 text-stone-500"
              }`}
            >
              {member.isActive ? "Active" : "Pending"}
            </span>
            {member.isSuperuser ? (
              <span className="rounded-full bg-amber-50 px-2.5 py-1 text-[10px] font-semibold text-amber-800">
                Superuser
              </span>
            ) : null}
            {memberHasPlaceholderEmail ? (
              <span className="rounded-full bg-amber-50 px-2.5 py-1 text-[10px] font-semibold text-amber-800">
                No email
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-sm text-stone-500">
            {getDisplayEmail(member.email) ?? "No email address on file"} · created{" "}
            {formatAdminDate(member.createdAt)}
          </p>
        </div>
        {canResetPassword || canManageGroups || canManageAccess ? (
          <button type="submit" disabled={busy} className="admin-primary-button">
            {busy ? (
              translateAdminPhrase("Saving...")
            ) : saved ? (
              <>
                <Check className="h-4 w-4" /> {translateAdminPhrase("Saved")}
              </>
            ) : (
              translateAdminPhrase("Save member")
            )}
          </button>
        ) : null}
      </div>

      {error ? (
        <p
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
        >
          {error}
        </p>
      ) : null}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="space-y-6">
          <MemberProfileSection
            memberEmail={member.email}
            memberHasPlaceholderEmail={memberHasPlaceholderEmail}
            isLifetimeScoped={isLifetimeScoped}
            githubAvailable={githubAvailable}
            githubLinked={githubLinked}
            membershipTypes={options.membershipTypes}
            form={form}
            onUpdate={update}
            onToggleAllowMissingEmail={(checked) => {
              setSaved(false);
              setForm((current) => ({
                ...current,
                allowMissingEmail: checked,
                email: checked ? "" : current.email,
              }));
            }}
          />

          <MemberGroupsPermissionsPanel
            memberId={member.id}
            isSuperuser={member.isSuperuser}
            canManageAccess={canManageAccess}
            canManageGroups={canManageGroups}
            isLifetimeScoped={isLifetimeScoped}
            dbGroups={options.dbGroups}
            selectedGroupIds={form.selectedGroupIds}
            effectivePerms={effectivePerms}
            busy={busy}
            onBusyChange={setBusy}
            onError={setError}
            onToggleGroup={toggleDbGroup}
          />
        </div>

        <aside className="space-y-4 xl:sticky xl:top-20 xl:self-start">
          <MemberSecurityPanel
            member={member}
            twoFactorSummary={twoFactorSummary}
            archiveRequiresEligibility={association.features.archiveRequiresEligibility}
            isActive={form.isActive}
            archiveAccessEligible={form.archiveAccessEligible}
            canDisable2fa={canDisable2fa}
            canResetPassword={canResetPassword}
            busy={busy}
            notice={notice}
            onBusyChange={setBusy}
            onNotice={setNotice}
            onError={setError}
            onIsActiveChange={(value) => update("isActive", value)}
            onArchiveAccessEligibleChange={(value) => update("archiveAccessEligible", value)}
          />

          <MemberGdprAndHistoryPanel
            memberId={member.id}
            memberUsername={member.username}
            gdprAnonymizedAt={member.gdprAnonymizedAt}
            canGdprExport={canGdprExport}
            canGdprErase={canGdprErase}
            canViewFunctionaries={canViewFunctionaries}
            functionaryHistory={functionaryHistory}
            busy={busy}
            onBusyChange={setBusy}
            onNotice={setNotice}
            onError={setError}
          />
        </aside>
      </div>
    </form>
  );
}
