import { createFileRoute, getRouteApi, Link } from "@tanstack/react-router";
import { ArrowLeft, KeyRound, Trash2 } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { BookingBoardContact } from "@/features/booking/BookingBoardContact";
import { bookingFormError } from "@/features/booking/form-errors";
import {
  cancelBookingByCancelCodeFn,
  lookupBookingByCancelCodeFn,
  updateBookingByCancelCodeFn,
} from "@/features/booking/server-fns";
import {
  BookingTimeRangeFields,
  bookingRangeFromIso,
  bookingRangeLocals,
  EMPTY_BOOKING_RANGE,
} from "@/features/booking/time-range";
import { formatBookingRange } from "@/features/booking/time-range-helpers";
import { m } from "@/paraglide/messages";
import { getActiveLocale } from "@/platform/i18n";
import { helsinkiLocalToIso } from "@/platform/i18n/helsinki-time";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

const rootRouteApi = getRouteApi("__root__");

export const Route = createFileRoute("/booking/cancel")({
  validateSearch: (search): { code?: string } => ({
    code:
      typeof search.code === "string" || typeof search.code === "number"
        ? String(search.code)
        : undefined,
  }),
  loaderDeps: ({ search }) => ({ code: search.code ?? "" }),
  loader: async ({ deps: { code } }) => {
    const booking = /^[a-f0-9]{12}$/i.test(code)
      ? await lookupBookingByCancelCodeFn({ data: { cancelCode: code } })
      : null;
    return { code, booking };
  },
  head: ({ matches }) =>
    buildLocalizedRouteHead(
      { sv: "Hantera bokning", en: "Manage booking", fi: "Hallitse varausta" },
      matches,
      { noIndex: true },
    ),
  component: CancelBookingByCodePage,
});

type LookupBooking = NonNullable<Awaited<ReturnType<typeof lookupBookingByCancelCodeFn>>>;

function CancelBookingByCodePage() {
  const { association } = rootRouteApi.useLoaderData();
  const { code, booking } = Route.useLoaderData();
  return (
    <BookingManager
      key={code}
      initialCode={code}
      initialBooking={booking}
      associationEmail={association.email}
    />
  );
}

