import { createFileRoute, getRouteApi, Link, notFound, useRouter } from "@tanstack/react-router";
import { ArrowLeft, CalendarDays, Clock, DoorOpen, Lock } from "lucide-react";
import * as React from "react";
import { TurnstileWidget } from "@/components/forms/TurnstileWidget";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { BookingBoardContact } from "@/features/booking/BookingBoardContact";
import { bookingFormError } from "@/features/booking/form-errors";
import {
  createRoomBookingFn,
  getRoomBookingPageFn,
  unlockRoomFn,
} from "@/features/booking/server-fns";
import {
  BookingTimeRangeFields,
  bookingRangeLocals,
  EMPTY_BOOKING_RANGE,
} from "@/features/booking/time-range";
import { formatBookingRange } from "@/features/booking/time-range-helpers";
import { m } from "@/paraglide/messages";
import { getActiveLocale, pickLocalizedText } from "@/platform/i18n";
import { helsinkiLocalToIso } from "@/platform/i18n/helsinki-time";
import {
  buildLocalizedRouteHead,
  buildOgMetaTags,
  siteNameFromMatches,
} from "@/platform/seo/og-meta";

const rootRouteApi = getRouteApi("__root__");

export const Route = createFileRoute("/booking/$roomId")({
  remountDeps: ({ params }) => params,
  loader: async ({ params }) => {
    const page = await getRoomBookingPageFn({ data: { roomId: params.roomId } });
    if (!page.room) {
      throw notFound();
    }
    return {
      ...page,
      room: page.room,
      bookings: page.bookings ?? [],
      closures: page.closures ?? [],
    };
  },
  head: ({ loaderData, matches }) => {
    if (!loaderData?.room) {
      return buildLocalizedRouteHead({ sv: "Bokning", en: "Booking", fi: "Tilavaraus" }, matches);
    }
    const locale = getActiveLocale();
    const title = pickLocalizedText(
      {
        sv: loaderData.room.nameSv,
        en: loaderData.room.nameEn,
        fi: loaderData.room.nameFi,
      },
      locale,
    );
    const description = pickLocalizedText(
      {
        sv: loaderData.room.descriptionSv,
        en: loaderData.room.descriptionEn,
        fi: loaderData.room.descriptionFi,
      },
      locale,
    );
    return {
      meta: buildOgMetaTags({
        title,
        description,
        siteName: siteNameFromMatches(matches),
        type: "website",
      }),
    };
  },
  component: RoomBookingPage,
});

