# Legacy Routing and Feeds Contract

## Legacy redirects

`src/platform/routing/legacy-redirects.ts` maps stable Django paths to the
platform equivalent. The Worker checks the map after the API and WebSocket
handlers and before TanStack Start, so a legacy URL never falls through to a
404 when a matching platform page exists.

- Only `GET` and `HEAD` are redirected, using `301`.
- Query strings survive the redirect.
- A redirect is never returned when the target equals the request path, so a
  platform route such as `/events/<slug>` cannot loop through the legacy map.
- Generic `/news/<category>` redirects are not mapped, because the platform
  serves `/news/<slug>` articles at the same shape.
- Exact paths cover login, signup, logout, member profile and certificate,
  functionaries, news and event feeds, archive entry points, attendance,
  booking, CTF, alumni, expenses, forms, lunch, ads, social, Lucia,
  Klotterplanket, policy pages, and the Django admin entry point.
- Pattern rules preserve slugs for events, news articles, pages, publications,
  CTF, and attendance.
- Numeric legacy booking, expense, and poll ids have no stable equivalent and
  redirect to their index page rather than guessing.
- The map is covered by `tests/unit/legacy-redirects.test.ts`.

## News feed

`GET /api/v1/news/feed.xml` serves Atom XML for published news posts. The legacy
`/news/feed/` URL redirects there.

## Event calendar feed

`GET /api/v1/events/feed.ics` serves the RFC 5545 event calendar matching the
legacy `events/feed.py` feed. The feed uses published events, UTC timestamps,
escaped text, stable UIDs, and 75-octet line folding. The legacy `/events/feed`
URL redirects there.

The feed builder is covered by `tests/unit/events-feed.test.ts`; the route is
covered by a Workers runtime request in `tests/workers/worker-runtime.test.ts`.
