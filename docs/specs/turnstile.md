# Turnstile Verification Spec (`src/platform/security/turnstile.ts`)

## Protected Endpoints

- Member signup (`signupMemberFn`)
- Event registration (`registerForEventFn`)
- Event management-link request (`requestManagementLinkFn`)
- Feedback (`submitFeedbackFn`)
- Harassment report (`submitHarassmentReportFn`)
- Klotterplanket post (`createKlotterPostFn`)

Each handler calls `verifyTurnstile` before any database or Queue work. Failed checks return `{ ok: false, code: "captcha_failed" }` (or the endpoint's error shape).

## Configuration & Behavior

- `TURNSTILE_SECRET_KEY` (Worker secret) enables server verification; `TURNSTILE_SITE_KEY` renders `src/components/forms/TurnstileWidget.tsx`.
- When `TURNSTILE_SECRET_KEY` is unset (local dev/tests), verification returns `{ ok: true, skipped: true }`. Production deployments exposing public forms must set both keys.
- Tokens are verified against `https://challenges.cloudflare.com/turnstile/v0/siteverify` with secret, token, and `CF-Connecting-IP` when present. Non-`2xx` responses throw (fail closed).
- Tokens are single-use; the form widget resets and clears token state after every submission.
