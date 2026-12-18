# Stage 5 Contract: Association-Specific Modules

Derived from DaTe 2.0 `docs/dev/{booking,expenses,alumni,attendance,ctf,klotterplanket,lucia}.md`.

Every module below is strictly capability-gated via `association.features.<capability>` and returns 404 / disabled when turned off for an association. See [feature-flags.md](./feature-flags.md) for the global flag matrix and enforcement layers.

## Invariants

1. **Room Booking (`src/features/booking`, `date`)**:
   - Deterministic 6-digit per-room code derived via `HMAC-SHA256(secret, "booking-code:<roomId>:<codeGeneration>")` (big-endian uint64 mod 1,000,000).
   - Rotating increments `code_generation` atomically in SQL (`code_generation + 1`).
   - Validation enforces `end > start`, 10-minute past-start grace on creation, 7-day max duration, room closures BEFORE overlapping bookings, and permits touching intervals (`end === newStart`).
   - Public surfaces are `/booking`, `/booking/<roomId>`, `/booking/mine`, and `/booking/cancel`. Signed-in members book without a code or email prompt. Anonymous visitors complete Turnstile and the room code check before entering contact details. The server verifies an HttpOnly session cookie for the room and code generation on submission. Rotation invalidates the grant even during the previous code's grace period.
   - Anonymous confirmation links open the booking by cancel code. Editing can clear a description. Only bookings with a blank title may keep it blank.
   - The confirmation includes an importable calendar file. The recipient chooses whether to add the booking to a calendar.
   - Room pages show closures and upcoming booking titles and times only. Members edit or cancel their own upcoming bookings from `/booking/mine`; started bookings keep frozen times.
   - Staff with the `booking` scope manage rooms and closures at `/admin/booking`, including activation and closure deletion.
2. **Expenses (`src/features/expenses`, `date`)**:
   - `amountCents > 0`; `bank` requires a valid ISO 13616 mod-97 IBAN (formatted on save); `cash` clears `bankAccount`.
   - Receipt keys use opaque UUID paths (`expenses/receipts/<year>/<uuid>.<ext>`, allowed extensions `jpg/jpeg/png/gif/webp/pdf` only).
   - A treasurer-signed claim cannot transition off `approved` without unsigning first.
   - Member surfaces are `/expenses`, `/expenses/new`, and `/expenses/<claimId>`. Claims require at least one receipt, uploaded directly to private B2 storage through `/api/v1/uploads/presign` and `/api/v1/uploads/finalize`.
   - Treasurers review claims from `/admin/expenses`, where they can approve, reject, sign, and download the generated PDF. Self-approval and self-signing are rejected; signing stores the rendered PDF in private B2 storage and rolls back on failure. Members see their own claims and receipt links only.
3. **Alumni (`src/features/alumni`, `date`, `kk`, `impuls`)**:
   - Submissions enqueue `alumni.sync_sheet` via Cloudflare Queues after D1 write.
   - The queue consumer syncs to Google Sheets through the legacy `ALUMNI_SETTINGS` JSON (`auth` service account credentials and `sheet` id), using a D1 sync lease so only one worker appends at a time and stage markers so retries do not duplicate audit entries or notifications. CREATE appends the 18-column member row with a Finnish 7-3-1 reference number checked against sheet and pending references, appends `[operation, payload]` to the `audit_log` worksheet, queues welcome and admin notification emails, then marks `synced_at`. Duplicate emails are marked synced without a second row; retries after a partial append reuse the persisted `sheet_reference` instead of duplicating the member. UPDATE changes only supplied cells, stamps the Helsinki update date, and appends the audit entry.
   - Update-link requests queue `alumni.send_update_token`; the consumer checks the members sheet for the address before queueing the token email and skips unknown addresses. Unsynced submissions are retried by the daily cron handler.
   - Self-service update tokens expire after 24 hours, are stored as SHA-256 hashes (migration mapper hashes imported tokens), and an atomic D1 batch accepts only the first successful update and queues sync after commit.
   - All three forms require consent. Blank update fields leave existing values unchanged. An explicit newsletter opt-out is a change. The token determines the email address.
   - Public surfaces are `/alumni/signup`, `/alumni/update`, and `/alumni/update/<token>`. Signup and update-link requests are Turnstile-protected; the tokenized update form is not.
4. **Attendance (`src/features/attendance`, `date`)**:
   - RFC 6238 6-digit SHA-1 TOTP accepts current step and `drift = -1` (rejects future steps and older steps).
   - Presence is derived from the newest `(timestamp, id)` `attendance_changes` row (`ENTER = 0`, `LEAVE = 1`); conflicting `ENTER` when present or `LEAVE` when absent returns HTTP 409 semantics.
   - `attendance_polls` links room-only polls to meetings.
   - The staff QR rotates with the meeting code. The scanner accepts six digits or the current meeting URL on the same origin. Check-in accepts a local return path and prefilled code. The guest name stays in session storage for this meeting. A failed guest checkout must never create a guest.
   - Public surfaces are `/attendance` and `/attendance/<slug>`. Members check in and out with the rotating meeting code; events that disallow non-members require sign-in.
   - Staff with the `attendance` scope use `/attendance/<slug>/overview` for the live present list, the recent change log, corrections, deletions, and the CSV report. The page refreshes from the existing attendance WebSocket.
5. **CTF (`src/features/ctf`, `date`)**:
   - Flag guesses are always recorded; first-blood solver is awarded only if the flag is unsolved and the user has not already solved another flag in that CTF.
   - Post-mortems require authenticated user + `ctfEnded` + `publishedAt <= now`.
   - Member surfaces are `/ctf`, `/ctf/<slug>`, `/ctf/<slug>/<flagSlug>`, `/ctf/post-mortem`, and `/ctf/post-mortem/<slug>`.
   - Flag pages expose the clue and submission form but never return `flagValue` or `solution` before the CTF ends. Post-mortems reveal solutions only through the visibility gate.
   - Staff with the `ctf` scope create and publish events, add and delete flags with clues and solutions, and write and publish the post-mortem at `/admin/ctf`.
6. **Klotterplanket (`src/features/klotterplanket`, `sf`)**:
   - Anonymous posts (`pseudonym` <= 50 chars, `content` <= 1000 chars), never linked to user accounts, capped at 100 listed posts newest-first.
7. **Lucia (`src/features/lucia`, `kk`)**:
   - Candidates filtered by `publishedAt <= now` (NULL and future hidden).
