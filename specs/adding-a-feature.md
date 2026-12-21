# Adding a New Feature

This guide is the end-to-end checklist for adding a vertical feature slice to `date-platform` and wiring it into the admin workbench, permissions, association config, and automated guardrails.

Before starting, review [`AGENTS.md`](../AGENTS.md), `.agents/skills/date-platform-guardrails/SKILL.md`, and `.agents/skills/date-platform-modularity/SKILL.md` for Workers, D1, modularity, file-size, and security conventions.

## 1. Create the feature slice

To generate a starter slice (schema, validation, service, permission-guarded server functions, form fields, 4 admin routes with `remountDeps`, and a unit test stub) plus ready-to-paste wiring snippets, run:

```bash
pnpm scaffold:feature -- --name <slug> --title "<Title>" --group Content
```

Use `--dry-run` first to preview the files without writing to disk.

Each feature lives in `src/features/<name>/` with the standard layout:

- `schema.ts`: Drizzle SQLite tables with explicit indexes on every foreign key and lookup/sort column.
- `validation.ts`: Zod schemas, allowlisted field parsers, and status helpers.
- `service.ts` (or `services/*.ts` re-exported from `service.ts` for larger slices): Pure business logic taking `PlatformEnv`.
- `server-fns.ts`: TanStack Start `createServerFn` entrypoints calling `requirePermission` / `requireAnyPermission` for admin operations and validating input with Zod.
- `jobs.ts` (optional): Feature-owned queue job handlers dispatched from `src/platform/jobs/consumer.ts` using `runIdempotentQueueJob`.
- `gdpr.ts` (optional): Feature-owned GDPR export and erasure helpers orchestrated by `src/features/members/services/gdpr-{export,erasure}.ts`.
- `admin/` (optional): Feature-owned admin panels and form field components (`*Fields.tsx`, `*Panel.tsx`) to keep route files under ~450 lines.

## 2. Wire the database schema and migration

1. Re-export the new schema from `src/platform/database/schema.ts`.
2. Run `pnpm db:generate` to generate a new SQL migration and snapshot in `migrations/`. Never edit an already-applied migration.
3. If any new table has a `user_id` foreign key or `*email*` column:
   - Classify it in `GDPR_TABLE_MANIFEST` in `tests/unit/gdpr-coverage.test.ts` (with `modulePath` and `calledFromOrchestrator` for feature-owned erasure).
   - If it holds exportable or erasable PII, implement the handlers in `src/features/<name>/gdpr.ts` and wire them into `src/features/members/services/gdpr-export.ts` and `src/features/members/services/gdpr-erasure.ts`.

## 3. Register the feature flag, routes, and permissions

1. **Feature flag**: Add the boolean flag with its default to `AssociationFeaturesSchema` in `associations/schema.ts` (and enable it in `associations/default.ts` or external association configs as needed).
2. **Feature registry**: Register the flag in `FEATURE_REGISTRY` in `src/platform/feature-registry.ts` with its `publicRoutes`, `adminRoutes`, and `permissionPrefixes`.
   - `src/platform/features.ts` derives public route gating, admin route gating (`/admin/feature-disabled`), and permission-to-feature checks from this single registry.
3. **Permissions**:
   - Declare `<area>.<resource>.<action>` entries in `PERMISSION_CATALOGUE` (`src/platform/permissions/catalogue.ts`) using `defineResourcePermissions` / `definePermission` from `src/platform/permissions/builders.ts`.
   - Keep `view`, `add`, `change`, `publish`, and `delete` permissions distinct.
   - Check `src/platform/permissions/seed.ts` if default staff group presets need special handling.

## 4. Hook up the Admin workbench

1. **Sidebar entry**: Add the item to `ADMIN_NAV_GROUPS` in `src/features/admin/nav.ts` with its `to`, `icon`, `permissions`, and `feature`.
2. **Admin copy, breadcrumbs, and contextual help**:
   - Add nav labels and URL breadcrumb segments in `src/features/admin/copy/shell.ts` and register the app's contextual help entry in `src/features/admin/help/` (which drives `PAGE_GUIDES`).
   - Add app-specific translations in a colocated `{ sv, fi }` lexicon module under `src/features/admin/lexicon/<name>.ts` using `defineAdminPhrases` / `splitAdminPhrases` (`src/features/admin/copy/phrases.ts`) and register it in `src/features/admin/lexicon/index.ts`.
