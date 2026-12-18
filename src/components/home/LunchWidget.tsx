import type { AssociationConfig, SupportedLocale } from "@associations/schema";
import { useState } from "react";
import type { LunchWidgetData, LunchWidgetRestaurant, LunchWidgetRow } from "@/platform/lunch";

const FALLBACK_COPY = {
  sv: {
    title: "Studentlunch",
    cityPath: "sv/lunchlistor/abo/idag",
    cityLabel: "Lunch i Åbo",
    moreLabel: "Visa fler rätter",
    lessLabel: "Visa färre",
  },
  en: {
    title: "Student lunch",
    cityPath: "en/lunch-lists/turku/today",
    cityLabel: "Lunch in Turku",
    moreLabel: "Show more dishes",
    lessLabel: "Show fewer",
  },
  fi: {
    title: "Opiskelijalounas",
    cityPath: "lounaslistat/turku/tanaan",
    cityLabel: "Lounas Turku",
    moreLabel: "Näytä lisää ruokia",
    lessLabel: "Näytä vähemmän",
  },
} as const;

function LunchMealRow({
  row,
  isDark,
  accent,
  lateLunchLabel,
}: {
  row: LunchWidgetRow;
  isDark: boolean;
  accent: string;
  lateLunchLabel: string | null;
}) {
  if (row.type === "offer") {
    return (
      <li
        className={`pt-1 text-xs font-semibold uppercase tracking-wide ${
          isDark ? "text-zinc-300" : "text-zinc-600"
        }`}
      >
        {row.food}
      </li>
    );
  }
  return (
    <li className={`text-[13px] leading-snug ${row.inOffer ? "pl-2.5" : ""}`}>
      <span>{row.food}</span>
      {row.diets.length > 0 ? (
        <span className="ml-1 inline-flex flex-wrap gap-1 align-baseline">
          {row.diets.map((diet) => (
            <abbr
              key={`${diet.shorthand}:${diet.description}`}
              title={diet.description || diet.shorthand}
              className={`rounded px-1 py-0.5 text-[10px] font-medium no-underline ${
                isDark ? "bg-white/10 text-zinc-200" : "bg-zinc-100 text-zinc-600"
              }`}
            >
              {diet.shorthand}
            </abbr>
          ))}
        </span>
      ) : null}
      {row.price ? (
        <span className="ml-1.5 text-xs font-semibold" style={{ color: accent }}>
          {row.price}
        </span>
      ) : null}
      {row.lateLunch && lateLunchLabel ? (
        <span
          className={`ml-1.5 rounded px-1 py-0.5 text-[10px] font-medium ${
            isDark ? "bg-amber-400/15 text-amber-200" : "bg-amber-100 text-amber-800"
          }`}
        >
          {lateLunchLabel}
        </span>
      ) : null}
    </li>
  );
}

