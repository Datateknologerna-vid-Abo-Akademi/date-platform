import { createFileRoute, getRouteApi, Link, useNavigate, useRouter } from "@tanstack/react-router";
import { ArrowLeft, CalendarDays, RotateCcw, Search, XCircle } from "lucide-react";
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
import { BookingSectionNav } from "@/features/booking/BookingSectionNav";
import {
  adminSetBookingStatusFn,
  listBookingRoomOptionsAdminFn,
  listRoomBookingsAdminPageFn,
} from "@/features/booking/server-fns";

type BookingListSearch = {
  q?: string;
  status?: "confirmed" | "cancelled";
  roomId?: string;
  page?: number;
};

const bookingRouteApi = getRouteApi("/admin/booking");

export const Route = createFileRoute("/admin/booking/bookings/")({
  validateSearch: (search: Record<string, unknown>): BookingListSearch => {
    const out: BookingListSearch = {};
    if (typeof search.q === "string" && search.q.trim()) out.q = search.q.trim();
    if (search.status === "confirmed" || search.status === "cancelled") {
      out.status = search.status;
    }
    if (typeof search.roomId === "string" && search.roomId.trim()) {
      out.roomId = search.roomId.trim();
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
    roomId: search.roomId,
    page: search.page ?? 1,
  }),
  loader: async ({ deps, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("booking.booking.view")) return null;
    const [directory, rooms] = await Promise.all([
      listRoomBookingsAdminPageFn({ data: { ...deps, pageSize: 25 } }),
      listBookingRoomOptionsAdminFn(),
    ]);
    return { directory, rooms, canChange: permissions.has("booking.booking.change") };
  },
  component: AdminBookingListPage,
});

