# Transactional Email Contract (`src/platform/email`)

## Purpose

Every member-facing email in the platform is produced by a Queue job. This
module is the single delivery adapter so account approval, event management
links, invoices, booking confirmations, and alumni sync do not each grow their
own provider client.

## Providers

The primary provider is **Cloudflare Email Sending** through the `EMAIL`
binding (`EMAIL: bindings.sendEmail({})` in `cloudflare.config.ts`). The sender
domain must be onboarded to Email Sending, and `EMAIL_FROM` should use that
domain.

A Resend API key remains available as a fallback for environments without the
binding. Provider precedence is:

1. Cloudflare `EMAIL` binding.
2. Resend when `EMAIL_API_KEY` is set.
3. `not_configured`.

- `EMAIL_FROM` is an optional sender identity such as
  `DaTe <no-reply@datateknologerna.org>`. When unset, the adapter uses
  `<association short name> <association email>`.
- The Cloudflare binding receives the sender as `{ email, name }` when a display
  name is present. The Resend fallback receives the original string.
- Both providers receive both the plain-text body and an optional HTML body.
- Booking confirmations carry an optional calendar through both queue jobs. The adapters attach `booking-<id>.ics` as `text/calendar` with method `PUBLISH`. Cloudflare receives the calendar text and Resend receives its UTF-8 bytes encoded as base64.

## Queue semantics

- Success acknowledges the message and logs `job.email.sent` without the
  recipient address or body.
- Cloudflare `E_RATE_LIMIT_EXCEEDED`, `E_DAILY_LIMIT_EXCEEDED`,
  `E_EMAIL_SENDING_NOT_READY`, and `E_INTERNAL_SERVER_ERROR` are retryable.
- Other Cloudflare errors, including sender, recipient, validation, and
  delivery failures, are permanent rejections.
- Resend `429` and `5xx` responses, and network errors, are retryable. Other
  `4xx` responses are permanent.
- A message may only be enqueued after the D1 write that produced it has
  committed. Durable domain mutations write their queue jobs into `job_outbox`
  inside the same D1 batch and immediately attempt fast-path dispatch; the
  5-minute scheduled trigger drains any pending outbox rows with exponential
  backoff, scrubs `payload_json` upon dispatch, and keys consumer idempotency
  on `outbox:<id>` so re-dispatches never send duplicate emails.

## Privacy

Logs record the recipient domain, subject, locale, provider, provider message
id, and failure reason. They never record the full recipient address or the
body.

## Tests

`tests/workers/email-runtime.test.ts` covers:

- unconfigured delivery
- Cloudflare success, retryable failure, and permanent failure
- Resend fallback success, rejection, and outage
- consumer acknowledgement and retry behavior