function RestaurantCard({
  restaurant,
  isDark,
  accent,
  lateLunchLabel,
  moreLabel,
  lessLabel,
}: {
  restaurant: LunchWidgetRestaurant;
  isDark: boolean;
  accent: string;
  lateLunchLabel: string | null;
  moreLabel: string;
  lessLabel: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const visibleRows = expanded ? [...restaurant.rows, ...restaurant.moreRows] : restaurant.rows;
  const metaParts = [restaurant.distance, restaurant.hours].filter(Boolean);

  return (
    <article
      className={`border-t pt-2.5 first:border-t-0 first:pt-0 ${
        isDark ? "border-white/10" : "border-zinc-200"
      }`}
    >
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold leading-snug">
          {restaurant.url ? (
            <a
              href={restaurant.url}
              target="_blank"
              rel="noopener"
              className="hover:underline"
              style={{ color: accent }}
            >
              {restaurant.name}
            </a>
          ) : (
            <span>{restaurant.name}</span>
          )}
        </h3>
        {restaurant.price ? (
          <span className="shrink-0 text-xs font-semibold" style={{ color: accent }}>
            {restaurant.price}
          </span>
        ) : null}
      </div>
      {metaParts.length > 0 ? (
        <p className={`mt-0.5 text-[11px] ${isDark ? "text-zinc-400" : "text-zinc-500"}`}>
          {metaParts.join(" · ")}
        </p>
      ) : null}
      {visibleRows.length > 0 ? (
        <ul className="mt-1.5 space-y-1">
          {visibleRows.map((row) => (
            <LunchMealRow
              key={row.id}
              row={row}
              isDark={isDark}
              accent={accent}
              lateLunchLabel={lateLunchLabel}
            />
          ))}
        </ul>
      ) : null}
      {restaurant.moreRows.length > 0 ? (
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="mt-1 text-xs font-medium hover:underline"
          style={{ color: accent }}
        >
          {expanded ? lessLabel : (restaurant.moreText ?? moreLabel)}
        </button>
      ) : null}
    </article>
  );
}

/**
 * Server-rendered student lunch widget backed by `lunchmenu.fi`'s KV-cached
 * JSON API. Renders real visible SSR links directly on `/` with zero
 * third-party JavaScript execution in the association origin.
 */
export function LunchWidget({
  association,
  locale,
  lunchMenu = null,
}: {
  association: AssociationConfig;
  locale: SupportedLocale;
  lunchMenu?: LunchWidgetData | null;
}) {
  const lunch = association.lunch;
  if (!association.features.lunchWidget || !lunch) {
    return null;
  }

  const isDark = association.palette.isDarkSurface;
  const accent = lunch.accent ?? association.palette.link;
  const fallback = FALLBACK_COPY[locale];
  const fallbackHref = `https://lunchmenu.fi/${fallback.cityPath}`;
  const title = lunchMenu?.title || fallback.title;
  const dayParts = [lunchMenu?.dayLabel, lunchMenu?.date].filter(Boolean);
  const creditUrl = lunchMenu?.creditUrl ?? fallbackHref;
  const creditText = lunchMenu?.creditText ?? `${fallback.cityLabel}: lunchmenu.fi`;

  return (
    <section
      className={`assoc-home__lunch rounded-md p-3.5 ${
        isDark
          ? "border border-white/15 bg-black/25 text-zinc-100"
          : "border border-zinc-200/80 bg-white text-zinc-900 shadow-[2px_3px_8px_rgba(0,0,0,0.06)]"
      }`}
    >
      <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-semibold leading-tight">{title}</h2>
        {dayParts.length > 0 ? (
          <span className="text-xs font-medium" style={{ color: accent }}>
            {dayParts.join(" · ")}
          </span>
        ) : null}
      </div>

      {lunchMenu && lunchMenu.restaurants.length > 0 ? (
        <div className="space-y-2.5">
          {lunchMenu.restaurants.map((restaurant) => (
            <RestaurantCard
              key={restaurant.id}
              restaurant={restaurant}
              isDark={isDark}
              accent={accent}
              lateLunchLabel={lunchMenu.lateLunchLabel}
              moreLabel={fallback.moreLabel}
              lessLabel={fallback.lessLabel}
            />
          ))}
        </div>
      ) : lunchMenu?.emptyMessage ? (
        <p className={`text-xs ${isDark ? "text-zinc-300" : "text-zinc-600"}`}>
          {lunchMenu.emptyMessage}
        </p>
      ) : null}

      <div
        className={`mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t pt-2 text-xs ${
          isDark ? "border-white/10 text-zinc-300" : "border-zinc-200 text-zinc-600"
        }`}
      >
        {lunchMenu?.moreUrl && lunchMenu.moreText ? (
          <a
            href={lunchMenu.moreUrl}
            target="_blank"
            rel="noopener"
            className="font-medium hover:underline"
            style={{ color: accent }}
          >
            {lunchMenu.moreText}
          </a>
        ) : null}
        <a
          href={creditUrl}
          target="_blank"
          rel="noopener"
          className="hover:underline"
          style={{ color: accent }}
        >
          {creditText}
        </a>
      </div>
    </section>
  );
}
