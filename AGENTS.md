# Agent Guide: DaTe Platform 3.0

Guidance for AI coding agents building **DaTe Platform 3.0** (`date-platform`), an edge-native rewrite of `date-website` on Cloudflare Workers, D1, Durable Objects, Queues, Backblaze B2 (S3-compatible storage), Drizzle ORM, Better Auth, Hono, Paraglide JS, and TanStack Start.

## Architecture Principles

1. **Modular Monolith with Vertical Feature Slices**:
   - `src/features/<domain>/` owns its Drizzle schema (`schema.ts`), Zod validation (`validation.ts`), business logic (`service.ts`, or cohesive modules under `services/*.ts` re-exported from `service.ts` for larger slices), server functions (`server-fns.ts`), Durable Objects (`*.do.ts`), and domain UI components.
   - `src/platform/` owns shared infrastructure (`env`, `database`, `auth`, `permissions`, `storage`, `cache`, `jobs`, `i18n`).
   - `src/api/` owns explicit external HTTP API routes powered by Hono (`/api/v1/*` and `/api/auth/*`).
   - `associations/` holds the typed `AssociationConfigSchema`, homepage templates, external config loader, and built-in `default` demo config. Real per-association `config.json` files and branding assets live externally (staged at deploy time by `scripts/build-deploy-config.mjs` into `.cloudflare/output/v1/workers/default/assets/branding/` and `.cloudflare/output/v1/workers/default/bundle/association-bundle.mjs`).
   - Cross-feature mutations MUST go through exported feature services (never call `.insert`/`.update`/`.delete` on another feature's tables outside the reviewed D1 atomic cascade allowlist). Read-only cross-feature schema imports are permitted for Drizzle FK references, sanctioned cross-cutting read models (`admin-overview`, `agentaccess/services/mcp`, `platform/seo/crawl`), and reviewed domain pairs enforced by `tests/unit/architecture-boundaries.test.ts`.
2. **Per-Association Isolation**:
   - One codebase, isolated deployment per association. Deployment targets (domains, D1/KV IDs, queues, B2 buckets, external `associationConfig` JSON, and `assetsDir`) are staged at deploy time via `scripts/build-deploy-config.mjs` from an external target JSON (see `deploy/target.example.json`) or GitHub Environment vars/secrets.
   - Every association has its own EU-jurisdiction D1 database, KV namespace, Queue, Backblaze B2 prefixes/buckets, static `/branding/*` assets, and secrets.
3. **Composable Per-Association Configuration (Django-Settings Philosophy)**:
   - Model association differences as typed, mix-and-match options and reusable templates in `associations/` (never scatter `if (association.id === "...")` branches across feature components when a typed config option or layout preset fits).
   - Provide reusable templates (`associations/homepage-templates.ts`, palette/typography presets, feature flags) so associations inherit a shared baseline and override only what differs (for example, toggling whole sections, moving widgets between sidebar and bottom, reordering slots, or choosing a different display style).
   - When associations genuinely disagree on how a surface should look or behave, add a clean typed variant/option to `associations/schema.ts` and register the component variant rather than hardcoding association IDs.
4. **Executable-Spec Parity Workflow**:
   - Treat [`date-website`](https://github.com/Datateknologerna-vid-Abo-Akademi/date-website) and `specs/` as the behavioral specification.
   - Before modifying a module, read `specs/parity-status.md` and the corresponding feature contract in `specs/`.
   - Every new feature MUST ship with:
     1. A contract doc in `specs/<feature>.md`
     2. `legacy_id` columns & mappers in `scripts/migrate-from-django/` for repeatable Django -> D1 import
     3. Pure domain/parity tests (`tests/parity/`) + Workers runtime tests (`tests/workers/`)
     4. Explicit indexes & caching strategy respecting `specs/performance.md`

## Cloudflare Workers & D1 Rules (Mandatory)

- **No module-level request state or singletons**: Never instantiate `createAuth(env)` or `createDb(env.DB)` at module top level; D1/KV/Queue bindings are request-scoped.
- **Use generated Cloudflare `Env` types**: Never hand-write `Env` bindings. After editing `cloudflare.config.ts`, run `pnpm cf-typegen` to regenerate `.cloudflare/types/index.d.ts`.
- **D1 Limits & Atomicity**:
  - D1 does not support interactive PostgreSQL transactions (`BEGIN ... COMMIT` across awaits). Use `db.batch([...])` for atomic multi-statement writes and `EventRegistrationRoom` (Durable Object with synchronous SQLite `transactionSync`) for bursty concurrent coordination.
  - Keep SQL bound parameters under 100 per query (chunk `IN (...)` and bulk inserts into batches of <= 50).
  - Always index lookup columns (`email`, `slug`, `published_at`, foreign keys) so D1 never full-scans.
- **Post-Commit Side Effects**: Only call `enqueueJob(env, ...)` AFTER the D1 write succeeds so Queue consumers never read uncommitted/missing rows.
- **Security**:
  - Never hardcode secrets in `cloudflare.config.ts` or source code. Use `.dev.vars` locally and `cf workers secrets put` in production.
  - Use `crypto.randomUUID()`, `crypto.getRandomValues()`, and constant-time comparison (`crypto.subtle.timingSafeEqual`) for security tokens and password verification.
  - Never test or develop with un-anonymized production member/expense/harassment PII.
- **No `any` & No Floating Promises**: Biome enforces `noExplicitAny`. Every Promise must be `await`ed, `return`ed, or passed to `ctx.waitUntil(...)`.
- **Style**: Do not use em dashes (`\u2014`) in source code, comments, UI copy, or documentation; use colons, commas, semicolons, parentheses, or hyphens instead.

## Recurring Bug Prevention & Modularity

Several failure classes have repeated in this codebase. Consult the project skills under `.agents/skills/`:
- `date-platform-guardrails`: recurring traps, shared security/D1/storage/cache helpers, and mechanical safety-net tests.
- `date-platform-modularity`: file-size targets by file type, vertical-slice boundaries (`services/`, `admin/`, `jobs.ts`, `gdpr.ts`, per-app lexicons), and shared CRUD/permission/translation helpers to reuse instead of duplicating boilerplate.

Prefer fixing or extending a shared pattern over adding another copy. The test suite enforces mechanical invariants (feature registry alignment, admin route remounts, raw HTML sinks, server-function guards, queue/GDPR delegation, translation parity, and schema/migration drift) so they do not silently regress.

## Common Commands

```bash
pnpm install                  # Install dependencies
pnpm i18n:compile             # Compile Paraglide JS messages (sv, en, fi)
pnpm cf-typegen               # Regenerate .cloudflare/types/index.d.ts from cloudflare.config.ts
pnpm db:generate              # Generate Drizzle D1 SQL migrations into migrations/
pnpm db:migrate:local         # Apply D1 migrations locally
pnpm dev                      # Run Vite + TanStack Start inside the local Workers runtime
pnpm build                    # Production client + Workers SSR build
pnpm typecheck                # Strict TypeScript check
pnpm lint                     # Biome lint & format check
pnpm test                     # Run unit + parity test suites
pnpm test:workers             # Run real Workers runtime tests (D1 + DO + Hono)
pnpm verify                   # Run full CI-equivalent verification suite
pnpm migrate:django -- --input <dump.json> --association date --dry-run
```

## Parallel Agent Assignment Guidelines

Because features are vertically sliced, multiple agents can work in parallel without stepping on each other:
- **Avoid shared-file churn**: Keep edits to `src/platform/database/schema.ts` and `src/api/app.ts` minimal and additive. `specs/parity-status.md` is the intended shared status file and should be updated in the same pull request.
- **Run full verification before finishing**: `pnpm verify`.
