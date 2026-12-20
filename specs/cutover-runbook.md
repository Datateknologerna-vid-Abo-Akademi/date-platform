# Production Cutover and Rollback Runbook

Step-by-step operational guide for provisioning Cloudflare resources, importing production Django data, verifying parity, cutting over DNS, and rolling back safely for each of the seven associations.

For migration schema details and field mappings, see [data-migration.md](./data-migration.md).

## 1. Recommended Rollout Waves

Roll out one wave at a time and let each wave soak for a few days with board feedback before starting the next:

| Wave | Associations | Why this order | Key association checks |
|---|---|---|---|
| Wave 1 | `pulterit`, `hf` | Smallest feature surface (no booking, expenses, alumni, Instagram, or Lucia) | Pulterit Finnish default locale, `functionariesBackgroundUrl`, `staticPageBodyBackground`, Pulterit partner CTA; HF `Hemort` signup label, sidebar partner grid |
| Wave 2 | `biocum`, `impuls`, `sf` | Medium complexity (carousels, Instagram conveyor, alumni Sheets, SF object scopes) | Biocum sidebar partner carousel + bottom lunch; Impuls titled Instagram conveyor + alumni Sheets + Impuls harassment copy; SF `Inauta` lifetime scope (`Evig SF:are`), `Gulispass` archive eligibility, `Klotterplanket` |
| Wave 3 | `kk`, `date` | Highest traffic and most custom modules | KK Lucia, seasonal event templates (`Baal`, `Tomtejakt`, `Wappmiddag`), untitled Instagram conveyor, sidebar carousel, alumni Sheets, April Fools; DaTe room booking, 5-stage expenses workflow + treasurer signatures, attendance meetings, CTF, Agent Access, equality plan, alumni Sheets |

## 2. One-Time Provisioning per Association

Replace `<assoc>` with one of `pulterit`, `hf`, `biocum`, `impuls`, `sf`, `kk`, `date`:

1. **Create EU-jurisdiction D1 database**:
   ```sh
   pnpm exec cf d1 create --name date-platform-<assoc> --jurisdiction eu
   ```
2. **Create KV namespace and Queues (main + optional dead-letter queue)**:
   ```sh
   pnpm exec cf kv namespaces create --title date-platform-<assoc>-cache
   pnpm exec cf queues create --queue-name date-platform-<assoc>-jobs
   pnpm exec cf queues create --queue-name date-platform-<assoc>-jobs-dlq
   ```
3. **Create Turnstile widget**:
   - Add both `<assoc>-next.<domain>` (staging cutover preview) and `<domain>` (live domain) to the widget hostnames.
4. **Configure Cloudflare Email Sending**:
   - Enable Email Sending for the association's sending domain and verify SPF, DKIM (`cf-bounce`), and DMARC records resolve publicly.
5. **Create scoped Backblaze B2 application key and verify bucket CORS**:
   - Scope strictly to that association's live buckets (note: live buckets follow `<assoc>-public` / `<assoc>-private` with prefixes `public` and `media`, without `-media-` in the bucket name).
   - Grant `listBuckets,listFiles,readFiles,writeFiles,deleteFiles` for production (use a read-only key for non-production read-only previews).
   - Ensure both `<assoc>-public` and `<assoc>-private` bucket CORS rules include the preview origin (`https://<assoc>-next.<domain>` or `https://prod.<domain>`) and the production origin (`https://<domain>`) in `allowedOrigins` for `s3_put`, `s3_get`, and `s3_head` with `content-type` in `allowedHeaders`, otherwise direct browser presigned PUT uploads fail CORS preflight.
