# Legacy Routing & Feeds Spec

## Legacy Redirects (`src/platform/routing/legacy-redirects.ts`)

- Checked after API/WebSocket handlers and before TanStack Start so legacy Django URLs never 404 when a platform route exists.
- Redirects `GET` and `HEAD` only with `301`, preserving query strings and never redirecting when target equals the request path.
- Preserves slugs for events, news articles, pages, publications, CTF, and attendance; numeric legacy booking, expense, and poll IDs redirect to their index pages.
- Generic `/news/<category>` is not redirected because `/news/<slug>` shares the same path shape.

## Feeds

- **News Atom feed**: `GET /api/v1/news/feed.xml` (edge-cached RFC 4287 Atom XML for published posts; `/news/feed/` redirects here).
- **Event iCalendar feed**: `GET /api/v1/events/feed.ics` (RFC 5545 calendar for published events with UTC timestamps, escaped text, stable UIDs, and 75-octet line folding; `/events/feed` redirects here).