3. **Admin routes**: Add flat TanStack Router files under `src/routes/admin/`:
   - `<name>.tsx`: Layout route returning `<Outlet />`.
   - `<name>.index.tsx`: Paginated list route using shared primitives from `src/components/admin/admin-ui.tsx` and `parseAdminPageParam` / `useAdminListSearch` from `src/components/admin/list-search.ts`.
   - `<name>.new.tsx`: Creation form route using `useAdminFormAction` from `src/components/admin/use-admin-form-action.ts`.
   - `<name>.$<id>.tsx`: Detail/edit route using `useAdminFormAction`. **Must include `remountDeps: ({ params }) => params`** so form state resets cleanly when switching records.
4. **Admin overview (optional)**: If the feature should appear on `/admin`, add its visibility flag and bounded aggregate counts to `src/features/admin-overview/service.ts`, `src/features/admin-overview/server-fns.ts`, and `src/routes/admin/index.tsx`.

## 5. Wire optional platform integrations

Only touch the hubs your feature actually uses:

- **Public routes**: Add routes under `src/routes/<name>/` with per-route `head` metadata and `remountDeps` on dynamic form routes. If any public `POST` server function is unauthenticated or optional-auth, add it to `PUBLIC_POST_SERVER_FNS` in `tests/unit/guard-coverage.test.ts` after verifying feature flag, rate limiting/Turnstile, and input validation.
- **Public copy (i18n)**: Add keys to `messages/en.json`, `messages/sv.json`, and `messages/fi.json`, then run `pnpm i18n:compile`.
- **Edge caching**: Register public GET HTML/feed cache rules and tags in `src/platform/cache/index.ts` and call `purgeCacheTags` after mutations.
- **Sitemap**: Add public published URLs to `src/platform/seo/crawl.ts` if the feature has indexable public pages.
- **File uploads**: Add an upload scope policy to `UPLOAD_SCOPE_POLICIES` in `src/platform/storage/uploads.ts` and always validate keys with prefixed `isSafeStorageKey` / `assertSafeStorageKey`.
- **Async jobs**: Add the job schema to `src/platform/jobs/types.ts`, write the handler in `src/features/<name>/jobs.ts`, and dispatch it from `src/platform/jobs/consumer.ts`. Enqueue only after D1 commits succeed.
- **External HTTP API**: Mount a Hono sub-router in `src/api/app.ts` if external clients need `/api/v1/<name>`.
- **Agent access (MCP)**: If the feature should be exposed to OAuth/MCP agents, declare it in `src/features/agentaccess/policy.ts` and add tool handlers under `src/features/agentaccess/services/mcp/`. Otherwise, add sensitive areas to `FORBIDDEN_MCP_APPS`.
- **Django migration**: Add `legacyId` columns and mappers in `scripts/migrate-from-django/` if migrating existing data from `date-website`.

## 6. Write specs, tests, and run full verification

1. Add a behavioral spec in `specs/<name>.md` and update `specs/parity-status.md` if applicable.
2. Add unit/parity tests under `tests/unit/` or `tests/parity/` and Workers runtime tests under `tests/workers/`.
3. Run `pnpm verify` (i18n compile, Cloudflare types, TypeScript, Biome lint, unit/parity tests, Workers tests, production build, and clean `src/routeTree.gen.ts`).

The test suite automatically checks the main wiring invariants:

- `tests/unit/feature-registry.test.ts`: Feature registry, admin route coverage, permission coverage, and sidebar alignment.
- `tests/unit/guard-coverage.test.ts`: Admin server-fn permission guards and reviewed public POST allowlist.
- `tests/unit/architecture-invariants.test.ts`: `remountDeps`, HTML sanitization sinks, safe URI decoding, Helsinki datetime handling, and prefixed storage keys.
- `tests/unit/architecture-boundaries.test.ts`: `associations/` isolation, `src/platform/` schema composition roots, and reviewed cross-feature schema import / mutation boundaries.
- `tests/unit/schema-migration-drift.test.ts`: Schema/migration drift and FK indexes.
- `tests/unit/gdpr-coverage.test.ts`: GDPR manifest coverage for tables with `user_id` or `*email*` columns and zero cross-feature schema imports in `members`.
- `tests/unit/queue-handler-delegation.test.ts`: Thin queue dispatcher in `src/platform/jobs/consumer.ts`.
- `tests/unit/admin-copy.test.ts` and `tests/unit/messages-parity.test.ts`: Full `en`/`sv`/`fi` translation parity for admin phrases, `<Admin*>` props, and Paraglide `messages/*.json`.
