import { createFileRoute, getRouteApi, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { Check, RotateCcw, Search, ShieldAlert } from "lucide-react";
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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { HarassmentSectionNav } from "@/features/harassment/HarassmentSectionNav";
import {
  listHarassmentReportsAdminPageFn,
  setHarassmentReviewedFn,
} from "@/features/harassment/server-fns";

type ReportsSearch = {
  q?: string;
  status?: "new" | "reviewed";
  contact?: "identified" | "anonymous";
  page?: number;
};

const harassmentRouteApi = getRouteApi("/admin/harassment");

export const Route = createFileRoute("/admin/harassment/")({
  validateSearch: (search: Record<string, unknown>): ReportsSearch => {
    const out: ReportsSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (search.status === "new" || search.status === "reviewed") out.status = search.status;
    if (search.contact === "identified" || search.contact === "anonymous") {
      out.contact = search.contact;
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
    contact: search.contact ?? "all",
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("harassment.report.view")) return null;
    const directory = await listHarassmentReportsAdminPageFn({
      data: { ...deps, pageSize: 25 },
    });
    return { directory, canChange: permissions.has("harassment.report.change") };
  },
  component: AdminHarassmentReportsPage,
});

function AdminHarassmentReportsPage() {
  const data = Route.useLoaderData();
  const access = harassmentRouteApi.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const router = useRouter();
  const [queryInput, setQueryInput] = React.useState(search.q ?? "");
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);

  React.useEffect(() => {
    setQueryInput(search.q ?? "");
  }, [search.q]);

  if (!data) {
    return (
      <div className="admin-section p-5">
        <p className="text-sm text-stone-600">
          You do not have permission to view harassment reports.
        </p>
      </div>
    );
  }

  const { directory, canChange } = data;

  async function toggleReviewed(reportId: string, nextReviewed: boolean) {
    setNotice(null);
    setBusyId(reportId);
    try {
      await setHarassmentReviewedFn({ data: { reportId, isReviewed: nextReviewed } });
      await router.invalidate();
      setNotice({
        tone: "success",
        message: nextReviewed ? "Report marked as reviewed." : "Report marked as new.",
      });
    } catch {
      setNotice({ tone: "error", message: "Could not update the report status." });
    } finally {
      setBusyId(null);
    }
  }

  function updateSearch(patch: Partial<ReportsSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: ReportsSearch = { ...prev, ...patch };
        if (resetPage) delete next.page;
        if (!next.q) delete next.q;
        if (!next.status) delete next.status;
        if (!next.contact) delete next.contact;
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
            label: `Status: ${search.status === "new" ? "New" : "Reviewed"}`,
            onRemove: () => updateSearch({ status: undefined }),
          },
        ]
      : []),
    ...(search.contact
      ? [
          {
            key: "contact",
            label: `Contact: ${search.contact === "identified" ? "With email" : "Anonymous"}`,
            onRemove: () => updateSearch({ contact: undefined }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Community"
        icon={<ShieldAlert className="h-7 w-7" />}
        title="Harassment reports"
        description="Confidential reports submitted through the public form. Report content stays in admin."
      />
      <HarassmentSectionNav active="reports" {...access} />

      {notice ? (
        <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.message}
        </AdminNotice>
      ) : null}

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="harassment-report-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="harassment-report-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder="Search message or email"
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "report" : "reports"}`}
        filters={
          <>
            <label className="admin-label" htmlFor="harassment-report-status">
              {translateAdminPhrase("Status")}
              <select
                id="harassment-report-status"
                className="admin-input h-9 py-0"
                value={search.status ?? "all"}
                onChange={(event) =>
                  updateSearch({
                    status:
                      event.target.value === "new" || event.target.value === "reviewed"
                        ? event.target.value
                        : undefined,
                  })
                }
              >
                <option value="all">{translateAdminPhrase("All reports")}</option>
                <option value="new">New</option>
                <option value="reviewed">{translateAdminPhrase("Reviewed")}</option>
              </select>
            </label>
            <label className="admin-label" htmlFor="harassment-report-contact">
              {translateAdminPhrase("Contact")}
              <select
                id="harassment-report-contact"
                className="admin-input h-9 py-0"
                value={search.contact ?? "all"}
                onChange={(event) =>
                  updateSearch({
                    contact:
                      event.target.value === "identified" || event.target.value === "anonymous"
                        ? event.target.value
                        : undefined,
                  })
                }
              >
                <option value="all">{translateAdminPhrase("All reports")}</option>
                <option value="identified">With email</option>
                <option value="anonymous">{translateAdminPhrase("Anonymous")}</option>
              </select>
            </label>
          </>
        }
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      <section className="admin-section overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-sm font-semibold text-stone-900">Reports</h2>
          <p className="text-xs text-stone-500">
            Open a report to read the full message and mark it reviewed.
          </p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<ShieldAlert className="h-5 w-5" />}
            title={
              activeFilters.length > 0
                ? "No reports match these filters"
                : "No reports have been submitted"
            }
            description={
              activeFilters.length > 0
                ? "Try a different search or clear the filters."
                : "Confidential reports appear here when someone submits the public form."
            }
            action={
              activeFilters.length > 0 ? <AdminClearFiltersButton onClick={clearFilters} /> : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm md:min-w-[720px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-5 py-3">
                    From
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Submitted")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Status")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Message")}
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    {translateAdminPhrase("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((report) => (
                  <tr
                    key={report.id}
                    className="cursor-pointer hover:bg-stone-50/80"
                    onClick={(event) =>
                      onAdminRowClick(event, () => {
                        void navigate({
                          to: "/admin/harassment/$reportId",
                          params: { reportId: report.id },
                        });
                      })
                    }
                  >
                    <td className="px-5 py-4">
                      <Link
                        to="/admin/harassment/$reportId"
                        params={{ reportId: report.id }}
                        className="font-semibold text-stone-900 hover:underline"
                      >
                        {report.email ?? "Anonymous"}
                      </Link>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-stone-500 md:hidden">
                        <AdminStatusBadge tone={report.isReviewed ? "success" : "warning"}>
                          {report.isReviewed ? "Reviewed" : "New"}
                        </AdminStatusBadge>
                        <span>{formatAdminDateTime(report.createdAt)}</span>
                      </div>
                      <p className="mt-1 line-clamp-2 max-w-md text-xs text-stone-500 md:hidden">
                        {report.message}
                      </p>
                    </td>
                    <td className="hidden px-4 py-4 text-xs text-stone-500 md:table-cell">
                      {formatAdminDateTime(report.createdAt)}
                    </td>
                    <td className="hidden px-4 py-4 md:table-cell">
                      <AdminStatusBadge tone={report.isReviewed ? "success" : "warning"}>
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${report.isReviewed ? "bg-emerald-500" : "bg-amber-500"}`}
                        />
                        {report.isReviewed ? "Reviewed" : "New"}
                      </AdminStatusBadge>
                    </td>
                    <td className="hidden px-4 py-4 md:table-cell">
                      <p className="line-clamp-2 max-w-md text-stone-600">{report.message}</p>
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {canChange ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busyId === report.id}
                            onClick={() => void toggleReviewed(report.id, !report.isReviewed)}
                          >
                            {report.isReviewed ? (
                              <>
                                <RotateCcw className="h-3.5 w-3.5" /> Mark new
                              </>
                            ) : (
                              <>
                                <Check className="h-3.5 w-3.5" /> Mark reviewed
                              </>
                            )}
                          </Button>
                        ) : null}
                        <Link
                          to="/admin/harassment/$reportId"
                          params={{ reportId: report.id }}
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
          itemLabel="reports"
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
