import { createFileRoute, getRouteApi, Link, notFound } from "@tanstack/react-router";
import { listBookableRoomsFn } from "@/features/booking/server-fns";
import { formatBookingRange } from "@/features/booking/time-range-helpers";
import { buildEventExcerpt } from "@/features/events/validation";
import { m } from "@/paraglide/messages";
import { getActiveLocale, pickLocalizedText } from "@/platform/i18n";
import { buildLocalizedRouteHead } from "@/platform/seo/og-meta";

const rootRouteApi = getRouteApi("__root__");

export const Route = createFileRoute("/booking/")({
  loader: async () => {
    const data = await listBookableRoomsFn();
    if (!data.enabled) {
      throw notFound();
    }
    return data;
  },
  head: ({ matches }) =>
    buildLocalizedRouteHead(
      { sv: "Bokbara utrymmen", en: "Bookable spaces", fi: "Varattavat tilat" },
      matches,
    ),
  component: BookingPage,
});

const BOOKING_COPY = {
  sv: {
    heading: "Bokbara utrymmen",
    intro:
      "Har du ett konto bokar du direkt. Utan konto behöver du en bokningskod, som du får av styrelsen.",
    manageCode: "Hantera med bokningskod",
    upcoming: "Kommande bokningar",
    noUpcoming: "Inga kommande bokningar.",
    contactPrefix: "Har du frågor om en bokning, kontakta styrelsen via",
  },
  en: {
    heading: "Bookable spaces",
    intro:
      "With an account you can book directly. Without an account you need a booking code from the board.",
    manageCode: "Manage with booking code",
    upcoming: "Upcoming bookings",
    noUpcoming: "No upcoming bookings.",
    contactPrefix: "If you have questions about a booking, contact the board at",
  },
  fi: {
    heading: "Varattavat tilat",
    intro:
      "Tilillä voit varata suoraan. Ilman tiliä tarvitset varauskoodin, jonka saat hallitukselta.",
    manageCode: "Hallitse varauskoodilla",
    upcoming: "Tulevat varaukset",
    noUpcoming: "Ei tulevia varauksia.",
    contactPrefix: "Jos sinulla on kysyttävää varauksesta, ota yhteyttä hallitukseen osoitteessa",
  },
} as const;

function formatBookingBadge(date: Date, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "numeric",
    timeZone: "Europe/Helsinki",
  }).format(date);
}

