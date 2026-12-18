import { createFileRoute, getRouteApi, Link, notFound, useRouter } from "@tanstack/react-router";
import { ArrowLeft, Award, Check, KeyRound, ShieldAlert, ShieldCheck } from "lucide-react";
import * as React from "react";
import { formatAdminDate, formatAdminDateTime } from "@/components/admin/admin-format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { clearAdminAccessCache } from "@/features/admin/access-cache";
import { translateAdminPhrase } from "@/features/admin/copy";
import { listMemberFunctionaryHistoryFn } from "@/features/functionaries/server-fns";
import {
  disableMemberTwoFactorAdminFn,
  eraseMemberGdprAdminFn,
  exportMemberGdprAdminFn,
  getAdminMemberFn,
  listMemberAdminOptionsFn,
  previewMemberGdprAdminFn,
  setAdminMemberPasswordFn,
  updateAdminMemberFn,
} from "@/features/members/server-fns";
import type { GdprErasureResult } from "@/features/members/service";

import { getDisplayEmail, isPlaceholderEmail } from "@/platform/email/placeholder";
import {
  PERMISSION_BY_KEY,
  PERMISSION_CATALOGUE,
  type PermissionKey,
} from "@/platform/permissions";
import {
  getMemberEffectivePermissionsFn,
  grantDirectPermissionFn,
  revokeDirectPermissionFn,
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
  const [confirmErase, setConfirmErase] = React.useState(false);
  const [erasePreview, setErasePreview] = React.useState<GdprErasureResult | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [newPassword, setNewPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");
  const memberHasPlaceholderEmail = isPlaceholderEmail(member.email);
  const [form, setForm] = React.useState(() => ({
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
  const [directKeyToGrant, setDirectKeyToGrant] =
    React.useState<PermissionKey>("events.event.view");
  const [busy, setBusy] = React.useState(false);
  const [saved, setSaved] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  function update<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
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
    setBusy(true);
    setSaved(false);
    setError(null);
    try {
      const result = await updateAdminMemberFn({
        data: {
          memberId: member.id,
          name: form.name,
          email: form.allowMissingEmail ? "" : form.email,
          allowMissingEmail: form.allowMissingEmail,
          username: form.username,
          isActive: form.isActive,
          membershipTypeId: form.membershipTypeId || null,
          yearOfAdmission: form.yearOfAdmission ? Number.parseInt(form.yearOfAdmission, 10) : null,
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
        return;
      }
      if (canManageGroups && !isLifetimeScoped) {
        await setMemberGroupsFn({
          data: { userId: member.id, groupIds: form.selectedGroupIds },
        });
      }
      setSaved(true);
      clearAdminAccessCache();
      await router.invalidate();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the member.");
    } finally {
      setBusy(false);
    }
  }

  async function handleGrantDirect() {
    setBusy(true);
    setError(null);
    try {
      await grantDirectPermissionFn({
        data: { userId: member.id, permissionKey: directKeyToGrant },
      });
      clearAdminAccessCache();
      await router.invalidate();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not grant direct permission.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRevokeDirect(permissionKey: PermissionKey) {
    setBusy(true);
    setError(null);
    try {
      await revokeDirectPermissionFn({
        data: { userId: member.id, permissionKey },
      });
      clearAdminAccessCache();
      await router.invalidate();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not revoke direct permission.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDisable2fa() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await disableMemberTwoFactorAdminFn({ data: { memberId: member.id } });
      setNotice("Two-factor authentication, passkeys, and backup codes have been cleared.");
      await router.invalidate();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not disable 2FA.");
    } finally {
      setBusy(false);
    }
  }

  async function handleGdprExport() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const payload = await exportMemberGdprAdminFn({ data: { memberId: member.id } });
      if (!payload) return;
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `gdpr-export-${member.username ?? member.id}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice("GDPR export downloaded and logged.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not export GDPR data.");
    } finally {
      setBusy(false);
    }
  }

  async function handleResetPassword() {
    setError(null);
    setNotice(null);
    if (newPassword.length < 8) {
      setError("Password must be at least 8 characters long.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("The password confirmation does not match.");
      return;
    }
    setBusy(true);
    try {
      const res = await setAdminMemberPasswordFn({
        data: { memberId: member.id, newPassword },
      });
      if (!res.ok) {
        setError("Could not update member password.");
        return;
      }
      setNewPassword("");
      setConfirmPassword("");
      setNotice("Password updated and all active sessions for this member were revoked.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reset member password.");
    } finally {
      setBusy(false);
    }
  }

  async function handlePreviewGdprErase() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await previewMemberGdprAdminFn({ data: { memberId: member.id } });
      if (!result.ok) {
        setError("Could not load GDPR erasure preview for this member.");
        return;
      }
      setErasePreview(result.preview);
      setConfirmErase(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not preview GDPR erasure.");
    } finally {
      setBusy(false);
    }
  }

  async function handleGdprErase() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await eraseMemberGdprAdminFn({ data: { memberId: member.id } });
      if (!result.ok) {
        setError(
          result.code === "last_superuser"
            ? "Cannot anonymize the last active superuser."
            : "Could not anonymize member data.",
        );
        return;
      }
      setConfirmErase(false);
      setErasePreview(null);
      setNotice("Personal data has been anonymized and logged.");
      await router.invalidate();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not anonymize member data.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-6 pb-10">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link
            to="/admin/members"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All members")}
          </Link>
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
          <section className="admin-section overflow-hidden">
            <div className="border-b border-[var(--border)] px-5 py-4">
              <h2 className="text-sm font-semibold text-stone-900">Identity</h2>
              <p className="text-xs text-stone-500">Name, login, and contact identity.</p>
            </div>
            <div className="grid gap-4 p-5 sm:grid-cols-2">
              <label className="admin-label" htmlFor="admin-member-name">
                {translateAdminPhrase("Display name")}
                <Input
                  id="admin-member-name"
                  required
                  value={form.name}
                  onChange={(event) => update("name", event.target.value)}
                />
              </label>
              <label className="admin-label" htmlFor="admin-member-username">
                {translateAdminPhrase("Username")}
                <Input
                  id="admin-member-username"
                  required
                  value={form.username}
                  onChange={(event) => update("username", event.target.value)}
                />
              </label>
              <label className="admin-label" htmlFor="admin-member-email">
                {translateAdminPhrase("Email")}
                <Input
                  id="admin-member-email"
                  type="email"
                  required={!form.allowMissingEmail}
                  disabled={form.allowMissingEmail}
                  value={form.allowMissingEmail ? "" : form.email}
                  placeholder={
                    form.allowMissingEmail ? "No email (placeholder address in use)" : ""
                  }
                  onChange={(event) => update("email", event.target.value)}
                />
              </label>
              <label className="admin-label" htmlFor="admin-member-type">
                {translateAdminPhrase("Membership type")}
                <select
                  id="admin-member-type"
                  className="admin-input"
                  value={form.membershipTypeId}
                  disabled={isLifetimeScoped}
                  onChange={(event) => update("membershipTypeId", event.target.value)}
                >
                  <option value="">No membership type</option>
                  {options.membershipTypes.map((type) => (
                    <option key={type.id} value={type.id}>
                      {type.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="admin-label" htmlFor="admin-member-year">
                Year of admission
                <Input
                  id="admin-member-year"
                  type="number"
                  min={1900}
                  max={3000}
                  value={form.yearOfAdmission}
                  onChange={(event) => update("yearOfAdmission", event.target.value)}
                />
              </label>
              <div
                className={`rounded-xl border px-4 py-3 text-xs sm:col-span-2 ${
                  form.allowMissingEmail
                    ? "border-amber-300 bg-amber-50 text-amber-950"
                    : "border-stone-200 bg-stone-50 text-stone-700"
                }`}
              >
                <label className="flex cursor-pointer items-center gap-2 font-medium">
                  <input
                    type="checkbox"
                    checked={form.allowMissingEmail}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setSaved(false);
                      setForm((current) => ({
                        ...current,
                        allowMissingEmail: checked,
                        email: checked ? "" : current.email,
                      }));
                    }}
                  />
                  Override: account has no email address
                </label>
                <p className="mt-1 text-stone-600">
                  {form.allowMissingEmail ? (
                    <>
                      Outbound activation and password-reset emails are blocked for this account.
                      {memberHasPlaceholderEmail ? (
                        <>
                          {" "}
                          Current placeholder: <code>{member.email}</code>. Uncheck this box and
                          enter a real address to restore email delivery.
                        </>
                      ) : (
                        " Saving will replace the current email with a non-routable @no-email.invalid placeholder."
                      )}
                    </>
                  ) : (
                    "A real email address is required by default. Only enable this override for members who do not have an email address."
                  )}
                </p>
              </div>
            </div>
          </section>

          <section className="admin-section overflow-hidden">
            <div className="border-b border-[var(--border)] px-5 py-4">
              <h2 className="text-sm font-semibold text-stone-900">Contact details</h2>
              <p className="text-xs text-stone-500">
                Profile name and contact information stored on the member record.
              </p>
            </div>
            <div className="grid gap-4 p-5 sm:grid-cols-2">
              <label className="admin-label" htmlFor="admin-member-first-name">
                First name
                <Input
                  id="admin-member-first-name"
                  value={form.firstName}
                  onChange={(event) => update("firstName", event.target.value)}
                />
              </label>
              <label className="admin-label" htmlFor="admin-member-last-name">
                Last name
                <Input
                  id="admin-member-last-name"
                  value={form.lastName}
                  onChange={(event) => update("lastName", event.target.value)}
                />
              </label>
              <label className="admin-label" htmlFor="admin-member-phone">
                Phone
                <Input
                  id="admin-member-phone"
                  type="tel"
                  value={form.phone}
                  onChange={(event) => update("phone", event.target.value)}
                />
              </label>
              <label className="admin-label" htmlFor="admin-member-address">
                {translateAdminPhrase("Address")}
                <Input
                  id="admin-member-address"
                  value={form.address}
                  onChange={(event) => update("address", event.target.value)}
                />
              </label>
              <label className="admin-label" htmlFor="admin-member-postal-code">
                Postal code
                <Input
                  id="admin-member-postal-code"
                  value={form.postalCode}
                  onChange={(event) => update("postalCode", event.target.value)}
                />
              </label>
              <label className="admin-label" htmlFor="admin-member-city">
                City
                <Input
                  id="admin-member-city"
                  value={form.city}
                  onChange={(event) => update("city", event.target.value)}
                />
              </label>
              <label className="admin-label" htmlFor="admin-member-country">
                Country
                <Input
                  id="admin-member-country"
                  value={form.country}
                  onChange={(event) => update("country", event.target.value)}
                />
              </label>
              {githubAvailable || githubLinked ? (
                <label className="admin-label" htmlFor="admin-member-github">
                  GitHub
                  <Input
                    id="admin-member-github"
                    readOnly
                    value={githubLinked ? "Linked account" : "Not linked"}
                  />
                  <span className="mt-1 block text-xs font-normal text-stone-500">
                    GitHub is a sign-in provider. Only the linked account is stored, not a GitHub
                    username, so it cannot be edited here.
                  </span>
                </label>
              ) : null}
            </div>
          </section>

          <section className="admin-section overflow-hidden">
            <div className="border-b border-[var(--border)] px-5 py-4">
              <h2 className="text-sm font-semibold text-stone-900">Groups &amp; permissions</h2>
              <p className="text-xs text-stone-500">
                Database-backed staff groups decide which admin screens and actions this member can
                use.
              </p>
            </div>
            <div className="space-y-5 p-5">
              {!canManageGroups || isLifetimeScoped ? (
                <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  {isLifetimeScoped
                    ? "Lifetime member scope cannot change membership type or staff groups."
                    : "Requires members.member.manage_groups to edit group assignments."}
                </p>
              ) : null}

              <div className="grid gap-2 sm:grid-cols-2">
                {options.dbGroups.map((group) => {
                  const checked = form.selectedGroupIds.includes(group.id);
                  const editable = canManageGroups && !isLifetimeScoped;
                  return (
                    <label
                      key={group.id}
                      className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-sm ${
                        checked
                          ? "border-amber-200 bg-amber-50/60"
                          : "border-stone-200 bg-stone-50/50"
                      } ${editable ? "cursor-pointer" : "opacity-60"}`}
                    >
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={checked}
                        disabled={!editable}
                        onChange={() => toggleDbGroup(group.id)}
                      />
                      <span className="min-w-0">
                        <span className="block font-medium text-stone-800">{group.name}</span>
                        {group.description ? (
                          <span className="block text-xs text-stone-500">{group.description}</span>
                        ) : null}
                      </span>
                    </label>
                  );
                })}
              </div>

              <div className="rounded-xl border border-[var(--border)] bg-stone-50/70 px-3.5 py-2.5 text-xs text-stone-600">
                {member.isSuperuser ? (
                  <p className="font-medium text-emerald-800">
                    Superuser (all permissions; bypasses group checks).
                  </p>
                ) : null}
                <p className={member.isSuperuser ? "mt-1" : undefined}>
                  Superuser status can only be granted or revoked from the CLI (
                  <code>pnpm superuser</code>), never from the web UI.
                </p>
              </div>

              <div className="border-t border-[var(--border)] pt-4">
                <h3 className="text-xs font-semibold tracking-wider text-stone-500 uppercase">
                  Effective permissions
                </h3>
                {member.isSuperuser ? (
                  <p className="mt-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
                    All permissions (Superuser)
                  </p>
                ) : effectivePerms.effective.length === 0 ? (
                  <p className="mt-2 text-xs text-stone-500">
                    No staff permissions assigned to this member.
                  </p>
                ) : (
                  <ul className="mt-2 divide-y divide-[var(--border)] rounded-xl border border-[var(--border)]">
                    {effectivePerms.effective.map((item) => {
                      const meta = PERMISSION_BY_KEY.get(item.key);
                      return (
                        <li
                          key={item.key}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                        >
                          <div>
                            <span className="font-medium text-stone-800">
                              {meta?.label ?? item.key}
                            </span>{" "}
                            <code className="text-[11px] text-stone-500">{item.key}</code>
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {item.sources.map((src) => (
                              <span
                                key={src}
                                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                  src === "Direct"
                                    ? "bg-indigo-100 text-indigo-800"
                                    : "bg-stone-100 text-stone-700"
                                }`}
                              >
                                {src}
                              </span>
                            ))}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              {canManageAccess ? (
                <details className="rounded-xl border border-[var(--border)] bg-stone-50/50 p-3.5">
                  <summary className="cursor-pointer text-xs font-semibold text-stone-800">
                    Advanced: Direct permission grants ({effectivePerms.directPermissionKeys.length}
                    )
                  </summary>
                  <div className="mt-3 space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        className="admin-input flex-1"
                        value={directKeyToGrant}
                        onChange={(event) =>
                          setDirectKeyToGrant(event.target.value as PermissionKey)
                        }
                      >
                        {PERMISSION_CATALOGUE.map((entry) => (
                          <option key={entry.key} value={entry.key}>
                            {entry.area}: {entry.label} ({entry.key})
                          </option>
                        ))}
                      </select>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void handleGrantDirect()}
                      >
                        Grant direct
                      </Button>
                    </div>
                    {effectivePerms.directPermissionKeys.length > 0 ? (
                      <ul className="space-y-1.5">
                        {effectivePerms.directPermissionKeys.map((permKey) => (
                          <li
                            key={permKey}
                            className="flex items-center justify-between rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-xs"
                          >
                            <code>{permKey}</code>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => void handleRevokeDirect(permKey)}
                            >
                              Revoke
                            </Button>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                </details>
              ) : null}
            </div>
          </section>
        </div>

        <aside className="space-y-4 xl:sticky xl:top-20 xl:self-start">
          <section className="admin-section p-5">
            <p className="text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
              Account
            </p>
            <label className="mt-3 flex items-center gap-2 text-sm text-stone-700">
              <input
                type="checkbox"
                checked={form.isActive}
                onChange={(event) => update("isActive", event.target.checked)}
              />
              Active account
            </label>
            {association.features.archiveRequiresEligibility ? (
              <label className="mt-2 flex items-center gap-2 text-sm text-stone-700">
                <input
                  type="checkbox"
                  checked={form.archiveAccessEligible}
                  onChange={(event) => update("archiveAccessEligible", event.target.checked)}
                />
                Archive access eligible
              </label>
            ) : null}
            <div className="mt-4 space-y-2 border-t border-stone-200 pt-3 text-xs text-stone-500">
              <div className="flex items-center justify-between">
                <span>{translateAdminPhrase("2FA")}</span>
                <span className="font-medium text-stone-700">
                  {member.twoFactorEnabled ? "Enabled" : "Not enabled"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>TOTP devices</span>
                <span className="font-medium text-stone-700">
                  {twoFactorSummary?.totpDevices.length ?? 0}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>Active backup codes</span>
                <span className="font-medium text-stone-700">
                  {twoFactorSummary?.activeBackupCodeCount ?? 0}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>Passkeys</span>
                <span className="font-medium text-stone-700">
                  {(twoFactorSummary?.passkeys.length ?? 0) +
                    (twoFactorSummary?.legacyPasskeyCount ?? 0)}
                </span>
              </div>
              {twoFactorSummary?.passkeys.map((key) => (
                <div key={key.id} className="space-y-1 break-words text-xs">
                  <p className="font-medium">{key.name || "Passkey"}</p>
                  {key.createdAt && <p>Added {formatAdminDateTime(key.createdAt)}</p>}
                  {key.lastUsedAt && <p>Last used {formatAdminDateTime(key.lastUsedAt)}</p>}
                </div>
              ))}
              <div className="flex items-center justify-between">
                <span>Email verified</span>
                <span className="font-medium text-stone-700">
                  {member.emailVerified ? "Yes" : "No"}
                </span>
              </div>
            </div>
            {notice ? (
              <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
                {notice}
              </p>
            ) : null}
            {canDisable2fa &&
            (member.twoFactorEnabled ||
              (twoFactorSummary?.totpDevices.length ?? 0) > 0 ||
              (twoFactorSummary?.passkeys.length ?? 0) > 0 ||
              (twoFactorSummary?.legacyPasskeyCount ?? 0) > 0 ||
              (twoFactorSummary?.activeBackupCodeCount ?? 0) > 0) ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                className="mt-3 w-full"
                onClick={() => void handleDisable2fa()}
              >
                Disable 2FA &amp; clear passkeys
              </Button>
            ) : null}
          </section>

          {canGdprExport || canGdprErase ? (
            <section className="admin-section space-y-3 p-5">
              <p className="text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                GDPR &amp; Privacy
              </p>
              {member.gdprAnonymizedAt ? (
                <p className="text-xs text-stone-500">
                  Anonymized on {formatAdminDate(member.gdprAnonymizedAt)}.
                </p>
              ) : null}
              {canGdprExport ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  className="w-full"
                  onClick={() => void handleGdprExport()}
                >
                  Download GDPR export (JSON)
                </Button>
              ) : null}
              {canGdprErase ? (
                !confirmErase ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    className="w-full border-red-200 text-red-700 hover:bg-red-50"
                    onClick={() => void handlePreviewGdprErase()}
                  >
                    Anonymize / erase personal data
                  </Button>
                ) : (
                  <div className="space-y-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                    <p>
                      This permanently anonymizes the member profile, revokes sessions, and redacts
                      PII across linked tables.
                    </p>
                    {erasePreview ? (
                      <ul className="space-y-0.5 rounded border border-red-200 bg-white/70 px-2.5 py-2 text-[11px] text-red-900">
                        <li>Users affected: {erasePreview.usersAffected}</li>
                        <li>Event registrations: {erasePreview.eventRegistrationsAffected}</li>
                        <li>Room bookings: {erasePreview.roomBookingsAffected}</li>
                        <li>Passkeys revoked: {erasePreview.passkeysRevoked}</li>
                      </ul>
                    ) : null}
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        size="sm"
                        disabled={busy}
                        className="bg-red-600 text-white hover:bg-red-700"
                        onClick={() => void handleGdprErase()}
                      >
                        Confirm erase
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setConfirmErase(false);
                          setErasePreview(null);
                        }}
                      >
                        {translateAdminPhrase("Cancel")}
                      </Button>
                    </div>
                  </div>
                )
              ) : null}
            </section>
          ) : null}

          {canResetPassword ? (
            <section className="admin-section space-y-3 p-5">
              <p className="flex items-center gap-1.5 text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                <KeyRound className="h-3.5 w-3.5" /> Set password
              </p>
              <p className="text-xs text-stone-500">
                Set a new login password for this member and revoke their active sessions.
              </p>
              <label className="admin-label" htmlFor="admin-member-new-pw">
                New password (min 8 chars)
                <Input
                  id="admin-member-new-pw"
                  type="password"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
              </label>
              <label className="admin-label" htmlFor="admin-member-confirm-pw">
                Confirm password
                <Input
                  id="admin-member-confirm-pw"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
              </label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy || !newPassword}
                className="w-full"
                onClick={() => void handleResetPassword()}
              >
                Update password
              </Button>
            </section>
          ) : null}

          {canViewFunctionaries && functionaryHistory !== null ? (
            <section className="admin-section space-y-3 p-5">
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-1.5 text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <Award className="h-3.5 w-3.5" /> Functionary history ({functionaryHistory.length}
                  )
                </p>
                <Link
                  to="/admin/functionaries"
                  className="text-xs font-semibold text-stone-700 hover:underline"
                >
                  Manage
                </Link>
              </div>
              {functionaryHistory.length === 0 ? (
                <p className="text-xs text-stone-500">
                  No functionary roles recorded for this member.
                </p>
              ) : (
                <ul className="divide-y divide-stone-200 text-xs">
                  {functionaryHistory.map((item) => (
                    <li key={item.id} className="flex items-center justify-between gap-2 py-1.5">
                      <span className="font-medium text-stone-800">{item.roleTitleSv}</span>
                      <span className="font-mono text-stone-500">{item.year}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : null}

          <div className="rounded-xl border border-stone-200 bg-stone-50 p-4 text-xs leading-relaxed text-stone-600">
            <p className="flex items-center gap-1.5 font-semibold text-stone-800">
              <ShieldCheck className="h-3.5 w-3.5" /> Capability model
            </p>
            <p className="mt-1">
              Staff groups grant role-based permissions. Superusers bypass group checks and can
              manage direct permissions here.
            </p>
          </div>
        </aside>
      </div>
    </form>
  );
}
