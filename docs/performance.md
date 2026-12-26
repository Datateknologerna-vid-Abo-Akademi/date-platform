# Performance Budgets & Caching

## Latency Budgets

| Workload | Target (p95) | Mechanism |
| --- | --- | --- |
| Public homepage / news / events (cache hit) | < 40 ms TTFB | Workers Caching (`Cloudflare-CDN-Cache-Control: max-age=30, stale-while-revalidate=120`) + tag purge |
| Public homepage / event detail (cache miss) | < 120 ms TTFB | Indexed D1 queries (<= 3 round trips, zero full-table scans) + Smart Placement |
| Event registration POST (steady state) | < 150 ms | Two-round-trip pure-D1 path: Web Crypto Better Auth cookie verification + single preload `batch()` (auth, event, fields, billing, rate-limit read) + single atomic write `batch()` (folded D1 rate-limit upserts, capacity check, step-10 numbering, conditional billing outbox) + `waitUntil` post-commit cache purge, live broadcast, and outbox dispatch |
| Event registration burst (100 concurrent) | 0 oversubscriptions, < 500 ms p95 | Two-round-trip pure-D1 atomic `batch()` (no Durable Object write-path contention, no separate rate-limit round trip) |
| Poll vote POST burst (100 concurrent) | 0 duplicate votes, 0 secrecy leaks, < 500 ms p95 | Two-round-trip pure-D1 path: Web Crypto Better Auth cookie verification + single preload `batch()` (question, choices, actor profile/subscription, existing vote, meeting presence, short-circuited rate-limit read) + single atomic write `batch()` (secret-ballot `poll_votes` insert or folded `anyone` rate-limit upserts + single conditional `UPDATE poll_choices`) + `waitUntil` per-poll cache purge (skipped while results are hidden) |
| Authenticated poll detail GET (100 concurrent) | < 250 ms p95 | Single D1 `batch()` round trip after Web Crypto Better Auth cookie verification (question, choices, gated voter count, session + existing vote + attendance presence) |
| Live attendee broadcast | < 100 ms fan-out | Hibernatable WebSockets in `EventRegistrationRoom` (post-commit `waitUntil` fan-out only) |
| Admin bootstrap & page load | < 200 ms p95 | Better Auth session + single D1 `batch()` for actor, profile, subscription, and permissions |
| Permission / group mutation | < 250 ms p95 | Single D1 `batch()` writing mutation + audit row |
| Worker bundle & startup | < 12 MB raw / < 3.0 MB gzip | Browser-only libs (`ckeditor5`, `pdfjs-dist`, `jsqr`) SSR-guarded; checked in `deploy-bundle-smoke.test.ts` |

## D1 Query Discipline

- Index every foreign key and lookup/sort column (`schema-migration-drift.test.ts` enforces leading-column FK indexes).
- Batch dependent writes and actor loading with `db.batch([...])`. Never query permissions per check or per row.
- Keep authorization reads on the D1 primary (no replica lag or KV caching for permissions).
- Stay well under D1's 100-bound-parameter limit (chunk `IN (...)` and bulk inserts to <= 50 values).
- Offload emails, PDF/invoice generation, and Google Sheets sync to Cloudflare Queues (`job_outbox`).
- Keep `/admin` overview counts in one bounded aggregate batch (`getAdminOverviewSummary`).

## Public Edge Caching and Invalidation

- Workers Caching caches anonymous public HTML, public API feeds, and anonymous public GET server functions (`Vary: Cookie`). Authenticated responses and unconfigured endpoints return `Cache-Control: private, no-store`.
- Browsers receive `Cache-Control: public, max-age=0`; edge TTL is set via `Cloudflare-CDN-Cache-Control` so stale HTML never sticks in browser caches.
- Responses carry dependency `Cache-Tag` values (`events`, `news`, `pages`, `gallery`, `polls`, `publications`, `functionaries`, `ads`, `instagram`, `booking-rooms`, `navigation`, plus per-item `event:<slug>`, `news:<slug>`, and `poll:<id>`).
- Admin and self-service writes call `purgePublicCache(...)` after committing to D1 for instant global invalidation. Event attendee registrations, edits, and cancellations purge only `event:<slug>` tags (`includeList = false`) so `/` and `/events` stay edge-cached during bursts (refreshing within their 30s edge TTL while live viewers receive instant WebSocket updates); event create, edit, and delete also purge `events`. Poll votes purge only `poll:<id>` off the critical path via `waitUntil` when `showResults` is enabled (skipping purge while results are hidden so `/polls` stays cached during general-meeting bursts); poll admin mutations purge both `polls` and `poll:<id>`.
- Anonymous public reads use a `first-primary` D1 session for freshness with replica reads on subsequent queries in the same request.
- Scanner/missing static-file probes return a fast plain 404 before TanStack rendering.

## Measured EU D1 Baseline

- **Worker upload**: 9.75 MiB raw / 2.06 MiB gzip (305 ms startup).
- **Edge-cached public TTFB**: `/` 21 ms p50 (41 ms p95), `/events` 16 ms p50 (40 ms p95), `/events/<slug>` 11 ms p50 (28 ms p95), `/api/v1/health` 14 ms p50 (29 ms p95).
- **Remote EU production rehearsal**: `/` 46 ms p50, `/events` 41 ms p50, `/news` 40 ms p50, `/publications/publications` 100 ms p50.
- **Event registration burst (remote EU D1 + real Queue, 5 repeats at N=100)**: full authenticated `prod-100` at 297/345 ms server p50/p95 (373 ms client p95, 258 req/s), billed `prod-billing-100` at 332/350 ms server p50/p95 (387 ms client p95, 100/100 real Queue dispatch), hard-capped `prod-child-cap30-100` at 269/284 ms server p50/p95 with 0 oversubscriptions.
- **Polls voting and detail burst (remote EU D1, 5 repeats at N=100)**: full authenticated `prod-100` at 226/246 ms server p50/p95 (283 ms client p95, 327 req/s; down from 728/759 ms and D1 overload errors on the legacy multi-RT path), multi-choice `prod-multi-100` at 237/265 ms server p50/p95 (322 req/s), attendance-linked meeting `prod-attendance-100` at 201/237 ms server p50/p95 (70/100 present accepted, 30/100 absent rejected, 250 req/s; down from 801/820 ms), `prod-anyone-100` folded rate limit at 206/244 ms server p50/p95 (322 req/s), authenticated `prod-detail-100` at 122/128 ms server p50/p95 (596 req/s; down from 758/778 ms), and 20-way same-voter `prod-duplicate-race-20` at 64/68 ms server p50/p95 with exact 1/20 accepted, 0 ballot secrecy violations, and 0 vote-count drift.
