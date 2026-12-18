import { createFileRoute, getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { MessageSquare, Search } from "lucide-react";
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
import { FeedbackSectionNav } from "@/features/feedback/FeedbackSectionNav";
import { listFeedbackSubmissionsAdminPageFn } from "@/features/feedback/server-fns";

type FeedbackListSearch = {
  q?: string;
  contact?: "identified" | "anonymous";
  page?: number;
};

const feedbackRouteApi = getRouteApi("/admin/feedback");

export const Route = createFileRoute("/admin/feedback/")({
  validateSearch: (search: Record<string, unknown>): FeedbackListSearch => {
    const out: FeedbackListSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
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
    contact: search.contact ?? "all",
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("feedback.submission.view")) return null;
    const directory = await listFeedbackSubmissionsAdminPageFn({
      data: { ...deps, pageSize: 25 },
    });
    return { directory };
  },
  component: AdminFeedbackSubmissionsPage,
});

function AdminFeedbackSubmissionsPage() {
  const data = Route.useLoaderData();
  const access = feedbackRouteApi.useLoaderData();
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
          You do not have permission to view feedback submissions.
        </p>
      </div>
    );
  }

  const { directory } = data;

  function updateSearch(patch: Partial<FeedbackListSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: FeedbackListSearch = { ...prev, ...patch };
        if (resetPage) delete next.page;
        if (!next.q) delete next.q;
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
        icon={<MessageSquare className="h-7 w-7" />}
        title="Feedback"
        description="Review feedback messages submitted through the public form."
      />
      <FeedbackSectionNav active="submissions" {...access} />

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="feedback-list-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="feedback-list-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder="Search message or email"
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "message" : "messages"}`}
        filters={
          <label className="admin-label" htmlFor="feedback-list-contact">
            {translateAdminPhrase("Contact")}
            <select
              id="feedback-list-contact"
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
              <option value="all">All messages</option>
              <option value="identified">With email</option>
              <option value="anonymous">{translateAdminPhrase("Anonymous")}</option>
            </select>
          </label>
        }
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      <section className="admin-section overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-sm font-semibold text-stone-900">Submissions</h2>
          <p className="text-xs text-stone-500">Open a message to read the full feedback.</p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<MessageSquare className="h-5 w-5" />}
            title={
              activeFilters.length > 0
                ? "No messages match these filters"
                : "No feedback submissions yet"
            }
            description={
              activeFilters.length > 0
                ? "Try a different search or clear the filters."
                : "Messages appear here when someone submits the public feedback form."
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
                    {translateAdminPhrase("Message")}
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
                          to: "/admin/feedback/$submissionId",
                          params: { submissionId: submission.id },
                        });
                      })
                    }
                  >
                    <td className="px-5 py-4">
                      <Link
                        to="/admin/feedback/$submissionId"
                        params={{ submissionId: submission.id }}
                        className="font-semibold text-stone-900 hover:underline"
                      >
                        {submission.email ?? "Anonymous"}
                      </Link>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-stone-500 md:hidden">
                        {submission.email ? null : (
                          <AdminStatusBadge tone="neutral">
                            {translateAdminPhrase("Anonymous")}
                          </AdminStatusBadge>
                        )}
                        <span>{formatAdminDateTime(submission.createdAt)}</span>
                      </div>
                      <p className="mt-1 line-clamp-2 max-w-md text-xs text-stone-500 md:hidden">
                        {submission.message}
                      </p>
                    </td>
                    <td className="hidden px-4 py-4 text-xs text-stone-500 md:table-cell">
                      <p>{formatAdminDateTime(submission.createdAt)}</p>
                      {submission.email ? null : (
                        <AdminStatusBadge tone="neutral">
                          {translateAdminPhrase("Anonymous")}
                        </AdminStatusBadge>
                      )}
                    </td>
                    <td className="hidden px-4 py-4 md:table-cell">
                      <p className="line-clamp-2 max-w-md text-stone-600">{submission.message}</p>
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex justify-end">
                        <Link
                          to="/admin/feedback/$submissionId"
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
          itemLabel="messages"
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
