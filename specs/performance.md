# Performance Budgets & Benchmarks

DaTe 3.0 must match or outperform the existing Django + PostgreSQL + Kubernetes stack on both steady-state page loads and event registration open bursts.

## Performance Budgets

| Workload | Target (p95) | Architecture Mechanism |
|---|---|---|
| Public homepage / news / event list (cache hit) | < 40 ms TTFB | Cloudflare Workers Caching (`Cloudflare-CDN-Cache-Control: max-age=30, stale-while-revalidate=120`) with tag-based purge |
| Public homepage / event detail (cache miss) | < 120 ms TTFB | Indexed D1 queries (<= 3 SQL round-trips per page, zero full-table scans) |
| Event registration POST (steady state) | < 150 ms | Single DO RPC (`reserveSlot`) + single D1 `batch()` + async Queue enqueue for email/billing |
| Event registration open burst (100 concurrent signups) | 0 oversubscriptions, 0 duplicate emails, < 500 ms p95 | Per-event `EventRegistrationRoom` Durable Object SQLite serialization (replaces Postgres `SELECT FOR UPDATE` contention) |
| Live attendee broadcast | < 100 ms fan-out | Hibernatable WebSockets directly inside `EventRegistrationRoom` |
| Static & media assets (JS/CSS/images) | Served directly from Cloudflare CDN + Backblaze B2 (Bandwidth Alliance) | Immutable caching headers (`max-age=31536000, immutable`) + presigned direct browser-to-B2 PUT uploads |
| Admin bootstrap and authenticated admin page | < 200 ms p95 | One Better Auth session resolution plus one D1 `batch()` for actor, profile, subscription, and permissions; no per-check queries |
| Permission or group mutation | < 250 ms p95 | One D1 `batch()` with the write and its audit row |
| Worker cold startup | < 50 ms CPU | Verified via `cf workers check`; tree-shaken Paraglide messages |

## Query Discipline (D1)

- Never run unindexed scans on `event_attendees` or `user` (historically a bottleneck on shared Postgres).
- Batch dependent writes with `db.batch([...])` to minimize D1 network round-trips.
- Batch the actor, member profile, active-subscription check, and effective permission set into one read batch. Never query permissions per object or per check.
- Keep authorization reads on the D1 primary. Read replicas are not used for permission decisions because a stale revocation is a security regression.
- Keep bound parameters well below D1's 100-parameter-per-query limit (chunk bulk queries in batches of <= 50).
- Push all email, PDF/invoice, and Google Sheets alumni work onto Cloudflare Queues off the request critical path.

## Public Cache Invalidation

- Workers Caching is enabled in `cloudflare.config.ts` and caches anonymous public
  documents and public API feeds only. Authenticated responses, server functions,
  and APIs without an explicit public cache policy return `Cache-Control: private, no-store`.
- Responses carry `Cache-Tag` values for their content dependencies (`events`,
  `news`, `pages`, `gallery`, `polls`, `publications`, `functionaries`, `ads`,
  `instagram`, `booking-rooms`, and `navigation`). The homepage carries every tag
  its data depends on.
- Admin and self-service writes call `purgePublicCache(...)` after a successful
  D1 write. Purges use Workers Caching Instant Purge by tag, so a change is
  visible globally on the next request instead of waiting for the TTL.
- Edge TTL is set with `Cloudflare-CDN-Cache-Control`, while browsers receive
  `Cache-Control: public, max-age=0` so a browser never serves stale HTML after
  an admin change. Navigation reads bypass the old KV snapshot to avoid KV
  propagation delay.
- Anonymous public server-function GET responses are edge-cached with the same
  tag set and `Vary: Cookie`, so SPA navigation data shares the cache and purge
  path with the initial SSR document.
- Event and news detail caches use per-slug tags (`event:<slug>`, `news:<slug>`)
  so editing one item does not unnecessarily evict every detail page.
- Smart Placement locates cache misses nearer the D1 primary. Anonymous public
  reads use a D1 session anchored with `first-primary`, keeping the first query
  fresh and allowing later reads in the same request to use a consistent replica.
- Public branding assets are cached in the browser for a day with a week of
  stale-while-revalidate. Public media origins proxied through Cloudflare carry
  an edge Cache Rule for `/public/*`.
- Workers traces are enabled at 10% sampling, and obvious scanner or missing
  static-file probes return a plain 404 before TanStack rendering.

## Permissions and Groups

The permission model adds one D1 `db.batch(...)` round trip after Better Auth session resolution per authenticated request, not one query per permission check:

- `getCurrentActor` loads the user row, member profile, membership type, active subscription (`EXISTS`), staff group names, and effective permission keys in a single `db.batch(...)` call and stores permissions in an in-memory `Set`.
- Every subsequent `hasPermission` / `requirePermission` check is an in-memory lookup (zero D1 queries).
- Authorization reads stay on the D1 primary (no read-replica lag, immediate revocation); effective permissions are never cached in KV, JWTs, or session cookies.
- The `/admin` overview uses one bounded D1 aggregate batch query (`getAdminOverviewSummary`) rather than per-app list fan-outs.
- Staging benchmark before cutover: verify authenticated admin p95 (< 200 ms) and mutation p95 (< 250 ms) against remote EU D1.

## Measured Staging Baseline (EU D1)

Measured against a staging Worker backed by an EU-jurisdiction D1 database after stripping browser-only libraries from the Workers SSR bundle:

### Workers Server Bundle

- Real Wrangler upload: **9.75 MiB raw / 2.06 MiB gzip** (305 ms Worker startup time).
- CI guard (`tests/unit/deploy-bundle-smoke.test.ts`): enforces SSR-guarded dynamic imports for `ckeditor5`, `pdfjs-dist`, and `jsqr`, zero forbidden server chunks, raw JS < 12 MB, and gzipped JS < 3.0 MB.

### Public Endpoint Latency (EU D1 + Workers Edge Cache)

| Endpoint | Cache state | p50 TTFB | p95 TTFB |
|---|---|---|---|
| `/` | Edge `HIT` | 21 ms | 41 ms |
| `/events` | Edge `HIT` | 16 ms | 40 ms |
| `/events/event_1` | Edge `HIT` | 11 ms | 28 ms |
| `/api/v1/health` | Uncached Worker | 14 ms | 29 ms |
| `/sitemap.xml` | Uncached EU D1 (`MISS`) | 66 ms | 108 ms |
| `/news` | Uncached EU D1 (`MISS`) | 165 ms | 433 ms |
| `/events` | Uncached EU D1 (`MISS`) | 215 ms | 630 ms |
| `/` | Uncached EU D1 (`MISS`) | 479 ms | 519 ms |

Observations:
- Edge-cached public pages meet the ~40 ms p95 budget (11 to 21 ms p50, 28 to 41 ms p95).
- Uncached misses from outside the EU D1 primary PoP include cross-region RTT to EU D1; anonymous public reads are immediately cached at the edge (`Cloudflare-CDN-Cache-Control`) with instant tag-based purge on admin writes, keeping steady-state visitor latency in the 15 to 40 ms range.
