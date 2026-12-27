import { createFileRoute, getRouteApi, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { CalendarOff, Plus } from "lucide-react";
import * as React from "react";
import { AdminAccessDenied, AdminBackLink, AdminSearchForm } from "@/components/admin/admin-chrome";
import { formatAdminDateTime } from "@/components/admin/admin-format";
import { BookingSectionNav } from "@/components/admin/admin-section-navs";
import {
  AdminClearFiltersButton,
  AdminDeleteAction,
  AdminEmptyState,
  AdminFilterBar,
  AdminNotice,
  AdminPageHeader,
  AdminPagination,
} from "@/components/admin/admin-ui";
import { parseAdminPageParam, useAdminListSearch } from "@/components/admin/list-search";
import { Button } from "@/components/ui/button";
import { translateAdminPhrase } from "@/features/admin/copy";
import {
  listClosureRoomOptionsAdminFn,
  listRoomClosuresAdminPageFn,
} from "@/features/booking/admin-bookings-server-fns";
import { GlobalClosureAddForm } from "@/features/booking/GlobalClosureAddForm";
import { deleteRoomClosureFn } from "@/features/booking/server-fns";

type ClosuresSearch = {
  q?: string;
  roomId?: string;
  scope?: "upcoming" | "past";
  page?: number;
};

const bookingRouteApi = getRouteApi("/admin/booking");

export const Route = createFileRoute("/admin/booking/closures")({
  validateSearch: (search: Record<string, unknown>): ClosuresSearch => {
    const out: ClosuresSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (typeof search.roomId === "string" && search.roomId.trim()) {
      out.roomId = search.roomId.trim();
    }
    if (search.scope === "upcoming" || search.scope === "past") {
      out.scope = search.scope;
    }
    const page = parseAdminPageParam(search.page);
    if (page) out.page = page;
    return out;
  },
  loaderDeps: ({ search }) => ({
    query: search.q,
    roomId: search.roomId,
    scope: search.scope ?? "all",
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("booking.closure.view")) return null;
    const [directory, rooms] = await Promise.all([
      listRoomClosuresAdminPageFn({ data: { ...deps, pageSize: 25 } }),
      listClosureRoomOptionsAdminFn(),
    ]);
    return {
      directory,
      rooms,
      canAdd: permissions.has("booking.closure.add"),
      canDelete: permissions.has("booking.closure.delete"),
    };
  },
  component: AdminBookingClosuresPage,
});

function AdminBookingClosuresPage() {
  const data = Route.useLoaderData();
  const bookingAccess = bookingRouteApi.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const router = useRouter();
  const [notice, setNotice] = React.useState<{ tone: "success" | "error"; message: string } | null>(
    null,
  );
  const [adding, setAdding] = React.useState(false);
  const [deletingId, setDeletingId] = React.useState<string | null>(null);
  const { queryInput, setQueryInput, updateSearch, submitSearch, clearFilters } =
    useAdminListSearch<ClosuresSearch>({
      search,
      setSearch: (updater) => {
        void navigate({ search: updater });
      },
    });

  if (!data) {
    return (
      <AdminAccessDenied variant="card" message="You do not have permission to view closures." />
    );
  }

  const { directory, rooms, canAdd, canDelete } = data;
  const roomName = (id: string) => rooms.find((room) => room.id === id)?.nameSv ?? "Room";

  async function removeClosure(closureId: string) {
    setNotice(null);
    setDeletingId(closureId);
    try {
      const result = await deleteRoomClosureFn({ data: { closureId } });
      if (!result.ok) {
        setNotice({ tone: "error", message: "The closure could not be found." });
        return;
      }
      await router.invalidate();
      setNotice({ tone: "success", message: "Closure deleted." });
    } catch {
      setNotice({ tone: "error", message: "Could not delete the closure." });
    } finally {
      setDeletingId(null);
    }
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
    ...(search.roomId
      ? [
          {
            key: "roomId",
            label: `Room: ${roomName(search.roomId)}`,
            onRemove: () => updateSearch({ roomId: undefined }),
          },
        ]
      : []),
    ...(search.scope
      ? [
          {
            key: "scope",
            label: `Period: ${search.scope === "upcoming" ? "Upcoming" : "Past"}`,
            onRemove: () => updateSearch({ scope: undefined }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Booking"
        icon={<CalendarOff className="h-7 w-7" />}
        title="Closed periods"
        description="View and manage closed periods across all bookable rooms."
        back={<AdminBackLink to="/admin/booking" label="Booking" />}
        actions={
          canAdd && rooms.length > 0 && !adding ? (
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setNotice(null);
                setAdding(true);
              }}
            >
              <Plus className="h-4 w-4" /> {translateAdminPhrase("Add closure")}
            </Button>
          ) : null
        }
      />
      <BookingSectionNav active="closures" {...bookingAccess} />

      {notice ? (
        <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.message}
        </AdminNotice>
      ) : null}

      {adding ? (
        <GlobalClosureAddForm
          rooms={rooms}
          initialRoomId={
            search.roomId && rooms.some((room) => room.id === search.roomId)
              ? search.roomId
              : (rooms[0]?.id ?? "")
          }
          onAdded={async () => {
            setAdding(false);
            await router.invalidate();
            setNotice({ tone: "success", message: "Closure added." });
          }}
          onCancel={() => setAdding(false)}
          onError={(message) => setNotice({ tone: "error", message })}
        />
      ) : null}

      <AdminFilterBar
        search={
          <AdminSearchForm
            id="closure-search"
            value={queryInput}
            onChange={setQueryInput}
            onSubmit={submitSearch}
            placeholder="Search reason or room"
          />
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "closure" : "closures"}`}
        filters={
          <>
            <label className="admin-label" htmlFor="closure-filter-room">
              {translateAdminPhrase("Room")}
              <select
                id="closure-filter-room"
                className="admin-input h-9 py-0"
                value={search.roomId ?? "all"}
                onChange={(event) =>
                  updateSearch({
                    roomId: event.target.value === "all" ? undefined : event.target.value,
                  })
                }
              >
                <option value="all">{translateAdminPhrase("All rooms")}</option>
                {rooms.map((room) => (
                  <option key={room.id} value={room.id}>
                    {room.nameSv}
                  </option>
                ))}
              </select>
            </label>
            <label className="admin-label" htmlFor="closure-filter-scope">
              Period
              <select
                id="closure-filter-scope"
                className="admin-input h-9 py-0"
                value={search.scope ?? "all"}
                onChange={(event) =>
                  updateSearch({
                    scope:
                      event.target.value === "upcoming" || event.target.value === "past"
                        ? event.target.value
                        : undefined,
                  })
                }
              >
                <option value="all">All periods</option>
                <option value="upcoming">Upcoming</option>
                <option value="past">Past</option>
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
            {translateAdminPhrase("All closed periods")}
          </h2>
          <p className="text-xs text-stone-500">
            Scheduled closures block new public and admin bookings during the selected window.
          </p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<CalendarOff className="h-5 w-5" />}
            title={activeFilters.length > 0 ? "No closures match these filters" : "No closures yet"}
            description={
              activeFilters.length > 0
                ? "Try a different search or clear the filters."
                : "Add a closure when a room is unavailable for a holiday, renovation, or other reason."
            }
            action={
              activeFilters.length > 0 ? (
                <AdminClearFiltersButton onClick={clearFilters} />
              ) : canAdd && rooms.length > 0 && !adding ? (
                <Button type="button" size="sm" variant="outline" onClick={() => setAdding(true)}>
                  <Plus className="h-3.5 w-3.5" /> {translateAdminPhrase("Add closure")}
                </Button>
              ) : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm md:min-w-[700px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-5 py-3">
                    {translateAdminPhrase("Room")}
                  </th>
                  <th scope="col" className="px-4 py-3">
                    Closed
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    Reason
                  </th>
                  {canDelete ? (
                    <th scope="col" className="px-5 py-3 text-right">
                      {translateAdminPhrase("Actions")}
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((closure) => (
                  <tr key={closure.id} className="hover:bg-stone-50/80">
                    <td className="px-5 py-4">
                      <Link
                        to="/admin/booking/$roomId"
                        params={{ roomId: closure.roomId }}
                        search={{ tab: "closures" }}
                        className="font-semibold text-stone-900 hover:underline"
                      >
                        {closure.roomName}
                      </Link>
                    </td>
                    <td className="px-4 py-4 text-xs text-stone-600">
                      <p className="font-medium text-stone-900">
                        {formatAdminDateTime(closure.startsAt)}
                      </p>
                      <p className="text-stone-500">until {formatAdminDateTime(closure.endsAt)}</p>
                      {closure.description ? (
                        <p className="mt-1 text-stone-500 md:hidden">{closure.description}</p>
                      ) : null}
                    </td>
                    <td className="hidden px-4 py-4 text-stone-600 md:table-cell">
                      {closure.description || "-"}
                    </td>
                    {canDelete ? (
                      <td className="px-5 py-4">
                        <div className="flex justify-end">
                          <AdminDeleteAction
                            layout="inline"
                            label="Delete"
                            confirmLabel="Confirm"
                            prompt="Delete?"
                            disabled={deletingId !== null}
                            onConfirm={() => removeClosure(closure.id)}
                          />
                        </div>
                      </td>
                    ) : null}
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
          itemLabel="closures"
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