function BookingPage() {
  const { association } = rootRouteApi.useLoaderData();
  const { rooms, upcomingBookings, authenticated } = Route.useLoaderData();
  const locale = getActiveLocale();
  const copy = BOOKING_COPY[locale] ?? BOOKING_COPY.sv;
  const isDarkSurface = Boolean(association.palette.isDarkSurface);

  const panelClass = isDarkSurface
    ? "bg-[var(--assoc-primary-light)] text-[#eaeaea]"
    : "assoc-light-panel bg-white text-zinc-900";

  const roomCardClass = isDarkSurface
    ? "group block rounded-[5px] border border-[#505050] border-t-[3px] border-t-[var(--assoc-link)] bg-[#3d3d3d] px-4 py-4 transition-all hover:-translate-y-0.5 hover:bg-[#505050] hover:shadow-[0_6px_14px_rgba(0,0,0,0.35)]"
    : "group block rounded-[5px] border border-zinc-300 border-t-[3px] border-t-[var(--assoc-link)] bg-zinc-50 px-4 py-4 transition-all hover:-translate-y-0.5 hover:bg-zinc-100 hover:shadow-md";

  return (
    <div className="mx-auto max-w-[800px] py-2 sm:py-4">
      <div className={`rounded-[5px] p-5 sm:p-7 ${panelClass}`}>
        <h1 className="text-[2.25rem] font-normal leading-tight">{copy.heading}</h1>
        <p
          className={`mt-2 max-w-[46rem] text-[0.95rem] leading-relaxed ${
            isDarkSurface ? "text-[#888888]" : "text-zinc-600"
          }`}
        >
          {copy.intro}
        </p>

        <div className="mt-2.5 flex flex-wrap items-center gap-4 text-[0.9rem]">
          {authenticated ? (
            <Link
              to="/booking/mine"
              className="text-[var(--assoc-link)] hover:text-[var(--assoc-link-hover)] hover:underline"
            >
              {m.booking_my_bookings()}
            </Link>
          ) : null}
          <Link
            to="/booking/cancel"
            className="text-[var(--assoc-link)] hover:text-[var(--assoc-link-hover)] hover:underline"
          >
            {copy.manageCode}
          </Link>
        </div>

        <div className="mt-5">
          {rooms.length === 0 ? (
            <p className="py-2 text-base">{m.booking_empty()}</p>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              {rooms.map((room) => {
                const name = pickLocalizedText(
                  { sv: room.nameSv, en: room.nameEn, fi: room.nameFi },
                  locale,
                );
                const descRaw = pickLocalizedText(
                  { sv: room.descriptionSv, en: room.descriptionEn, fi: room.descriptionFi },
                  locale,
                );
                const desc = buildEventExcerpt(descRaw, 30);
                return (
                  <Link
                    key={room.id}
                    to="/booking/$roomId"
                    params={{ roomId: room.slug || room.id }}
                    className={roomCardClass}
                  >
                    <h2 className="text-[1.2rem] font-normal leading-snug text-[var(--assoc-link)] transition-colors group-hover:text-[var(--assoc-link-hover)]">
                      {name}
                    </h2>
                    {desc ? (
                      <p
                        className={`mt-1.5 text-[0.9rem] leading-relaxed ${
                          isDarkSurface ? "text-[#c7c7c7]" : "text-zinc-600"
                        }`}
                      >
                        {desc}
                      </p>
                    ) : null}
                  </Link>
                );
              })}
            </div>
          )}
        </div>

        <section className="mt-7">
          <h2
            className={`mb-3 border-b pb-1.5 text-[1.3rem] font-normal leading-snug ${
              isDarkSurface ? "border-[#505050]" : "border-zinc-200"
            }`}
          >
            {copy.upcoming}
          </h2>
          {upcomingBookings.length === 0 ? (
            <p
              className={`px-2 py-1 text-[0.95rem] ${
                isDarkSurface ? "text-[#888888]" : "text-zinc-500"
              }`}
            >
              {copy.noUpcoming}
            </p>
          ) : (
            <ul className="space-y-1.5">
              {upcomingBookings.map((booking) => {
                const start = new Date(booking.startsAt);
                const end = new Date(booking.endsAt);
                const roomName = pickLocalizedText(
                  {
                    sv: booking.roomNameSv,
                    en: booking.roomNameEn,
                    fi: booking.roomNameFi,
                  },
                  locale,
                );
                return (
                  <li
                    key={booking.id}
                    className={`flex flex-wrap items-baseline gap-x-2.5 gap-y-1 rounded-[5px] px-2.5 py-2 text-[0.95rem] ${
                      isDarkSurface ? "bg-white/[0.04]" : "bg-zinc-100"
                    }`}
                  >
                    <span
                      className={`min-w-[3.2rem] rounded-[5px] px-2 py-0.5 text-center text-xs font-medium tabular-nums ${
                        isDarkSurface ? "bg-[#505050] text-white" : "bg-zinc-700 text-white"
                      }`}
                    >
                      {formatBookingBadge(start, locale)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold leading-snug">{booking.title}</p>
                      <p
                        className={`flex flex-wrap gap-x-2.5 text-[0.9rem] ${
                          isDarkSurface ? "text-[#c7c7c7]" : "text-zinc-600"
                        }`}
                      >
                        <span className="whitespace-nowrap">
                          {formatBookingRange(start, end, locale, false)}
                        </span>
                        <span>{roomName}</span>
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <p
          className={`mt-5 text-[0.9rem] leading-relaxed ${
            isDarkSurface ? "text-[#888888]" : "text-zinc-600"
          }`}
        >
          {copy.contactPrefix}{" "}
          <a
            href={`mailto:${association.email}`}
            className="text-[var(--assoc-link)] hover:text-[var(--assoc-link-hover)] hover:underline"
          >
            {association.email}
          </a>
          .
        </p>
      </div>
    </div>
  );
}
