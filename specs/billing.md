# Billing Domain Contract (`src/features/billing`)

Derived from DaTe 2.0 `docs/dev/billing.md`.

## Core Invariants

1. **Finnish 7-3-1 Reference Numbers (`src/features/billing/reference.ts`)**:
   - Right-to-left repeating weights `7, 3, 1`.
   - Check digit = `(10 - (weightedSum % 10)) % 10`.
   - Printed in right-aligned groups of 5 digits for bank invoices.
2. **Selection Pricing**:
   - Stored in integer euro cents (`base_price_cents`, `amount_cents`) to eliminate floating-point rounding drift.
   - If `price_selector` is set, resolves the attendee's answer from `preferences_json` against `selection_prices_json`; missing or unknown answers throw explicitly.
3. **Post-Commit Execution & Transactional Outbox**:
   - Event invoice creation (`billing.create_event_invoice`) is written into the `job_outbox` table inside the same D1 batch as the registration commit, then dispatched immediately on the fast path to Cloudflare Queues. If `JOBS.send` fails or the Worker crashes before dispatch, the 5-minute cron drainer automatically retries with backoff and alerts on exhaustion.
   - Invoice and free-event confirmation `email.send` jobs are likewise written into `job_outbox` (atomically with `event_invoices` for paid events, and idempotently keyed per `(eventId, attendeeId)` for free events).
   - Free events (`amount_cents === 0`) send a confirmation email without generating a payable invoice.
4. **CSV Export**:
   - Reference-number CSV exports require view permission on both billing configurations and invoices.
