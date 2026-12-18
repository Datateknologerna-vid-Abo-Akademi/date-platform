import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ExternalLink, ListChecks, Plus, Search } from "lucide-react";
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
import { listPollsAdminPageFn } from "@/features/polls/server-fns";
import {
  getPollAdminStatus,
  getPollAdminStatusStyle,
  pollStatusLabel,
} from "@/features/polls/validation";

type PollListSearch = {
  q?: string;
  status?: "draft" | "scheduled" | "open" | "ended";
  restriction?: "anyone" | "members" | "ordinary_members" | "voting_members";
  page?: number;
};

const RESTRICTION_LABELS: Record<string, string> = {
  anyone: "Anyone",
  members: "Members",
  ordinary_members: "Ordinary members",
  voting_members: "Voting members",
};

const RESTRICTIONS = ["anyone", "members", "ordinary_members", "voting_members"] as const;
const STATUSES = ["draft", "scheduled", "open", "ended"] as const;

export const Route = createFileRoute("/admin/polls/")({
  validateSearch: (search: Record<string, unknown>): PollListSearch => {
    const out: PollListSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (
      typeof search.status === "string" &&
      STATUSES.includes(search.status as (typeof STATUSES)[number])
    ) {
      out.status = search.status as PollListSearch["status"];
    }
    if (
      typeof search.restriction === "string" &&
      RESTRICTIONS.includes(search.restriction as (typeof RESTRICTIONS)[number])
    ) {
      out.restriction = search.restriction as PollListSearch["restriction"];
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
    restriction: search.restriction ?? "all",
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("polls.poll.view")) return null;
    const directory = await listPollsAdminPageFn({ data: { ...deps, pageSize: 25 } });
    return {
      directory,
      canAdd: permissions.has("polls.poll.add"),
      nowMs: Date.now(),
    };
  },
  component: AdminPollsListPage,
});

