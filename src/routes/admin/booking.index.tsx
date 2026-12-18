import { createFileRoute, getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { CalendarDays, Check, Copy, Plus, Search } from "lucide-react";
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
import { minutesToTimeValue } from "@/features/booking/BookingRoomFields";
import { BookingSectionNav } from "@/features/booking/BookingSectionNav";
import { listBookableRoomsAdminPageFn } from "@/features/booking/server-fns";

type BookingRoomsSearch = {
  q?: string;
  active?: "active" | "inactive";
  page?: number;
};

const bookingRouteApi = getRouteApi("/admin/booking");

export const Route = createFileRoute("/admin/booking/")({
  validateSearch: (search: Record<string, unknown>): BookingRoomsSearch => {
    const out: BookingRoomsSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (search.active === "active" || search.active === "inactive") out.active = search.active;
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
    active: search.active ?? "all",
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    const canViewRooms =
      permissions.has("booking.room.view") || permissions.has("booking.closure.view");
    if (!canViewRooms) return null;
    const page = await listBookableRoomsAdminPageFn({ data: { ...deps, pageSize: 25 } });
    return {
      directory: page.directory,
      canViewClosures: page.canViewClosures,
      canAddRoom: permissions.has("booking.room.add"),
    };
  },
  component: AdminBookingRoomsPage,
});

function roomHours(room: {
  bookableFromMinutes: number | null;
  bookableUntilMinutes: number | null;
}) {
  if (room.bookableFromMinutes === null || room.bookableUntilMinutes === null) return "Any time";
  return `${minutesToTimeValue(room.bookableFromMinutes)} to ${minutesToTimeValue(room.bookableUntilMinutes)}`;
}

function AdminBookingRoomsPage() {
  const data = Route.useLoaderData();
  const bookingAccess = bookingRouteApi.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const [queryInput, setQueryInput] = React.useState(search.q ?? "");
  const [copiedRoomId, setCopiedRoomId] = React.useState<string | null>(null);

  React.useEffect(() => {
    setQueryInput(search.q ?? "");
  }, [search.q]);

  async function copyRoomCode(roomId: string, code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedRoomId(roomId);
      window.setTimeout(() => {
        setCopiedRoomId((current) => (current === roomId ? null : current));
      }, 2000);
    } catch {
      // Clipboard access can be unavailable in restricted contexts.
    }
  }

  if (!data) {
    return (
      <div className="admin-section p-5">
        <p className="text-sm text-stone-600">You do not have permission to view rooms.</p>
      </div>
    );
  }

  const { directory, canViewClosures, canAddRoom } = data;

  function updateSearch(patch: Partial<BookingRoomsSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: BookingRoomsSearch = { ...prev, ...patch };
        if (resetPage) delete next.page;
        if (!next.q) delete next.q;
        if (!next.active) delete next.active;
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
    ...(search.active
      ? [
          {
            key: "active",
            label: `Status: ${search.active === "active" ? "Active" : "Inactive"}`,
            onRemove: () => updateSearch({ active: undefined }),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Workspace"
        icon={<CalendarDays className="h-7 w-7" />}
        title="Booking"
        description="Manage bookable rooms, bookings, and public booking instructions."
        actions={
          canAddRoom ? (
            <Link to="/admin/booking/new" className="admin-primary-button">
              <Plus className="h-4 w-4" /> {translateAdminPhrase("New room")}
            </Link>
          ) : null
        }
      />
      <BookingSectionNav active="rooms" {...bookingAccess} />

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="booking-list-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="booking-list-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder="Search room name or slug"
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "room" : "rooms"}`}
        filters={
          <label className="admin-label" htmlFor="booking-list-active">
            {translateAdminPhrase("Status")}
            <select
              id="booking-list-active"
              className="admin-input h-9 py-0"
              value={search.active ?? "all"}
              onChange={(event) =>
                updateSearch({
                  active:
                    event.target.value === "active" || event.target.value === "inactive"
                      ? event.target.value
                      : undefined,
                })
              }
            >
              <option value="all">{translateAdminPhrase("All statuses")}</option>
              <option value="active">{translateAdminPhrase("Active")}</option>
              <option value="inactive">{translateAdminPhrase("Inactive")}</option>
            </select>
          </label>
        }
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      <section className="admin-section overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-sm font-semibold text-stone-900">Bookable rooms</h2>
          <p className="text-xs text-stone-500">
            Open a room to edit its details, bookable hours, and closures.
          </p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<CalendarDays className="h-5 w-5" />}
            title={
              activeFilters.length > 0 ? "No rooms match these filters" : "No bookable rooms yet"
            }
            description={
              activeFilters.length > 0
                ? "Try a different search or clear the filters."
                : "Add the rooms the board rents out, then set their hours and closures."
            }
            action={
              activeFilters.length > 0 ? (
                <AdminClearFiltersButton onClick={clearFilters} />
              ) : canAddRoom ? (
                <Link to="/admin/booking/new" className="admin-primary-button">
                  <Plus className="h-4 w-4" /> {translateAdminPhrase("New room")}
                </Link>
              ) : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm md:min-w-[720px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-5 py-3">
                    {translateAdminPhrase("Room")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    Bookable hours
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    Booking code
                  </th>
                  {canViewClosures ? (
                    <th scope="col" className="hidden px-4 py-3 md:table-cell">
                      {translateAdminPhrase("Closures")}
                    </th>
                  ) : null}
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Status")}
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    {translateAdminPhrase("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((room) => (
                  <tr
                    key={room.id}
                    className="cursor-pointer hover:bg-stone-50/80"
                    onClick={(event) =>
                      onAdminRowClick(event, () => {
                        void navigate({
                          to: "/admin/booking/$roomId",
                          params: { roomId: room.id },
                        });
                      })
                    }
                  >
                    <td className="px-5 py-4">
                      <Link
                        to="/admin/booking/$roomId"
                        params={{ roomId: room.id }}
                        className="font-semibold text-stone-900 hover:underline"
                      >
                        {room.nameSv}
                      </Link>
                      <p className="mt-0.5 font-mono text-[11px] text-stone-400">
                        /booking/{room.slug}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-stone-500 md:hidden">
                        <AdminStatusBadge tone={room.isActive ? "success" : "neutral"}>
                          {room.isActive ? "Active" : "Inactive"}
                        </AdminStatusBadge>
                        <span>{roomHours(room)}</span>
                        {room.currentCode ? (
                          <span className="inline-flex items-center gap-1 font-mono font-semibold text-stone-800">
                            {room.currentCode}
                            <button
                              type="button"
                              onClick={() => void copyRoomCode(room.id, room.currentCode ?? "")}
                              className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-sans text-[11px] font-medium text-stone-600 hover:bg-stone-200"
                              aria-label={`Copy booking code for ${room.nameSv}`}
                            >
                              {copiedRoomId === room.id ? (
                                <>
                                  <Check className="h-3 w-3 text-emerald-600" /> Copied
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3 w-3" /> Copy
                                </>
                              )}
                            </button>
                          </span>
                        ) : null}
                        {canViewClosures ? (
                          <Link
                            to="/admin/booking/$roomId"
                            params={{ roomId: room.id }}
                            className={ADMIN_COUNT_LINK_CLASS}
                          >
                            {room.closureCount} {room.closureCount === 1 ? "closure" : "closures"}
                          </Link>
                        ) : null}
                      </div>
                    </td>
                    <td className="hidden px-4 py-4 text-stone-600 md:table-cell">
                      {roomHours(room)}
                    </td>
                    <td className="hidden px-4 py-4 md:table-cell">
                      {room.currentCode ? (
                        <div className="inline-flex items-center gap-2">
                          <code className="rounded bg-stone-100 px-2 py-0.5 font-mono text-xs font-semibold tracking-widest text-stone-900">
                            {room.currentCode}
                          </code>
                          <button
                            type="button"
                            onClick={() => void copyRoomCode(room.id, room.currentCode ?? "")}
                            className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-stone-600 hover:bg-stone-200 hover:text-stone-900"
                            aria-label={`Copy booking code for ${room.nameSv}`}
                          >
                            {copiedRoomId === room.id ? (
                              <>
                                <Check className="h-3.5 w-3.5 text-emerald-600" /> Copied
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5" /> Copy
                              </>
                            )}
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-stone-400">Unavailable</span>
                      )}
                    </td>
                    {canViewClosures ? (
                      <td className="hidden px-4 py-4 text-stone-600 md:table-cell">
                        <Link
                          to="/admin/booking/$roomId"
                          params={{ roomId: room.id }}
                          className={ADMIN_COUNT_LINK_CLASS}
                          title={`View closures for ${room.nameSv}`}
                        >
                          {room.closureCount}
                        </Link>
                      </td>
                    ) : null}
                    <td className="hidden px-4 py-4 md:table-cell">
                      <AdminStatusBadge tone={room.isActive ? "success" : "neutral"}>
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            room.isActive ? "bg-emerald-500" : "bg-stone-400"
                          }`}
                        />
                        {room.isActive ? "Active" : "Inactive"}
                      </AdminStatusBadge>
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex justify-end">
                        <Link
                          to="/admin/booking/$roomId"
                          params={{ roomId: room.id }}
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
          itemLabel="rooms"
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
