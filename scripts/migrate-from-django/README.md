# Django to Cloudflare D1 Migration Tooling

Repeatable, idempotent data import pipeline from existing DaTe 2.0 (Django + PostgreSQL) sites into per-association Cloudflare D1 databases.

## Export from Django (Existing Site)

Run on a read-only snapshot or backup of the association's Django instance (never point coding agents at un-anonymized production PII):

```bash
python manage.py dumpdata \
  contenttypes.ContentType \
  auth.Permission \
  auth.Group \
  members.Member \
  members.MembershipType \
  members.Subscription \
  members.SubscriptionPayment \
  functionaries.FunctionaryRole \
  functionaries.Functionary \
  news.Category \
  news.Post \
  gallery.Album \
  gallery.Photo \
  exambank.ExamArchive \
  exambank.ExamBankAccessSettings \
  exambank.ExamFile \
  archive.Collection \
  archive.Document \
  archive.PublicFile \
  events.Event \
  events.EventRegistrationForm \
  events.EventAttendees \
  polls.Question \
  polls.Choice \
  polls.Vote \
  ads.AdUrl \
  instagram.IgUrl \
  harassment.Harassment \
  harassment.HarassmentEmailRecipient \
  staticpages.StaticPageNav \
  staticpages.StaticPage \
  staticpages.StaticUrl \
  feedback.FeedbackSubmission \
  feedback.FeedbackEmailRecipient \
  feedback.FeedbackFormSettings \
  ctf.Ctf \
  ctf.PostMortem \
  ctf.Flag \
  ctf.Guess \
  publications.PublicationCollection \
  publications.PdfFile \
  alumni.AlumniEmailRecipient \
  alumni.AlumniUpdateToken \
  billing.EventBillingConfiguration \
  billing.EventInvoice \
  attendance.AttendanceEvent \
  attendance.AttendancePoll \
  attendance.NonMemberAttendee \
  attendance.AttendanceChange \
  booking.Room \
  booking.Closure \
  booking.Booking \
  booking.BookingSettings \
  expenses.ExpenseClaim \
  expenses.ExpenseReceipt \
  expenses.ExpenseSignature \
  klotterplanket.Post \
  lucia.Candidate \
  otp_static.StaticDevice \
  otp_static.StaticToken \
  otp_totp.TOTPDevice \
  django_otp_webauthn.WebAuthnCredential \
  --output tmp/date-export.json
```

## Convert to Idempotent D1 SQL

```bash
# Dry-run validation & counts
pnpm migrate:django -- --input tmp/date-export.json --association date --dry-run

# Generate SQL batch file
pnpm migrate:django -- --input tmp/date-export.json --association date --out tmp/date-import.sql
```

When `--out` is omitted (and `--dry-run` is not set), the generated SQL is
written to stdout and the JSON summary is written to stderr, so the SQL can be
piped directly into another command.

Oversized HTML values (inline base64 images in event, news, static-page, and
CTF bodies) are split into chunked `INSERT`/`UPDATE` statements so each SQL
statement stays under D1's per-statement limit and the stored value remains
intact. The generated file is still large, so apply it to remote D1 in shards
of a few hundred KB rather than as one upload.

## Apply to Local or Remote D1 (Auto-Sharded + Verified)

Apply D1 migrations (`migrations/`) first so all tables, indexes, and foreign keys are in place, then run `pnpm migrate:apply` to auto-shard the SQL (~350 KB batches), apply sequentially with `--resume-from` recovery, sync permissions, verify `PRAGMA foreign_key_check`, and print post-import row counts:

```bash
# Dry-run shard plan (no D1 writes)
pnpm migrate:apply -- \
  --input tmp/date-export.json \
  --association date \
  --local \
  --dry-run

# Local rehearsal
pnpm wrangler d1 migrations apply DB --local
pnpm migrate:apply -- \
  --input tmp/date-export.json \
  --association date \
  --local

# Remote association cutover
pnpm wrangler d1 migrations apply DB --remote -c dist/server/wrangler.deploy.json
BETTER_AUTH_SECRET="$BETTER_AUTH_SECRET" pnpm migrate:apply -- \
  --input tmp/date-export.json \
  --association date \
  --config dist/server/wrangler.deploy.json \
  --remote
```

If a transient error stops at shard `N`, re-run with `--sql <path> --resume-from N`. For the full production provisioning, cutover, and rollback checklist, see [specs/cutover-runbook.md](../../specs/cutover-runbook.md).

