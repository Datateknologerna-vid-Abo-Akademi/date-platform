# Production Cutover and Rollback Runbook

Operational guide for provisioning Cloudflare resources, importing Django data, verifying parity, cutting over DNS, and rolling back for any association target (`<assoc>`). For migration details, see [data-migration.md](./data-migration.md).

## 1. Rollout Approach

Roll out one association (or small wave) at a time and soak with board feedback before moving on:

- Start with associations that have the smallest enabled feature surface (core CMS, events, archives, polls).
- Follow with associations that enable additional modules (carousels, Instagram embeds, alumni Google Sheets, archive eligibility, Klotterplanket, Lucia, room booking, expenses, attendance, CTF, or Agent Access).
- Verify Alumni Google Sheets against a non-production test sheet before enabling live sync, and check B2 bucket CORS + private downloads on each association's preview hostname before cutover.

## 2. One-Time Provisioning per Association

Replace `<assoc>` with the association ID from its deployment target config:

1. **Create EU D1, KV, and Queues**:
   ```sh
   pnpm exec cf d1 create --name date-platform-<assoc> --jurisdiction eu
   pnpm exec cf kv namespaces create --title date-platform-<assoc>-cache
   pnpm exec cf queues create --queue-name date-platform-<assoc>-jobs
   pnpm exec cf queues create --queue-name date-platform-<assoc>-jobs-dlq
   ```
2. **Turnstile & Email Sending**:
   - Add `<assoc>-next.<domain>` and `<domain>` to the association's Turnstile widget hostnames.
   - Enable Cloudflare Email Sending for the sending domain and verify SPF, DKIM (`cf-bounce`), and DMARC.
3. **Backblaze B2 key & CORS**:
   - Scope an application key strictly to `<assoc>-public` and `<assoc>-private` (prefixes `public` and `media`). Grant read/write/delete for production (read-only for read-only previews).
   - Add both preview and production origins to `allowedOrigins` on both buckets for `s3_put`, `s3_get`, `s3_head` with `content-type` in `allowedHeaders`.
4. **Target config & secrets**:
   - Configure `<assoc>.json` in the external infrastructure repo (modeled on [`deploy/target.example.json`](../deploy/target.example.json)) and validate with `scripts/build-deploy-config.mjs --config <path/to/target.json>`.
   - Set runtime secrets on `date-platform-<assoc>`: `BETTER_AUTH_SECRET`, `SIGNING_SECRET`, `B2_ACCESS_KEY_ID`, `B2_SECRET_ACCESS_KEY`, `TURNSTILE_SECRET_KEY`, `TURNSTILE_SITE_KEY`, plus optional `ALERT_WEBHOOK_URL` and `ALUMNI_SETTINGS` (when alumni Google Sheets sync is enabled).
   - Superusers are managed via CLI only (`pnpm superuser grant <user> --remote -c .cloudflare/output/v1/workers/default/worker.config.json`).

## 3. Pre-Cutover Dress Rehearsal (`<assoc>-next.<domain>`)

1. Build, stage target config, and apply migrations (automated in the infra deploy pipeline):
   ```sh
   pnpm i18n:compile && pnpm build
   node scripts/build-deploy-config.mjs --config <path/to/target.json>
   pnpm exec cf d1 migrations apply <d1-database-id> --dir ./migrations
   ```
2. Run sharded import, permission sync, and FK/row-count verification (`--dry-run` first; resume on transient errors with `--resume-from N`):
   ```sh
   BETTER_AUTH_SECRET="$BETTER_AUTH_SECRET" pnpm migrate:apply -- \
     --input <dump.json> \
     --association <assoc> \
     --config .cloudflare/output/v1/workers/default/worker.config.json \
     --remote
   ```
3. Deploy and run automated parity checks:
   ```sh
   pnpm exec cf deploy --prebuilt --no-provision
   node scripts/check-parity.mjs --target https://<assoc>-next.<domain> --legacy https://<domain>
   ```
