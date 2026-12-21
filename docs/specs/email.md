# Transactional Email Spec (`src/platform/email`)

## Providers

Every member-facing email is sent asynchronously via Cloudflare Queues through this single adapter. Provider precedence:

1. **Cloudflare Email Sending** (`EMAIL` binding in `cloudflare.config.ts`)
2. **Resend** fallback when `EMAIL_API_KEY` is set
3. `not_configured`

- `EMAIL_FROM` sets the sender identity (defaults to `<association short name> <association email>`). Cloudflare receives `{ email, name }` when a display name is present; Resend receives the raw string.
- Both providers support plain-text + optional HTML bodies and `text/calendar` (`booking-<id>.ics`, method `PUBLISH`) attachments.

## Queue & Outbox Semantics

- Durable domain mutations write email jobs into `job_outbox` inside the same D1 batch as the state change and attempt immediate fast-path dispatch.
- The 5-minute scheduled trigger drains pending outbox rows with exponential backoff, scrubs `payload_json` after dispatch, and keys consumer idempotency on `outbox:<id>` so retries never send duplicate emails.
- Retryable errors: Cloudflare `E_RATE_LIMIT_EXCEEDED`, `E_DAILY_LIMIT_EXCEEDED`, `E_EMAIL_SENDING_NOT_READY`, `E_INTERNAL_SERVER_ERROR`; Resend `429`, `5xx`, and network errors. All other errors are permanent rejections.

## Privacy

- Logs record recipient domain, subject, locale, provider, message ID, and failure reason; never the full recipient address or email body.
