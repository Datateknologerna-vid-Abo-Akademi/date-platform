import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { BadgeCheck, Search, ShieldCheck, UserPlus, Users } from "lucide-react";
import * as React from "react";
import { AdminFilterBar, AdminPageHeader, AdminSearchButton } from "@/components/admin/admin-ui";
import { parseAdminPageParam, useAdminListSearch } from "@/components/admin/list-search";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { CreateMemberPanel } from "@/features/members/admin/CreateMemberPanel";
import { MembersBulkActionsPanel } from "@/features/members/admin/MembersBulkActionsPanel";
import { MembersDirectoryTable } from "@/features/members/admin/MembersDirectoryTable";
import {
  buildMemberActiveFilters,
  MEMBER_SEARCH_DEFAULTS,
  type MemberSearch,
  MembersFilterControls,
} from "@/features/members/admin/MembersFilterControls";
import { MembersGdprLookupPanel } from "@/features/members/admin/MembersGdprLookupPanel";
import { listMemberAdminOptionsFn, searchAdminMembersFn } from "@/features/members/server-fns";

type MemberPage = Awaited<ReturnType<typeof searchAdminMembersFn>>;
type MemberAdminOptions = Awaited<ReturnType<typeof listMemberAdminOptionsFn>>;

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
    const page = parseAdminPageParam(search.page);
    if (page) out.page = page;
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
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [showCreate, setShowCreate] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [created, setCreated] = React.useState<string | null>(null);

  const { queryInput, setQueryInput, updateSearch, submitSearch, clearFilters } =
    useAdminListSearch<MemberSearch>({
      search,
      defaultValues: MEMBER_SEARCH_DEFAULTS,
      onBeforeChange: () => setSelected(new Set()),
      setSearch: (updater) => {
        void navigate({ search: updater });
      },
    });

  const filtered = directory.items;
  const availableGroups = React.useMemo(
    () => (options.dbGroups.length > 0 ? options.dbGroups.map((g) => g.name) : options.staffGroups),
    [options.dbGroups, options.staffGroups],
  );
  const canBulkSelect =
    options.canChangeMembers || options.canManageGroups || options.canDisable2fa;

  const activeFilters = buildMemberActiveFilters(search, {
    onClearQuery: () => {
      setQueryInput("");
      updateSearch({ q: undefined });
    },
    onUpdate: (patch) => updateSearch(patch),
  });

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
        <CreateMemberPanel
          membershipTypes={options.membershipTypes}
          onCreated={(memberId) => {
            setCreated(memberId);
            setShowCreate(false);
          }}
          onCancel={() => setShowCreate(false)}
          onError={setError}
        />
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
          <MembersFilterControls
            search={search}
            membershipTypes={options.membershipTypes}
            availableGroups={availableGroups}
            admissionYears={options.admissionYears}
            onUpdate={(patch) => updateSearch(patch)}
          />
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

        <MembersBulkActionsPanel
          selectedIds={[...selected]}
          availableGroups={availableGroups}
          canChangeMembers={options.canChangeMembers}
          canManageGroups={options.canManageGroups}
          canDisable2fa={options.canDisable2fa}
          onClearSelection={() => setSelected(new Set())}
          onNotice={setNotice}
          onError={setError}
        />

        <MembersDirectoryTable
          directory={directory}
          canBulkSelect={canBulkSelect}
          selected={selected}
          onToggleAll={toggleAll}
          onToggle={toggle}
          onOpenMember={(memberId) => {
            void navigate({
              to: "/admin/members/$memberId",
              params: { memberId },
            });
          }}
          onPageChange={(page) => updateSearch({ page }, false)}
        />
      </section>

      {options.canGdprByEmail ? <MembersGdprLookupPanel /> : null}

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
