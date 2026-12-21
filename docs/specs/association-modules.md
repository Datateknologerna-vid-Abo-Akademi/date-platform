# Association-Specific Modules Spec

Every module below is gated by `association.features.<flag>` and returns 404 / feature-disabled when turned off. See [feature-flags.md](./feature-flags.md).

## Room Booking (`src/features/booking`)

- Deterministic 6-digit per-room code via `HMAC-SHA256(secret, "booking-code:<roomId>:<codeGeneration>")` (big-endian uint64 mod 1,000,000); rotating atomically increments `code_generation`.
- Enforces `end > start`, 10-minute past-start grace on creation, 7-day max duration, closures checked before overlaps, and permits touching intervals (`end === newStart`).
- Public routes: `/booking`, `/booking/<roomId>`, `/booking/mine`, `/booking/cancel`. Signed-in members book directly; anonymous visitors pass Turnstile and room-code verification (HttpOnly cookie bound to room + `codeGeneration`; rotation invalidates immediately).
- Confirmations include an importable `.ics` calendar attachment. Started bookings keep frozen times on edit.

## Expenses (`src/features/expenses`)

- `amountCents > 0`; `bank` requires a valid ISO 13616 mod-97 IBAN (formatted on save); `cash` clears `bankAccount`.
- Receipts upload directly to private B2 under opaque UUID keys (`expenses/receipts/<year>/<uuid>.<ext>`, allowed extensions `jpg/jpeg/png/gif/webp/pdf`).
- Five-stage workflow: `pending` -> `approved`/`rejected` -> `signed` -> `paid` (with reverse-order undo). Self-approval and self-signing are rejected; signing renders and stores the PDF in private B2 and rolls back on failure.
- Member routes (`/expenses`, `/expenses/new`, `/expenses/<claimId>`) show only the member's own claims; treasurers review claims and manage signature stamps at `/admin/expenses`.

## Alumni (`src/features/alumni`)

- Public routes: `/alumni/signup`, `/alumni/update`, `/alumni/update/<token>` (all require consent; signup and update-link requests are Turnstile-protected).
- Submissions enqueue `alumni.sync_sheet` after D1 commit. Sync uses `ALUMNI_SETTINGS` JSON (`auth` service account + `sheet` ID), a D1 sync lease to serialize appends, and stage markers to prevent duplicate rows/audit entries on retry.
- Update tokens expire after 24 hours, are stored as SHA-256 hashes, and accept only the first atomic update. Blank update fields keep existing sheet values; an explicit newsletter opt-out counts as a change. Daily cron retries unsynced submissions.

## Attendance (`src/features/attendance`)

- RFC 6238 6-digit SHA-1 TOTP accepts current step and `drift = -1` (rejects future and older steps).
- Presence is derived from the newest `(timestamp, id)` `attendance_changes` row (`ENTER = 0`, `LEAVE = 1`); conflicting `ENTER` when present or `LEAVE` when absent returns 409 semantics.
- `attendance_polls` links room-only polls to meetings. Public check-in at `/attendance` and `/attendance/<slug>` accepts 6-digit codes or same-origin QR URLs; failed guest checkouts never create a guest row.
- Staff overview at `/attendance/<slug>/overview` updates live via WebSocket and supports corrections, deletions, and CSV export.

## CTF (`src/features/ctf`)

- All flag guesses are recorded; first-blood is awarded only if the flag is unsolved and the user has not already solved another flag in that CTF.
- Flag pages (`/ctf/<slug>/<flagSlug>`) never expose `flagValue` or `solution` before the CTF ends. Post-mortems (`/ctf/post-mortem/<slug>`) require sign-in + `ctfEnded` + `publishedAt <= now`.

## Klotterplanket (`src/features/klotterplanket`)

- Anonymous posts (`pseudonym` <= 50 chars, `content` <= 1000 chars), never linked to user accounts, Turnstile-protected, shown newest-first (capped at 100 posts) with Europe/Helsinki timestamps.

## Lucia (`src/features/lucia`)

- Candidates filtered by `publishedAt <= now` (`NULL` and future hidden); managed at `/admin/lucia`.
