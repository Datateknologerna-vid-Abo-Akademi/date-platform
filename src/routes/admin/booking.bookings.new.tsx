import { createFileRoute, getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { CalendarDays } from "lucide-react";
import * as React from "react";
import { AdminAccessDenied, AdminBackLink } from "@/components/admin/admin-chrome";
import { BookingSectionNav } from "@/components/admin/admin-section-navs";
import { AdminNotice, AdminPageHeader, AdminSection } from "@/components/admin/admin-ui";
import { useAdminFormAction } from "@/components/admin/use-admin-form-action";
import { DateTimePicker } from "@/components/forms/date-time-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { translateAdminPhrase } from "@/features/admin/copy";
import {
  adminCreateRoomBookingFn,
  listClosureRoomOptionsAdminFn,
} from "@/features/booking/admin-bookings-server-fns";
import { helsinkiLocalToIso } from "@/platform/i18n/helsinki-time";

const bookingRouteApi = getRouteApi("/admin/booking");

export const Route = createFileRoute("/admin/booking/bookings/new")({
  loader: async ({ context }) => {
    const permissions = new Set(context.adminAccess.permissions);
    if (!permissions.has("booking.booking.change")) return null;
    const rooms = await listClosureRoomOptionsAdminFn();
    return { rooms };
  },
  component: AdminBookingNewPage,
});

function AdminBookingNewPage() {
  const data = Route.useLoaderData();
  const bookingAccess = bookingRouteApi.useLoaderData();
  const navigate = useNavigate();
  const [roomId, setRoomId] = React.useState(() => data?.rooms[0]?.id ?? "");
  const [title, setTitle] = React.useState("");
  const [status, setStatus] = React.useState<"confirmed" | "cancelled">("confirmed");
  const [bookerName, setBookerName] = React.useState("");
  const [bookerEmail, setBookerEmail] = React.useState("");
  const [purpose, setPurpose] = React.useState("");
  const [startsAt, setStartsAt] = React.useState("");
  const [endsAt, setEndsAt] = React.useState("");
  const { notice, setNotice, error, setError, busy, run } = useAdminFormAction();

  if (!data) {
    return (
      <AdminAccessDenied
        eyebrow="Booking"
        icon={<CalendarDays className="h-7 w-7" />}
        title="New booking"
        back={<AdminBackLink to="/admin/booking/bookings" label="All bookings" />}
        message="You do not have permission to create bookings."
      />
    );
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setError(null);
    if (!roomId) {
      setError("Choose a room.");
      return;
    }
    if (!startsAt || !endsAt) {
      setError("Enter both the start and end time.");
      return;
    }
    const startsAtIso = helsinkiLocalToIso(startsAt);
    const endsAtIso = helsinkiLocalToIso(endsAt);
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
        const result = await adminCreateRoomBookingFn({
          data: {
            roomId,
            title,
            bookerName,
            bookerEmail,
            purpose,
            startsAt: startsAtIso,
            endsAt: endsAtIso,
            status,
          },
        });
        if (!result.ok) {
          setError(
            result.code === "overlap_conflict"
              ? "Cannot create booking: another active booking overlaps this time slot."
              : result.code === "room_closed"
                ? "Cannot create booking: the room is closed during this time slot."
                : result.code === "room_not_found"
                  ? "The selected room could not be found."
                  : "End time must be after start time.",
          );
          return;
        }
        if (bookingAccess.canViewBookings) {
          await navigate({
            to: "/admin/booking/bookings/$bookingId",
            params: { bookingId: result.id },
          });
          return;
        }
        setTitle("");
        setBookerName("");
        setBookerEmail("");
        setPurpose("");
        setStartsAt("");
        setEndsAt("");
        setStatus("confirmed");
        setNotice({ tone: "success", message: "Booking saved." });
      },
      { errorMessage: "Could not create booking." },
    );
  }

  return (
    <div className="space-y-5">
      <AdminPageHeader
        eyebrow="Booking"
        icon={<CalendarDays className="h-7 w-7" />}
        title="New booking"
        description="Create a room booking directly from the admin panel."
        back={<AdminBackLink to="/admin/booking/bookings" label="All bookings" />}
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

      {data.rooms.length === 0 ? (
        <AdminNotice tone="info">
          Create a bookable room before adding bookings manually.
        </AdminNotice>
      ) : (
        <form onSubmit={submit}>
          <AdminSection
            icon={<CalendarDays className="h-4 w-4" />}
            title="Booking details"
            description="Room, contact details, time window, and status."
            footer={
              <div className="ml-auto flex gap-2">
                <Link to="/admin/booking/bookings" className="admin-secondary-button">
                  {translateAdminPhrase("Cancel")}
                </Link>
                <Button type="submit" disabled={busy}>
                  {busy
                    ? translateAdminPhrase("Creating...")
                    : translateAdminPhrase("Create booking")}
                </Button>
              </div>
            }
          >
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <label className="admin-label" htmlFor="new-booking-room">
                {translateAdminPhrase("Room")}
                <select
                  id="new-booking-room"
                  className="admin-input"
                  value={roomId}
                  onChange={(event) => setRoomId(event.target.value)}
                  required
                >
                  {data.rooms.map((room) => (
                    <option key={room.id} value={room.id}>
                      {room.nameSv}
                    </option>
                  ))}
                </select>
              </label>
              <label className="admin-label" htmlFor="new-booking-title">
                {translateAdminPhrase("Title")}
                <Input
                  id="new-booking-title"
                  maxLength={120}
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                />
              </label>
              <label className="admin-label" htmlFor="new-booking-status">
                {translateAdminPhrase("Status")}
                <select
                  id="new-booking-status"
                  className="admin-input"
                  value={status}
                  onChange={(event) =>
                    setStatus(event.target.value === "cancelled" ? "cancelled" : "confirmed")
                  }
                >
                  <option value="confirmed">Confirmed</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </label>
              <label className="admin-label" htmlFor="new-booking-booker-name">
                Booker name
                <Input
                  id="new-booking-booker-name"
                  required
                  maxLength={255}
                  value={bookerName}
                  onChange={(event) => setBookerName(event.target.value)}
                />
              </label>
              <label className="admin-label" htmlFor="new-booking-booker-email">
                Booker email
                <Input
                  id="new-booking-booker-email"
                  type="email"
                  required
                  value={bookerEmail}
                  onChange={(event) => setBookerEmail(event.target.value)}
                />
              </label>
              <label className="admin-label" htmlFor="new-booking-purpose">
                {translateAdminPhrase("Description")}
                <Input
                  id="new-booking-purpose"
                  maxLength={400}
                  value={purpose}
                  onChange={(event) => setPurpose(event.target.value)}
                />
              </label>
              <label className="admin-label" htmlFor="new-booking-starts-at">
                {translateAdminPhrase("Starts")}
                <DateTimePicker
                  variant="admin"
                  id="new-booking-starts-at"
                  value={startsAt}
                  onChange={setStartsAt}
                  required
                />
              </label>
              <label className="admin-label" htmlFor="new-booking-ends-at">
                {translateAdminPhrase("Ends")}
                <DateTimePicker
                  variant="admin"
                  id="new-booking-ends-at"
                  value={endsAt}
                  onChange={setEndsAt}
                  required
                />
              </label>
            </div>
          </AdminSection>
        </form>
      )}
    </div>
  );
}
