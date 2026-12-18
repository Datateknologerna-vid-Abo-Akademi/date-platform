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
3. **Post-Commit Execution**:
   - Event invoice creation is enqueued via Cloudflare Queues (`billing.create_event_invoice`) ONLY after the registration batch commits to D1.
   - Free events (`amount_cents === 0`) send a confirmation email without generating a payable invoice.
4. **CSV Export**:
   - Reference-number CSV exports require view permission on both billing configurations and invoices.
