import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Plus, Search, Users } from "lucide-react";
import * as React from "react";
import {
  ADMIN_COUNT_LINK_CLASS,
  AdminClearFiltersButton,
  AdminEmptyState,
  AdminFilterBar,
  AdminPageHeader,
  AdminPagination,
  AdminSearchButton,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { onAdminRowClick } from "@/components/admin/clickable-row";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { PERMISSION_PROFILE_OPTIONS } from "@/features/members/MembershipTypeFields";
import { listMembershipTypesAdminPageFn } from "@/features/members/products-server-fns";

type MembershipTypesSearch = {
  q?: string;
  profile?: string;
  page?: number;
};

const PROFILE_VALUES = PERMISSION_PROFILE_OPTIONS.map((option) => option.value);

export const Route = createFileRoute("/admin/membership-types/")({
  validateSearch: (search: Record<string, unknown>): MembershipTypesSearch => {
    const out: MembershipTypesSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (typeof search.profile === "string" && PROFILE_VALUES.includes(search.profile as never)) {
      out.profile = search.profile;
    }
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
    profile: (search.profile ?? "all") as "all" | (typeof PROFILE_VALUES)[number],
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("members.membership_type.view")) return null;
    const directory = await listMembershipTypesAdminPageFn({
      data: { ...deps, pageSize: 25 },
    });
    return {
      directory,
      canAdd: permissions.has("members.membership_type.add"),
      canViewMembers: permissions.has("members.member.view"),
    };
  },
  component: AdminMembershipTypesPage,
});

function profileLabel(profile: string): string {
  const label =
    PERMISSION_PROFILE_OPTIONS.find((option) => option.value === profile)?.label ?? profile;
  return translateAdminPhrase(label);
}

function AdminMembershipTypesPage() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const [queryInput, setQueryInput] = React.useState(search.q ?? "");

  React.useEffect(() => {
    setQueryInput(search.q ?? "");
  }, [search.q]);

  if (!data) {
    return (
      <div className="admin-section p-5">
        <p className="text-sm text-stone-600">
          {translateAdminPhrase("You do not have permission to view membership types.")}
        </p>
      </div>
    );
  }

  const { directory, canAdd, canViewMembers } = data;

  function updateSearch(patch: Partial<MembershipTypesSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: MembershipTypesSearch = { ...prev, ...patch };
        if (resetPage) delete next.page;
        if (!next.q) delete next.q;
        if (!next.profile) delete next.profile;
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
    void navigate({ search: () => ({}) });
  }

  const activeFilters = [
    ...(search.q
      ? [
          {
            key: "q",
            label: translateAdminPhrase("Search: {query}").replace("{query}", search.q),
            onRemove: () => {
              setQueryInput("");
              updateSearch({ q: undefined });
            },
          },
        ]
      : []),
    ...(search.profile
      ? [
          {
            key: "profile",
            label: translateAdminPhrase("Profile: {profile}").replace(
              "{profile}",
              profileLabel(search.profile),
            ),
            onRemove: () => updateSearch({ profile: undefined }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Community"
        icon={<Users className="h-7 w-7" />}
        title="Membership types"
        description="Control member-facing permission profiles for polls, archives, and publications."
        actions={
          canAdd ? (
            <Link to="/admin/membership-types/new" className="admin-primary-button">
              <Plus className="h-4 w-4" /> {translateAdminPhrase("New membership type")}
            </Link>
          ) : null
        }
      />

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="membership-type-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="membership-type-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder={translateAdminPhrase("Search membership type name")}
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={translateAdminPhrase(
          directory.totalCount === 1 ? "{count} type" : "{count} types",
        ).replace("{count}", String(directory.totalCount))}
        filters={
          <label className="admin-label" htmlFor="membership-type-profile-filter">
            {translateAdminPhrase("Permission profile")}
            <select
              id="membership-type-profile-filter"
              className="admin-input h-9 py-0"
              value={search.profile ?? "all"}
              onChange={(event) =>
                updateSearch({
                  profile: event.target.value === "all" ? undefined : event.target.value,
                })
              }
            >
              <option value="all">{translateAdminPhrase("All profiles")}</option>
              {PERMISSION_PROFILE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {translateAdminPhrase(option.label)}
                </option>
              ))}
            </select>
          </label>
        }
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      <section className="admin-section overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-sm font-semibold text-stone-900">
            {translateAdminPhrase("All membership types")}
          </h2>
          <p className="text-xs text-stone-500">
            {translateAdminPhrase("Open a type to change its name or permission profile.")}
          </p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<Users className="h-5 w-5" />}
            title={
              activeFilters.length > 0
                ? "No membership types match these filters"
                : "No membership types yet"
            }
            description={
              activeFilters.length > 0
                ? "Try a different search or clear the filters."
                : "Create membership types so signup can offer the right member categories."
            }
            action={
              activeFilters.length > 0 ? (
                <AdminClearFiltersButton onClick={clearFilters} />
              ) : canAdd ? (
                <Link to="/admin/membership-types/new" className="admin-primary-button">
                  <Plus className="h-4 w-4" /> {translateAdminPhrase("New membership type")}
                </Link>
              ) : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm md:min-w-[660px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-5 py-3">
                    {translateAdminPhrase("Name")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Permission profile")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Members")}
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    {translateAdminPhrase("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((type) => (
                  <tr
                    key={type.id}
                    className="cursor-pointer hover:bg-stone-50/80"
                    onClick={(event) =>
                      onAdminRowClick(event, () => {
                        void navigate({
                          to: "/admin/membership-types/$typeId",
                          params: { typeId: type.id },
                        });
                      })
                    }
                  >
                    <td className="px-5 py-4">
                      <Link
                        to="/admin/membership-types/$typeId"
                        params={{ typeId: type.id }}
                        className="font-semibold text-stone-900 hover:underline"
                      >
                        {type.name}
                      </Link>
                      <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-stone-500 md:hidden">
                        <span>{profileLabel(type.permissionProfile)}</span>
                        <span>·</span>
                        {canViewMembers ? (
                          <Link
                            to="/admin/members"
                            search={{ type: type.name }}
                            className={ADMIN_COUNT_LINK_CLASS}
                          >
                            {translateAdminPhrase(
                              type.memberCount === 1 ? "{count} member" : "{count} members",
                            ).replace("{count}", String(type.memberCount))}
                          </Link>
                        ) : (
                          <span>
                            {translateAdminPhrase(
                              type.memberCount === 1 ? "{count} member" : "{count} members",
                            ).replace("{count}", String(type.memberCount))}
                          </span>
                        )}
                      </p>
                    </td>
                    <td className="hidden px-4 py-4 md:table-cell">
                      <AdminStatusBadge tone="neutral">
                        {profileLabel(type.permissionProfile)}
                      </AdminStatusBadge>
                    </td>
                    <td className="hidden px-4 py-4 text-stone-600 md:table-cell">
                      {canViewMembers ? (
                        <Link
                          to="/admin/members"
                          search={{ type: type.name }}
                          className={ADMIN_COUNT_LINK_CLASS}
                          title={`View members with type ${type.name}`}
                        >
                          {type.memberCount}
                        </Link>
                      ) : (
                        type.memberCount
                      )}
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex justify-end">
                        <Link
                          to="/admin/membership-types/$typeId"
                          params={{ typeId: type.id }}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                        >
                          {translateAdminPhrase("Edit")}
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <AdminPagination
          page={directory.page}
          totalPages={directory.totalPages}
          totalCount={directory.totalCount}
          itemLabel="types"
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