6. **Configure the external target config (`<assoc>.json`) and deployment environment** in the infrastructure repository (modeled on [`deploy/target.example.json`](../deploy/target.example.json)):
   - Include `associationConfig`, `assetsDir`, `WORKER_NAME`, `ASSOCIATION_ID`, `ENABLE_LANGUAGE_FEATURES`, `PUBLIC_SITE_URL`, `BETTER_AUTH_URL`, `EMAIL_FROM`, `CUSTOM_DOMAIN`, `D1_DATABASE_NAME`, `QUEUE_NAME`, `DEAD_LETTER_QUEUE_NAME` (optional), `CRON_TRIGGERS`, `B2_ENDPOINT_URL`, `B2_REGION`, `B2_PUBLIC_BUCKET`, `B2_PRIVATE_BUCKET`, `B2_PUBLIC_PREFIX`, `B2_PRIVATE_PREFIX`, `B2_PUBLIC_CUSTOM_DOMAIN`, `B2_PRIVATE_CUSTOM_DOMAIN`.
   - Provide `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `D1_DATABASE_ID`, and `KV_NAMESPACE_ID` as deployment secrets.
7. **Set Worker runtime secrets** on `date-platform-<assoc>`:
   ```sh
   pnpm exec cf workers secrets put BETTER_AUTH_SECRET --worker date-platform-<assoc>
   pnpm exec cf workers secrets put SIGNING_SECRET --worker date-platform-<assoc>
   pnpm exec cf workers secrets put B2_ACCESS_KEY_ID --worker date-platform-<assoc>
   pnpm exec cf workers secrets put B2_SECRET_ACCESS_KEY --worker date-platform-<assoc>
   pnpm exec cf workers secrets put TURNSTILE_SECRET_KEY --worker date-platform-<assoc>
   pnpm exec cf workers secrets put TURNSTILE_SITE_KEY --worker date-platform-<assoc>
   # Optional: PII-scrubbed webhook URL (Discord/Slack/generic) for 5xx and DLQ alerts:
   pnpm exec cf workers secrets put ALERT_WEBHOOK_URL --worker date-platform-<assoc>
   # Only for associations with alumni Google Sheets enabled (date, kk, impuls):
   pnpm exec cf workers secrets put ALUMNI_SETTINGS --worker date-platform-<assoc>
   ```
   Superuser promotion is intentionally CLI-only (`pnpm superuser grant <username-or-email> --remote -c .cloudflare/output/v1/workers/default/worker.config.json`) rather than exposed in the web UI.
8. **Validate the deploy pipeline** from the infrastructure repository against the target config (dry run first) using `scripts/build-deploy-config.mjs --config <path/to/target.json>`.

## 3. Pre-Cutover Dress Rehearsal (Preview Hostname)

Before the live cutover window, deploy to `<assoc>-next.<domain>` and rehearse on a fresh scrubbed/recent copy:

1. Build and generate target config:
   ```sh
   pnpm i18n:compile && pnpm build
   node scripts/build-deploy-config.mjs --config <path/to/target.json>
   ```
2. Apply schema migrations (`migrations/`):
   ```sh
   pnpm exec cf d1 migrations apply <d1-database-id> --dir ./migrations
   ```
   Note: The infrastructure deployment pipeline automates `build-deploy-config.mjs`, `cf d1 migrations apply`, `permissions:sync`, `cf deploy --prebuilt`, and post-deploy smoke checks against `/api/v1/health`, `/robots.txt`, and `/sitemap.xml`.
3. Run the one-command sharded import, permission sync, and FK/row-count verification:
   ```sh
   BETTER_AUTH_SECRET="$BETTER_AUTH_SECRET" pnpm migrate:apply -- \
     --input <dump.json> \
     --association <assoc> \
     --config .cloudflare/output/v1/workers/default/worker.config.json \
     --remote
   ```
   - Add `--dry-run` first to inspect shard count and largest shard size before sending writes.
   - If a transient network error interrupts shard `N`, resume idempotently with `--resume-from N` using the printed command.
4. Deploy Worker and run automated parity checks:
   ```sh
   pnpm exec cf deploy --prebuilt --no-provision
   node scripts/check-parity.mjs --target https://<assoc>-next.<domain> --legacy https://<domain>
   ```
5. Manual smoke checklist on `<assoc>-next.<domain>`:
   - Sign in with a legacy Django password (confirm lazy scrypt upgrade and faster second sign-in) and verify migrated TOTP/backup codes/passkey if enrolled.
   - Open `/admin`, check overview counts, member search, staff groups, and association-specific modules (Wave table above).
   - Test a real private B2 file download (gallery photo, archive PDF, or publication PDF) and a real B2 upload (e.g. draft album photo or expense signature).
   - Trigger one password reset email and confirm inbox delivery.
   - Inspect response headers (`Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options`, `X-Frame-Options`).

## 4. Live Cutover Window (15 to 30 Minutes)

Pick a quiet window (no event registration opening within 24 hours):

1. **Take a full PostgreSQL backup** of the legacy Django database before touching anything.
2. **Put legacy Django into read-only / maintenance mode** so no new signups, bookings, expense claims, or poll votes land while exporting.
3. **Export live Django data** with `manage.py dumpdata` (excluding transient `sessions`, `admin.logentry`, `contenttypes`, `auth.permission` if regenerated, or using the standard dump command from [scripts/migrate-from-django/README.md](../scripts/migrate-from-django/README.md)).
4. **Apply final delta/full import to production D1**:
   ```sh
   BETTER_AUTH_SECRET="$BETTER_AUTH_SECRET" pnpm migrate:apply -- \
     --input <live-dump.json> \
     --association <assoc> \
     --config .cloudflare/output/v1/workers/default/worker.config.json \
     --remote
   ```
   Confirm `PRAGMA foreign_key_check: 0 violations` and compare key row counts (`user`, `events`, `event_attendees`, `gallery_photos`, `subscription_payments`, `expense_claims`) against Django.
5. **Switch traffic to Cloudflare Worker**:
   - Point `CUSTOM_DOMAIN` / `PUBLIC_SITE_URL` / `BETTER_AUTH_URL` in the target deployment config to the live domain and deploy via the infrastructure repository (or release workflow via `.github/workflows/release.yml` -> `.github/workflows/notify-infra.yml`).
   - Confirm DNS/custom domain resolves to the Worker and TLS is active.
6. **Post-cutover live smoke checks (5 minutes)**:
   - Public homepage, `/events`, `/news`, `/login`, and one gated member route return 200.
   - Admin login works and board staff see their expected permissions.
   - Check Cloudflare Workers Logs and Queue consumer metrics for 0 errors.

## 5. Rollback Procedure (First 48 Hours)

Keep the legacy Django deployment intact (in read-only mode) for at least 48 hours after cutover:

- **Immediate rollback (before meaningful new writes on Workers)**:
  1. Remove the custom domain from the Worker (or point DNS back to the legacy ingress).
  2. Re-enable writes on legacy Django.
  3. Verify the legacy site responds cleanly.
- **Rollback after new writes have landed on Workers**:
  1. Put the Worker into maintenance or restrict writes while exporting newly created D1 rows (members, event attendees, expense claims, bookings) via `cf d1 export` so no member submissions are lost.
  2. Switch DNS back to legacy Django and reconcile any new rows manually.
- **After 48 to 72 hours of clean soak**:
  - Archive the final PostgreSQL backup, remove the temporary `<assoc>-next.<domain>` hostname if no longer needed, and schedule decommission of the legacy Django pods for that association.
