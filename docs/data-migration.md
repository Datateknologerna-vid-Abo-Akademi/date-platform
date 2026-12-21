# Django to D1 Data Migration

Reference for the repeatable Django (`date-website`) to Cloudflare D1 import pipeline in [`scripts/migrate-from-django/`](../scripts/migrate-from-django/README.md). For step-by-step provisioning, cutover, and rollback, see [cutover-runbook.md](./cutover-runbook.md).

## Design Principles

1. **Idempotent replays**: Deterministic legacy IDs + `ON CONFLICT DO UPDATE` let imports be re-run safely against staging or production D1 without changing platform IDs or duplicating rows.
2. **Zero password resets**: Django `pbkdf2_sha256` hashes import directly into Better Auth `account.password` (including iteration counts above Web Crypto's 100k cap via `@noble/hashes`) and rehash transparently to scrypt on first sign-in.
3. **2FA and passkey continuity**: When `BETTER_AUTH_SECRET` is provided during migration, confirmed Django TOTP devices (`otp_totp.totpdevice`, 6-digit / 30s / `t0=0`) and static backup codes are encrypted into Better Auth's `two_factor` table, and confirmed WebAuthn credentials (`django_otp_webauthn.webauthncredential`) import into `passkey`. If `BETTER_AUTH_SECRET` is omitted (for example in dry runs), TOTP devices are skipped with a warning rather than written in plaintext.
4. **Zero-copy B2 media**: Existing Backblaze B2 buckets and `public` / `media` prefixes connect directly via `src/platform/storage`. For local or non-B2 files, `scripts/migrate-from-django/media-sync.ts` copies objects while preserving relative keys.

## Mapping Rules and Known Limits

- **Accounts & permissions**: Imports `members.member`, `contenttypes`, `auth.permission`, `auth.group`, group memberships, and direct permissions. Empty-email legacy member rows receive deterministic non-routable placeholders (`missing-email-<pk>@legacy.invalid`, `email_verified = 0`) with a warning to preserve foreign keys. Exact 1-to-1 legacy permission codenames map to `PERMISSION_CATALOGUE`; unmapped or destructive/combined codenames are skipped with warnings.
- **Permission profiles & payments**: Maps integer `permission_profile` values `1..5` (`freshman`, `ordinary`, `supporting`, `senior`, `non_voting`) and stores subscription payment amounts in cents.
- **Large rich-text bodies**: Oversized HTML/base64 fields emit chunked `INSERT`/`UPDATE` statements to stay within D1's per-statement size limit.
- **Archive & exam keys**: Private `archive.Document` and public `archive.PublicFile` rows use distinct prefixed IDs so overlapping Django primary keys do not collide.
- **Polls**: Legacy `polls.vote` does not store the selected choice; choice totals come from `polls.choice.votes`, and voter locks import without a choice.
- **GitHub login**: Legacy `members.member.github_id` is not imported; members re-link GitHub if needed.
- **Alumni tokens**: Imported with their legacy 24-hour expiry and stored as SHA-256 hashes.

## Verification

- Never commit real dumps, credentials, or PII. Rehearsals use source-side scrubbed exports.
- The local fixture in `tests/fixtures/django/postgres-seeded-dump.json` is tested in `tests/workers/migration-fixture-runtime.test.ts`.
- Before cutting over an association, run `pnpm migrate:apply -- --dry-run` first, then apply to the preview D1 database and verify `PRAGMA foreign_key_check` returns 0 violations and key row counts (`user`, `events`, `event_attendees`, `gallery_photos`, `subscription_payments`, `expense_claims`) match Django.
