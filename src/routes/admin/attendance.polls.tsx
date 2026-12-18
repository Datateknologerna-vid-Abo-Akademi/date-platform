import { createFileRoute, getRouteApi, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowLeft, ClipboardCheck, ExternalLink, Search } from "lucide-react";
import * as React from "react";
import {
  AdminClearFiltersButton,
  AdminDeleteAction,
  AdminEmptyState,
  AdminFilterBar,
  AdminNotice,
  AdminPageHeader,
  AdminPagination,
  AdminSearchButton,
  AdminSection,
} from "@/components/admin/admin-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { AttendanceSectionNav } from "@/features/attendance/AttendanceSectionNav";
import {
  linkAttendancePollAdminFn,
  listAttendanceEventsAdminFn,
  listAttendancePollLinksAdminPageFn,
  listAvailableAttendancePollsAdminFn,
  unlinkAttendancePollAdminFn,
} from "@/features/attendance/server-fns";

const attendanceRouteApi = getRouteApi("/admin/attendance");

type AttendancePollsSearch = {
  q?: string;
  page?: number;
};

export const Route = createFileRoute("/admin/attendance/polls")({
  validateSearch: (search: Record<string, unknown>): AttendancePollsSearch => {
    const out: AttendancePollsSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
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
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("attendance.poll.view")) return null;
    const canViewEvents = permissions.has("attendance.event.view");
    const canAddPolls = permissions.has("attendance.poll.add");
    const [directory, events, availablePolls] = await Promise.all([
      listAttendancePollLinksAdminPageFn({ data: { ...deps, pageSize: 25 } }),
      canAddPolls && canViewEvents ? listAttendanceEventsAdminFn() : Promise.resolve([]),
      canAddPolls ? listAvailableAttendancePollsAdminFn() : Promise.resolve([]),
    ]);
    return {
      directory,
      availablePolls,
      events,
      canViewEvents,
      canManagePolls: canAddPolls,
      canDeletePolls: permissions.has("attendance.poll.delete"),
    };
  },
  component: AdminAttendancePollsPage,
});

