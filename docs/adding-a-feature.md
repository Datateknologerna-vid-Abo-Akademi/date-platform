# Adding a New Feature

End-to-end checklist for adding a vertical feature slice and wiring it into D1, permissions, feature flags, and `/admin`. Review [`AGENTS.md`](../AGENTS.md) and `.agents/skills/date-platform-{guardrails,modularity}/SKILL.md` for Workers, D1, and security rules.

## 1. Scaffold the slice

```bash
pnpm scaffold:feature -- --name <slug> --title "<Title>" --group Content --dry-run
```

Valid `--group` values (admin sidebar groups, default `Content`): `Workspace`, `Content`, `Community`, `Finance`, `Settings`. Optional `--resource <name>` sets the singular permission resource name.

Standard layout under `src/features/<name>/`:

- `schema.ts`: Drizzle SQLite tables with explicit indexes on every FK and lookup/sort column.
- `validation.ts`: Zod schemas and allowlisted parsers.
- `service.ts` (or `services/*.ts` re-exported from `service.ts`): Pure business logic taking `PlatformEnv`.
- `server-fns.ts`: `createServerFn` entrypoints calling `requirePermission` / `requireAnyPermission` and validating input with Zod.
- `admin/` (optional): Feature-owned admin panels/fieldsets (`*Fields.tsx`, `*Panel.tsx`) to keep route files under ~450 lines.
- `jobs.ts` / `gdpr.ts` (optional): Queue handlers dispatched from `src/platform/jobs/consumer.ts`, and GDPR export/erasure helpers orchestrated by `src/features/members/services/gdpr-{export,erasure}.ts`.

## 2. Wire the database schema

1. Re-export `src/features/<name>/schema.ts` from `src/platform/database/schema.ts`.
2. Run `pnpm db:generate` and `pnpm db:migrate:local`. Never edit an applied migration.
3. If any table has a `user.id` FK or `*email*` column, classify it in `GDPR_TABLE_MANIFEST` in `tests/unit/gdpr-coverage.test.ts` and implement `src/features/<name>/gdpr.ts` if it holds exportable or erasable PII.

## 3. Register the feature flag and permissions

1. **Feature flag**: Add the boolean default to `AssociationFeaturesSchema` in `associations/schema.ts` (and enable it in `associations/default.ts` or external configs as needed).
2. **Feature registry**: Register it in `FEATURE_REGISTRY` (`src/platform/feature-registry.ts`) with `publicRoutes`, `adminRoutes`, and `permissionPrefixes`. `src/platform/features.ts` derives public 404 gating, admin `/admin/feature-disabled` redirects, and permission checks from this entry.
3. **Permissions**: Add `<area>.<resource>.<action>` entries to `PERMISSION_CATALOGUE` (`src/platform/permissions/catalogue.ts`) using `defineResourcePermissions` / `definePermission`. Keep `view`, `add`, `change`, `publish`, and `delete` distinct.

## 4. Hook up the Admin workbench

1. **App registration**: Add one entry to `ADMIN_APP_GROUPS` in `src/features/admin/apps.ts` (route, icon name, permissions, feature flag, and trilingual `{ en, sv, fi }` label). Sidebar navigation (`nav.ts`), nav labels, and top-level breadcrumb segments (`copy/shell.ts`) derive from it automatically.
2. **Contextual help & translations**:
   - Add the app's contextual help entry under `src/features/admin/help/` (which drives `PAGE_GUIDES`).
   - Register the generated `src/features/admin/lexicon/<name>.ts` (`defineAdminPhrases` / `splitAdminPhrases`) in `src/features/admin/lexicon/index.ts`.
3. **Admin routes**: Add flat TanStack routes under `src/routes/admin/`:
   - `<name>.tsx` (layout returning `<Outlet />`)
   - `<name>.index.tsx` (list using `admin-ui.tsx` + `useAdminListSearch`)
   - `<name>.new.tsx` (create using `useAdminFormAction`)
   - `<name>.$<id>.tsx` (detail/edit using `useAdminFormAction` and **`remountDeps: ({ params }) => params`**)
4. **Admin overview (optional)**: Add aggregate counts to `src/features/admin-overview/service.ts`, `server-fns.ts`, and `src/routes/admin/index.tsx`.

## 5. Optional platform integrations

Only touch what your feature uses:

- **Public routes & copy**: Add routes under `src/routes/<name>/` (with localized `head` metadata and `remountDeps` on dynamic forms). Add public UI keys to `messages/{en,sv,fi}.json` and run `pnpm i18n:compile`. Unauthenticated/optional-auth `POST` server functions must be listed in `PUBLIC_POST_SERVER_FNS` (`tests/unit/guard-coverage.test.ts`) with feature-flag, validation, and rate-limit/Turnstile checks.
- **Caching & sitemap**: Register public GET cache rules/tags in `src/platform/cache/index.ts` (purge after mutations) and add indexable URLs to `src/platform/seo/crawl.ts`.
- **Uploads**: Add a scope policy in `src/platform/storage/uploads.ts` and validate keys with prefixed `isSafeStorageKey` / `assertSafeStorageKey`.
- **Async jobs**: Add the job schema in `src/platform/jobs/types.ts`, handle it in `src/features/<name>/jobs.ts`, and dispatch from `src/platform/jobs/consumer.ts`. Enqueue only after D1 commits (or via `job_outbox`).
- **External API & MCP**: Add plain Web-standard handlers in `src/api/routes/`, mount them via TanStack Start Server Routes under `src/routes/api/` and `src/api/app.ts` if needed. For MCP exposure, register the app in `src/features/agentaccess/policy/scopes.ts`, add tool descriptors in `policy/mcp-tools-*.ts` (scope permissions derive automatically from the tool catalog), and add handlers under `services/mcp/`. Add sensitive apps to `FORBIDDEN_MCP_APPS`.
- **Django migration**: Add `legacyId` columns and mappers in `scripts/migrate-from-django/`.

## 6. Tests and verification

1. Document any non-obvious domain invariants in short comments in `src/features/<name>/service.ts` (or `policy.ts`) and lock them in with unit/parity tests under `tests/unit/` or `tests/parity/` plus Workers runtime tests under `tests/workers/`.
2. Check wiring quickly, then run full verification:

```bash
pnpm check:feature <name>
pnpm verify
```

Mechanical checks in `pnpm verify` enforce feature-registry alignment, admin server-fn guards, `remountDeps`, cross-feature import boundaries, FK indexes / migration drift, GDPR manifest coverage, thin queue dispatch, and `en`/`sv`/`fi` translation parity.
