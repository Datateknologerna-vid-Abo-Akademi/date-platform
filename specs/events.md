# Events Domain Contract (`src/features/events`)

Derived from DaTe 2.0 `docs/dev/events.md` and `events/registration.py`.

## Admin Editing

Staff with the `events` scope create an event at `/admin/events` and edit it at
`/admin/events/<eventId>`. The editor covers the public basics (titles and
descriptions in Swedish, English, and Finnish, slug), schedule and scheduled
publication, capacity, registration windows for members and others, the sign-up
deadline, self-service cancelling and its deadline, avec, passcode, captcha,
members-only content, title shine, legacy event template (`events/arsfest.html`
and KK gala/seasonal templates), optional external redirect link, background
image key and layout, and parent event. Registration fields are added, edited,
reordered, and removed from the same page. The events list links each row to its
editor and to the public page.

## Core Invariants

1. **Publication visibility**:
   - `published_at IS NULL` → hidden draft.
   - `published_at > now` → scheduled (hidden from public).
   - `published_at <= now` → public.
2. **Capacity & Reserve Overflow (restored 2026-08 parity rule)**:
   - `sign_up_max_participants = 0` means unlimited.
   - **Child events** (`parent_event_id IS NOT NULL`) hard-block signups once `attendee_count + seats > sign_up_max_participants`.
   - **Parent/standalone events** remain open when full and allow uncapped overflow onto the reserve list, showing a reserve notice.
   - Child events store attendees against their parent event (`storageEventId = event.parentEventId ?? event.id`) and track `original_event_id`.
3. **Concurrent Registration, Self-Healing & Step-10 `attendee_nr`**:
   - Per-storage-event Durable Object (`EventRegistrationRoom`) lazily seeds `claimed_emails` and per-child `event_counts` from D1 on cold start and serializes burst reservations in SQLite `transactionSync`: zero oversubscription on child events, zero duplicate emails, zero `attendee_nr` collisions.
   - Reservations enter `claimed_emails` as unconfirmed (`confirmed = 0`) and arm a Durable Object `alarm()` (15s window); successful D1 commits confirm the reservation, while crashed Workers are self-healed by `alarm()` verifying stale pending claims against D1 and reclaiming leaked seats.
   - `releaseClaimedEmail` decrements counts strictly by deleted rows (idempotent across retries), and public signups reconcile and retry once on an `attendee_nr` unique collision.
   - Optional client-generated `idempotencyKey` (stored hashed as `idempotency_key_hash` on the primary `event_attendees` row with `UNIQUE(event_id, idempotency_key_hash)`) replays the original confirmation on dropped-connection retries when both the key hash and normalized email match, without leaking attendee numbers to mismatched callers.
   - `attendee_nr` allocates in steps of 10 (`floor(max / 10) * 10 + 10`, plus `+20` for an avec) so legacy/imported non-step-10 numbers never collide.
   - D1 `UNIQUE(event_id, email)` and `UNIQUE(event_id, attendee_nr)` remain final persistence guards.
4. **Change & Cancel Links**:
   - `/events/$slug/change` checks that the event is published, has sign-up enabled, has no redirect link, and redirects members-only events to login before rendering. It shows the management-closed notice and deadline and rate-limits verified submissions per event (150/hour), client IP (5/hour when present), and event+email (3/hour) after captcha validation.
   - Request endpoint always returns an identical response for registered and unregistered emails; actual lookup runs asynchronously in the Cloudflare Queue consumer (`event.send_management_link`) to prevent timing/enumeration leaks.
   - HMAC-SHA256 signed tokens bind `(eventId, attendeeId, email, expiresAtMs)`. Correcting an attendee's email invalidates previously mailed links.
   - Change deadline = `min(sign_up_deadline, event_date_end)` (or `event_date_end` if deadline unset).
   - Cancel deadline = `null` when `sign_up_cancelling` is false; otherwise `min(sign_up_cancelling_deadline ?? change_deadline, event_date_end)`.
   - Management tokens remain valid through `max(change_deadline, cancel_deadline)`. The manage page shows stored values, change/cancel deadlines and closed notices, keeps stored choice answers selectable even if the option was later renamed or removed, requires explicit confirmation before cancelling, blocks self-cancellation when an invoice exists, and links back to the event.
   - The public detail page removes the redundant passcode input once unlocked, shows localized remaining-places copy, supports `sides` background art (left/right side images plus banner), switches Årsfest to `#/attendee-list` after signup, and renders Tomtejakt as a scrolling page. Tomtejakt and Wappmiddag apply an event background image when set.
   - The public attendee list renders the legacy table: `#`, `Namn`, and one column per registration field marked `public_info`, in Django's reversed `choice_number` order. Missing answers are blank, booleans render as `True`/`False`, anonymous attendees render the italic anonymized label, and reserve-list rows use the muted `event-full` color.
   - Joint events with a Django `redirect_link` keep that external destination in the imported event, the public event listing, the homepage calendar, and the event detail route. The Django importer trims surrounding whitespace before storing the URL.
5. **Live Attendee List**:
   - Clients connect to `/ws/events/<eventId>` routed to the storage event's `EventRegistrationRoom` using Cloudflare Hibernatable WebSockets (replacing Django Channels).
   - `room.snapshot` returns the per-child attendee count for child events and the storage event count for parent/standalone events.
   - Cancellations, attendee edits, reorders, admin mutations, and GDPR anonymizations broadcast `room.invalidate`, and `useLiveAttendees` resynchronizes from the non-cached `getEventLiveAttendeesFn` endpoint on WebSocket reconnect, initial snapshot mismatch, or `room.invalidate`.
