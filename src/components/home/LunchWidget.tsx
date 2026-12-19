import type { AssociationConfig, SupportedLocale } from "@associations/schema";
import type { LunchWidgetData, LunchWidgetRestaurant, LunchWidgetRow } from "@/platform/lunch";

const FALLBACK_COPY = {
  sv: {
    title: "Studentlunch",
    cityPath: "sv/lunchlistor/abo/idag",
    cityLabel: "Lunch i Åbo",
    moreLabel: "Visa fler rätter",
    fallbackLinkLabel: "Dagens studentlunch på lunchmenu.fi",
  },
  en: {
    title: "Student lunch",
    cityPath: "en/lunch-lists/turku/today",
    cityLabel: "Lunch in Turku",
    moreLabel: "Show more dishes",
    fallbackLinkLabel: "Today's student lunch at lunchmenu.fi",
  },
  fi: {
    title: "Opiskelijalounas",
    cityPath: "lounaslistat/turku/tanaan",
    cityLabel: "Lounas Turku",
    moreLabel: "Näytä lisää ruokia",
    fallbackLinkLabel: "Päivän opiskelijalounaat lunchmenu.fi:ssä",
  },
} as const;

function LunchMealRow({
  row,
  accent,
  lateLunchLabel,
}: {
  row: LunchWidgetRow;
  accent: string;
  lateLunchLabel: string | null;
}) {
  if (row.type === "offer") {
    return (
      <li className="pt-1.5 first:pt-0">
        <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs font-semibold text-zinc-800">
          <span>{row.food}</span>
          {row.price ? (
            <span className="shrink-0 font-semibold text-zinc-700">{row.price}</span>
          ) : null}
        </div>
        {row.details ? <p className="text-[11px] text-zinc-600">{row.details}</p> : null}
      </li>
    );
  }

  if (row.type === "sides") {
    return <li className="text-xs italic leading-snug text-zinc-600">{row.food}</li>;
  }

  return (
    <li className={`text-[13px] leading-snug text-zinc-900 ${row.inOffer ? "pl-2.5" : ""}`}>
      <span>{row.food}</span>
      {row.diets.length > 0 ? (
        <>
          {" "}
          <span className="inline-flex flex-wrap gap-1 align-baseline">
            {row.diets.map((diet) => (
              <abbr
                key={`${diet.shorthand}:${diet.description}`}
                title={diet.description || diet.shorthand}
                className="rounded border border-zinc-200/80 bg-zinc-100 px-1 py-0.5 text-[10px] font-medium text-zinc-700 no-underline"
              >
                {diet.shorthand}
              </abbr>
            ))}
          </span>
        </>
      ) : null}
      {row.price ? (
        <span
          className="ml-1.5 text-xs font-semibold text-zinc-800 underline decoration-2 underline-offset-2"
          style={{ textDecorationColor: accent }}
        >
          {row.price}
        </span>
      ) : null}
      {row.lateLunch && lateLunchLabel ? (
        <span className="ml-1.5 rounded bg-amber-100 px-1 py-0.5 text-[10px] font-medium text-amber-900">
          {lateLunchLabel}
        </span>
      ) : null}
    </li>
  );
}

