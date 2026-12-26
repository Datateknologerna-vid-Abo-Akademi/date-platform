# DaTe Platform

DaTe Platform is a multi-association student organization web platform built on Cloudflare Workers. It powers public websites, member management, high-concurrency event registration, archives, and board administration for [Datateknologerna vid Åbo Akademi rf](https://datateknologerna.org) and six partner student associations in Turku, Finland, all deployed from a single codebase.

## Multi-association architecture

Each association runs as its own isolated Cloudflare Worker with a dedicated EU-jurisdiction D1 database, Queue, Backblaze B2 storage buckets, and an external association configuration (`config.json` + static branding `assets/`) validated against [`associations/schema.ts`](./associations/schema.ts).

The repository itself ships only the schema, reusable homepage/hero presets, and one generic built-in `default` demo association ([`associations/default.ts`](./associations/default.ts)). Real association configs, logos, favicons, and hero artwork live outside this repository (for example in an infrastructure repo) and are staged into the built Worker bundle at deploy time with `scripts/build-deploy-config.mjs`.

## What it includes

- Public site and CMS: multilingual news, static pages, configurable navigation, sponsor banners, campus lunch menus, RSS/Atom news feeds, and iCalendar event feeds.
- Members and authentication: email and username sign-in, optional GitHub OAuth, TOTP 2FA with backup codes, WebAuthn passkeys, membership types and subscriptions, GDPR export and erasure, and zero-reset password verification for accounts migrated from Django.
- Events and burst registration: custom registration forms, passcodes, Avec links, waitlists, Finnish 7-3-1 billing reference numbers, and live attendee WebSocket updates via Durable Objects.
- Media and archives: photo galleries, private and public document archives, exam banks, PDF publications, and polls, backed by direct presigned Backblaze B2 uploads.
- Association modules: feature-flagged room booking, five-stage expense claims with PDF signatures, meeting attendance tracking, CTF competitions, alumni directory sync (Google Sheets), feedback and harassment reporting, Instagram embeds, Klotterplanket, and Lucia voting.
- Board admin and agent access: database-backed staff groups, a typed permission catalogue with audit logging, a localized `/admin` interface, a REST API under `/api/v1/*`, and scoped OAuth 2.1 / MCP endpoints for staff tooling.

## Stack

| Layer | Technology |
|---|---|
| Full-stack framework | React 19 + TanStack Start (`@cloudflare/vite-plugin`) |
| External HTTP API | Hono (`/api/v1/*`, `/api/auth/*`) |
| Database and ORM | Cloudflare D1 (EU jurisdiction, per association) + Drizzle ORM |
| Authentication | Better Auth (Drizzle adapter, 2FA, passkeys, Django `pbkdf2_sha256` migration) |
| Live updates | Cloudflare Durable Objects (`EventRegistrationRoom` with Hibernatable WebSockets) |
| Async jobs | Cloudflare Queues + Cron Triggers |
| Media and caching | Backblaze B2 (S3v4 via `aws4fetch`) + Cloudflare Workers Caching + D1 `app_cache` |
| Admin UI | React + Tailwind CSS |
| Translations | Paraglide JS (`sv`, `en`, `fi`) + localized D1 columns |
| Testing and linting | Vitest + `@cloudflare/vitest-plugin` + Playwright + Biome + TypeScript |

## Quick start

Requirements: Node.js 22+ and pnpm 10+ (see [`.nvmrc`](./.nvmrc)).

```bash
pnpm install
pnpm dev
```

On a fresh WSL Ubuntu or Linux machine without Node/pnpm installed yet, you can bootstrap everything in one idempotent command:

```bash
curl -fsSL https://raw.githubusercontent.com/Datateknologerna-vid-Abo-Akademi/date-platform/main/scripts/setup-dev.sh | bash
```

If you maintain a separate repository of external association configs (`<id>/config.json` + `<id>/assets/`), you can pass `--associations-repo <git-url>` (and optional `--associations-subpath <path>` / `--assoc <id>`) to clone and link it automatically.

`pnpm dev` automatically bootstraps a fresh checkout on first run: it creates `.dev.vars` from `.dev.vars.example` with fresh local secrets, generates Cloudflare Worker types, compiles Paraglide messages, and applies local D1 migrations (subsequent runs skip already-completed steps in a few milliseconds). It works out of the box with the built-in `default` demo association.

Open:

- `http://localhost:5173` for the public site
- `http://localhost:5173/admin` for the board dashboard
- `http://localhost:5173/api/v1/health` for the Hono API health check

Optional local demo content and accounts (local D1 only, safe to re-run):

```bash
pnpm dev:seed
```

`pnpm dev:seed` seeds sample navigation, news, upcoming events with open registration, static pages, a poll, a bookable room, and local dev logins (`admin` / `admin123456` and `member` / `member123456`). To create your own custom superuser instead, run `pnpm createsuperuser`. To run setup without starting the dev server (for example before `pnpm typecheck` or `pnpm test`), run `pnpm dev:setup` (or `pnpm dev:setup --seed`). To wipe local D1 state and `.local/media/` and start clean, run `pnpm dev:reset` (or `pnpm dev:reset --seed`).

Local quality-of-life defaults during `pnpm dev`:

- **Email previews**: outgoing emails (password resets, event management links, booking confirmations) print a compact summary with clickable links directly to the dev terminal.
- **Media uploads without B2 keys**: when `B2_ACCESS_KEY_ID` and `B2_SECRET_ACCESS_KEY` are empty in `.dev.vars`, uploads and previews automatically store files locally under `.local/media/` (gitignored).

### Previewing external association configs and assets locally

You can plug in real association configs (`config.json` + `assets/`) in any of three ways without modifying tracked files:

1. **Drag-and-drop folder (zero env vars)**: copy or symlink one association folder (for example `<id>/` containing `config.json` + `assets/`) into `.local/associations/` (auto-activates when a single folder is present), copy multiple association folders into `.local/associations/`, or place `config.json` + `assets/` directly in `.local/association/` (gitignored).
2. **`.dev.vars` (or `.env.local`)**: uncomment `ASSOCIATION_CONFIG_PATH` (single `config.json`) or `ASSOCIATIONS_DIR` (directory of `<id>/config.json` + `<id>/assets/`) and optional `ASSOCIATION_ID`.
3. **Shell override**: `ASSOCIATION_CONFIG_PATH=../my-associations/example/config.json pnpm dev` or `ASSOCIATIONS_DIR=../my-associations ASSOCIATION_ID=example pnpm dev`.

Edits to external `config.json` files, inline hero SVGs, or branding assets hot-reload automatically while `pnpm dev` is running. When one or more external associations are loaded, use the bottom-right dev switcher pill or visit `http://localhost:5173/?assoc=<id>` to switch (sticky across navigation, `/admin`, `/api/v1/*`, and `/branding/*` on localhost), and `http://localhost:5173/?assoc=default` or `/?assoc=reset` to switch back.

## Repository layout

```text
associations/   Typed AssociationConfigSchema, homepage presets, external loader, and built-in default demo config
deploy/         Example deployment target config (deploy/target.example.json)
docs/           Developer guides, security & performance references, migration guide, and cutover runbook
messages/       Paraglide UI translation catalogues (sv, en, fi)
migrations/     Drizzle-generated Cloudflare D1 SQL migrations
public/         Shared static headers and public assets (per-association branding is staged at deploy time into /branding/)
scripts/        Deployment config builder, Django -> D1 migration tools, permission sync, superuser CLI
src/
  api/          External Hono HTTP routes (/api/v1/*, /api/auth/*, /mcp)
  components/   Shared UI, public layout, and admin primitives
  features/     Vertical feature slices (schema, validation, service, server-fns, DO, UI)
  platform/     Shared infrastructure (auth, database, permissions, storage, cache, jobs, security, i18n)
  routes/       TanStack Router file-based public and admin routes
tests/          Unit, parity, Workers runtime (D1 + DO + Hono), and Playwright E2E suites
```

## Verification and testing

Run the full CI-equivalent check locally:

```bash
pnpm verify
```

`pnpm verify` compiles Paraglide messages, regenerates Cloudflare Worker types, checks the generated route tree for drift, runs TypeScript, Biome lint and formatting, unit and parity tests, Workers runtime tests, and the production build.

Individual commands:

```bash
pnpm typecheck         # Strict TypeScript check
pnpm lint              # Biome lint and format check
pnpm test              # Unit and parity tests (Vitest)
pnpm test:workers      # Real Workers runtime tests (D1, Durable Objects, Hono)
pnpm test:e2e          # Playwright browser suite
pnpm build             # Production client + Workers SSR build
```

Workers tests reuse up to two local runtimes; each test file starts with empty bindings and seeds its own fixtures. Use `pnpm test:workers --isolate` when debugging shared state.

In GitHub Actions (`.github/workflows/ci.yml`), pushes to `main` run the core verification suite, and pull requests touching frontend, associations, translations, workflows, dependencies, or build configuration also run the public Playwright suite. Manual runs under Actions > CI > Run workflow support `public` (public Playwright suite) and `full` (complete Playwright suite including admin workflows).

## Multi-association deployment

`cloudflare.config.ts` defines the base local topology and bindings. Production and staging targets are generated from the built Vite Build Output v1 worker config (`.cloudflare/output/v1/workers/default/worker.config.json`) using `scripts/build-deploy-config.mjs` and an external target JSON modeled on [`deploy/target.example.json`](./deploy/target.example.json). Automated deployments are driven by the external infrastructure repository (notified via `.github/workflows/notify-infra.yml` and `.github/workflows/release.yml` using the pre-built `date-platform-bundle` CI artifact).

When a target specifies `associationConfig` (a JSON file matching `AssociationConfigSchema`) and `assetsDir` (logos, favicons, `hero.svg`, seasonal artwork, PDF marks), `build-deploy-config.mjs` stages only that association's assets into Cloudflare Workers Static Assets (`.cloudflare/output/v1/workers/default/assets/branding/`) and writes `.cloudflare/output/v1/workers/default/bundle/association-bundle.mjs` without rebuilding the application:

```bash
pnpm i18n:compile
pnpm build
node scripts/build-deploy-config.mjs --config <path/to/target.json>
pnpm exec cf d1 migrations apply <d1-database-id> --dir ./migrations
pnpm exec cf deploy --prebuilt --no-provision
```

See [`docs/cutover-runbook.md`](./docs/cutover-runbook.md) for provisioning Cloudflare D1, Queues, Turnstile, Email Sending, Backblaze B2 keys, Worker secrets, and DNS cutover.

## Migrating from `date-website`

The repeatable Django to Cloudflare D1 import pipeline lives in [`scripts/migrate-from-django/`](./scripts/migrate-from-django/README.md) and is documented in [`docs/data-migration.md`](./docs/data-migration.md). It preserves member accounts, Django `pbkdf2_sha256` password hashes (upgraded lazily to scrypt on first sign-in), TOTP 2FA secrets, backup codes, passkeys, events, attendees, galleries, archives, publications, polls, and billing records.

## Documentation

- [`docs/README.md`](./docs/README.md): Index of all developer guides and operational runbooks
- [`CONTRIBUTING.md`](./CONTRIBUTING.md): Branching, architecture map, and pull request conventions
- [`docs/adding-a-feature.md`](./docs/adding-a-feature.md): Adding and wiring a new feature slice
- [`docs/security.md`](./docs/security.md): Authorization, staff permissions, and security controls
- [`docs/performance.md`](./docs/performance.md): Performance budgets, D1 query rules, and edge caching
- [`SECURITY.md`](./SECURITY.md): Reporting security issues
- [`AGENTS.md`](./AGENTS.md): Architecture rules and Cloudflare Workers / D1 constraints for coding agents

## History and credits

DaTe Platform is a rewrite of [`date-website`](https://github.com/Datateknologerna-vid-Abo-Akademi/date-website) (the original Django, PostgreSQL, and Kubernetes codebase) on Cloudflare Workers, built to serve multiple student associations from one repository.

Because this repository starts with a clean git history, individual commits from the legacy project do not appear here. Credit for the original features, workflows, and association customizations belongs to the people who designed, built, and maintained them in [`date-website`](https://github.com/Datateknologerna-vid-Abo-Akademi/date-website). See the [`date-website` contributors](https://github.com/Datateknologerna-vid-Abo-Akademi/date-website/graphs/contributors) and commit history for the full record of original authorship.

## License

Source code in this repository is licensed under the GNU Affero General Public License v3.0 or later (`AGPL-3.0-or-later`). See [`LICENSE`](./LICENSE) and [`LICENSE-NOTICE.md`](./LICENSE-NOTICE.md).
