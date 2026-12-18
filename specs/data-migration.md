# Data Migration & Cutover Contract

For the step-by-step production provisioning, sharded D1 import, DNS switchover, and rollback procedure, see [cutover-runbook.md](./cutover-runbook.md).

## Goals

1. **100% repeatable**: Re-running the import against a staging or pilot D1 database is idempotent (`deterministicLegacyId` + `ON CONFLICT DO UPDATE`).
2. **Zero forced password resets**: Django `pbkdf2_sha256` hashes import directly into Better Auth `account.password` and upgrade on login.
3. **Per-association isolation**: Each association gets its own EU-jurisdiction D1 database (`cf d1 create --name date-platform-<assoc> --jurisdiction eu`), KV namespace, Queue, Backblaze B2 prefixes/buckets, and Worker.
4. **Media continuity**: DaTe Platform connects directly to the existing Backblaze B2 S3-compatible buckets and `public` / `media` prefixes via `src/platform/storage` (`aws4fetch` SigV4 + optional Cloudflare custom domains), so existing B2 media requires no copying. Local or non-B2 media can be copied with `scripts/migrate-from-django/media-sync.ts`, which preserves relative keys and uses the shared B2 adapter.

## Verification Checklist Before Cutting Over an Association

- [ ] Export anonymized staging snapshot from Django (`manage.py dumpdata`) and run `pnpm migrate:django -- --dry-run`.
- [ ] Apply D1 migrations and generated SQL to a staging Worker environment.
- [ ] Verify row counts match Django (`Member`, `Event`, `EventAttendees`, `EventInvoice`, `SubscriptionPayment`, `Post`, `StaticPage`).
- [ ] Smoke-test login in staging with a purpose-built account and a migrated Django `pbkdf2_sha256` hash. The sign-in path verifies the imported hash and rehashes it to scrypt after the first successful login.
- [ ] Verify Finnish reference numbers, `attendee_nr` counters, and historical event attendee lists match Django 1:1.
- [ ] Configure `B2_ACCESS_KEY_ID` / `B2_SECRET_ACCESS_KEY` secrets and B2 bucket/domain vars in the deployment target config (`deploy/<target>.json` or GitHub Environment vars), and verify zero broken image/PDF links or direct uploads.
- [ ] If media is not already in the target B2 bucket, run `media-sync.ts --dry-run` and then the real public/private passes from an anonymized snapshot.
- [ ] Review mapper warnings for data that cannot be represented, including legacy GitHub IDs and any media or fields outside the imported model set.
- [ ] Cut over DNS per association (start with a smaller pilot association before `date`).


## Mapper Coverage and Known Limits

The mapper now uses the real Django field names for event sign-up windows (`members_only`, `sign_up_members`, `created_time`), poll multiple choice (`multiple_choice`), attendance (`start_datetime`, `end_datetime`, `code_validity_time`), CTF (`solved_date`), and booking (`created`, `bookable_from`, `bookable_until`).

It also imports attendance non-members, attendance changes, attendance-scoped polls, exam-bank settings, and CTF guesses.

It maps `feedback.feedbackformsettings` to the singleton `feedback_settings`
row and `alumni.alumniupdatetoken` rows with the legacy 24-hour expiry.
Oversized text values are emitted as chunked `INSERT`/`UPDATE` statements so
inline base64 images in event, news, static-page, and CTF bodies remain intact
under D1's per-statement size limit.

Unsupported data is reported in `warnings` rather than dropped silently:

- `polls.vote` has no choice column in the legacy schema. Choice totals come from `polls.choice.votes`; restricted-poll voter locks are imported without a choice, while unrestricted polls remain repeat-votable as in Django.
- `members.member.github_id` is not stored on the platform user, so members must link GitHub again.
- Unmapped permission codenames do not grant access. Review them before cutover,
  especially when the target action combines data or mutations controlled by
  separate permissions in Django.

Subscription payment amounts are stored as cents, and association-wide booking
code instructions are migrated. A seeded PostgreSQL dump from the Django
migrations has been imported successfully into the Workers D1 test runtime; the
fixture and test are in `tests/fixtures/django/postgres-seeded-dump.json` and
`tests/workers/migration-fixture-runtime.test.ts`. This local fixture is not a
production-sized rehearsal.

The importer retains Django attendee display names, exam and archive file
references, and ad image and target URLs. Archive document keys are scoped to
private documents or public files, so identical source primary keys do not
collide. A replay repairs existing rows without changing their platform IDs.

Confirmed Django TOTP devices (`otp_totp.totpdevice`, standard 6-digit / 30s / `t0=0`) and static backup codes (`otp_static.staticdevice` + `otp_static.statictoken`) are migrated into Better Auth's `two_factor` table (with `user.two_factor_enabled = 1`) when `BETTER_AUTH_SECRET` is supplied via the environment to `pnpm migrate:django` / `mapDjangoDumpToD1SqlAsync`: hex keys are converted to Better Auth's `base32:<secret>` format and encrypted with `symmetricEncrypt` so existing authenticator apps and backup codes verify with zero re-enrollment. Confirmed WebAuthn passkeys (`django_otp_webauthn.webauthncredential`) are migrated into Better Auth's `passkey` table (Base64URL `credential_id`, Base64 COSE `public_key`, `counter`, `device_type`, `backed_up`, `transports`, `aaguid`), keeping passkey sign-in working on the same domain. If `BETTER_AUTH_SECRET` is omitted during a dry-run, confirmed TOTP devices are skipped with a warning rather than writing unencrypted secrets.

## Rehearsal and Edge Cases Verified

No member credentials, sensitive bodies, database dumps, or media objects are included in this repository. For a rehearsal, run the [local import commands](../scripts/migrate-from-django/README.md#apply-to-local-or-remote-d1) against a fresh local persistence directory using a source-side scrubbed export.

The importer has been verified with two-pass idempotent replays and `PRAGMA foreign_key_check` (zero errors) across scrubbed exports covering all seven associations (`date`, `kk`, `biocum`, `hf`, `impuls`, `pulterit`, `sf`):

- Empty-email `members.member` rows (including superusers) are preserved with deterministic non-routable placeholders (`missing-email-<pk>@legacy.invalid`, `email_verified = 0`) and a warning instead of being skipped and breaking downstream foreign keys.
- `instagram.igurl` embeds, `gallery.album.thumbnail` cover photo keys, `events.event` fields (`parent`, `sign_up_avec`, `s3_image`/`image`, `background_image_layout`), publication visibility and allowed membership types, and `staff_groups` merges by name (`ON CONFLICT(name)`) are all handled idempotently.
- Exact 1-to-1 legacy permission aliases are mapped to the platform catalogue while destructive or combined codenames remain unmapped and are reported as warnings.
- Legacy Django passwords (`pbkdf2_sha256` with iteration counts above the Workers Web Crypto 100,000 limit) verify via `@noble/hashes` on first sign-in and rehash to Better Auth scrypt afterwards.

**Next:** Verify B2 media retrieval for public and private objects across all seven associations and run staging browser smoke tests before production cutover. See [parity-status.md](./parity-status.md#p0-cutover-blockers).
