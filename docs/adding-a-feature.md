# Adding a New Feature

How to add a vertical feature slice to `date-platform`. This guide is split in two:

- **Part A (Minimum to ship):** the small set of steps needed for a working, safe, CI-passing feature. You do not need translations, interactive help tours, public-admin shortcuts, or MCP to ship.
- **Part B (Optional platform polish & integrations):** additive upgrades you (or an AI assistant in a follow-up pass) can layer on when a feature needs them.

Review [`AGENTS.md`](../AGENTS.md) and `.agents/skills/date-platform-guardrails/SKILL.md` for Workers, D1, and security rules.

---

## Part A: Minimum to ship

### 1. Scaffold the slice (or create the files)

```bash
pnpm scaffold:feature -- --name widgets --title "Widgets" --group Community
# Add --public to also generate a starter public route under src/routes/widgets.tsx
# Add --dry-run to preview without writing
```

This creates a self-contained slice under `src/features/<slug>/` plus starter routes:

- `feature.ts`: declarative manifest (`defineFeature`) holding the feature key, optional `publicRoutes`, `permissions`, and `adminApp` (sidebar group, icon, label, required permission). A plain English `label: "Widgets"` works out of the box across all locales.
- `schema.ts`: Drizzle SQLite table(s) with indexes on every FK and lookup/sort column.
- `service.ts`: Zod validation and business logic taking `PlatformEnv`.
- `server-fns.ts`: `createServerFn` entrypoints guarded with `adminHandler` / `requirePermission` / `requireAnyPermission`.
- `src/routes/admin/<slug>.*.tsx`: flat TanStack routes (`index`, `new`, `$<id>` with `remountDeps: ({ params }) => params`).

### 2. Wire the 3 central touchpoints

1. **Feature flag:** Add `<camelKey>: z.boolean().default(false)` to `AssociationFeaturesSchema` in `associations/schema.ts` (and set `<camelKey>: true` in `associations/default.ts` for local dev).
2. **Manifest registration:** Import `<camelKey>Feature` and add it to `FEATURE_MANIFESTS` in `src/features/registry.ts`.
   - This single line automatically populates `FEATURE_REGISTRY` (public 404 + admin disabled-feature gating), `PERMISSION_CATALOGUE` + `PermissionKey`, `ADMIN_APP_GROUPS` (sidebar, labels, breadcrumbs), and any `publicAdminLinks`.
3. **Database schema (if your feature adds tables):** Re-export `src/features/<slug>/schema.ts` from `src/platform/database/schema.ts`, then run:
   ```bash
   pnpm db:generate
   pnpm db:migrate:local
   ```
   Never edit an already-applied migration.

### 3. Safety checks (when applicable)

- **PII / GDPR:** If any new table has a `user.id` FK or `*email*` column, classify it in `GDPR_TABLE_MANIFEST` (`tests/unit/gdpr-coverage.test.ts`) and add `src/features/<slug>/gdpr.ts` if it holds exportable or erasable PII.
- **Unauthenticated public POST:** If a public route submits an unauthenticated or optional-auth `POST` server function, add its name to `PUBLIC_POST_SERVER_FNS` in `tests/unit/guard-coverage.test.ts` after adding feature-flag, validation, and rate-limit/Turnstile checks.

### 4. Regenerate routes and verify

When adding new files under `src/routes/`, regenerate `src/routeTree.gen.ts` first (and run `pnpm lint:fix` if needed):

```bash
pnpm build
pnpm verify
```

`pnpm verify` enforces safety invariants (feature-registry alignment, auth/permission guards, `remountDeps`, cross-feature import boundaries, FK indexes / migration drift, and GDPR manifest coverage). Untranslated admin UI strings fall back cleanly to English, and admin apps without a custom help entry fall back to generic page tours.

---

## Part B: Optional platform polish & integrations

Only touch what your feature actually needs (or leave these for a follow-up polish pass):

- **Trilingual admin UI copy & nav labels:**
  - Upgrade `adminApp.label` in `feature.ts` from `"Widgets"` to `{ en: "Widgets", sv: "...", fi: "..." }`.
  - Run `pnpm i18n:audit` to list any untranslated admin UI phrases (add `sv`/`fi` pairs to `src/features/admin/copy/phrases.json`). Use `pnpm i18n:audit -- --strict` to verify 100% coverage.
- **Public-page "Edit in admin" button:** Add `publicAdminLinks` right inside your feature's `feature.ts` manifest (accepts either a plain `[label, title]` tuple or `{ en, sv, fi }`).
- **Interactive admin help & guided tours:** Add an entry to `src/features/admin/help/catalog-data.json` and optional tour steps under `src/features/admin/help/tours/` (registered in `src/features/admin/help/app-tours.ts`). Apps without a catalog entry automatically get generic page help and common form/list spotlight steps.
- **Trilingual public copy:** Add keys to `messages/{en,sv,fi}.json` and run `pnpm i18n:compile`.
- **Admin overview stats:** Add aggregate counts in `src/features/admin-overview/service.ts`, `server-fns.ts`, and `src/routes/admin/index.tsx`.
- **Caching & sitemap:** Register public GET cache rules/tags in `src/platform/cache/index.ts` (purge after mutations) and add indexable URLs to `src/platform/seo/crawl.ts`.
- **Uploads:** Add a scope policy in `src/platform/storage/uploads.ts` and validate keys with prefixed `isSafeStorageKey` / `assertSafeStorageKey`.
- **Async jobs:** Add the job schema in `src/platform/jobs/types.ts`, handle it in `src/features/<slug>/jobs.ts`, and dispatch from `src/platform/jobs/consumer.ts`. Enqueue only after D1 commits (or via `job_outbox`).
- **External API & MCP:** Mount a Hono sub-router in `src/api/app.ts` if needed. For MCP exposure, register the app in `src/features/agentaccess/policy/scopes.ts`, add tool descriptors in `policy/mcp-tool-catalog.ts` (scope permissions derive automatically from the tool catalog), and add handlers under `services/mcp/`. Add sensitive apps to `FORBIDDEN_MCP_APPS`.
- **Django migration:** Add `legacyId` columns and mappers in `scripts/migrate-from-django/`.
