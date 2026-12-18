import { createFileRoute, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { BadgeCheck, ChevronDown, Search, ShieldCheck, UserPlus, Users } from "lucide-react";
import * as React from "react";
import {
  AdminFilterBar,
  AdminPageHeader,
  AdminPagination,
  AdminSearchButton,
} from "@/components/admin/admin-ui";
import { onAdminRowClick } from "@/components/admin/clickable-row";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import {
  bulkDisableMembersTwoFactorAdminFn,
  bulkSetMemberStaffGroupFn,
  bulkSetMembersActiveFn,
  createAdminMemberFn,
  eraseGdprDataByEmailAdminFn,
  exportGdprDataByEmailAdminFn,
  listMemberAdminOptionsFn,
  previewGdprErasureByEmailAdminFn,
  searchAdminMembersFn,
} from "@/features/members/server-fns";
import type { GdprErasureResult } from "@/features/members/service";
import { getDisplayEmail } from "@/platform/email/placeholder";

type MemberPage = Awaited<ReturnType<typeof searchAdminMembersFn>>;
type Member = MemberPage["items"][number];

type MemberSearch = {
  q?: string;
  status?: "all" | "active" | "pending";
  type?: string;
  group?: string;
  year?: number;
  tfa?: "all" | "enabled" | "disabled";
  joined?: "any" | "30d" | "year";
  page?: number;
};

export const Route = createFileRoute("/admin/members/")({
  validateSearch: (search: Record<string, unknown>): MemberSearch => {
    const out: MemberSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (search.status === "active" || search.status === "pending") out.status = search.status;
    if (typeof search.type === "string" && search.type && search.type !== "all") {
      out.type = search.type;
    }
    if (typeof search.group === "string" && search.group && search.group !== "all") {
      out.group = search.group;
    }
    const rawYear =
      typeof search.year === "number"
        ? search.year
        : typeof search.year === "string"
          ? Number.parseInt(search.year, 10)
          : Number.NaN;
    if (Number.isFinite(rawYear) && rawYear >= 1900 && rawYear <= 3000) {
      out.year = Math.floor(rawYear);
    }
    if (search.tfa === "enabled" || search.tfa === "disabled") out.tfa = search.tfa;
    if (search.joined === "30d" || search.joined === "year") out.joined = search.joined;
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
    status: search.status ?? "all",
    membershipTypeName: search.type ?? "all",
    groupName: search.group ?? "all",
    yearOfAdmission: search.year,
    twoFactor: search.tfa ?? "all",
    joined: search.joined ?? "any",
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    if (!context.adminAccess.permissions.includes("members.member.view")) return null;
    const [directory, options] = await Promise.all([
      searchAdminMembersFn({ data: { ...deps, pageSize: 50 } }),
      listMemberAdminOptionsFn(),
    ]);
    return { directory, options };
  },
  component: AdminMembersPage,
});

type MemberAdminOptions = Awaited<ReturnType<typeof listMemberAdminOptionsFn>>;

function AdminMembersPage() {
  const data = Route.useLoaderData();
  if (!data) {
    return (
      <div className="admin-section p-5">
        <p className="text-sm text-stone-600">You do not have permission to view members.</p>
      </div>
    );
  }
  return <AdminMembersView directory={data.directory} options={data.options} />;
}

function AdminMembersView({
  directory,
  options,
}: {
  directory: MemberPage;
  options: MemberAdminOptions;
}) {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const router = useRouter();
  const [queryInput, setQueryInput] = React.useState(search.q ?? "");
  React.useEffect(() => {
    setQueryInput(search.q ?? "");
  }, [search.q]);
  const status = search.status ?? "all";
  const typeFilter = search.type ?? "all";
  const capability = search.group ?? "all";
  const yearFilter = search.year ? String(search.year) : "all";
  const twoFactor = search.tfa ?? "all";
  const joined = search.joined ?? "any";
  const filtered = directory.items;
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [showCreate, setShowCreate] = React.useState(false);
  const [allowMissingEmail, setAllowMissingEmail] = React.useState(false);
  const [createEmail, setCreateEmail] = React.useState("");
  const [gdprOpen, setGdprOpen] = React.useState(false);
  const [gdprEmail, setGdprEmail] = React.useState("");
  const [gdprPreview, setGdprPreview] = React.useState<GdprErasureResult | null>(null);
  const [gdprBusy, setGdprBusy] = React.useState(false);
  const [gdprError, setGdprError] = React.useState<string | null>(null);
  const [gdprNotice, setGdprNotice] = React.useState<string | null>(null);
  const availableGroups = React.useMemo(
    () => (options.dbGroups.length > 0 ? options.dbGroups.map((g) => g.name) : options.staffGroups),
    [options.dbGroups, options.staffGroups],
  );
  const [group, setGroup] = React.useState(availableGroups[0] ?? "");
  const [busy, setBusy] = React.useState(false);
  const [confirmBulkDisable2fa, setConfirmBulkDisable2fa] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [created, setCreated] = React.useState<string | null>(null);
  const canBulkSelect =
    options.canChangeMembers || options.canManageGroups || options.canDisable2fa;

  React.useEffect(() => {
    if (selected.size === 0) setConfirmBulkDisable2fa(false);
  }, [selected.size]);

  function updateSearch(patch: Partial<MemberSearch>, resetPage = true) {
    setSelected(new Set());
    void navigate({
      search: (prev) => {
        const next: MemberSearch = { ...prev, ...patch };
        if (resetPage) delete next.page;
        if (!next.q) delete next.q;
        if (!next.status || next.status === "all") delete next.status;
        if (!next.type || next.type === "all") delete next.type;
        if (!next.group || next.group === "all") delete next.group;
        if (!next.year) delete next.year;
        if (!next.tfa || next.tfa === "all") delete next.tfa;
        if (!next.joined || next.joined === "any") delete next.joined;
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
    setSelected(new Set());
    void navigate({ search: () => ({}) });
  }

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
    ...(search.status
      ? [
          {
            key: "status",
            label: `Status: ${search.status === "active" ? "Active" : "Pending"}`,
            onRemove: () => updateSearch({ status: undefined }),
          },
        ]
      : []),
    ...(search.type
      ? [
          {
            key: "type",
            label: `Membership: ${search.type}`,
            onRemove: () => updateSearch({ type: undefined }),
          },
        ]
      : []),
    ...(search.group
      ? [
          {
            key: "group",
            label: `Capability: ${search.group}`,
            onRemove: () => updateSearch({ group: undefined }),
          },
        ]
      : []),
    ...(search.year
      ? [
          {
            key: "year",
            label: `Admission year: ${search.year}`,
            onRemove: () => updateSearch({ year: undefined }),
          },
        ]
      : []),
    ...(search.tfa
      ? [
          {
            key: "tfa",
            label: `2FA: ${search.tfa === "enabled" ? "Enabled" : "Not enabled"}`,
            onRemove: () => updateSearch({ tfa: undefined }),
          },
        ]
      : []),
    ...(search.joined
      ? [
          {
            key: "joined",
            label: `Joined: ${search.joined === "30d" ? "Last 30 days" : "Last year"}`,
            onRemove: () => updateSearch({ joined: undefined }),
          },
        ]
      : []),
  ];

  const allVisibleSelected =
    filtered.length > 0 && filtered.every((member) => selected.has(member.id));

  function toggleAll() {
    setSelected((current) => {
      const next = new Set(current);
      if (allVisibleSelected) {
        for (const member of filtered) next.delete(member.id);
      } else {
        for (const member of filtered) next.add(member.id);
      }
      return next;
    });
  }

  function toggle(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      const result = await createAdminMemberFn({
        data: {
          name: form.get("name"),
          email: allowMissingEmail ? "" : createEmail,
          allowMissingEmail,
          username: form.get("username"),
          password: form.get("password"),
          firstName: form.get("firstName") ?? "",
          lastName: form.get("lastName") ?? "",
          membershipTypeId: form.get("membershipTypeId") || null,
          isActive: form.get("isActive") === "on",
        },
      });
      if (!result.ok) {
        setError(
          result.code === "duplicate_email"
            ? "That email address is already in use."
            : result.code === "duplicate_username"
              ? "That username is already in use."
              : result.code === "missing_email"
                ? "An email address is required unless the no-email override is enabled."
                : "Please enter a valid non-placeholder email address.",
        );
        return;
      }
      setCreated(result.id);
      setShowCreate(false);
      setAllowMissingEmail(false);
      setCreateEmail("");
      await router.invalidate().catch(() => undefined);
    } catch {
      setError("Could not create the member. Check the required fields and password length.");
    } finally {
      setBusy(false);
    }
  }

  async function bulkActive(isActive: boolean) {
    if (selected.size === 0) return;
    setError(null);
    setBusy(true);
    try {
      await bulkSetMembersActiveFn({ data: { memberIds: [...selected], isActive } });
      setSelected(new Set());
      await router.invalidate();
    } catch {
      setError("Could not update the selected members.");
    } finally {
      setBusy(false);
    }
  }

  async function bulkGroup(enabled: boolean) {
    if (selected.size === 0 || !group) return;
    setError(null);
    setBusy(true);
    try {
      const result = await bulkSetMemberStaffGroupFn({
        data: { memberIds: [...selected], group, enabled },
      });
      if ("forbidden" in result && result.forbidden) {
        setError("Only a superuser can change staff capabilities.");
        return;
      }
      setSelected(new Set());
      await router.invalidate();
    } catch {
      setError("Could not update the staff capability.");
    } finally {
      setBusy(false);
    }
  }

  async function bulkDisableTwoFactor() {
    if (selected.size === 0) return;
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const result = await bulkDisableMembersTwoFactorAdminFn({
        data: { memberIds: [...selected] },
      });
      setConfirmBulkDisable2fa(false);
      setSelected(new Set());
      setNotice(
        `Disabled 2FA and cleared passkeys and backup codes for ${result.updated} ${
          result.updated === 1 ? "member" : "members"
        }.`,
      );
      await router.invalidate();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not disable 2FA for the selected members.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleGdprEmailExport() {
    const email = gdprEmail.trim();
    if (!email) {
      setGdprError("Enter an email address to look up.");
      return;
    }
    setGdprBusy(true);
    setGdprError(null);
    setGdprNotice(null);
    try {
      const payload = await exportGdprDataByEmailAdminFn({ data: { email } });
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const safeName = email.toLowerCase().replace(/[^a-z0-9._-]+/g, "_");
      a.download = `gdpr-export-${safeName}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setGdprNotice(`GDPR export downloaded for ${payload.email}.`);
    } catch (err) {
      setGdprError(err instanceof Error ? err.message : "Could not export GDPR data.");
    } finally {
      setGdprBusy(false);
    }
  }

  async function handleGdprEmailPreview() {
    const email = gdprEmail.trim();
    if (!email) {
      setGdprError("Enter an email address to preview erasure.");
      return;
    }
    setGdprBusy(true);
    setGdprError(null);
    setGdprNotice(null);
    try {
      const preview = await previewGdprErasureByEmailAdminFn({ data: { email } });
      setGdprPreview(preview);
    } catch (err) {
      setGdprError(err instanceof Error ? err.message : "Could not preview GDPR erasure.");
    } finally {
      setGdprBusy(false);
    }
  }

  async function handleGdprEmailErase() {
    const email = gdprPreview?.email ?? gdprEmail.trim();
    if (!email) return;
    setGdprBusy(true);
    setGdprError(null);
    setGdprNotice(null);
    try {
      const result = await eraseGdprDataByEmailAdminFn({ data: { email } });
      if (!result.ok) {
        setGdprError(
          result.code === "last_superuser"
            ? "Cannot anonymize the last active superuser."
            : "Could not erase personal data.",
        );
        return;
      }
      setGdprPreview(null);
      setGdprNotice(
        `Erased data for ${result.summary.email}: ${result.summary.usersAffected} user(s), ${result.summary.eventRegistrationsAffected} event registration(s), ${result.summary.roomBookingsAffected} room booking(s), ${result.summary.passkeysRevoked} passkey(s).`,
      );
      await router.invalidate();
    } catch (err) {
      setGdprError(err instanceof Error ? err.message : "Could not erase personal data.");
    } finally {
      setGdprBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Community"
        icon={<Users className="h-7 w-7" />}
        title="Members"
        description="Create accounts, activate membership, and grant board capabilities."
        actions={
          options.canAddMembers ? (
            <Button type="button" onClick={() => setShowCreate((value) => !value)}>
              <UserPlus className="h-4 w-4" /> {translateAdminPhrase("New member")}
            </Button>
          ) : null
        }
      />

      {created ? (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <span className="flex items-center gap-2">
            <BadgeCheck className="h-4 w-4" /> Member created. Open the record to grant
            capabilities.
          </span>
          <Link
            to="/admin/members/$memberId"
            params={{ memberId: created }}
            className="font-semibold underline"
          >
            Open member
          </Link>
        </div>
      ) : null}

      {notice ? (
        <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
          {notice}
        </p>
      ) : null}

      {error ? (
        <p
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
        >
          {error}
        </p>
      ) : null}

      {showCreate && options.canAddMembers ? (
        <section className="admin-section overflow-hidden">
          <div className="border-b border-[var(--border)] px-5 py-4">
            <h2 className="text-sm font-semibold text-stone-900">Create member account</h2>
            <p className="text-xs text-stone-500">
              The account can be activated immediately or left pending for review.
            </p>
          </div>
          <form onSubmit={create} className="space-y-4 p-5">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <label className="admin-label" htmlFor="member-name">
                {translateAdminPhrase("Display name")}
                <Input id="member-name" name="name" required maxLength={200} />
              </label>
              <label className="admin-label" htmlFor="member-email">
                {translateAdminPhrase("Email")}
                <Input
                  id="member-email"
                  name="email"
                  type="email"
                  required={!allowMissingEmail}
                  disabled={allowMissingEmail}
                  value={allowMissingEmail ? "" : createEmail}
                  placeholder={allowMissingEmail ? "Generated placeholder (@no-email.invalid)" : ""}
                  onChange={(event) => setCreateEmail(event.target.value)}
                />
              </label>
              <label className="admin-label" htmlFor="member-username">
                {translateAdminPhrase("Username")}
                <Input
                  id="member-username"
                  name="username"
                  required
                  minLength={2}
                  maxLength={150}
                />
              </label>
              <label className="admin-label" htmlFor="member-password">
                Temporary password
                <Input
                  id="member-password"
                  name="password"
                  type="password"
                  required
                  minLength={8}
                />
              </label>
              <label className="admin-label" htmlFor="member-first">
                First name
                <Input id="member-first" name="firstName" maxLength={120} />
              </label>
              <label className="admin-label" htmlFor="member-last">
                Last name
                <Input id="member-last" name="lastName" maxLength={120} />
              </label>
              <label className="admin-label" htmlFor="member-type">
                {translateAdminPhrase("Membership type")}
                <select id="member-type" name="membershipTypeId" className="admin-input">
                  <option value="">No membership type</option>
                  {options.membershipTypes.map((type) => (
                    <option key={type.id} value={type.id}>
                      {type.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="mt-5 flex items-center gap-2 text-sm text-stone-700">
                <input type="checkbox" name="isActive" defaultChecked />
                Activate immediately
              </label>
            </div>
            <div
              className={`rounded-xl border px-4 py-3 text-xs ${
                allowMissingEmail
                  ? "border-amber-300 bg-amber-50 text-amber-950"
                  : "border-stone-200 bg-stone-50 text-stone-700"
              }`}
            >
              <label className="flex cursor-pointer items-center gap-2 font-medium">
                <input
                  type="checkbox"
                  name="allowMissingEmail"
                  checked={allowMissingEmail}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setAllowMissingEmail(checked);
                    if (checked) setCreateEmail("");
                  }}
                />
                Override: create this account without an email address
              </label>
              <p className="mt-1 text-stone-600">
                {allowMissingEmail
                  ? "A non-routable placeholder address (@no-email.invalid) will be generated. Activation and password-reset emails will not be sent, and the member must sign in with their username."
                  : "Only enable this case-by-case when helping a member who has no email address. You can add a real email later on the member detail page."}
              </p>
            </div>
            <div className="flex gap-2">
              <Button type="submit" disabled={busy}>
                {busy ? "Creating..." : "Create member"}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setShowCreate(false);
                  setAllowMissingEmail(false);
                  setCreateEmail("");
                }}
              >
                {translateAdminPhrase("Cancel")}
              </Button>
            </div>
          </form>
        </section>
      ) : null}

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="member-list-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="member-list-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder="Search name, email, username, phone, city, group, or plan"
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "member" : "members"}`}
        filters={
          <>
            <label className="admin-label" htmlFor="member-filter-status">
              {translateAdminPhrase("Status")}
              <select
                id="member-filter-status"
                className="admin-input h-9 py-0"
                value={status}
                onChange={(event) =>
                  updateSearch({ status: event.target.value as MemberSearch["status"] })
                }
              >
                <option value="all">{translateAdminPhrase("All statuses")}</option>
                <option value="active">{translateAdminPhrase("Active")}</option>
                <option value="pending">{translateAdminPhrase("Pending")}</option>
              </select>
            </label>
            <label className="admin-label" htmlFor="member-filter-type">
              Membership
              <select
                id="member-filter-type"
                className="admin-input h-9 py-0"
                value={typeFilter}
                onChange={(event) => updateSearch({ type: event.target.value })}
              >
                <option value="all">{translateAdminPhrase("All types")}</option>
                {options.membershipTypes.map((type) => (
                  <option key={type.id} value={type.name}>
                    {type.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="admin-label" htmlFor="member-filter-capability">
              Capability
              <select
                id="member-filter-capability"
                className="admin-input h-9 py-0"
                value={capability}
                onChange={(event) => updateSearch({ group: event.target.value })}
              >
                <option value="all">Any capability</option>
                {availableGroups.map((groupName) => (
                  <option key={groupName} value={groupName}>
                    {groupName}
                  </option>
                ))}
              </select>
            </label>
            <label className="admin-label" htmlFor="member-filter-year">
              Admission year
              <select
                id="member-filter-year"
                className="admin-input h-9 py-0"
                value={yearFilter}
                onChange={(event) =>
                  updateSearch({
                    year:
                      event.target.value === "all"
                        ? undefined
                        : Number.parseInt(event.target.value, 10),
                  })
                }
              >
                <option value="all">Any year</option>
                {options.admissionYears.map((yr) => (
                  <option key={yr} value={String(yr)}>
                    {yr}
                  </option>
                ))}
              </select>
            </label>
            <label className="admin-label" htmlFor="member-filter-2fa">
              {translateAdminPhrase("2FA")}
              <select
                id="member-filter-2fa"
                className="admin-input h-9 py-0"
                value={twoFactor}
                onChange={(event) =>
                  updateSearch({ tfa: event.target.value as MemberSearch["tfa"] })
                }
              >
                <option value="all">Any</option>
                <option value="enabled">{translateAdminPhrase("Enabled")}</option>
                <option value="disabled">Not enabled</option>
              </select>
            </label>
            <label className="admin-label" htmlFor="member-filter-joined">
              Joined
              <select
                id="member-filter-joined"
                className="admin-input h-9 py-0"
                value={joined}
                onChange={(event) =>
                  updateSearch({ joined: event.target.value as MemberSearch["joined"] })
                }
              >
                <option value="any">Any time</option>
                <option value="30d">Last 30 days</option>
                <option value="year">Last year</option>
              </select>
            </label>
          </>
        }
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      <section className="admin-section overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-stone-900">
              {translateAdminPhrase("All members")}
            </h2>
            <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[10px] font-semibold text-stone-500">
              {directory.totalCount}
            </span>
          </div>
        </div>

        {selected.size > 0 && canBulkSelect ? (
          <div className="flex flex-wrap items-center gap-2 border-b border-amber-200 bg-amber-50 px-5 py-3 text-sm">
            <span className="font-semibold text-amber-900">
              {selected.size} {translateAdminPhrase("selected")}
            </span>
            {options.canChangeMembers ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => bulkActive(true)}
                >
                  Activate
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => bulkActive(false)}
                >
                  Deactivate
                </Button>
              </>
            ) : null}
            {options.canManageGroups ? (
              <>
                {options.canChangeMembers ? <span className="mx-1 h-5 w-px bg-amber-200" /> : null}
                <select
                  className="admin-input h-8 w-auto py-0 text-xs"
                  value={group}
                  onChange={(event) => setGroup(event.target.value)}
                  aria-label="Staff capability"
                >
                  {availableGroups.map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => bulkGroup(true)}
                >
                  Grant
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => bulkGroup(false)}
                >
                  {translateAdminPhrase("Remove")}
                </Button>
              </>
            ) : null}
            {options.canDisable2fa ? (
              <>
                {options.canChangeMembers || options.canManageGroups ? (
                  <span className="mx-1 h-5 w-px bg-amber-200" />
                ) : null}
                {confirmBulkDisable2fa ? (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="border-red-300 text-red-700 hover:bg-red-50"
                      disabled={busy}
                      onClick={() => void bulkDisableTwoFactor()}
                    >
                      Confirm disable 2FA ({selected.size})
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => setConfirmBulkDisable2fa(false)}
                    >
                      {translateAdminPhrase("Cancel")}
                    </Button>
                  </>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => setConfirmBulkDisable2fa(true)}
                  >
                    Disable 2FA
                  </Button>
                )}
              </>
            ) : null}
          </div>
        ) : null}

        {filtered.length === 0 ? (
          <p className="px-5 py-12 text-center text-sm text-stone-500">
            No members match this view.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm md:min-w-[780px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  {canBulkSelect ? (
                    <th className="w-10 px-4 py-3">
                      <input
                        type="checkbox"
                        checked={allVisibleSelected}
                        onChange={toggleAll}
                        aria-label="Select all visible members"
                      />
                    </th>
                  ) : null}
                  <th className="px-4 py-3">{translateAdminPhrase("Member")}</th>
                  <th className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Membership")}
                  </th>
                  <th className="px-4 py-3">{translateAdminPhrase("Status")}</th>
                  <th className="hidden px-4 py-3 lg:table-cell">
                    {translateAdminPhrase("Capabilities")}
                  </th>
                  <th className="hidden px-4 py-3 md:table-cell">{translateAdminPhrase("2FA")}</th>
                  <th className="px-5 py-3 text-right">{translateAdminPhrase("Actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {filtered.map((member: Member) => {
                  const groups = member.staffGroups;
                  return (
                    <tr
                      key={member.id}
                      className="cursor-pointer hover:bg-stone-50/80"
                      onClick={(event) =>
                        onAdminRowClick(event, () => {
                          void navigate({
                            to: "/admin/members/$memberId",
                            params: { memberId: member.id },
                          });
                        })
                      }
                    >
                      {canBulkSelect ? (
                        <td className="px-4 py-3" data-no-row-click>
                          <input
                            type="checkbox"
                            checked={selected.has(member.id)}
                            onChange={() => toggle(member.id)}
                            aria-label={`Select ${member.name}`}
                          />
                        </td>
                      ) : null}
                      <td className="px-4 py-3">
                        <Link
                          to="/admin/members/$memberId"
                          params={{ memberId: member.id }}
                          className="font-semibold text-stone-900 hover:underline"
                        >
                          {member.name}
                        </Link>
                        <p className="text-xs text-stone-500">
                          {member.username ? `@${member.username} · ` : ""}
                          {getDisplayEmail(member.email) ?? (
                            <span className="inline-flex rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                              No email
                            </span>
                          )}
                        </p>
                        {member.membershipTypeName ? (
                          <p className="mt-0.5 text-xs text-stone-500 md:hidden">
                            {member.membershipTypeName}
                          </p>
                        ) : null}
                      </td>
                      <td className="hidden px-4 py-3 text-stone-600 md:table-cell">
                        {member.membershipTypeName ?? "-"}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex rounded-full px-2 py-1 text-[10px] font-semibold ${
                            member.isActive
                              ? "bg-emerald-50 text-emerald-700"
                              : "bg-stone-100 text-stone-500"
                          }`}
                        >
                          {member.isActive
                            ? translateAdminPhrase("Active")
                            : translateAdminPhrase("Pending")}
                        </span>
                      </td>
                      <td className="hidden px-4 py-3 lg:table-cell">
                        {groups.length === 0 ? (
                          <span className="text-xs text-stone-400">
                            {translateAdminPhrase("None")}
                          </span>
                        ) : (
                          <span className="flex flex-wrap gap-1">
                            {groups.slice(0, 2).map((value) => (
                              <span
                                key={value}
                                className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800"
                              >
                                {value}
                              </span>
                            ))}
                            {groups.length > 2 ? (
                              <span className="text-[10px] text-stone-400">
                                +{groups.length - 2}
                              </span>
                            ) : null}
                          </span>
                        )}
                      </td>
                      <td className="hidden px-4 py-3 md:table-cell">
                        {member.twoFactorEnabled ? (
                          <ShieldCheck className="h-4 w-4 text-emerald-600" />
                        ) : (
                          <span className="text-xs text-stone-400">-</span>
                        )}
                      </td>
                      <td className="px-5 py-3 text-right">
                        <Link
                          to="/admin/members/$memberId"
                          params={{ memberId: member.id }}
                          className="inline-flex h-8 items-center rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                        >
                          {translateAdminPhrase("Edit")}
                        </Link>
                      </td>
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
          itemLabel={translateAdminPhrase("members")}
          embedded
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>

      {options.canGdprByEmail ? (
        <section className="admin-section overflow-hidden">
          <button
            type="button"
            className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left hover:bg-stone-50/80"
            aria-expanded={gdprOpen}
            onClick={() => setGdprOpen((open) => !open)}
          >
            <div>
              <h2 className="text-sm font-semibold text-stone-900">GDPR lookup by email</h2>
              <p className="text-xs text-stone-500">
                Export or dry-run and erase data for any email address, including non-members from
                event registrations, room bookings, or alumni records.
              </p>
            </div>
            <ChevronDown
              className={`h-4 w-4 shrink-0 text-stone-500 transition-transform ${
                gdprOpen ? "rotate-180" : ""
              }`}
            />
          </button>
          {gdprOpen ? (
            <div className="space-y-4 border-t border-[var(--border)] p-5">
              {gdprNotice ? (
                <p className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800">
                  {gdprNotice}
                </p>
              ) : null}
              {gdprError ? (
                <p
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700"
                >
                  {gdprError}
                </p>
              ) : null}
              <div className="flex flex-wrap items-end gap-3">
                <label className="admin-label min-w-[240px] flex-1" htmlFor="gdpr-lookup-email">
                  Email address
                  <Input
                    id="gdpr-lookup-email"
                    type="email"
                    placeholder="person@example.org"
                    value={gdprEmail}
                    onChange={(event) => {
                      setGdprEmail(event.target.value);
                      setGdprPreview(null);
                      setGdprError(null);
                    }}
                  />
                </label>
                <Button
                  type="button"
                  variant="outline"
                  disabled={gdprBusy || !gdprEmail.trim()}
                  onClick={() => void handleGdprEmailExport()}
                >
                  Export GDPR JSON
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="border-red-200 text-red-700 hover:bg-red-50"
                  disabled={gdprBusy || !gdprEmail.trim()}
                  onClick={() => void handleGdprEmailPreview()}
                >
                  Preview erasure (dry run)
                </Button>
              </div>
              {gdprPreview ? (
                <div className="space-y-3 rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-900">
                  <p className="font-semibold">
                    Dry-run impact for <code>{gdprPreview.email}</code>
                  </p>
                  <ul className="grid gap-1 sm:grid-cols-2">
                    <li>Users to anonymize: {gdprPreview.usersAffected}</li>
                    <li>
                      Event registrations to anonymize: {gdprPreview.eventRegistrationsAffected}
                    </li>
                    <li>Room bookings to anonymize: {gdprPreview.roomBookingsAffected}</li>
                    <li>Passkeys to revoke: {gdprPreview.passkeysRevoked}</li>
                  </ul>
                  <p className="text-red-800">
                    Confirming also clears matching sessions, 2FA devices, CTF guesses, alumni
                    submissions, alumni update tokens, alumni email recipient entries, and feedback
                    emails.
                  </p>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={gdprBusy}
                      className="bg-red-600 text-white hover:bg-red-700"
                      onClick={() => void handleGdprEmailErase()}
                    >
                      Confirm erase
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={gdprBusy}
                      onClick={() => setGdprPreview(null)}
                    >
                      {translateAdminPhrase("Cancel")}
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}

      {!options.canManageGroups || !options.canChangeMembers ? (
        <p className="flex items-center gap-1.5 text-xs text-stone-500">
          <ShieldCheck className="h-3.5 w-3.5" />
          {!options.canManageGroups
            ? "Changing staff capabilities requires the group-management permission."
            : "Activating or deactivating members requires the member change permission."}
        </p>
      ) : null}
    </div>
  );
}
