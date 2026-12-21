# Billing Spec (`src/features/billing`)

## Core Invariants

1. **Finnish 7-3-1 reference numbers (`src/features/billing/reference.ts`)**:
   - Right-to-left repeating weights `7, 3, 1`; check digit = `(10 - (weightedSum % 10)) % 10`.
   - Printed in right-aligned groups of 5 digits on bank invoices.
2. **Selection pricing**:
   - Stored in integer euro cents (`base_price_cents`, `amount_cents`) to avoid floating-point drift.
   - When `price_selector` is set, resolves the attendee's answer from `preferences_json` against `selection_prices_json`; missing or unknown answers throw explicitly.
3. **Transactional outbox**:
   - `billing.create_event_invoice` is written to `job_outbox` inside the same D1 batch as the registration commit and dispatched immediately on the fast path. Failed dispatches are retried with backoff by the 5-minute cron drainer.
   - Invoice and free-event confirmation `email.send` jobs also write to `job_outbox` (atomically with `event_invoices` for paid events; idempotently keyed per `(eventId, attendeeId)` for free events).
   - Free events (`amount_cents === 0`) send a confirmation email without issuing a payable invoice.
4. **CSV export**:
   - Reference-number CSV exports require view permission on both billing configurations and invoices.