function AdminPollsListPage() {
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
        <p className="text-sm text-stone-600">You do not have permission to view polls.</p>
      </div>
    );
  }

  const { directory, canAdd, nowMs } = data;
  const now = new Date(nowMs);

  function updateSearch(patch: Partial<PollListSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: PollListSearch = { ...prev, ...patch };
        if (resetPage) delete next.page;
        if (!next.q) delete next.q;
        if (!next.status) delete next.status;
        if (!next.restriction) delete next.restriction;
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
            label: `Status: ${pollStatusLabel(search.status)}`,
            onRemove: () => updateSearch({ status: undefined }),
          },
        ]
      : []),
    ...(search.restriction
      ? [
          {
            key: "restriction",
            label: `Who can vote: ${RESTRICTION_LABELS[search.restriction]}`,
            onRemove: () => updateSearch({ restriction: undefined }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Content"
        icon={<ListChecks className="h-7 w-7" />}
        title="Polls"
        description="Run member polls, control who can vote, and publish results when voting closes."
        actions={
          canAdd ? (
            <Link to="/admin/polls/new" className="admin-primary-button">
              <Plus className="h-4 w-4" /> {translateAdminPhrase("New poll")}
            </Link>
          ) : null
        }
      />

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="poll-list-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="poll-list-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder="Search poll question"
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "poll" : "polls"}`}
        filters={
          <>
            <label className="admin-label" htmlFor="poll-list-status">
              {translateAdminPhrase("Status")}
              <select
                id="poll-list-status"
                className="admin-input h-9 py-0"
                value={search.status ?? "all"}
                onChange={(event) =>
                  updateSearch({
                    status:
                      event.target.value === "all"
                        ? undefined
                        : (event.target.value as PollListSearch["status"]),
                  })
                }
              >
                <option value="all">{translateAdminPhrase("All statuses")}</option>
                <option value="open">{translateAdminPhrase("Open")}</option>
                <option value="scheduled">{translateAdminPhrase("Scheduled")}</option>
                <option value="draft">{translateAdminPhrase("Draft")}</option>
                <option value="ended">{translateAdminPhrase("Ended")}</option>
              </select>
            </label>
            <label className="admin-label" htmlFor="poll-list-restriction">
              Who can vote
              <select
                id="poll-list-restriction"
                className="admin-input h-9 py-0"
                value={search.restriction ?? "all"}
                onChange={(event) =>
                  updateSearch({
                    restriction:
                      event.target.value === "all"
                        ? undefined
                        : (event.target.value as PollListSearch["restriction"]),
                  })
                }
              >
                <option value="all">Anyone</option>
                {RESTRICTIONS.map((restriction) => (
                  <option key={restriction} value={restriction}>
                    {RESTRICTION_LABELS[restriction]}
                  </option>
                ))}
              </select>
            </label>
          </>
        }
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      <section className="admin-section overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-sm font-semibold text-stone-900">
            {translateAdminPhrase("All polls")}
          </h2>
          <p className="text-xs text-stone-500">
            Open a poll to edit its question, choices, voting rules, and results visibility.
          </p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<ListChecks className="h-5 w-5" />}
            title={activeFilters.length > 0 ? "No polls match these filters" : "No polls yet"}
            description={
              activeFilters.length > 0
                ? "Try a different search or clear the filters."
                : "Create a poll to ask members a question and collect votes."
            }
            action={
              activeFilters.length > 0 ? (
                <AdminClearFiltersButton onClick={clearFilters} />
              ) : canAdd ? (
                <Link to="/admin/polls/new" className="admin-primary-button">
                  <Plus className="h-4 w-4" /> {translateAdminPhrase("New poll")}
                </Link>
              ) : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm md:min-w-[780px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-5 py-3">
                    {translateAdminPhrase("Poll")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Status")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    Who can vote
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    Votes
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    {translateAdminPhrase("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((entry) => {
                  const { question, totalVotes, choices } = entry;
                  const status = getPollAdminStatus(question, now);
                  const statusStyle = getPollAdminStatusStyle(status);
                  const isPubliclyVisible = status === "Open" || status === "Ended";
                  return (
                    <tr
                      key={question.id}
                      className="cursor-pointer hover:bg-stone-50/80"
                      onClick={(event) =>
                        onAdminRowClick(event, () => {
                          void navigate({
                            to: "/admin/polls/$questionId",
                            params: { questionId: question.id },
                          });
                        })
                      }
                    >
                      <td className="px-5 py-4">
                        <Link
                          to="/admin/polls/$questionId"
                          params={{ questionId: question.id }}
                          className="font-semibold text-stone-900 hover:underline"
                        >
                          {question.questionSv}
                        </Link>
                        <p className="mt-0.5 text-xs text-stone-500">
                          {choices.length} {choices.length === 1 ? "choice" : "choices"}
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-stone-500 md:hidden">
                          <AdminStatusBadge tone={statusStyle.tone}>
                            {pollStatusLabel(status)}
                          </AdminStatusBadge>
                          <span>
                            {RESTRICTION_LABELS[question.restriction] ?? question.restriction}
                          </span>
                          <Link
                            to="/admin/polls/$questionId"
                            params={{ questionId: question.id }}
                            className={ADMIN_COUNT_LINK_CLASS}
                          >
                            {totalVotes} {totalVotes === 1 ? "vote" : "votes"}
                          </Link>
                        </div>
                      </td>
                      <td className="hidden px-4 py-4 md:table-cell">
                        <AdminStatusBadge tone={statusStyle.tone}>
                          <span className={`h-1.5 w-1.5 rounded-full ${statusStyle.dotClass}`} />
                          {pollStatusLabel(status)}
                        </AdminStatusBadge>
                      </td>
                      <td className="hidden px-4 py-4 text-stone-600 md:table-cell">
                        {RESTRICTION_LABELS[question.restriction] ?? question.restriction}
                      </td>
                      <td className="hidden px-4 py-4 text-stone-600 md:table-cell">
                        <Link
                          to="/admin/polls/$questionId"
                          params={{ questionId: question.id }}
                          className={ADMIN_COUNT_LINK_CLASS}
                          title={`View results for ${question.questionSv}`}
                        >
                          {totalVotes}
                        </Link>
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex items-center justify-end gap-1">
                          <Link
                            to="/admin/polls/$questionId"
                            params={{ questionId: question.id }}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                          >
                            {translateAdminPhrase("Edit")}
                          </Link>
                          {isPubliclyVisible ? (
                            <Link
                              to="/polls/$pollId"
                              params={{ pollId: question.id }}
                              target="_blank"
                              aria-label={`View public poll for ${question.questionSv}`}
                              className="inline-flex h-8 items-center rounded-lg px-2 text-stone-500 hover:bg-stone-200 hover:text-stone-900"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                            </Link>
                          ) : null}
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
          itemLabel="polls"
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