function AdminBookingListPage() {
  const data = Route.useLoaderData();
  const bookingAccess = bookingRouteApi.useLoaderData();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const router = useRouter();
  const [queryInput, setQueryInput] = React.useState(search.q ?? "");
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [confirmCancelId, setConfirmCancelId] = React.useState<string | null>(null);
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
        <p className="text-sm text-stone-600">You do not have permission to view bookings.</p>
      </div>
    );
  }

  const { directory, rooms, canChange } = data;

  async function setStatus(bookingId: string, status: "confirmed" | "cancelled") {
    setNotice(null);
    setBusyId(bookingId);
    try {
      const result = await adminSetBookingStatusFn({ data: { bookingId, status } });
      if (!result.ok) {
        setNotice({
          tone: "error",
          message:
            result.code === "overlap_conflict"
              ? "Cannot restore booking because another booking overlaps this time slot."
              : result.code === "room_closed"
                ? "Cannot restore booking while the room is closed for this time slot."
                : "Could not update the booking status.",
        });
        return;
      }
      setConfirmCancelId(null);
      await router.invalidate();
      setNotice({
        tone: "success",
        message: status === "cancelled" ? "Booking cancelled." : "Booking restored.",
      });
    } catch {
      setNotice({ tone: "error", message: "Could not update the booking status." });
    } finally {
      setBusyId(null);
    }
  }

  function updateSearch(patch: Partial<BookingListSearch>, resetPage = true) {
    void navigate({
      search: (prev) => {
        const next: BookingListSearch = { ...prev, ...patch };
        if (resetPage) delete next.page;
        if (!next.q) delete next.q;
        if (!next.status) delete next.status;
        if (!next.roomId) delete next.roomId;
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

  const roomName = (id: string) => rooms.find((room) => room.id === id)?.nameSv ?? "Room";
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
            label: `Status: ${search.status === "confirmed" ? "Confirmed" : "Cancelled"}`,
            onRemove: () => updateSearch({ status: undefined }),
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
  ];

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Booking"
        icon={<CalendarDays className="h-7 w-7" />}
        title="Bookings"
        description="Review room bookings, resolve overlaps, and cancel or restore reservations."
        back={
          <Link
            to="/admin/booking"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("Booking")}
          </Link>
        }
      />
      <BookingSectionNav active="bookings" {...bookingAccess} />

      {notice ? (
        <AdminNotice tone={notice.tone} onDismiss={() => setNotice(null)}>
          {notice.message}
        </AdminNotice>
      ) : null}

      <AdminFilterBar
        search={
          <form onSubmit={submitSearch} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="booking-search">
              {translateAdminPhrase("Search")}
            </label>
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-stone-400" />
              <Input
                id="booking-search"
                value={queryInput}
                onChange={(event) => setQueryInput(event.target.value)}
                placeholder="Search title, booker, email, or room"
                className="pl-8"
              />
            </div>
            <AdminSearchButton />
          </form>
        }
        resultSummary={`${directory.totalCount} ${directory.totalCount === 1 ? "booking" : "bookings"}`}
        filters={
          <>
            <label className="admin-label" htmlFor="booking-filter-status">
              {translateAdminPhrase("Status")}
              <select
                id="booking-filter-status"
                className="admin-input h-9 py-0"
                value={search.status ?? "all"}
                onChange={(event) =>
                  updateSearch({
                    status:
                      event.target.value === "confirmed" || event.target.value === "cancelled"
                        ? event.target.value
                        : undefined,
                  })
                }
              >
                <option value="all">{translateAdminPhrase("All statuses")}</option>
                <option value="confirmed">Confirmed</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </label>
            <label className="admin-label" htmlFor="booking-filter-room">
              {translateAdminPhrase("Room")}
              <select
                id="booking-filter-room"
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
          </>
        }
        activeFilters={activeFilters}
        onClearFilters={clearFilters}
      />

      <section className="admin-section overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-sm font-semibold text-stone-900">
            {translateAdminPhrase("All bookings")}
          </h2>
          <p className="text-xs text-stone-500">
            Open a booking to edit its room, contact details, time window, and status.
          </p>
        </div>

        {directory.items.length === 0 ? (
          <AdminEmptyState
            icon={<CalendarDays className="h-5 w-5" />}
            title={activeFilters.length > 0 ? "No bookings match these filters" : "No bookings yet"}
            description={
              activeFilters.length > 0
                ? "Try a different search or clear the filters."
                : "Bookings made through the public room pages will appear here."
            }
            action={
              activeFilters.length > 0 ? <AdminClearFiltersButton onClick={clearFilters} /> : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm md:min-w-[800px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-[10px] font-semibold tracking-[0.14em] text-stone-500 uppercase">
                  <th scope="col" className="px-5 py-3">
                    {translateAdminPhrase("Booking")}
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    Booker
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    Window
                  </th>
                  <th scope="col" className="hidden px-4 py-3 md:table-cell">
                    {translateAdminPhrase("Status")}
                  </th>
                  <th scope="col" className="px-5 py-3 text-right">
                    {translateAdminPhrase("Actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {directory.items.map((booking) => (
                  <tr
                    key={booking.id}
                    className="cursor-pointer hover:bg-stone-50/80"
                    onClick={(event) =>
                      onAdminRowClick(event, () => {
                        void navigate({
                          to: "/admin/booking/bookings/$bookingId",
                          params: { bookingId: booking.id },
                        });
                      })
                    }
                  >
                    <td className="px-5 py-4">
                      <Link
                        to="/admin/booking/bookings/$bookingId"
                        params={{ bookingId: booking.id }}
                        className="font-semibold text-stone-900 hover:underline"
                      >
                        {booking.title || booking.bookerName}
                      </Link>
                      <p className="mt-0.5 text-xs text-stone-500">{booking.roomName}</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-stone-500 md:hidden">
                        <AdminStatusBadge
                          tone={booking.status === "cancelled" ? "neutral" : "success"}
                        >
                          {booking.status === "cancelled" ? "Cancelled" : "Confirmed"}
                        </AdminStatusBadge>
                        <span>{booking.bookerName}</span>
                        <span>
                          {formatAdminDateTime(booking.startsAt)} -{" "}
                          {formatAdminDateTime(booking.endsAt)}
                        </span>
                      </div>
                    </td>
                    <td className="hidden px-4 py-4 md:table-cell">
                      <p className="text-stone-700">{booking.bookerName}</p>
                      <p className="text-xs text-stone-500">{booking.bookerEmail}</p>
                    </td>
                    <td className="hidden px-4 py-4 text-xs text-stone-600 md:table-cell">
                      <p>{formatAdminDateTime(booking.startsAt)}</p>
                      <p className="text-stone-500">until {formatAdminDateTime(booking.endsAt)}</p>
                    </td>
                    <td className="hidden px-4 py-4 md:table-cell">
                      <AdminStatusBadge
                        tone={booking.status === "cancelled" ? "neutral" : "success"}
                      >
                        {booking.status === "cancelled" ? "Cancelled" : "Confirmed"}
                      </AdminStatusBadge>
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {canChange ? (
                          booking.status === "cancelled" ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={busyId === booking.id}
                              onClick={() => void setStatus(booking.id, "confirmed")}
                            >
                              <RotateCcw className="h-3.5 w-3.5" /> Restore
                            </Button>
                          ) : confirmCancelId === booking.id ? (
                            <>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="border-red-300 text-red-700 hover:bg-red-50"
                                disabled={busyId === booking.id}
                                onClick={() => void setStatus(booking.id, "cancelled")}
                              >
                                Confirm cancel
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={busyId === booking.id}
                                onClick={() => setConfirmCancelId(null)}
                              >
                                {translateAdminPhrase("Cancel")}
                              </Button>
                            </>
                          ) : (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="text-red-700 hover:bg-red-50"
                              disabled={busyId === booking.id}
                              onClick={() => setConfirmCancelId(booking.id)}
                            >
                              <XCircle className="h-3.5 w-3.5" /> Cancel
                            </Button>
                          )
                        ) : null}
                        <Link
                          to="/admin/booking/bookings/$bookingId"
                          params={{ bookingId: booking.id }}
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
          itemLabel="bookings"
          onPrevious={() => updateSearch({ page: directory.page - 1 }, false)}
          onNext={() => updateSearch({ page: directory.page + 1 }, false)}
        />
      </section>
    </div>
  );
}
