import { createFileRoute, getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { ClipboardCheck, ExternalLink, Plus, Search } from "lucide-react";
import * as React from "react";
import { formatAdminDateTime } from "@/components/admin/admin-format";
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
import { AttendanceSectionNav } from "@/features/attendance/AttendanceSectionNav";
import { listAttendanceEventsAdminPageFn } from "@/features/attendance/server-fns";

type AttendanceEventsSearch = {
  q?: string;
  guests?: "allowed" | "members_only";
  page?: number;
};

const attendanceRouteApi = getRouteApi("/admin/attendance");

export const Route = createFileRoute("/admin/attendance/")({
  validateSearch: (search: Record<string, unknown>): AttendanceEventsSearch => {
    const out: AttendanceEventsSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (search.guests === "allowed" || search.guests === "members_only") {
      out.guests = search.guests;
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
    guests: search.guests ?? "all",
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("attendance.event.view")) return null;
    const directory = await listAttendanceEventsAdminPageFn({
      data: { ...deps, pageSize: 25 },
    });
    return {
      directory,
      canAdd: permissions.has("attendance.event.add"),
    };
  },
  component: AdminAttendanceEventsPage,
});

function AdminAttendanceEventsPage() {
  const data = Route.useLoaderData();
  const attendanceAccess = attendanceRouteApi.useLoaderData();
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
          You do not have permission to view attendance events.
        </p>
      </div>
    );
  }

  const { directory, canAdd } = data;

  function updateSearch(patch: Partial<AttendanceEventsSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: AttendanceEventsSearch = { ...prev, ...patch };
        if (resetPage) delete next.page;
        if (!next.q) delete next.q;
        if (!next.guests) delete next.guests;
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
    ...(search.guests
      ? [
          {
            key: "guests",
            label: `Guests: ${search.guests === "allowed" ? "Allowed" : "Members only"}`,
            onRemove: () => updateSearch({ guests: undefined }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Workspace"
        icon={<ClipboardCheck className="h-7 w-7" />}
        title="Attendance"
        description="Manage meeting attendance events, TOTP check-in rooms, and non-member guests."
        actions={
          canAdd ? (
            <Link to="/admin/attendance/new" className="admin-primary-button">
              <Plus className="h-4 w-4" /> {translateAdminPhrase("New attendance event")}
            </Link>
          ) : null
        }
      />
      <AttendanceSectionNav active="events" {...attendanceAccess} />

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="attendance-list-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="attendance-list-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder="Search meeting title, slug, or description"
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "event" : "events"}`}
        filters={
          <label className="admin-label" htmlFor="attendance-list-guests">
            Guests
            <select
              id="attendance-list-guests"
              className="admin-input h-9 py-0"
              value={search.guests ?? "all"}
              onChange={(event) =>
                updateSearch({
                  guests:
                    event.target.value === "allowed" || event.target.value === "members_only"
                      ? event.target.value
                      : undefined,
                })
              }
            >
              <option value="all">Any guest access</option>
              <option value="allowed">Guests allowed</option>
              <option value="members_only">{translateAdminPhrase("Members only")}</option>
            </select>
          </label>
        }
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      <section className="admin-section overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-sm font-semibold text-stone-900">Attendance events</h2>
          <p className="text-xs text-stone-500">
            Open an event to edit its schedule, check-in code validity, and guest access.
          </p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<ClipboardCheck className="h-5 w-5" />}
            title={
              activeFilters.length > 0
                ? "No attendance events match these filters"
                : "No attendance events yet"
            }
            description={
              activeFilters.length > 0
                ? "Try a different search or clear the filters."
                : "Create an attendance event to start taking meeting attendance."
            }
            action={
              activeFilters.length > 0 ? (
                <AdminClearFiltersButton onClick={clearFilters} />
              ) : canAdd ? (
                <Link to="/admin/attendance/new" className="admin-primary-button">
                  <Plus className="h-4 w-4" /> {translateAdminPhrase("New attendance event")}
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
                    Meeting
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Starts")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    Guests
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    Participants
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    {translateAdminPhrase("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((event) => (
                  <tr
                    key={event.id}
                    className="cursor-pointer hover:bg-stone-50/80"
                    onClick={(clickEvent) =>
                      onAdminRowClick(clickEvent, () => {
                        void navigate({
                          to: "/admin/attendance/$eventId",
                          params: { eventId: event.id },
                        });
                      })
                    }
                  >
                    <td className="px-5 py-4">
                      <Link
                        to="/admin/attendance/$eventId"
                        params={{ eventId: event.id }}
                        className="font-semibold text-stone-900 hover:underline"
                      >
                        {event.title}
                      </Link>
                      {event.description ? (
                        <p className="mt-0.5 max-w-md truncate text-xs text-stone-500">
                          {event.description}
                        </p>
                      ) : null}
                      <p className="mt-0.5 font-mono text-[11px] text-stone-400">
                        /attendance/{event.slug}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-stone-500 md:hidden">
                        <AdminStatusBadge tone={event.allowNonMembers ? "info" : "neutral"}>
                          {event.allowNonMembers ? "Guests allowed" : "Members only"}
                        </AdminStatusBadge>
                        <span>{formatAdminDateTime(event.startAt)}</span>
                        <Link
                          to="/attendance/$slug/overview"
                          params={{ slug: event.slug }}
                          target="_blank"
                          className={ADMIN_COUNT_LINK_CLASS}
                          title={`Open attendance overview for ${event.title}`}
                        >
                          {event.participantCount}{" "}
                          {event.participantCount === 1 ? "participant" : "participants"}
                        </Link>
                      </div>
                    </td>
                    <td className="hidden px-4 py-4 text-xs text-stone-600 md:table-cell">
                      <p>{formatAdminDateTime(event.startAt)}</p>
                      {event.endAt ? (
                        <p className="text-stone-400">ends {formatAdminDateTime(event.endAt)}</p>
                      ) : null}
                    </td>
                    <td className="hidden px-4 py-4 md:table-cell">
                      <AdminStatusBadge tone={event.allowNonMembers ? "info" : "neutral"}>
                        {event.allowNonMembers ? "Guests allowed" : "Members only"}
                      </AdminStatusBadge>
                    </td>
                    <td className="hidden px-4 py-4 text-stone-600 md:table-cell">
                      <Link
                        to="/attendance/$slug/overview"
                        params={{ slug: event.slug }}
                        target="_blank"
                        className={ADMIN_COUNT_LINK_CLASS}
                        title={`Open attendance overview for ${event.title}`}
                      >
                        {event.participantCount}
                      </Link>
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex items-center justify-end gap-1">
                        <Link
                          to="/admin/attendance/$eventId"
                          params={{ eventId: event.id }}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-stone-700 hover:bg-stone-200"
                        >
                          {translateAdminPhrase("Edit")}
                        </Link>
                        <Link
                          to="/attendance/$slug/overview"
                          params={{ slug: event.slug }}
                          target="_blank"
                          className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-stone-500 hover:bg-stone-200 hover:text-stone-900"
                        >
                          Live overview <ExternalLink className="h-3 w-3" />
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
          itemLabel="events"
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