function AdminAttendancePollsPage() {
  const data = Route.useLoaderData();
  const attendanceAccess = attendanceRouteApi.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const router = useRouter();
  const [queryInput, setQueryInput] = React.useState(search.q ?? "");
  React.useEffect(() => {
    setQueryInput(search.q ?? "");
  }, [search.q]);
  const [linkEventId, setLinkEventId] = React.useState(data?.events[0]?.id ?? "");
  const [linkQuestionId, setLinkQuestionId] = React.useState(data?.availablePolls[0]?.id ?? "");
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!data) return;
    if (!data.events.some((event) => event.id === linkEventId)) {
      setLinkEventId(data.events[0]?.id ?? "");
    }
    if (!data.availablePolls.some((poll) => poll.id === linkQuestionId)) {
      setLinkQuestionId(data.availablePolls[0]?.id ?? "");
    }
  }, [data, linkEventId, linkQuestionId]);

  if (!data) {
    return (
      <div className="space-y-5">
        <AdminNotice tone="error">You do not have permission to view attendance polls.</AdminNotice>
      </div>
    );
  }

  function updateSearch(patch: Partial<AttendancePollsSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: AttendancePollsSearch = { ...prev, ...patch };
        if (resetPage) delete next.page;
        if (!next.q) delete next.q;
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

  async function linkPoll(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!linkEventId || !linkQuestionId) return;
    setNotice(null);
    setError(null);
    setBusy(true);
    try {
      const result = await linkAttendancePollAdminFn({
        data: { eventId: linkEventId, questionId: linkQuestionId },
      });
      if (!result.ok) {
        setError(
          result.code === "already_linked"
            ? "This poll is already linked to an attendance event."
            : "Could not link the poll to the attendance event.",
        );
        return;
      }
      await router.invalidate();
      setNotice({ tone: "success", message: "Poll linked to the attendance event." });
    } catch {
      setError("Could not link the poll to the attendance event.");
    } finally {
      setBusy(false);
    }
  }

  async function unlinkPoll(linkId: string) {
    setNotice(null);
    setError(null);
    try {
      const result = await unlinkAttendancePollAdminFn({ data: { id: linkId } });
      if (!result.ok) {
        setError("The attendance poll link could not be found.");
        return;
      }
      await router.invalidate();
      setNotice({ tone: "success", message: "Poll unlinked." });
    } catch {
      setError("Could not unlink the poll.");
    }
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Workspace"
        icon={<ClipboardCheck className="h-7 w-7" />}
        title="Attendance polls"
        description="Polls linked to an attendance event require voters to be checked in."
        back={
          <Link
            to="/admin/attendance"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("Attendance")}
          </Link>
        }
        actions={
          <Link to="/admin/polls" className="admin-secondary-button">
            Manage all polls <ExternalLink className="h-4 w-4" />
          </Link>
        }
      />
      <AttendanceSectionNav active="polls" {...attendanceAccess} />

      {notice ? (
        <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.message}
        </AdminNotice>
      ) : null}
      {error ? (
        <AdminNotice tone="error" onDismiss={() => setError(null)}>
          {error}
        </AdminNotice>
      ) : null}

      {data.canManagePolls ? (
        <AdminSection
          icon={<ClipboardCheck className="h-4 w-4" />}
          title="Link a poll to an event"
          description="Choose an attendance event and an unlinked poll."
        >
          {!data.canViewEvents ? (
            <p className="text-sm text-stone-600">
              You need permission to view attendance events before you can choose an event to link.
            </p>
          ) : data.events.length === 0 ? (
            <p className="text-sm text-stone-600">
              Create an attendance event before linking polls to it.
            </p>
          ) : data.availablePolls.length === 0 ? (
            <p className="text-sm text-stone-600">
              All polls are already linked to an attendance event.
            </p>
          ) : (
            <form
              onSubmit={linkPoll}
              className="grid gap-4 rounded-xl border border-[var(--border)] bg-stone-50/60 p-4 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
            >
              <label className="admin-label" htmlFor="att-poll-event">
                {translateAdminPhrase("Attendance event")}
                <select
                  id="att-poll-event"
                  className="admin-input"
                  value={linkEventId}
                  onChange={(event) => setLinkEventId(event.target.value)}
                  required
                >
                  {data.events.map((event) => (
                    <option key={event.id} value={event.id}>
                      {event.title}
                    </option>
                  ))}
                </select>
              </label>
              <label className="admin-label" htmlFor="att-poll-question">
                {translateAdminPhrase("Poll")}
                <select
                  id="att-poll-question"
                  className="admin-input"
                  value={linkQuestionId}
                  onChange={(event) => setLinkQuestionId(event.target.value)}
                  required
                >
                  {data.availablePolls.map((poll) => (
                    <option key={poll.id} value={poll.id}>
                      {poll.questionText}
                    </option>
                  ))}
                </select>
              </label>
              <Button type="submit" disabled={busy}>
                {busy ? "Linking..." : "Link poll"}
              </Button>
            </form>
          )}
        </AdminSection>
      ) : null}

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="attendance-poll-link-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="attendance-poll-link-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder="Search poll or event"
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={`${data.directory.totalCount} ${data.directory.totalCount === 1 ? "link" : "links"}`}
        activeFilters={
          search.q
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
            : []
        }
        onClearFilters={clearFilters}
      />

      <AdminSection
        icon={<ClipboardCheck className="h-4 w-4" />}
        title="Linked polls"
        description="Polls that require a member to be checked in."
      >
        {data.directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<ClipboardCheck className="h-5 w-5" />}
            title={search.q ? "No linked polls match this search" : "No linked polls yet"}
            description={
              search.q
                ? "Try a different search or clear the filter."
                : "Link a poll to an attendance event to require check-in before voting."
            }
            action={search.q ? <AdminClearFiltersButton onClick={clearFilters} /> : null}
          />
        ) : (
          <div className="overflow-x-auto rounded-xl border border-[var(--border)]">
            <table className="w-full text-left text-sm md:min-w-[600px]">
              <thead>
                <tr className="border-b border-[var(--border)] bg-stone-50/60 text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-4 py-3">
                    {translateAdminPhrase("Poll")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Event")}
                  </th>
                  <th scope="col" className="px-4 py-3 text-right">
                    {translateAdminPhrase("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {data.directory.items.map((link) => (
                  <tr key={link.id} className="hover:bg-stone-50/80">
                    <td className="px-4 py-3">
                      <p className="font-medium text-stone-900">{link.questionText}</p>
                      <p className="mt-0.5 text-xs text-stone-500 md:hidden">
                        Event: {link.eventTitle} ({link.eventSlug})
                      </p>
                    </td>
                    <td className="hidden px-4 py-3 text-xs text-stone-600 md:table-cell">
                      <p>{link.eventTitle}</p>
                      <p className="font-mono text-[11px] text-stone-400">/{link.eventSlug}</p>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        <Link
                          to="/polls/$pollId"
                          params={{ pollId: link.questionId }}
                          target="_blank"
                          className="admin-secondary-button h-8 px-2.5 text-xs"
                        >
                          Open poll <ExternalLink className="h-3 w-3" />
                        </Link>
                        {data.canDeletePolls ? (
                          <AdminDeleteAction
                            layout="inline"
                            label="Unlink"
                            confirmLabel="Confirm unlink"
                            prompt="Unlink?"
                            onConfirm={() => unlinkPoll(link.id)}
                          />
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <AdminPagination
          page={data.directory.page}
          totalPages={data.directory.totalPages}
          totalCount={data.directory.totalCount}
          itemLabel="links"
          onPrevious={() => updateSearch({ page: data.directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: data.directory.page + 1 }, false)}
        />
      </AdminSection>
    </div>
  );
}
