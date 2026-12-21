# Production Cutover and Rollback Runbook

Operational guide for provisioning Cloudflare resources, importing Django data, verifying parity, cutting over DNS, and rolling back per association. For migration details, see [data-migration.md](./data-migration.md).

## 1. Rollout Waves

Roll out one wave at a time and let each wave soak with board feedback:

| Wave | Associations | Key checks |
| --- | --- | --- |
| Wave 1 | `pulterit`, `hf` | Pulterit Finnish default locale, `functionariesBackgroundUrl`, `staticPageBodyBackground`, partner CTA; HF `Hemort` signup label, sidebar partner grid |
| Wave 2 | `biocum`, `impuls`, `sf` | Biocum sidebar partner carousel + bottom lunch; Impuls titled Instagram conveyor + alumni Sheets + harassment copy; SF `Evig SF:are` lifetime scope, `Gulispass` archive eligibility, `Klotterplanket` |
| Wave 3 | `kk`, `date` | KK Lucia, seasonal event templates (`Baal`, `Tomtejakt`, `Wappmiddag`), Instagram conveyor, alumni Sheets, April Fools; DaTe booking, 5-stage expenses + signatures, attendance, CTF, Agent Access, alumni Sheets |

### Remaining pre-cutover checks

- `date` completed its production rehearsal on `prod.datateknologerna.org` (60-model D1 import with 0 FK violations, 40/40 parity routes, legacy PBKDF2 + TOTP login with scrypt upgrade, B2 reads + presigned upload, password-reset email, and live Worker rollback/roll-forward).
- Still open before full rollout: verify Alumni Google Sheets against a non-production test sheet, measure authenticated `/admin` p95 on remote EU D1, and run staging B2 + rehearsal checks for the remaining six associations (`pulterit`, `hf`, `biocum`, `impuls`, `sf`, `kk`).

## 2. One-Time Provisioning per Association

Replace `<assoc>` with `pulterit`, `hf`, `biocum`, `impuls`, `sf`, `kk`, or `date`:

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
   - Set runtime secrets on `date-platform-<assoc>`: `BETTER_AUTH_SECRET`, `SIGNING_SECRET`, `B2_ACCESS_KEY_ID`, `B2_SECRET_ACCESS_KEY`, `TURNSTILE_SECRET_KEY`, `TURNSTILE_SITE_KEY`, plus optional `ALERT_WEBHOOK_URL` and `ALUMNI_SETTINGS` (for `date`, `kk`, `impuls`).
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
4. Manual smoke check: legacy password + 2FA/passkey login, `/admin` overview + association modules, private B2 download and direct B2 upload, password-reset email delivery, and security headers (`CSP`, `HSTS`, `nosniff`, `DENY`).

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
- **After new writes on Workers**: restrict writes, export newly created D1 rows via `cf d1 export`, switch DNS back to legacy Django, and reconcile new rows.
- **After 48 to 72 hours of clean soak**: archive the final PostgreSQL backup and decommission legacy pods for that association.