function RoomBookingPage() {
  const { association } = rootRouteApi.useLoaderData();
  const page = Route.useLoaderData();
  const router = useRouter();
  const locale = getActiveLocale();
  const hasBookableHours =
    page.room.bookableFromMinutes !== null && page.room.bookableUntilMinutes !== null;
  const [title, setTitle] = React.useState("");
  const [bookerName, setBookerName] = React.useState("");
  const [bookerEmail, setBookerEmail] = React.useState(page.currentEmail ?? "");
  const [purpose, setPurpose] = React.useState("");
  const [range, setRange] = React.useState(EMPTY_BOOKING_RANGE);
  const [bookingCode, setBookingCode] = React.useState("");
  const [turnstileToken, setTurnstileToken] = React.useState("");
  const [captchaReset, setCaptchaReset] = React.useState(0);
  const [message, setMessage] = React.useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = React.useState(false);

  async function unlock(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const result = await unlockRoomFn({
        data: { roomId: page.room.id, bookingCode, turnstileToken },
      });
      if (!result.ok) {
        setMessage({
          kind: "error",
          text:
            result.code === "rate_limited"
              ? m.booking_wait({ seconds: result.remainingSeconds })
              : bookingFormError(result.code),
        });
        return;
      }
      setBookingCode("");
      await router.invalidate();
    } catch {
      setMessage({ kind: "error", text: m.booking_unlock_error() });
    } finally {
      setBusy(false);
      setCaptchaReset((value) => value + 1);
      setTurnstileToken("");
    }
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage(null);
    const { startsAtLocal, endsAtLocal } = bookingRangeLocals(range);
    if (!startsAtLocal || !endsAtLocal) {
      setMessage({ kind: "error", text: m.booking_pick() });
      return;
    }
    const startsAtIso = helsinkiLocalToIso(startsAtLocal);
    const endsAtIso = helsinkiLocalToIso(endsAtLocal);
    if (new Date(endsAtIso).getTime() <= new Date(startsAtIso).getTime()) {
      setMessage({
        kind: "error",
        text: m.booking_end_error(),
      });
      return;
    }
    setBusy(true);
    try {
      const result = await createRoomBookingFn({
        data: {
          roomId: page.room.id,
          title,
          bookerName,
          bookerEmail: page.authenticated ? undefined : bookerEmail,
          purpose: purpose || undefined,
          startsAt: startsAtIso,
          endsAt: endsAtIso,
          turnstileToken: page.authenticated ? undefined : turnstileToken,
        },
      });
      if (!result.ok) {
        if (result.code === "unlock_required") await router.invalidate();
        const text =
          result.code === "rate_limited"
            ? m.booking_wait({ seconds: result.remainingSeconds })
            : bookingFormError(result.code);
        setMessage({ kind: "error", text });
        return;
      }
      setMessage({
        kind: "ok",
        text: result.cancelCode
          ? m.booking_guest({ code: result.cancelCode })
          : page.currentEmail
            ? m.booking_email()
            : m.booking_done(),
      });
      setTitle("");
      setPurpose("");
      setBookingCode("");
      setRange(EMPTY_BOOKING_RANGE);
      await router.invalidate();
    } catch {
      setMessage({ kind: "error", text: m.booking_create_error() });
    } finally {
      setBusy(false);
      if (!page.authenticated) {
        setCaptchaReset((value) => value + 1);
        setTurnstileToken("");
      }
    }
  }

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
          <DoorOpen className="h-6 w-6" />
          {pickLocalizedText(
            { sv: page.room.nameSv, en: page.room.nameEn, fi: page.room.nameFi },
            locale,
          )}
        </h1>
        <p className="text-sm text-[var(--assoc-canvas-muted,var(--muted-foreground))]">
          {pickLocalizedText(
            {
              sv: page.room.descriptionSv,
              en: page.room.descriptionEn,
              fi: page.room.descriptionFi,
            },
            locale,
          )}
        </p>
      </div>

      {!page.unlocked ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Lock className="h-4 w-4" />
              {m.booking_code()}
            </CardTitle>
            <CardDescription>
              {(page.codeInstructions ?? "").trim() || m.booking_help()}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={unlock} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="booking-code" className="text-sm font-medium">
                  {m.booking_code()}
                </label>
                <Input
                  id="booking-code"
                  inputMode="numeric"
                  maxLength={6}
                  pattern="[0-9]{6}"
                  required
                  value={bookingCode}
                  onChange={(event) => setBookingCode(event.target.value)}
                />
              </div>

              <TurnstileWidget
                key="unlock"
                siteKey={page.turnstileSiteKey}
                onToken={setTurnstileToken}
                resetKey={captchaReset}
              />

              {message && (
                <p role="alert" className="text-sm text-[var(--destructive)]">
                  {message.text}
                </p>
              )}
              <Button type="submit" disabled={busy}>
                {busy ? "..." : m.booking_unlock()}
              </Button>
            </form>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <CalendarDays className="h-4 w-4" />
              {m.booking_this()}
            </CardTitle>
            <CardDescription>{m.booking_intro()}</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={submit} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="booking-title" className="text-sm font-medium">
                  {m.booking_subject()}
                </label>
                <Input
                  id="booking-title"
                  required
                  maxLength={120}
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                />
              </div>

              {!page.authenticated ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label htmlFor="booking-name" className="text-sm font-medium">
                      {m.booking_name()}
                    </label>
                    <Input
                      id="booking-name"
                      required
                      value={bookerName}
                      onChange={(event) => setBookerName(event.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="booking-email" className="text-sm font-medium">
                      {m.common_email()}
                    </label>
                    <Input
                      id="booking-email"
                      type="email"
                      required
                      value={bookerEmail}
                      onChange={(event) => setBookerEmail(event.target.value)}
                    />
                  </div>
                </div>
              ) : null}

              <BookingTimeRangeFields
                value={range}
                onChange={setRange}
                hasBookableHours={hasBookableHours}
                allowMidnightEnd={page.room.bookableUntilMinutes === 1440}
                minDate="today"
                today={page.today}
              />

              <div className="space-y-1.5">
                <label htmlFor="booking-purpose" className="text-sm font-medium">
                  {m.booking_optional()}
                </label>
                <textarea
                  id="booking-purpose"
                  maxLength={400}
                  rows={3}
                  value={purpose}
                  onChange={(event) => setPurpose(event.target.value)}
                  className="w-full rounded-md border border-[var(--border)] bg-transparent p-2.5 text-sm"
                />
              </div>

              {!page.authenticated ? (
                <TurnstileWidget
                  key="book"
                  siteKey={page.turnstileSiteKey}
                  onToken={setTurnstileToken}
                  resetKey={captchaReset}
                />
              ) : null}

              {message ? (
                <p
                  role="status"
                  className={`text-sm font-medium ${
                    message.kind === "error" ? "text-[var(--destructive)]" : "text-[var(--success)]"
                  }`}
                >
                  {message.text}
                </p>
              ) : null}

              <Button type="submit" disabled={busy}>
                {busy ? "..." : m.booking_book()}
              </Button>
            </form>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Clock className="h-4 w-4" />
            {m.booking_upcoming()}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {page.bookings.length === 0 ? (
            <p className="text-sm text-[var(--muted-foreground)]">{m.booking_empty_list()}</p>
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {page.bookings.map((booking) => (
                <li key={booking.id} className="py-2 text-sm">
                  <strong>{booking.title}</strong>{" "}
                  {formatBookingRange(new Date(booking.startsAt), new Date(booking.endsAt), locale)}
                </li>
              ))}
            </ul>
          )}
          {page.closures.length > 0 ? (
            <div className="mt-4 text-sm text-[var(--muted-foreground)]">
              <p className="font-medium">{m.booking_closures()}</p>
              <ul>
                {page.closures.map((closure) => (
                  <li key={closure.id}>
                    {formatBookingRange(
                      new Date(closure.startsAt),
                      new Date(closure.endsAt),
                      locale,
                    )}
                    {closure.description ? `: ${closure.description}` : ""}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <BookingBoardContact email={association.email} />
    </div>
  );
}