4. Manual smoke check: legacy password + 2FA/passkey login, `/admin` overview + enabled modules, private B2 download and direct B2 upload, password-reset email delivery, and security headers (`CSP`, `HSTS`, `nosniff`, `DENY`).

## 4. Live Cutover Window (15 to 30 Minutes)

Pick a quiet window (no event registration opening within 24 hours):

1. Take a full PostgreSQL backup of legacy Django.
2. Put legacy Django into read-only / maintenance mode.
3. Export live Django data with `manage.py dumpdata` (see [`scripts/migrate-from-django/README.md`](../scripts/migrate-from-django/README.md)).
4. Run `pnpm migrate:apply` against production D1 and verify `PRAGMA foreign_key_check: 0 violations` plus key row counts.
5. Switch `CUSTOM_DOMAIN` / `PUBLIC_SITE_URL` / `BETTER_AUTH_URL` to the live domain and deploy via the infrastructure repo.
6. Verify homepage, `/events`, `/news`, `/login`, one gated member route, `/admin` permissions, and clean Workers Logs / Queue metrics.

## 5. Rollback (First 48 Hours)

Keep legacy Django intact in read-only mode for at least 48 hours:

- **Before new writes on Workers**: point DNS / custom domain back to legacy ingress and re-enable Django writes.
- **After new writes on Workers**: restrict writes, export newly created D1 rows via `pnpm d1:backup -- --database-id <uuid> --association <assoc> --out-file /tmp/<assoc>-rollback.sql.gz`, switch DNS back to legacy Django, and reconcile new rows.
- **After 48 to 72 hours of clean soak**: archive the final PostgreSQL backup and decommission legacy pods for that association.

## 6. Automated D1 Backups to Backblaze B2

Cloudflare D1 includes Time Travel for short-term point-in-time recovery, while off-platform gzipped SQL snapshots in Backblaze B2 provide independent archival retention and verifiable restore drills.

- `cf` v1.2.0 does not ship a `cf d1 export` subcommand. `scripts/backup-d1-to-b2.mjs` uses Cloudflare's official D1 Export polling REST API (`POST /client/v4/accounts/{accountId}/d1/database/{databaseId}/export`), compresses the SQL dump with gzip, computes SHA-256 checksums for both the compressed archive and raw SQL, and writes `.sql.gz` + `.meta.json` artifacts locally and/or to Backblaze B2.
- Object keys are deterministic and lexicographically sortable: `d1-backups/<assoc>/YYYY-MM-DDTHH-MM-SSZ.sql.gz` and `.meta.json`.
- Retention pruning removes backups older than `--retention-days` (default `30`) along with their companion `.meta.json`, while always retaining at least `--keep-min-count` (default `3`) newest backups.
- Credentials are read strictly from environment variables (`CLOUDFLARE_API_TOKEN`, with local fallback to `~/.config/cloudflare/config/default.json`; `B2_ACCESS_KEY_ID` / `B2_SECRET_ACCESS_KEY`; optional `ALERT_WEBHOOK_URL`). Never pass secrets in CLI arguments; signed export URLs and database rows are never printed to logs.

Example manual backup to B2 (with optional local copy):

```sh
pnpm d1:backup -- \
  --database-id <d1-database-id> \
  --association <assoc> \
  --bucket <b2-backup-bucket> \
  --prefix d1-backups \
  --retention-days 30
```

GitHub Actions automation lives in [`.github/workflows/d1-backup-drill.yml`](../.github/workflows/d1-backup-drill.yml). Nightly scheduled runs (`03:15 UTC`) skip cleanly unless repository variable `D1_BACKUP_ENABLED=true` and the required secrets/variables (`CLOUDFLARE_API_TOKEN`, `B2_ACCESS_KEY_ID`, `B2_SECRET_ACCESS_KEY`, `D1_BACKUP_DATABASE_ID`, `D1_BACKUP_BUCKET`, `D1_BACKUP_ASSOCIATION`) are configured.

## 7. Isolated Restore Drills

Run restore drills regularly against isolated databases so backup integrity is proven without touching production or QA databases.

