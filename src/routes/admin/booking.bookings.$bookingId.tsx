import { createFileRoute, getRouteApi, Link, notFound, useRouter } from "@tanstack/react-router";
import { ArrowLeft, CalendarDays } from "lucide-react";
import * as React from "react";
import { formatAdminDateTime, toAdminDateTimeInput } from "@/components/admin/admin-format";
import {
  AdminNotice,
  AdminPageHeader,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { DateTimePicker } from "@/components/forms/date-time-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { BookingSectionNav } from "@/features/booking/BookingSectionNav";
import {
  adminSetBookingStatusFn,
  adminUpdateRoomBookingFn,
  getRoomBookingAdminFn,
} from "@/features/booking/server-fns";
import { helsinkiLocalToIso } from "@/platform/i18n/helsinki-time";

const bookingRouteApi = getRouteApi("/admin/booking");

type BookingAdminData = NonNullable<Awaited<ReturnType<typeof getRoomBookingAdminFn>>>;
type BookingDetailData = BookingAdminData & {
  permissions: { canChangeBooking: boolean };
};

export const Route = createFileRoute("/admin/booking/bookings/$bookingId")({
  remountDeps: ({ params }) => params,
  loader: async ({ params, context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("booking.booking.view")) return null;
    const data = await getRoomBookingAdminFn({ data: { bookingId: params.bookingId } });
    if (!data) throw notFound();
    return {
      ...data,
      permissions: {
        canChangeBooking: permissions.has("booking.booking.change"),
      },
    };
  },
  component: AdminBookingDetailPage,
  notFoundComponent: BookingNotFound,
});

function BookingNotFound() {
  return (
    <div className="admin-section p-8 text-center">
      <p className="text-sm font-semibold text-stone-900">Booking not found</p>
      <p className="mt-1 text-xs text-stone-500">
        This booking may have been removed or the link is out of date.
      </p>
      <Link to="/admin/booking/bookings" className="admin-secondary-button mt-4">
        <ArrowLeft className="h-4 w-4" /> {translateAdminPhrase("All bookings")}
      </Link>
    </div>
  );
}

function AdminBookingDetailPage() {
  const data = Route.useLoaderData();
  if (!data) {
    return (
      <div className="space-y-5">
        <AdminPageHeader
          eyebrow="Booking"
          icon={<CalendarDays className="h-7 w-7" />}
          title="Booking"
          back={
            <Link
              to="/admin/booking/bookings"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All bookings")}
            </Link>
          }
        />
        <AdminNotice tone="error">You do not have permission to view bookings.</AdminNotice>
      </div>
    );
  }
  return <BookingDetailView data={data} />;
}

function BookingDetailView({ data }: { data: BookingDetailData }) {
  const { booking, rooms, permissions } = data;
  const bookingAccess = bookingRouteApi.useLoaderData();
  const router = useRouter();
  const [draft, setDraft] = React.useState(() => ({
    roomId: booking.roomId,
    title: booking.title,
    bookerName: booking.bookerName,
    bookerEmail: booking.bookerEmail,
    purpose: booking.purpose,
    startsAt: toAdminDateTimeInput(booking.startsAt),
    endsAt: toAdminDateTimeInput(booking.endsAt),
    status: booking.status === "cancelled" ? ("cancelled" as const) : ("confirmed" as const),
  }));
  const [notice, setNotice] = React.useState<{
    tone: "success" | "error";
    message: string;
  } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [statusBusy, setStatusBusy] = React.useState(false);
  const confirmed = booking.status !== "cancelled";

  function patchDraft(patch: Partial<typeof draft>) {
    setDraft((current) => ({ ...current, ...patch }));
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setError(null);
    if (!draft.startsAt || !draft.endsAt) {
      setError("Enter both the start and end time.");
      return;
    }
    const startsAtIso = helsinkiLocalToIso(draft.startsAt);
    const endsAtIso = helsinkiLocalToIso(draft.endsAt);
    if (
      !startsAtIso ||
      !endsAtIso ||
      new Date(endsAtIso).getTime() <= new Date(startsAtIso).getTime()
    ) {
      setError("End time must be after start time.");
      return;
    }
    setBusy(true);
    try {
      const result = await adminUpdateRoomBookingFn({
        data: {
          bookingId: booking.id,
          roomId: draft.roomId,
          title: draft.title,
          bookerName: draft.bookerName,
          bookerEmail: draft.bookerEmail,
          purpose: draft.purpose,
          startsAt: startsAtIso,
          endsAt: endsAtIso,
          status: draft.status,
        },
      });
      if (!result.ok) {
        setError(
          result.code === "overlap_conflict"
            ? "Cannot save booking: another active booking overlaps this time slot."
            : result.code === "room_closed"
              ? "Cannot save booking: the room is closed during this time slot."
              : result.code === "invalid_window"
                ? "End time must be after start time."
                : "Could not save booking changes.",
        );
        return;
      }
      await router.invalidate();
      setNotice({ tone: "success", message: "Booking saved." });
    } catch {
      setError("Could not save booking changes.");
    } finally {
      setBusy(false);
    }
  }

  async function setStatus(status: "confirmed" | "cancelled") {
    setNotice(null);
    setError(null);
    setStatusBusy(true);
    try {
      const result = await adminSetBookingStatusFn({
        data: { bookingId: booking.id, status },
      });
      if (!result.ok) {
        setError(
          result.code === "overlap_conflict"
            ? "Cannot restore booking: another active booking now overlaps this time slot."
            : result.code === "room_closed"
              ? "Cannot restore booking: the room is closed during this time slot."
              : "Could not update booking status.",
        );
        return;
      }
      patchDraft({ status });
      await router.invalidate();
      setNotice({
        tone: "success",
        message: status === "cancelled" ? "Booking cancelled." : "Booking restored.",
      });
    } catch {
      setError("Could not update booking status.");
    } finally {
      setStatusBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Booking"
        icon={<CalendarDays className="h-7 w-7" />}
        title={booking.title || booking.bookerName}
        badge={
          <AdminStatusBadge tone={confirmed ? "success" : "neutral"}>
            <span
              className={`h-1.5 w-1.5 rounded-full ${confirmed ? "bg-emerald-500" : "bg-stone-400"}`}
            />
            {confirmed ? "Confirmed" : "Cancelled"}
          </AdminStatusBadge>
        }
        description={`${booking.roomName} · ${formatAdminDateTime(booking.startsAt)} until ${formatAdminDateTime(booking.endsAt)}`}
        back={
          <Link
            to="/admin/booking/bookings"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-stone-500 hover:text-stone-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> {translateAdminPhrase("All bookings")}
          </Link>
        }
        actions={
          permissions.canChangeBooking ? (
            <Button
              type="button"
              variant="outline"
              disabled={statusBusy}
              onClick={() => void setStatus(confirmed ? "cancelled" : "confirmed")}
            >
              {statusBusy ? "Updating..." : confirmed ? "Cancel booking" : "Restore booking"}
            </Button>
          ) : null
        }
      />
      <BookingSectionNav active="bookings" {...bookingAccess} />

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
      {!permissions.canChangeBooking ? (
        <AdminNotice tone="info">
          You have view access only. Ask a staff member with booking change permission to edit this
          booking.
        </AdminNotice>
      ) : null}

      <form onSubmit={save}>
        <AdminSection
          icon={<CalendarDays className="h-4 w-4" />}
          title="Booking details"
          description="Room, contact details, time window, and status."
          footer={
            <div className="ml-auto flex gap-2">
              <Link to="/admin/booking/bookings" className="admin-secondary-button">
                {permissions.canChangeBooking ? "Cancel" : "Back to bookings"}
              </Link>
              {permissions.canChangeBooking ? (
                <Button type="submit" disabled={busy || statusBusy}>
                  {busy ? "Saving..." : "Save booking"}
                </Button>
              ) : null}
            </div>
          }
        >
          <fieldset disabled={!permissions.canChangeBooking} className="min-w-0">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <label className="admin-label" htmlFor="booking-room">
                {translateAdminPhrase("Room")}
                <select
                  id="booking-room"
                  className="admin-input"
                  value={draft.roomId}
                  onChange={(event) => patchDraft({ roomId: event.target.value })}
                >
                  {rooms.map((room) => (
                    <option key={room.id} value={room.id}>
                      {room.nameSv}
                    </option>
                  ))}
                </select>
              </label>
              <label className="admin-label" htmlFor="booking-title">
                {translateAdminPhrase("Title")}
                <Input
                  id="booking-title"
                  maxLength={120}
                  value={draft.title}
                  onChange={(event) => patchDraft({ title: event.target.value })}
                />
              </label>
              <label className="admin-label" htmlFor="booking-status">
                {translateAdminPhrase("Status")}
                <select
                  id="booking-status"
                  className="admin-input"
                  value={draft.status}
                  onChange={(event) =>
                    patchDraft({
                      status: event.target.value === "cancelled" ? "cancelled" : "confirmed",
                    })
                  }
                >
                  <option value="confirmed">Confirmed</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </label>
              <label className="admin-label" htmlFor="booking-booker-name">
                Booker name
                <Input
                  id="booking-booker-name"
                  required
                  maxLength={255}
                  value={draft.bookerName}
                  onChange={(event) => patchDraft({ bookerName: event.target.value })}
                />
              </label>
              <label className="admin-label" htmlFor="booking-booker-email">
                Booker email
                <Input
                  id="booking-booker-email"
                  type="email"
                  required
                  value={draft.bookerEmail}
                  onChange={(event) => patchDraft({ bookerEmail: event.target.value })}
                />
              </label>
              <label className="admin-label" htmlFor="booking-purpose">
                {translateAdminPhrase("Description")}
                <Input
                  id="booking-purpose"
                  maxLength={400}
                  value={draft.purpose}
                  onChange={(event) => patchDraft({ purpose: event.target.value })}
                />
              </label>
              <label className="admin-label" htmlFor="booking-starts-at">
                {translateAdminPhrase("Starts")}
                <DateTimePicker
                  variant="admin"
                  id="booking-starts-at"
                  value={draft.startsAt}
                  onChange={(startsAt) => patchDraft({ startsAt })}
                  required
                />
              </label>
              <label className="admin-label" htmlFor="booking-ends-at">
                {translateAdminPhrase("Ends")}
                <DateTimePicker
                  variant="admin"
                  id="booking-ends-at"
                  value={draft.endsAt}
                  onChange={(endsAt) => patchDraft({ endsAt })}
                  required
                />
              </label>
            </div>
          </fieldset>
        </AdminSection>
      </form>
    </div>
  );
}