function RestaurantCard({
  restaurant,
  accent,
  lateLunchLabel,
  moreLabel,
}: {
  restaurant: LunchWidgetRestaurant;
  accent: string;
  lateLunchLabel: string | null;
  moreLabel: string;
}) {
  const metaParts = [restaurant.distance, restaurant.hours].filter(Boolean);

  return (
    <li className="min-w-0">
      <article>
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold leading-snug text-zinc-900">
            {restaurant.url ? (
              <a
                href={restaurant.url}
                target="_blank"
                rel="noopener"
                className="text-zinc-900 underline decoration-2 underline-offset-2 hover:opacity-80"
                style={{ textDecorationColor: accent }}
              >
                {restaurant.name}
              </a>
            ) : (
              <span>{restaurant.name}</span>
            )}
          </h3>
          {restaurant.price ? (
            <span className="shrink-0 text-xs font-semibold text-zinc-700">{restaurant.price}</span>
          ) : null}
        </div>
        {metaParts.length > 0 ? (
          <p className="mt-0.5 text-xs text-zinc-600">{metaParts.join(" · ")}</p>
        ) : null}
        {restaurant.rows.length > 0 ? (
          <ul className="mt-1.5 space-y-1">
            {restaurant.rows.map((row) => (
              <LunchMealRow
                key={row.id}
                row={row}
                accent={accent}
                lateLunchLabel={lateLunchLabel}
              />
            ))}
          </ul>
        ) : null}
        {restaurant.moreRows.length > 0 ? (
          <details className="mt-1.5">
            <summary
              className="cursor-pointer text-xs font-medium text-zinc-800 underline underline-offset-2 hover:text-zinc-950"
              style={{ textDecorationColor: accent }}
            >
              {restaurant.moreText ?? moreLabel}
            </summary>
            <ul className="mt-1 space-y-1">
              {restaurant.moreRows.map((row) => (
                <LunchMealRow
                  key={row.id}
                  row={row}
                  accent={accent}
                  lateLunchLabel={lateLunchLabel}
                />
              ))}
            </ul>
          </details>
        ) : null}
      </article>
    </li>
  );
}

/**
 * Server-rendered student lunch widget backed by `lunchmenu.fi`'s KV-cached
 * JSON API. Renders inside the homepage's `.assoc-light-panel` feed surface
 * with real visible SSR links directly on `/` and zero third-party JavaScript
 * execution in the association origin.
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

  const accent = lunch.accent ?? association.palette.link;
  const fallback = FALLBACK_COPY[locale];
  const fallbackHref = `https://lunchmenu.fi/${fallback.cityPath}`;
  const title = lunchMenu?.title || fallback.title;
  const dayParts = [lunchMenu?.dayLabel, lunchMenu?.date].filter(Boolean);
  const creditUrl = lunchMenu?.creditUrl ?? fallbackHref;
  const creditText = lunchMenu?.creditText ?? `${fallback.cityLabel}: lunchmenu.fi`;

  return (
    <section className="assoc-home__lunch rounded-md border border-zinc-200/80 bg-white p-3.5 text-zinc-900 shadow-[2px_3px_8px_rgba(0,0,0,0.06)]">
      <div
        className="mb-2.5 flex flex-wrap items-baseline justify-between gap-2 border-b-2 pb-1.5"
        style={{ borderColor: accent }}
      >
        <h2 className="text-base font-semibold leading-tight text-zinc-900">{title}</h2>
        {dayParts.length > 0 ? (
          <p className="text-xs font-medium text-zinc-700">{dayParts.join(" ")}</p>
        ) : null}
      </div>

      {lunchMenu && lunchMenu.restaurants.length > 0 ? (
        <ol className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-x-5 gap-y-3.5">
          {lunchMenu.restaurants.map((restaurant) => (
            <RestaurantCard
              key={restaurant.id}
              restaurant={restaurant}
              accent={accent}
              lateLunchLabel={lunchMenu.lateLunchLabel}
              moreLabel={fallback.moreLabel}
            />
          ))}
        </ol>
      ) : lunchMenu?.emptyMessage ? (
        <p className="text-xs text-zinc-600">{lunchMenu.emptyMessage}</p>
      ) : (
        <p className="text-xs text-zinc-700">
          <a
            href={fallbackHref}
            target="_blank"
            rel="noopener"
            className="font-medium text-zinc-900 underline decoration-2 underline-offset-2 hover:opacity-80"
            style={{ textDecorationColor: accent }}
          >
            {fallback.fallbackLinkLabel}
          </a>
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-zinc-200 pt-2 text-xs text-zinc-600">
        {lunchMenu?.moreUrl && lunchMenu.moreText ? (
          <a
            href={lunchMenu.moreUrl}
            target="_blank"
            rel="noopener"
            className="font-medium text-zinc-900 underline underline-offset-2 hover:opacity-80"
            style={{ textDecorationColor: accent }}
          >
            {lunchMenu.moreText}
          </a>
        ) : null}
        <a
          href={creditUrl}
          target="_blank"
          rel="noopener"
          className="ml-auto text-zinc-700 underline underline-offset-2 hover:text-zinc-900"
        >
          {creditText}
        </a>
      </div>
    </section>
  );
}
