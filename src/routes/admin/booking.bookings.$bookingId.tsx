import {
  createFileRoute,
  getRouteApi,
  Link,
  notFound,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { CalendarDays } from "lucide-react";
import * as React from "react";
import {
  AdminAccessDenied,
  AdminBackLink,
  createAdminNotFound,
} from "@/components/admin/admin-chrome";
import { formatAdminDateTime, toAdminDateTimeInput } from "@/components/admin/admin-format";
import { BookingSectionNav } from "@/components/admin/admin-section-navs";
import {
  AdminDangerZone,
  AdminDeleteAction,
  AdminNotice,
  AdminPageHeader,
  AdminSection,
  AdminStatusBadge,
} from "@/components/admin/admin-ui";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { DateTimePicker } from "@/components/forms/date-time-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import { adminDeleteRoomBookingFn } from "@/features/booking/admin-bookings-server-fns";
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
  notFoundComponent: createAdminNotFound({
    title: "Booking not found",
    description: "This booking may have been removed or the link is out of date.",
    backTo: "/admin/booking/bookings",
    backLabel: "All bookings",
  }),
});

function AdminBookingDetailPage() {
  const data = Route.useLoaderData();
  if (!data) {
    return (
      <AdminAccessDenied
        eyebrow="Booking"
        icon={<CalendarDays className="h-7 w-7" />}
        title="Booking"
        back={<AdminBackLink to="/admin/booking/bookings" label="All bookings" />}
        message="You do not have permission to view bookings."
      />
    );
  }
  return <BookingDetailView data={data} />;
}

function BookingDetailView({ data }: { data: BookingDetailData }) {
  const { booking, rooms, permissions } = data;
  const bookingAccess = bookingRouteApi.useLoaderData();
  const router = useRouter();
  const navigate = useNavigate();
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
  const { notice, setNotice, error, setError, busy, run } = useAdminFormAction({
    invalidate: () => router.invalidate(),
  });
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
    await run(
      async () => {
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
          return false;
        }
        return true;
      },
      {
        invalidate: true,
        successMessage: (ok) => (ok ? "Booking saved." : null),
        errorMessage: "Could not save booking changes.",
      },
    );
  }

  async function setStatus(status: "confirmed" | "cancelled") {
    setStatusBusy(true);
    await run(
      async () => {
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
          return false;
        }
        patchDraft({ status });
        return true;
      },
      {
        trackBusy: false,
        invalidate: true,
        successMessage: (ok) =>
          ok ? (status === "cancelled" ? "Booking cancelled." : "Booking restored.") : null,
        errorMessage: "Could not update booking status.",
        onAfter: () => setStatusBusy(false),
      },
    );
  }

  async function deleteBooking() {
    await run(
      async () => {
        const result = await adminDeleteRoomBookingFn({ data: { bookingId: booking.id } });
        if (!result.ok) {
          setError("Booking not found.");
          return;
        }
        await navigate({ to: "/admin/booking/bookings" });
      },
      { errorMessage: "Could not delete booking." },
    );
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
        back={<AdminBackLink to="/admin/booking/bookings" label="All bookings" />}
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

      {permissions.canChangeBooking ? (
        <AdminDangerZone
          description="Permanently delete this booking record instead of keeping it as cancelled."
          action={
            <AdminDeleteAction
              label="Delete booking"
              confirmLabel="Delete booking"
              prompt="Permanently delete this booking? This cannot be undone."
              disabled={busy || statusBusy}
              onConfirm={deleteBooking}
            />
          }
        />
      ) : null}
    </div>
  );
}