## Password Hash, 2FA, and Passkey Preservation

Imported `members.Member.password` (`pbkdf2_sha256$<iterations>$<salt>$<digest>`) values are stored verbatim in Better Auth's `account.password` column. The sign-in path verifies them with Web Crypto PBKDF2-SHA256 up to 100,000 iterations and with a pure-JS fallback above that limit, because Workers Web Crypto rejects higher counts. After the first successful sign-in the credential is rehashed to Better Auth's scrypt format, so later logins use the native path.

Confirmed WebAuthn passkeys (`django_otp_webauthn.webauthncredential`) are migrated into Better Auth's `passkey` table (Base64URL `credential_id`, Base64 COSE `public_key`, `sign_count`, `backup_eligible`, `backup_state`, `transports`, `aaguid`) so existing passkeys keep working on the same domain.

Confirmed TOTP 2FA devices (`otp_totp.totpdevice`, 6-digit / 30s) and static backup codes (`otp_static.staticdevice` + `otp_static.statictoken`) are encrypted with Better Auth's `symmetricEncrypt` and imported into `two_factor` (setting `user.two_factor_enabled = 1`) when `BETTER_AUTH_SECRET` is set in the environment. If omitted, TOTP devices are skipped with a warning so secrets are never written unencrypted.

## Media Objects

The SQL pipeline imports database rows, not stored files. After the row import, copy the legacy media tree to Backblaze B2 with the same relative keys the rows reference:

```bash
# With B2_ENDPOINT_URL, B2_REGION, B2_PUBLIC_BUCKET, B2_PRIVATE_BUCKET,
# B2_ACCESS_KEY_ID, and B2_SECRET_ACCESS_KEY set in your environment:
timeout 6h pnpm tsx scripts/migrate-from-django/media-sync.ts --source <path-to-media> --visibility public
timeout 6h pnpm tsx scripts/migrate-from-django/media-sync.ts --source <path-to-media> --visibility private
```

Use `--dry-run` first to list keys. The script keeps relative paths, applies the association B2 prefix through the shared storage adapter, and never logs credentials.

Run it only from an anonymized snapshot or a read-only backup.

## Known Import Warnings

The mapper records data it cannot represent rather than dropping it silently:

- Legacy `polls.vote` rows have no choice column. Choice totals come from `polls.choice.votes`; participant locks for restricted polls are imported with a null `choice_id`. Unrestricted polls intentionally remain repeat-votable, matching Django.
- `members.member.github_id` is not configured on the platform user, so members must link GitHub again.
- Unmapped group and member permissions remain ungranted. Review the warnings before cutover. Some platform actions combine scopes that Django authorized separately; a similar name alone is not a safe mapping.

`members.subscriptionpayment.amount_paid` is stored in integer cents, and
`booking.bookingsettings.code_instructions` is imported to the association
booking settings row. `feedback.feedbackformsettings` becomes the singleton
`feedback_settings` row, and `alumni.alumniupdatetoken` rows are imported with
the legacy 24-hour expiry (`created_at + 24h`) and a SHA-256 hash of the token
instead of the plaintext value.

## Local Django PostgreSQL rehearsal

`tests/fixtures/django/postgres-seeded-dump.json` was exported from a fresh,
seeded PostgreSQL database using the legacy Django migrations and
`manage.py dumpdata`. The Workers migration test applies that export to an
isolated D1 runtime and checks membership permissions, payment amounts, poll
voter locks, and booking instructions. This is a small integration fixture; it
does not replace a production-sized anonymized rehearsal.

The mapper now uses the real Django field names for event sign-up windows (`members_only`, `sign_up_members`, `created_time`), poll multiple choice (`multiple_choice`), attendance (`start_datetime`, `end_datetime`, `code_validity_time`), CTF (`solved_date`), and booking (`created`, `bookable_from`, `bookable_until`).

Attendee names from `events.EventAttendees.user` are kept intact rather than
split into guessed name parts. Exam and archive storage keys are copied as-is;
the import does not copy the files themselves. Private `archive.Document` and
public `archive.PublicFile` IDs can overlap in Django; the importer uses distinct
prefixed IDs so replays stay idempotent and preserve existing rows. `ads.AdUrl.ad_url` is the banner image,
and `company_url` is its optional target.