function BookingManager({
  initialCode,
  initialBooking,
  associationEmail,
}: {
  initialCode: string;
  initialBooking: LookupBooking | null;
  associationEmail?: string | null;
}) {
  const [code, setCode] = React.useState(initialCode);
  const [booking, setBooking] = React.useState<LookupBooking | null>(initialBooking);
  const [title, setTitle] = React.useState(initialBooking?.title ?? "");
  const [purpose, setPurpose] = React.useState(initialBooking?.purpose ?? "");
  const [range, setRange] = React.useState(() =>
    initialBooking
      ? bookingRangeFromIso(initialBooking.startsAt, initialBooking.endsAt)
      : EMPTY_BOOKING_RANGE,
  );
  const [confirmingCancel, setConfirmingCancel] = React.useState(false);
  const [status, setStatus] = React.useState<{ kind: "ok" | "error"; text: string } | null>(
    initialCode && !initialBooking ? { kind: "error", text: m.booking_none() } : null,
  );
  const [busy, setBusy] = React.useState(false);

  async function lookup(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBooking(null);
    setStatus(null);
    setConfirmingCancel(false);
    setBusy(true);
    try {
      const found = await lookupBookingByCancelCodeFn({ data: { cancelCode: code } });
      if (!found) {
        setBooking(null);
        setStatus({ kind: "error", text: m.booking_none() });
        return;
      }
      setBooking(found);
      setTitle(found.title);
      setPurpose(found.purpose);
      setRange(bookingRangeFromIso(found.startsAt, found.endsAt));
    } catch {
      setStatus({ kind: "error", text: m.booking_lookup_error() });
    } finally {
      setBusy(false);
    }
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!booking) return;
    setStatus(null);
    const { startsAtLocal, endsAtLocal } = bookingRangeLocals(range);
    if (!startsAtLocal || !endsAtLocal) {
      setStatus({ kind: "error", text: m.booking_pick() });
      return;
    }
    const startsAtIso = helsinkiLocalToIso(startsAtLocal);
    const endsAtIso = helsinkiLocalToIso(endsAtLocal);
    if (new Date(endsAtIso).getTime() <= new Date(startsAtIso).getTime()) {
      setStatus({
        kind: "error",
        text: m.booking_end_error(),
      });
      return;
    }
    setBusy(true);
    try {
      const result = await updateBookingByCancelCodeFn({
        data: {
          cancelCode: code,
          title,
          purpose,
          startsAt: startsAtIso,
          endsAt: endsAtIso,
        },
      });
      if (!result.ok) {
        setStatus({
          kind: "error",
          text:
            result.code === "rate_limited"
              ? m.booking_wait({ seconds: result.remainingSeconds })
              : bookingFormError(result.code),
        });
        return;
      }
      setBooking({
        ...booking,
        title: title.trim(),
        purpose: purpose.trim(),
        startsAt: new Date(startsAtIso),
        endsAt: new Date(endsAtIso),
        started: Date.parse(startsAtIso) <= Date.now(),
      });
      setConfirmingCancel(false);
      setStatus({ kind: "ok", text: m.booking_updated() });
    } catch {
      setStatus({ kind: "error", text: m.booking_update_error() });
    } finally {
      setBusy(false);
    }
  }

  async function cancelBooking() {
    setStatus(null);
    setBusy(true);
    try {
      const result = await cancelBookingByCancelCodeFn({ data: { cancelCode: code } });
      if (!result.ok) {
        setStatus({
          kind: "error",
          text:
            result.code === "rate_limited"
              ? m.booking_wait({ seconds: result.remainingSeconds })
              : m.booking_cancel_error(),
        });
        return;
      }
      setBooking(null);
      setConfirmingCancel(false);
      setCode("");
      setStatus({ kind: "ok", text: m.booking_cancelled() });
    } catch {
      setStatus({ kind: "error", text: m.booking_cancel_error() });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <Link
        to="/booking"
        className="inline-flex items-center gap-1 text-sm font-medium text-[var(--assoc-canvas-link,var(--assoc-link))] hover:underline"
      >
        <ArrowLeft className="h-4 w-4" />
        {m.booking_all()}
      </Link>

      <div className="border-b-2 border-[var(--border)] pb-3">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
          <KeyRound className="h-6 w-6" />
          {m.booking_manage()}
        </h1>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{m.booking_find_title()}</CardTitle>
          <CardDescription>{m.booking_enter()}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={lookup} className="flex flex-wrap gap-2">
            <Input
              aria-label={m.booking_cancel_code()}
              placeholder="a1b2c3d4e5f6"
              required
              value={code}
              disabled={busy}
              maxLength={64}
              onChange={(event) => {
                setBooking(null);
                setStatus(null);
                setCode(event.target.value);
              }}
              className="flex-1"
            />
            <Button type="submit" disabled={busy}>
              {busy ? "..." : m.booking_find()}
            </Button>
          </form>
        </CardContent>
      </Card>

      {status ? (
        <p
          role={status.kind === "error" ? "alert" : "status"}
          className={`text-sm font-medium ${
            status.kind === "error" ? "text-[var(--destructive)]" : "text-[var(--success)]"
          }`}
        >
          {status.text}
        </p>
      ) : null}

      {booking ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{booking.roomName}</CardTitle>
            <CardDescription>
              {formatBookingRange(
                new Date(booking.startsAt),
                new Date(booking.endsAt),
                getActiveLocale(),
              )}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form onSubmit={save} className="space-y-3">
              <div className="space-y-1.5">
                <label htmlFor="cancel-booking-title" className="text-sm font-medium">
                  {m.booking_subject()}
                </label>
                <Input
                  id="cancel-booking-title"
                  required={Boolean(booking.title.trim())}
                  maxLength={120}
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                />
              </div>
              <BookingTimeRangeFields
                value={range}
                onChange={setRange}
                hasBookableHours={
                  booking.bookableFromMinutes !== null && booking.bookableUntilMinutes !== null
                }
                allowMidnightEnd={booking.bookableUntilMinutes === 1440}
                disabled={booking.started}
                idPrefix="cancel-booking"
              />
              <div className="space-y-1.5">
                <label htmlFor="cancel-booking-purpose" className="text-sm font-medium">
                  {m.booking_description()}
                </label>
                <textarea
                  id="cancel-booking-purpose"
                  maxLength={400}
                  rows={3}
                  value={purpose}
                  onChange={(event) => setPurpose(event.target.value)}
                  className="w-full rounded-md border border-[var(--border)] bg-transparent p-2.5 text-sm"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <Button type="submit" disabled={busy}>
                  {m.booking_save()}
                </Button>
                <Button
                  type="button"
                  variant={confirmingCancel ? "destructive" : "outline"}
                  disabled={busy}
                  onClick={() => (confirmingCancel ? cancelBooking() : setConfirmingCancel(true))}
                >
                  <Trash2 className="mr-1.5 h-4 w-4" />
                  {confirmingCancel ? m.booking_confirm() : m.booking_cancel()}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : null}

      <BookingBoardContact email={associationEmail} />
    </div>
  );
}
