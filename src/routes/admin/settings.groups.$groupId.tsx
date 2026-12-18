import { createFileRoute, Link, notFound, useNavigate, useRouter } from "@tanstack/react-router";
import {
  ArrowLeft,
  Check,
  Search,
  ShieldAlert,
  Trash2,
  UserMinus,
  UserPlus,
  X,
} from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { clearAdminAccessCache } from "@/features/admin/access-cache";
import { translateAdminPhrase } from "@/features/admin/copy";
import { PERMISSION_CATALOGUE, type PermissionKey } from "@/platform/permissions";
import {
  addMemberToGroupFn,
  deleteStaffGroupFn,
  getStaffGroupFn,
  listStaffGroupsFn,
  removeMemberFromGroupFn,
  searchGroupCandidateMembersFn,
  updateStaffGroupFn,
} from "@/platform/permissions/server-fns";

type StaffGroupDetailSearch = {
  selectedOnly?: boolean;
};

export const Route = createFileRoute("/admin/settings/groups/$groupId")({
  validateSearch: (search: Record<string, unknown>): StaffGroupDetailSearch => {
    const out: StaffGroupDetailSearch = {};
    if (
      search.selectedOnly === true ||
      search.selectedOnly === "1" ||
      search.selectedOnly === "true"
    ) {
      out.selectedOnly = true;
    }
    return out;
  },
  remountDeps: ({ params }) => params,
  loader: async ({ params, context }) => {
    const canView = context.adminAccess.permissions.includes("system.group.view");
    if (!canView) return null;
    const [result, allGroups] = await Promise.all([
      getStaffGroupFn({ data: params.groupId }),
      listStaffGroupsFn(),
    ]);
    if (!result.detail) throw notFound();
    return {
      ...result,
      detail: result.detail,
      allGroups,
      actorPermissions: context.adminAccess.permissions,
      canViewMembers: context.adminAccess.permissions.includes("members.member.view"),
    };
  },
  component: AdminStaffGroupDetailPage,
});

