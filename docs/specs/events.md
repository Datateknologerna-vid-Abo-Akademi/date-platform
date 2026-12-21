# Events Spec (`src/features/events`)

## Publication Visibility

- `published_at IS NULL` -> hidden draft
- `published_at > now` -> scheduled (hidden from public)
- `published_at <= now` -> public

## Capacity & Reserve Overflow

- `sign_up_max_participants = 0` means unlimited.
- **Child events** (`parent_event_id IS NOT NULL`) hard-block signups once `attendee_count + seats > sign_up_max_participants`.
- **Parent/standalone events** stay open when full and allow uncapped overflow onto the reserve list with a reserve notice.
- Child events store attendees against their parent (`storageEventId = event.parentEventId ?? event.id`) while recording `original_event_id`.

## Concurrent Registration & `attendee_nr`

- Per-storage-event Durable Object (`EventRegistrationRoom`) lazily seeds `claimed_emails` and per-child `event_counts` from D1 and serializes burst reservations in SQLite `transactionSync` (zero oversubscription, zero duplicate emails, zero `attendee_nr` collisions).
- Unconfirmed reservations arm a 15-second DO `alarm()`. Successful D1 commits confirm the claim; crashed Workers are self-healed by `alarm()` reconciling stale pending claims against D1.
- Optional client `idempotencyKey` (stored as `idempotency_key_hash` with `UNIQUE(event_id, idempotency_key_hash)`) replays the original confirmation on retry only when both key hash and normalized email match.
- `attendee_nr` allocates in steps of 10 (`floor(max / 10) * 10 + 10`, plus `+20` for an avec). D1 `UNIQUE(event_id, email)` and `UNIQUE(event_id, attendee_nr)` remain final guards.

## Change & Cancel Links

- `/events/$slug/change` enforces published status, sign-up enabled, no redirect link, and members-only login, and rate-limits verified requests per event (150/h), IP (5/h), and event+email (3/h).
- Requests always return an identical response for registered and unregistered emails; actual lookup runs asynchronously in the Queue consumer (`event.send_management_link`).
- HMAC-SHA256 tokens bind `(eventId, attendeeId, email, expiresAtMs)`. Updating an attendee's email invalidates earlier links.
- Deadlines: `change_deadline = min(sign_up_deadline, event_date_end)`; `cancel_deadline = null` if cancelling is disabled, else `min(sign_up_cancelling_deadline ?? change_deadline, event_date_end)`. Tokens stay valid through `max(change_deadline, cancel_deadline)`.
- Self-cancellation requires explicit confirmation and is blocked when an invoice exists. Stored choice answers remain selectable even if the choice was later renamed or removed.

## Public Display & Live Updates

- Public attendee table columns: `#`, `Namn`, and `public_info` fields in reversed `choice_number` order (anonymous attendees show the anonymized label; reserve rows use the `event-full` muted style).
- Joint events with `redirect_link` point to the external destination in listings, calendars, and detail routes.
- Live attendee updates connect to `/ws/events/<eventId>` via Hibernatable WebSockets on `EventRegistrationRoom`. Mutations broadcast `room.invalidate`, triggering a non-cached resync from `getEventLiveAttendeesFn`.
