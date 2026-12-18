import { createFileRoute, getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, GraduationCap, Search } from "lucide-react";
import * as React from "react";
import { formatAdminDateTime } from "@/components/admin/admin-format";
import {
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
import { AlumniSectionNav } from "@/features/alumni/AlumniSectionNav";
import { listAlumniSubmissionsAdminPageFn } from "@/features/alumni/server-fns";

type SubmissionsSearch = {
  q?: string;
  sync?: "pending" | "synced";
  page?: number;
};

const alumniRouteApi = getRouteApi("/admin/alumni");

export const Route = createFileRoute("/admin/alumni/submissions/")({
  validateSearch: (search: Record<string, unknown>): SubmissionsSearch => {
    const out: SubmissionsSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (search.sync === "pending" || search.sync === "synced") out.sync = search.sync;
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
    sync: search.sync ?? "all",
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("alumni.submission.view")) return null;
    const directory = await listAlumniSubmissionsAdminPageFn({
      data: { ...deps, pageSize: 25 },
    });
    return {
      directory,
      canChange: permissions.has("alumni.submission.change"),
    };
  },
  component: AdminAlumniSubmissionsPage,
});

function AdminAlumniSubmissionsPage() {
  const data = Route.useLoaderData();
  const access = alumniRouteApi.useLoaderData();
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
          {translateAdminPhrase("You do not have permission to view alumni submissions.")}
        </p>
      </div>
    );
  }

  const { directory } = data;

  function updateSearch(patch: Partial<SubmissionsSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: SubmissionsSearch = { ...prev, ...patch };
        if (resetPage) delete next.page;
        if (!next.q) delete next.q;
        if (!next.sync) delete next.sync;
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
    ...(search.sync
      ? [
          {
            key: "sync",
            label: translateAdminPhrase("Sync state: {state}").replace(
              "{state}",
              translateAdminPhrase(search.sync === "pending" ? "Pending" : "Synced"),
            ),
            onRemove: () => updateSearch({ sync: undefined }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Community"
        icon={<GraduationCap className="h-7 w-7" />}
        title="Alumni submissions"
        description={translateAdminPhrase(
          "Review alumni signup and update submissions and track their sheet sync.",
        )}
        back={
          <Link
            to="/admin/alumni"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("Alumni")}
          </Link>
        }
      />
      <AlumniSectionNav active="submissions" {...access} />

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="alumni-submission-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="alumni-submission-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder={translateAdminPhrase("Search name, email, operation, or details")}
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={translateAdminPhrase(
          directory.totalCount === 1 ? "{count} submission" : "{count} submissions",
        ).replace("{count}", String(directory.totalCount))}
        filters={
          <label className="admin-label" htmlFor="alumni-submission-sync">
            {translateAdminPhrase("Sync state")}
            <select
              id="alumni-submission-sync"
              className="admin-input h-9 py-0"
              value={search.sync ?? "all"}
              onChange={(event) =>
                updateSearch({
                  sync:
                    event.target.value === "pending" || event.target.value === "synced"
                      ? event.target.value
                      : undefined,
                })
              }
            >
              <option value="all">{translateAdminPhrase("All sync states")}</option>
              <option value="pending">{translateAdminPhrase("Pending sync")}</option>
              <option value="synced">{translateAdminPhrase("Synced")}</option>
            </select>
          </label>
        }
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      <section className="admin-section overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-sm font-semibold text-stone-900">
            {translateAdminPhrase("All submissions")}
          </h2>
          <p className="text-xs text-stone-500">
            {translateAdminPhrase("Open a submission to review its details and mark it as synced.")}
          </p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<GraduationCap className="h-5 w-5" />}
            title={translateAdminPhrase(
              activeFilters.length > 0
                ? "No submissions match these filters"
                : "No alumni submissions yet",
            )}
            description={translateAdminPhrase(
              activeFilters.length > 0
                ? "Try a different search or clear the filters."
                : "Submissions appear here when someone fills in the alumni form.",
            )}
            action={
              activeFilters.length > 0 ? <AdminClearFiltersButton onClick={clearFilters} /> : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm md:min-w-[760px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-5 py-3">
                    {translateAdminPhrase("Person")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Operation")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Sync status")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Submitted")}
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    {translateAdminPhrase("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((submission) => (
                  <tr
                    key={submission.id}
                    className="cursor-pointer hover:bg-stone-50/80"
                    onClick={(event) =>
                      onAdminRowClick(event, () => {
                        void navigate({
                          to: "/admin/alumni/submissions/$submissionId",
                          params: { submissionId: submission.id },
                        });
                      })
                    }
                  >
                    <td className="px-5 py-4">
                      <Link
                        to="/admin/alumni/submissions/$submissionId"
                        params={{ submissionId: submission.id }}
                        className="font-semibold text-stone-900 hover:underline"
                      >
                        {submission.fullName}
                      </Link>
                      <p className="mt-0.5 text-xs break-all text-stone-500">{submission.email}</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-stone-500 md:hidden">
                        <AdminStatusBadge tone={submission.syncedAt ? "success" : "warning"}>
                          {translateAdminPhrase(submission.syncedAt ? "Synced" : "Pending")}
                        </AdminStatusBadge>
                        <span>{submission.operation}</span>
                        <span>{formatAdminDateTime(submission.createdAt)}</span>
                      </div>
                    </td>
                    <td className="hidden px-4 py-4 md:table-cell">
                      <AdminStatusBadge
                        tone={submission.operation === "UPDATE" ? "info" : "neutral"}
                      >
                        {submission.operation}
                      </AdminStatusBadge>
                    </td>
                    <td className="hidden px-4 py-4 md:table-cell">
                      <AdminStatusBadge tone={submission.syncedAt ? "success" : "warning"}>
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${submission.syncedAt ? "bg-emerald-500" : "bg-amber-500"}`}
                        />
                        {translateAdminPhrase(submission.syncedAt ? "Synced" : "Pending")}
                      </AdminStatusBadge>
                    </td>
                    <td className="hidden px-4 py-4 text-xs text-stone-500 md:table-cell">
                      {formatAdminDateTime(submission.createdAt)}
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex justify-end">
                        <Link
                          to="/admin/alumni/submissions/$submissionId"
                          params={{ submissionId: submission.id }}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                        >
                          {translateAdminPhrase("View")}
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
          itemLabel={translateAdminPhrase("submissions")}
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
