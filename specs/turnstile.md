# Turnstile Verification Contract (`src/platform/security/turnstile.ts`)

## Purpose

Public write endpoints accept anonymous input. This guard verifies a Cloudflare
Turnstile token before the write reaches the service layer, replacing Django's
`core.utils.validate_captcha` calls.

## Protected endpoints

- Member signup (`signupMemberFn`)
- Event registration (`registerForEventFn`)
- Event management-link request (`requestManagementLinkFn`)
- Feedback (`submitFeedbackFn`)
- Harassment report (`submitHarassmentReportFn`)
- Klotterplanket post (`createKlotterPostFn`)

Each handler calls `verifyTurnstile` before any database or Queue work. A failed
check returns `{ ok: false, code: "captcha_failed" }`, or the endpoint's existing
failure shape.

## Configuration

- `TURNSTILE_SECRET_KEY` enables server verification and is a Wrangler secret.
- `TURNSTILE_SITE_KEY` is the public key used by
  `src/components/forms/TurnstileWidget.tsx`. It is read through the root site
  context so every form can render the widget.
- Without a secret, verification returns `{ ok: true, skipped: true }`. This is
  required for local development and tests, but a deployment that exposes
  public forms must set both values. A secret without a site key makes the
  server reject submissions that have no widget token.

## Verification

- The token is posted to
  `https://challenges.cloudflare.com/turnstile/v0/siteverify` with the secret,
  response token, and the client IP when the `CF-Connecting-IP` header exists.
- A `2xx` response is accepted only when `success === true`.
- A non-`2xx` siteverify response throws, so the write fails closed instead of
  bypassing verification.
- Tokens are single use. The form widget is reset after every submission and
  the token state is cleared.

## Tests

`tests/workers/turnstile-runtime.test.ts` covers the skip path, missing token,
successful verification, rejected verification, and the request payload.
