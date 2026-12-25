import {
  createFileRoute,
  getRouteApi,
  Link,
  notFound,
  redirect,
  useRouter,
} from "@tanstack/react-router";
import { ArrowLeft, CalendarDays, Pencil, Trash2 } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { BookingBoardContact } from "@/features/booking/BookingBoardContact";
import { bookingFormError } from "@/features/booking/form-errors";
import {
  cancelMyBookingFn,
  listMyBookingsFn,
  updateMyBookingFn,
} from "@/features/booking/server-fns";
import {
  BookingTimeRangeFields,
  bookingRangeFromIso,
  bookingRangeLocals,
} from "@/features/booking/time-range";
import { formatBookingRange } from "@/features/booking/time-range-helpers";
import { m } from "@/paraglide/messages";
import { getActiveLocale } from "@/platform/i18n";
import { helsinkiLocalToIso } from "@/platform/i18n/helsinki-time";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

const rootRouteApi = getRouteApi("__root__");

export const Route = createFileRoute("/booking/mine")({
  beforeLoad: async ({ location }) => {
    const result = await listMyBookingsFn().catch(() => null);
    if (!result) {
      throw redirect({ to: "/login", search: { redirect: location.pathname } });
    }
    if (!result.enabled) throw notFound();
    return { bookings: result.bookings };
  },
  loader: async ({ context }) => ({ bookings: context.bookings, nowMs: Date.now() }),
  head: ({ matches }) =>
    buildLocalizedRouteHead(
      { sv: "Mina bokningar", en: "My bookings", fi: "Omat varaukset" },
      matches,
      { noIndex: true },
    ),
  component: MyBookingsPage,
});

type Booking = Awaited<ReturnType<typeof listMyBookingsFn>>["bookings"][number];

function MyBookingsPage() {
  const { association } = rootRouteApi.useLoaderData();
  const { bookings, nowMs } = Route.useLoaderData();

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <Link
        to="/booking"
        className="inline-flex items-center gap-1 text-sm font-medium text-[var(--assoc-canvas-link,var(--assoc-link))] hover:underline"
      >
        <ArrowLeft className="h-4 w-4" />
        {m.booking_all()}
      </Link>

      <div className="border-b-2 border-[var(--border)] pb-3">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <CalendarDays className="h-6 w-6" />
          {m.booking_my_bookings()}
        </h1>
      </div>

      {bookings.length === 0 ? (
        <p className="rounded-md border border-dashed border-[var(--border)] bg-[var(--muted)] py-12 text-center text-sm text-[var(--muted-foreground)]">
          {m.booking_no_own()}
        </p>
      ) : (
        <div className="space-y-4">
          {bookings.map((booking) => (
            <BookingCard key={booking.id} booking={booking} nowMs={nowMs} />
          ))}
        </div>
      )}

      <BookingBoardContact email={association.email} />
    </div>
  );
}

function BookingCard({ booking, nowMs }: { booking: Booking; nowMs: number }) {
  const router = useRouter();
  const [editing, setEditing] = React.useState(false);
  const [confirming, setConfirming] = React.useState(false);
  const [title, setTitle] = React.useState(booking.title);
  const [purpose, setPurpose] = React.useState(booking.purpose);
  const [range, setRange] = React.useState(() =>
    bookingRangeFromIso(booking.startsAt, booking.endsAt),
  );
  const [message, setMessage] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const hasBookableHours =
    booking.bookableFromMinutes !== null && booking.bookableUntilMinutes !== null;
  const started = new Date(booking.startsAt).getTime() <= nowMs;

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    const { startsAtLocal, endsAtLocal } = bookingRangeLocals(range);
    if (!startsAtLocal || !endsAtLocal) {
      setError(m.booking_pick());
      return;
    }
    const startsAtIso = helsinkiLocalToIso(startsAtLocal);
    const endsAtIso = helsinkiLocalToIso(endsAtLocal);
    if (new Date(endsAtIso).getTime() <= new Date(startsAtIso).getTime()) {
      setError(m.booking_end_error());
      return;
    }
    setBusy(true);
    try {
      const result = await updateMyBookingFn({
        data: {
          bookingId: booking.id,
          title,
          purpose,
          startsAt: startsAtIso,
          endsAt: endsAtIso,
        },
      });
      if (!result.ok) {
        setError(bookingFormError(result.code));
        return;
      }
      setEditing(false);
      setMessage(m.booking_updated());
      await router.invalidate();
    } catch {
      setError(m.booking_update_error());
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    setError(null);
    setMessage(null);
    setBusy(true);
    try {
      const result = await cancelMyBookingFn({ data: { bookingId: booking.id } });
      if (!result.ok) {
        setError(m.booking_cancel_error());
        return;
      }
      await router.invalidate();
    } catch {
      setError(m.booking_cancel_error());
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <CardTitle className="break-words text-base">
            {booking.title || m.booking_blank()}
          </CardTitle>
          <CardDescription>
            {booking.roomName} ·{" "}
            {formatBookingRange(
              new Date(booking.startsAt),
              new Date(booking.endsAt),
              getActiveLocale(),
            )}
          </CardDescription>
        </div>
        <div className="flex shrink-0 gap-1">
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-label={m.booking_edit()}
            disabled={busy}
            onClick={() => {
              setEditing(!editing);
              setConfirming(false);
            }}
          >
            <Pencil className="h-3.5 w-3.5" />
          </Button>
          <Button
            type="button"
            size="sm"
            variant={confirming ? "destructive" : "outline"}
            aria-label={m.booking_cancel()}
            disabled={busy}
            onClick={() => (confirming ? cancel() : setConfirming(true))}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {confirming ? (
          <p className="text-sm font-medium text-[var(--destructive)]">{m.booking_again()}</p>
        ) : null}
        {message ? (
          <p role="status" className="text-sm font-medium text-[var(--success)]">
            {message}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm font-medium text-[var(--destructive)]">
            {error}
          </p>
        ) : null}
        {editing ? (
          <form onSubmit={save} className="space-y-3">
            <div className="space-y-1.5">
              <label htmlFor={`title-${booking.id}`} className="text-sm font-medium">
                {m.booking_subject()}
              </label>
              <Input
                id={`title-${booking.id}`}
                required={Boolean(booking.title.trim())}
                maxLength={120}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            </div>
            <BookingTimeRangeFields
              value={range}
              onChange={setRange}
              hasBookableHours={hasBookableHours}
              allowMidnightEnd={booking.bookableUntilMinutes === 1440}
              disabled={started}
              idPrefix={`booking-${booking.id}`}
            />
            <div className="space-y-1.5">
              <label htmlFor={`purpose-${booking.id}`} className="text-sm font-medium">
                {m.booking_description()}
              </label>
              <textarea
                id={`purpose-${booking.id}`}
                maxLength={400}
                rows={3}
                value={purpose}
                onChange={(event) => setPurpose(event.target.value)}
                className="w-full rounded-md border border-[var(--border)] bg-transparent p-2.5 text-sm"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={busy}>
                {m.booking_save()}
              </Button>
              <Button type="button" variant="outline" onClick={() => setEditing(false)}>
                {m.common_cancel()}
              </Button>
            </div>
          </form>
        ) : booking.purpose ? (
          <p className="text-sm text-[var(--muted-foreground)]">{booking.purpose}</p>
        ) : null}
      </CardContent>
    </Card>
  );
}
