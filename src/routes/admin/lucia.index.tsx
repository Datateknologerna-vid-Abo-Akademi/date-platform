import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Plus, Search, Sparkles } from "lucide-react";
import * as React from "react";
import { formatAdminDateTime } from "@/components/admin/admin-format";
import {
  AdminClearFiltersButton,
  AdminEmptyState,
  AdminFilterBar,
  AdminNotice,
  AdminPageHeader,
  AdminPagination,
  AdminSearchButton,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { onAdminRowClick } from "@/components/admin/clickable-row";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { listLuciaCandidatesAdminPageFn } from "@/features/lucia/server-fns";

type LuciaSearch = {
  q?: string;
  status?: "published" | "scheduled" | "draft";
  page?: number;
};

function luciaCandidateStatus(publishedAt: Date | null, nowMs: number) {
  if (publishedAt === null) return "draft" as const;
  return publishedAt.getTime() <= nowMs ? ("published" as const) : ("scheduled" as const);
}

export const Route = createFileRoute("/admin/lucia/")({
  validateSearch: (search: Record<string, unknown>): LuciaSearch => {
    const out: LuciaSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (
      search.status === "published" ||
      search.status === "scheduled" ||
      search.status === "draft"
    ) {
      out.status = search.status;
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
    status: search.status ?? "all",
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const nowMs = Date.now();
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("lucia.candidate.view")) return { status: "forbidden" as const };
    const result = await listLuciaCandidatesAdminPageFn({
      data: { ...deps, pageSize: 25 },
    });
    if (!result.enabled) return { status: "disabled" as const };
    return {
      status: "ok" as const,
      directory: result.directory,
      canChange: permissions.has("lucia.candidate.change"),
      nowMs,
    };
  },
  component: AdminLuciaPage,
});

function AdminLuciaPage() {
  const data = Route.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const [queryInput, setQueryInput] = React.useState(search.q ?? "");

  React.useEffect(() => {
    setQueryInput(search.q ?? "");
  }, [search.q]);

  function updateSearch(patch: Partial<LuciaSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: LuciaSearch = { ...prev, ...patch };
        if (resetPage) delete next.page;
        if (!next.q) delete next.q;
        if (!next.status) delete next.status;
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

  const header = (
    <AdminPageHeader
      eyebrow="Community"
      icon={<Sparkles className="h-7 w-7" />}
      title="Lucia candidates"
      description="Create, publish, and manage Lucia candidates shown on `/lucia`."
      actions={
        data.status === "ok" && data.canChange ? (
          <Link to="/admin/lucia/new" className="admin-primary-button">
            <Plus className="h-4 w-4" /> New candidate
          </Link>
        ) : null
      }
    />
  );

  if (data.status === "forbidden") {
    return (
      <div className="space-y-5">
        {header}
        <AdminNotice tone="error">You do not have permission to view Lucia candidates.</AdminNotice>
      </div>
    );
  }

  if (data.status === "disabled") {
    return (
      <div className="space-y-5">
        {header}
        <AdminNotice tone="info">
          Lucia is not enabled for this association. The admin screen becomes available when the
          association enables the Lucia feature.
        </AdminNotice>
      </div>
    );
  }

  const { directory, canChange, nowMs } = data;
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
            label: `Status: ${
              search.status === "published"
                ? "Published"
                : search.status === "scheduled"
                  ? "Scheduled"
                  : "Draft"
            }`,
            onRemove: () => updateSearch({ status: undefined }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      {header}

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="lucia-candidate-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="lucia-candidate-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder="Search title or slug"
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "candidate" : "candidates"}`}
        filters={
          <label className="admin-label" htmlFor="lucia-status-filter">
            {translateAdminPhrase("Status")}
            <select
              id="lucia-status-filter"
              className="admin-input h-9 py-0"
              value={search.status ?? "all"}
              onChange={(event) =>
                updateSearch({
                  status:
                    event.target.value === "published" ||
                    event.target.value === "scheduled" ||
                    event.target.value === "draft"
                      ? event.target.value
                      : undefined,
                })
              }
            >
              <option value="all">{translateAdminPhrase("All candidates")}</option>
              <option value="published">{translateAdminPhrase("Published")}</option>
              <option value="scheduled">{translateAdminPhrase("Scheduled")}</option>
              <option value="draft">{translateAdminPhrase("Draft")}</option>
            </select>
          </label>
        }
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      <section className="admin-section overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-sm font-semibold text-stone-900">Candidates</h2>
          <p className="text-xs text-stone-500">
            Open a candidate to edit its profile, portrait, poll link, or publishing state.
          </p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<Sparkles className="h-5 w-5" />}
            title={
              activeFilters.length > 0
                ? "No Lucia candidates match these filters"
                : "No Lucia candidates yet"
            }
            description={
              activeFilters.length > 0
                ? "Try a different search or clear the filters."
                : "Add candidates so the public Lucia page can introduce them."
            }
            action={
              activeFilters.length > 0 ? (
                <AdminClearFiltersButton onClick={clearFilters} />
              ) : canChange ? (
                <Link to="/admin/lucia/new" className="admin-primary-button">
                  <Plus className="h-4 w-4" /> New candidate
                </Link>
              ) : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm md:min-w-[760px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-5 py-3">
                    {translateAdminPhrase("Candidate")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Status")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 lg:table-cell">
                    Poll link
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    {translateAdminPhrase("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((candidate) => {
                  const status = luciaCandidateStatus(candidate.publishedAt, nowMs);
                  const statusTone =
                    status === "published"
                      ? "success"
                      : status === "scheduled"
                        ? "warning"
                        : "neutral";
                  const statusLabel =
                    status === "published"
                      ? "Published"
                      : status === "scheduled"
                        ? "Scheduled"
                        : "Draft";
                  return (
                    <tr
                      key={candidate.id}
                      className="cursor-pointer hover:bg-stone-50/80"
                      onClick={(event) =>
                        onAdminRowClick(event, () => {
                          void navigate({
                            to: "/admin/lucia/$candidateId",
                            params: { candidateId: candidate.id },
                          });
                        })
                      }
                    >
                      <td className="px-5 py-4">
                        <Link
                          to="/admin/lucia/$candidateId"
                          params={{ candidateId: candidate.id }}
                          className="font-semibold text-stone-900 hover:underline"
                        >
                          {candidate.title}
                        </Link>
                        <p className="mt-0.5 font-mono text-xs text-stone-500">{candidate.slug}</p>
                        <p className="mt-1 text-xs text-stone-500 md:hidden">
                          {statusLabel} · {formatAdminDateTime(candidate.createdAt)}
                        </p>
                      </td>
                      <td className="hidden px-4 py-4 md:table-cell">
                        <AdminStatusBadge tone={statusTone}>{statusLabel}</AdminStatusBadge>
                      </td>
                      <td className="hidden px-4 py-4 text-xs break-all text-stone-600 lg:table-cell">
                        {candidate.pollUrl || "-"}
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex justify-end">
                          <Link
                            to="/admin/lucia/$candidateId"
                            params={{ candidateId: candidate.id }}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                          >
                            {canChange ? "Edit" : "View"}
                          </Link>
                        </div>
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
          itemLabel="candidates"
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