function AdminStaffGroupDetailPage() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  const router = useRouter();
  const navigate = useNavigate();

  const [name, setName] = React.useState(data?.detail.group.name ?? "");
  const [description, setDescription] = React.useState(data?.detail.group.description ?? "");
  const [selectedKeys, setSelectedKeys] = React.useState<Set<PermissionKey>>(
    () => new Set(data?.detail.permissionKeys ?? []),
  );
  const [permissionFilter, setPermissionFilter] = React.useState("");
  const [showSelectedOnly, setShowSelectedOnly] = React.useState(() =>
    Boolean(search.selectedOnly),
  );
  React.useEffect(() => {
    if (search.selectedOnly) {
      setShowSelectedOnly(true);
    }
  }, [search.selectedOnly]);
  const [memberQuery, setMemberQuery] = React.useState("");
  const [candidateMembers, setCandidateMembers] = React.useState<
    Array<{ id: string; name: string; email: string; username: string | null }>
  >([]);
  const [searchingMembers, setSearchingMembers] = React.useState(false);
  const [memberSearchDone, setMemberSearchDone] = React.useState(false);
  const [moveToGroupId, setMoveToGroupId] = React.useState("");
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [saved, setSaved] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  if (!data) {
    return (
      <div className="admin-section p-8">
        <h1 className="text-lg font-semibold text-stone-900">Access denied</h1>
        <p className="mt-1 text-sm text-stone-600">
          You need <code>system.group.view</code> to open this group.
        </p>
      </div>
    );
  }

  const { detail, canManageGroups, canManageMembers, canViewMembers, isSuperuser, allGroups } =
    data;
  const actorPermSet = new Set<PermissionKey>(data.actorPermissions);

  function canTogglePermission(key: PermissionKey): boolean {
    if (!canManageGroups) return false;
    if (isSuperuser) return true;
    const isCurrentlySelected = selectedKeys.has(key);
    if (isCurrentlySelected) {
      return true;
    }
    if (key === "system.group.manage") return false;
    return actorPermSet.has(key);
  }

  function toggleKey(key: PermissionKey) {
    if (!canTogglePermission(key)) return;
    setSaved(false);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  async function handleSave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setSaved(false);
    setError(null);
    try {
      await updateStaffGroupFn({
        data: {
          groupId: detail.group.id,
          name: name.trim(),
          description: description.trim(),
          permissionKeys: [...selectedKeys],
        },
      });
      setSaved(true);
      clearAdminAccessCache();
      await router.invalidate();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save changes.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddMember(userId: string) {
    setBusy(true);
    setError(null);
    try {
      await addMemberToGroupFn({ data: { userId, groupId: detail.group.id } });
      setCandidateMembers([]);
      setMemberSearchDone(false);
      setMemberQuery("");
      clearAdminAccessCache();
      await router.invalidate();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add member.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSearchMembers() {
    const query = memberQuery.trim();
    if (!query) {
      setCandidateMembers([]);
      setMemberSearchDone(false);
      return;
    }
    setBusy(true);
    setError(null);
    setSearchingMembers(true);
    setMemberSearchDone(false);
    try {
      const results = await searchGroupCandidateMembersFn({
        data: { groupId: detail.group.id, query, limit: 8 },
      });
      setCandidateMembers(results);
      setMemberSearchDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not search members.");
    } finally {
      setSearchingMembers(false);
      setBusy(false);
    }
  }

  async function handleRemoveMember(userId: string) {
    setBusy(true);
    setError(null);
    try {
      await removeMemberFromGroupFn({ data: { userId, groupId: detail.group.id } });
      clearAdminAccessCache();
      await router.invalidate();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove member.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    setBusy(true);
    setError(null);
    try {
      await deleteStaffGroupFn({
        data: {
          groupId: detail.group.id,
          moveMembersToGroupId: moveToGroupId || null,
        },
      });
      await navigate({ to: "/admin/settings/groups" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete group.");
    } finally {
      setBusy(false);
    }
  }

  // Group non-scope catalogue entries by area and apply the live permission filter
  const actionEntries = PERMISSION_CATALOGUE.filter((e) => e.kind !== "scope");
  const scopeEntries = PERMISSION_CATALOGUE.filter((e) => e.kind === "scope");
  const filterTokens = permissionFilter.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matchesPermissionFilter = (entry: (typeof PERMISSION_CATALOGUE)[number]): boolean => {
    if (showSelectedOnly && !selectedKeys.has(entry.key)) {
      return false;
    }
    if (filterTokens.length === 0) return true;
    const haystack =
      `${entry.key} ${entry.label} ${entry.description} ${entry.area} ${entry.resource} ${entry.action}`.toLowerCase();
    return filterTokens.every((token) => haystack.includes(token));
  };
  const filteredActionEntries = actionEntries.filter(matchesPermissionFilter);
  const filteredScopeEntries = scopeEntries.filter(matchesPermissionFilter);
  const areas = [...new Set(filteredActionEntries.map((e) => e.area))];
  const hasActivePermissionFilter = filterTokens.length > 0 || showSelectedOnly;
  const selectedActionCount = actionEntries.filter((e) => selectedKeys.has(e.key)).length;

  const otherGroups = allGroups.filter((g) => g.id !== detail.group.id);

  return (
    <form onSubmit={handleSave} className="space-y-6 pb-20">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <Link
            to="/admin/settings/groups"
            className="inline-flex items-center gap-1 text-xs font-medium text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to groups
          </Link>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-stone-900">
              {detail.group.name}
            </h1>
            {detail.group.isSystem ? (
              <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                System group
              </span>
            ) : null}
          </div>
        </div>
        {canManageGroups ? (
          <div className="flex items-center gap-3">
            {saved ? (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                <Check className="h-3.5 w-3.5" /> {translateAdminPhrase("Saved")}
              </span>
            ) : null}
            <Button type="submit" disabled={busy}>
              {busy ? "Saving..." : "Save changes"}
            </Button>
          </div>
        ) : null}
      </div>

      {error ? (
        <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-700">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      <section className="admin-section space-y-4 p-5">
        <h2 className="text-sm font-semibold text-stone-900">
          {translateAdminPhrase("Group details")}
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="admin-label" htmlFor="group-name">
            {translateAdminPhrase("Name")}
            <Input
              id="group-name"
              value={name}
              disabled={!canManageGroups}
              onChange={(event) => {
                setSaved(false);
                setName(event.target.value);
              }}
              required
            />
          </label>
          <label className="admin-label" htmlFor="group-desc">
            {translateAdminPhrase("Description")}
            <Input
              id="group-desc"
              value={description}
              disabled={!canManageGroups}
              onChange={(event) => {
                setSaved(false);
                setDescription(event.target.value);
              }}
            />
          </label>
        </div>
      </section>

      <section id="group-permissions" className="admin-section scroll-mt-20 overflow-hidden">
        <div className="space-y-3 border-b border-[var(--border)] px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-stone-900">
              {translateAdminPhrase("Permissions")}
            </h2>
            <p className="text-xs text-stone-500">
              Select the actions granted by this group. Granting any action permission automatically
              gives members access to the control panel.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="group-permission-filter">
              Filter permissions
            </label>
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="group-permission-filter"
                type="text"
                value={permissionFilter}
                onChange={(event) => setPermissionFilter(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                  } else if (event.key === "Escape" && permissionFilter) {
                    event.preventDefault();
                    setPermissionFilter("");
                  }
                }}
                placeholder="Filter permissions by name, key, area, or description..."
                className="pr-8 pl-8"
              />
              {permissionFilter ? (
                <button
                  type="button"
                  aria-label="Clear permission filter"
                  className="absolute top-2 right-2 rounded p-0.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700"
                  onClick={() => setPermissionFilter("")}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              ) : null}
            </div>
            <Button
              type="button"
              size="sm"
              variant={showSelectedOnly ? "default" : "outline"}
              aria-pressed={showSelectedOnly}
              onClick={() => setShowSelectedOnly((prev) => !prev)}
            >
              Selected only ({selectedActionCount})
            </Button>
            {hasActivePermissionFilter ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setPermissionFilter("");
                  setShowSelectedOnly(false);
                }}
              >
                Clear
              </Button>
            ) : null}
            <span aria-live="polite" className="text-xs text-stone-500">
              {hasActivePermissionFilter
                ? `Showing ${filteredActionEntries.length} of ${actionEntries.length}`
                : `${actionEntries.length} permissions`}
            </span>
          </div>
        </div>
        {areas.length === 0 ? (
          <div className="space-y-2 p-6 text-center text-sm text-stone-500">
            <p>No permissions match the current filter.</p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setPermissionFilter("");
                setShowSelectedOnly(false);
              }}
            >
              Clear filter
            </Button>
          </div>
        ) : (
          <div className="divide-y divide-[var(--border)]">
            {areas.map((area) => {
              const allAreaEntries = actionEntries.filter((e) => e.area === area);
              const entries = filteredActionEntries.filter((e) => e.area === area);
              const areaSelectedCount = allAreaEntries.filter((e) =>
                selectedKeys.has(e.key),
              ).length;
              return (
                <div key={area} className="p-5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold tracking-wider text-stone-500 uppercase">
                      {area}
                    </h3>
                    <span className="text-[11px] text-stone-500">
                      {areaSelectedCount}/{allAreaEntries.length} selected
                    </span>
                  </div>
                  <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {entries.map((entry) => {
                      const checked = selectedKeys.has(entry.key);
                      const editable = canTogglePermission(entry.key);
                      return (
                        <label
                          key={entry.key}
                          className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-sm ${
                            checked
                              ? "border-amber-200 bg-amber-50/60"
                              : "border-stone-200 bg-stone-50/40"
                          } ${editable ? "cursor-pointer" : "opacity-60"}`}
                        >
                          <input
                            type="checkbox"
                            className="mt-0.5"
                            checked={checked}
                            disabled={!editable}
                            onChange={() => toggleKey(entry.key)}
                          />
                          <span className="min-w-0">
                            <span className="block font-medium text-stone-900">{entry.label}</span>
                            <span className="block font-mono text-[11px] text-stone-500">
                              {entry.key}
                            </span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {filteredScopeEntries.length > 0 || !hasActivePermissionFilter ? (
        <section className="admin-section overflow-hidden">
          <div className="border-b border-[var(--border)] px-5 py-4">
            <h2 className="text-sm font-semibold text-stone-900">
              {translateAdminPhrase("Scopes")}
            </h2>
            <p className="text-xs text-stone-500">
              Scope permissions narrow another permission to a specific subset of records. They do
              not grant access on their own.
            </p>
          </div>
          <div className="space-y-3 p-5">
            {filteredScopeEntries.map((entry) => {
              const checked = selectedKeys.has(entry.key);
              const editable = canTogglePermission(entry.key);
              return (
                <label
                  key={entry.key}
                  className={`flex items-start gap-3 rounded-xl border p-3.5 text-sm ${
                    checked ? "border-amber-300 bg-amber-50/70" : "border-stone-200 bg-stone-50/40"
                  } ${editable ? "cursor-pointer" : "opacity-60"}`}
                >
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={checked}
                    disabled={!editable}
                    onChange={() => toggleKey(entry.key)}
                  />
                  <span>
                    <span className="block font-semibold text-stone-900">{entry.label}</span>
                    <span className="block font-mono text-xs text-stone-500">{entry.key}</span>
                    <span className="mt-1 block text-xs text-stone-600">{entry.description}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </section>
      ) : null}

      <section id="group-members" className="admin-section scroll-mt-20 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-stone-900">
              Members ({detail.members.length})
            </h2>
            <p className="text-xs text-stone-500">
              {canManageMembers
                ? "Add or remove members in this group."
                : "Read-only: requires members.member.manage_groups to edit memberships."}
            </p>
          </div>
          {canViewMembers ? (
            <Link
              to="/admin/members"
              search={{ group: detail.group.name }}
              className="admin-secondary-button text-xs"
            >
              View in Members
            </Link>
          ) : null}
        </div>
        <div className="space-y-4 p-5">
          {canManageMembers ? (
            <div className="space-y-2">
              <div className="flex gap-2">
                <label className="sr-only" htmlFor="group-member-search">
                  Search members
                </label>
                <Input
                  id="group-member-search"
                  value={memberQuery}
                  onChange={(event) => setMemberQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void handleSearchMembers();
                    }
                  }}
                  placeholder="Search members by name, username, or email to add..."
                />
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy || searchingMembers}
                  onClick={() => void handleSearchMembers()}
                >
                  <Search className="h-3.5 w-3.5" />{" "}
                  {searchingMembers ? "Searching..." : "Search members"}
                </Button>
              </div>
              {searchingMembers ? (
                <p className="text-xs text-stone-500">Searching members...</p>
              ) : memberSearchDone && candidateMembers.length > 0 ? (
                <ul
                  aria-label="Member search results"
                  className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)] bg-white"
                >
                  {candidateMembers.map((candidate) => (
                    <li
                      key={candidate.id}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium text-stone-900">{candidate.name}</p>
                        <p className="truncate text-xs text-stone-500">
                          {candidate.username ?? "-"} · {candidate.email}
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void handleAddMember(candidate.id)}
                      >
                        <UserPlus className="mr-1 h-3.5 w-3.5" /> {translateAdminPhrase("Add")}
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : memberSearchDone ? (
                <p className="text-xs text-stone-500">No members match this search.</p>
              ) : null}
            </div>
          ) : null}

          {detail.members.length === 0 ? (
            <p className="text-sm text-stone-500">No members in this group yet.</p>
          ) : (
            <ul className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)]">
              {detail.members.map((member) => (
                <li
                  key={member.userId}
                  className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
                >
                  <div className="min-w-0">
                    <Link
                      to="/admin/members/$memberId"
                      params={{ memberId: member.userId }}
                      className="font-medium text-stone-900 hover:underline"
                    >
                      {member.name}
                    </Link>
                    <p className="text-xs text-stone-500">
                      {member.username ?? "-"} · {member.email}
                    </p>
                  </div>
                  {canManageMembers ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => handleRemoveMember(member.userId)}
                    >
                      <UserMinus className="mr-1 h-3.5 w-3.5" /> {translateAdminPhrase("Remove")}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {canManageGroups && !detail.group.isSystem ? (
        <section className="admin-section border-red-200 p-5">
          <h2 className="text-sm font-semibold text-red-700">Danger zone</h2>
          <p className="mt-1 text-xs text-stone-600">
            Deleting this group removes its permission assignments. You can optionally move its
            members to another group first.
          </p>
          {!confirmDelete ? (
            <Button
              type="button"
              variant="outline"
              className="mt-3 border-red-200 text-red-700 hover:bg-red-50"
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 className="mr-1.5 h-4 w-4" /> Delete group
            </Button>
          ) : (
            <div className="mt-3 space-y-3 rounded-xl border border-red-200 bg-red-50/60 p-4">
              {detail.members.length > 0 && otherGroups.length > 0 ? (
                <label className="admin-label" htmlFor="move-members-select">
                  Move {detail.members.length} member(s) to another group (optional)
                  <select
                    id="move-members-select"
                    className="admin-input"
                    value={moveToGroupId}
                    onChange={(event) => setMoveToGroupId(event.target.value)}
                  >
                    <option value="">Do not move (remove from this group)</option>
                    {otherGroups.map((other) => (
                      <option key={other.id} value={other.id}>
                        {other.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  disabled={busy}
                  className="bg-red-600 text-white hover:bg-red-700"
                  onClick={handleDelete}
                >
                  {translateAdminPhrase("Confirm delete")}
                </Button>
                <Button type="button" variant="outline" onClick={() => setConfirmDelete(false)}>
                  {translateAdminPhrase("Cancel")}
                </Button>
              </div>
            </div>
          )}
        </section>
      ) : null}
    </form>
  );
}
