import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ExternalLink, FileText, Lock, Plus, Search } from "lucide-react";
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
import { listExamArchivesAdminPageFn } from "@/features/exambank/server-fns";

type ExamListSearch = {
  q?: string;
  freshmen?: "hidden" | "visible";
  page?: number;
};

export const Route = createFileRoute("/admin/exams/")({
  validateSearch: (search: Record<string, unknown>): ExamListSearch => {
    const out: ExamListSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (search.freshmen === "hidden" || search.freshmen === "visible") {
      out.freshmen = search.freshmen;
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
    freshmen: search.freshmen ?? "all",
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("exambank.archive.view")) return null;
    const directory = await listExamArchivesAdminPageFn({
      data: { ...deps, pageSize: 25 },
    });
    return {
      directory,
      canAddArchive: permissions.has("exambank.archive.add"),
      canViewSettings: permissions.has("exambank.settings.view"),
    };
  },
  component: AdminExamListPage,
});

function AdminExamListPage() {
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
        <p className="text-sm text-stone-600">You do not have permission to view the exam bank.</p>
      </div>
    );
  }

  const { directory, canAddArchive, canViewSettings } = data;

  function updateSearch(patch: Partial<ExamListSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: ExamListSearch = { ...prev, ...patch };
        if (resetPage) delete next.page;
        if (!next.q) delete next.q;
        if (!next.freshmen) delete next.freshmen;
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
    ...(search.freshmen
      ? [
          {
            key: "freshmen",
            label: `Freshmen: ${search.freshmen === "hidden" ? "Hidden" : "Visible"}`,
            onRemove: () => updateSearch({ freshmen: undefined }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<FileText className="h-7 w-7" />}
        title="Exam bank"
        description="Organize exam papers by course and control who can open the exam archive."
        actions={
          <>
            {canViewSettings ? (
              <Link to="/admin/exams/settings" className="admin-secondary-button">
                <Lock className="h-4 w-4" /> {translateAdminPhrase("Access settings")}
              </Link>
            ) : null}
            {canAddArchive ? (
              <Link to="/admin/exams/new" className="admin-primary-button">
                <Plus className="h-4 w-4" /> {translateAdminPhrase("New exam archive")}
              </Link>
            ) : null}
          </>
        }
      />

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="exam-list-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="exam-list-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder="Search title, slug, or course code"
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "archive" : "archives"}`}
        filters={
          <label className="admin-label" htmlFor="exam-list-freshmen">
            {translateAdminPhrase("Freshmen")}
            <select
              id="exam-list-freshmen"
              className="admin-input h-9 py-0"
              value={search.freshmen ?? "all"}
              onChange={(event) =>
                updateSearch({
                  freshmen:
                    event.target.value === "hidden" || event.target.value === "visible"
                      ? event.target.value
                      : undefined,
                })
              }
            >
              <option value="all">{translateAdminPhrase("Any freshman access")}</option>
              <option value="hidden">{translateAdminPhrase("Hidden from freshmen")}</option>
              <option value="visible">{translateAdminPhrase("Visible to freshmen")}</option>
            </select>
          </label>
        }
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      <section className="admin-section overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-sm font-semibold text-stone-900">All exam archives</h2>
          <p className="text-xs text-stone-500">
            Open an archive to edit its details or manage exam files.
          </p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<FileText className="h-5 w-5" />}
            title={
              activeFilters.length > 0
                ? "No exam archives match these filters"
                : "No exam archives yet"
            }
            description={
              activeFilters.length > 0
                ? "Try a different search or clear the filters."
                : "Create an archive for a course, then upload its exams."
            }
            action={
              activeFilters.length > 0 ? (
                <AdminClearFiltersButton onClick={clearFilters} />
              ) : canAddArchive ? (
                <Link to="/admin/exams/new" className="admin-primary-button">
                  <Plus className="h-4 w-4" /> {translateAdminPhrase("New exam archive")}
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
                    {translateAdminPhrase("Archive")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    Course code
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Files")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Freshmen")}
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    {translateAdminPhrase("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((archive) => (
                  <tr
                    key={archive.id}
                    className="cursor-pointer hover:bg-stone-50/80"
                    onClick={(event) =>
                      onAdminRowClick(event, () => {
                        void navigate({
                          to: "/admin/exams/$archiveId",
                          params: { archiveId: archive.id },
                        });
                      })
                    }
                  >
                    <td className="px-5 py-4">
                      <Link
                        to="/admin/exams/$archiveId"
                        params={{ archiveId: archive.id }}
                        className="font-semibold text-stone-900 hover:underline"
                      >
                        {archive.title}
                      </Link>
                      <p className="mt-0.5 font-mono text-[11px] text-stone-400">
                        /archive/exams/{archive.slug}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-stone-500 md:hidden">
                        <span>{archive.courseCode ?? "No course code"}</span>
                        <Link
                          to="/admin/exams/$archiveId"
                          params={{ archiveId: archive.id }}
                          className={ADMIN_COUNT_LINK_CLASS}
                        >
                          {archive.fileCount} {archive.fileCount === 1 ? "file" : "files"}
                        </Link>
                        <span>
                          {archive.hideForGulis ? "Hidden from freshmen" : "Visible to freshmen"}
                        </span>
                      </div>
                    </td>
                    <td className="hidden px-4 py-4 text-stone-600 md:table-cell">
                      {archive.courseCode ?? "-"}
                    </td>
                    <td className="hidden px-4 py-4 text-stone-600 md:table-cell">
                      <Link
                        to="/admin/exams/$archiveId"
                        params={{ archiveId: archive.id }}
                        className={ADMIN_COUNT_LINK_CLASS}
                        title={`Open files in ${archive.title}`}
                      >
                        {archive.fileCount}
                      </Link>
                    </td>
                    <td className="hidden px-4 py-4 md:table-cell">
                      <AdminStatusBadge tone={archive.hideForGulis ? "warning" : "neutral"}>
                        {archive.hideForGulis ? "Hidden" : "Visible"}
                      </AdminStatusBadge>
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex items-center justify-end gap-1">
                        <Link
                          to="/admin/exams/$archiveId"
                          params={{ archiveId: archive.id }}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                        >
                          {translateAdminPhrase("Edit")}
                        </Link>
                        <Link
                          to="/archive/exams/$slug"
                          params={{ slug: archive.slug }}
                          target="_blank"
                          aria-label={`View public page for ${archive.title}`}
                          className="inline-flex h-8 items-center rounded-lg px-2 text-stone-500 hover:bg-stone-200 hover:text-stone-900"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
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
          itemLabel="archives"
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