`scripts/restore-d1-drill.mjs` loads a backup from `--input <file.sql.gz>` or `--from-b2` (automatically selecting the latest `.sql.gz` under the prefix), verifies SHA-256 checksums against `.meta.json` when present, sanitizes the D1 export SQL (stripping `BEGIN TRANSACTION`, `COMMIT`, `PRAGMA defer_foreign_keys`, `_cf_*`, and `sqlite_*` system statements while preserving `d1_migrations` and ordering `CREATE TABLE` -> FK-topological `INSERT` -> `CREATE INDEX`), replays it into the chosen isolated target, neutralizes `job_outbox`, and verifies:

- `PRAGMA foreign_key_check` reports `0` violations
- All core tables (`user`, `events`, `event_attendees`, `news_posts`, `job_outbox`, `d1_migrations`) exist with reported row counts
- `0` pending/dispatchable `job_outbox` rows remain

Fast offline/CI local drill (creates and deletes a temporary local D1 persist directory):

```sh
pnpm d1:restore-drill -- --input /tmp/<assoc>-backup.sql.gz --local
```

Full remote ephemeral EU D1 drill from Backblaze B2 (creates a fresh EU D1 database, restores, verifies invariants, and deletes the ephemeral database in `finally`):

```sh
pnpm d1:restore-drill -- \
  --from-b2 \
  --bucket <b2-backup-bucket> \
  --prefix d1-backups \
  --association <assoc> \
  --ephemeral
```

To inspect an ephemeral drill database after completion, pass `--keep-ephemeral` and delete it manually afterward with `pnpm exec cf d1 delete <database-id> --force`.

## 8. Outbox Neutralization

Restoring a D1 backup captures historical rows in `job_outbox`. If any restored row remains in `status = 'pending'`, the Worker's 5-minute scheduled drainer (`drainJobOutbox`) would attempt to send duplicate emails, invoices, or external sheet syncs once attached to a live Queue.

- `scripts/restore-d1-drill.mjs` neutralizes all non-terminal (`status NOT IN ('dispatched', 'failed')`) `job_outbox` rows by default, marking them `status = 'failed'`, `last_error = 'neutralized_after_restore'`, and scrubbing `payload_json = '{}'`, `recipient_email = NULL`, and `subject_email = NULL`.
- Pass `--skip-outbox-neutralize` only when explicitly debugging outbox replay in an offline/isolated environment with no live Queue consumer.

## 9. Post-Restore Durable Object Reconciliation

Each storage event (`events.parent_event_id IS NULL`) uses an `EventRegistrationRoom` Durable Object (`env.EVENT_ROOM.getByName(storageEventId)`) whose local SQLite tables cache `claimed_emails`, `event_counts`, and `attendee_nr_counter`.

- **Isolated restore drills** (local or ephemeral remote D1) do not share Durable Objects with production and do not require DO reconciliation.
- **In-place restores** (such as Cloudflare D1 Time Travel restore or replaying a snapshot into an active association's D1 database) can leave warm `EventRegistrationRoom` instances holding post-restore registrations or counts that no longer exist in D1.

Immediately after an in-place D1 restore (and after neutralizing stale `job_outbox` rows), run:

```sh
pnpm d1:reconcile-rooms -- \
  --remote \
  --config .cloudflare/output/v1/workers/default/worker.config.json
```

This queries active and upcoming storage events (`--all` to include historical events, or `--event-id <id>` for a single event) and enqueues idempotent `event.reconcile_room` jobs into `job_outbox`. On the next `*/5 * * * *` scheduled trigger, `drainJobOutbox` dispatches those jobs to Cloudflare Queues, where `handleEventReconcileRoomJob` calls `syncEventRoomWithD1` -> `EventRegistrationRoom.reconcileFromD1(...)` to rebuild each Durable Object's SQLite state from canonical D1 rows. For urgent single-event reconciliation before the 5-minute cron tick, saving the event in `/admin/events` also invokes `syncEventRoomWithD1` inline.
