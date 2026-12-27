---
name: date-platform-modularity
description: Use when adding a new feature, creating or editing routes, services, UI components, CSS, or translation lexicons, or whenever a file is growing large. Sets file-size budgets by file type, modular vertical-slice conventions, and shared helpers to reuse instead of duplicating boilerplate.
---

# Date Platform Modularity and Reusability

Keep `date-platform` easy to navigate, edit, and extend by keeping files focused, putting domain code in the owning feature slice, and reusing shared platform helpers instead of copy-pasting boilerplate.

## File-size guidance by type

Shared platform modules (`src/platform/*.ts`) and global stylesheets (`src/styles/*.css`) have a mechanically enforced 500-line cap (`tests/unit/file-size-budgets.test.ts`). Feature routes, components, and services use the numbers below as practical soft targets rather than hard CI blockers:

- **Route files (`src/routes/**/*.tsx`)**: aim for **<= 450 lines**. Keep route files focused on `createFileRoute`, `validateSearch`, `loaderDeps`, `loader`, `remountDeps`, and high-level page composition. Extract form sections, tables, bulk actions, and sub-panels into `src/features/<name>/admin/` (for admin routes) or `src/features/<name>/components/` (for public routes).
- **Feature service modules (`src/features/<name>/service.ts`, `services/*.ts`)**: aim for **<= 500 lines**. Once a slice's `service.ts` grows past ~500 lines, split it into cohesive modules under `src/features/<name>/services/*.ts` (for example `shared.ts`, `public.ts`, `administration.ts`) and keep `service.ts` as a thin re-export barrel.
- **UI components and panels (`*.tsx`)**: aim for **<= 400 lines**. Extract distinct sections, dialogs, or tables into focused sibling components rather than nesting multi-hundred-line inline JSX blocks.
- **Platform and stylesheet modules (`src/platform/*`, `src/styles/*`)**: **<= 500 lines** (enforced). Add a feature-scoped module or CSS partial imported in cascade order instead of appending app-specific code to a central monolith.

Do not over-fragment: keep cohesive code together and avoid creating tiny single-use wrapper files or premature abstractions for one call site. Split when a file owns multiple distinct concerns or crosses its size budget.

## Vertical-slice boundaries

- **Own your feature wiring and domain hooks inside `src/features/<name>/`**:
  - Feature metadata lives in `src/features/<name>/feature.ts` (`defineFeature`) and is registered once in `src/features/registry.ts`. Keep `feature.ts` pure declarative metadata (no schema, service, or UI imports).
  - Async queue handlers live in `src/features/<name>/jobs.ts` and are dispatched from `src/platform/jobs/consumer.ts` using `runIdempotentQueueJob` (`src/platform/jobs/handler-utils.ts`).
  - GDPR export and erasure logic lives in `src/features/<name>/gdpr.ts` and is orchestrated from `src/features/members/services/gdpr-{export,erasure}.ts`.
  - Admin sub-panels and form fieldsets live in `src/features/<name>/admin/` (which also keeps them covered by `tests/unit/guard-coverage.test.ts`).
- **Cross-feature schema imports are mechanically bounded** (`tests/unit/architecture-boundaries.test.ts`):
  - Cross-cutting orchestrators (`src/platform/jobs/consumer.ts`, `src/features/members/services/gdpr-{export,erasure}.ts`) must stay free of other features' `schema.ts` imports and delegate to `jobs.ts` / `gdpr.ts`.
  - Sanctioned read-only cross-cutting read models (`src/features/admin-overview/service.ts`, `src/features/agentaccess/services/mcp/*`, `src/platform/seo/crawl.ts`) and reviewed domain pairs (`events`/`billing`, `attendance`/`polls`, `publications`/`members`) may import foreign schemas for read queries and Drizzle FKs, but cross-feature mutations must go through exported feature services (except reviewed D1 atomic batch cascades).
  - `associations/` must never import from `src/` so association schemas remain safe for standalone deploy and migration scripts.
- **Never hardcode raw SQL table or column strings** across features. Derive table and column names from Drizzle schema definitions (`getTableName(table)` and column `.name`, as in `src/features/admin-overview/service.ts`).

## Reuse before writing new code

Check these shared homes before writing new helpers or scaffolding:

- **Starting a new feature slice**: run `pnpm scaffold:feature -- --name <slug> --title "<Title>" --group <Workspace|Content|Community|Finance|Settings>` (supports `--public` and `--dry-run`) and follow `docs/adding-a-feature.md`.
- **Feature wiring (flags, routes, permissions, sidebar nav, public-admin links)**: declare them once in `src/features/<name>/feature.ts` (`defineFeature`) and add the manifest to `FEATURE_MANIFESTS` (`src/features/registry.ts`). `FEATURE_REGISTRY`, `PERMISSION_CATALOGUE`, `ADMIN_APP_GROUPS`, and `PUBLIC_ADMIN_LINK_RULES` derive from it automatically.
- **Admin UI chrome**: reuse `AdminPageHeader`, `AdminFilterBar`, `AdminSection`, `AdminEmptyState`, `AdminPagination`, `AdminNotice`, `AdminStatusBadge`, `AdminDangerZone`, and `AdminDeleteAction` from `src/components/admin/admin-ui.tsx`, plus `onAdminRowClick` (`clickable-row.ts`) and `LanguageTabs` (`language-tabs.tsx`).
- **Admin CRUD state**: reuse `parseAdminPageParam` and `useAdminListSearch` (`src/components/admin/list-search.ts`) on paginated list routes, and `useAdminFormAction` (`src/components/admin/use-admin-form-action.ts`) for form save/delete `busy`/`notice`/`error` state.
- **Admin translations & help polish**: untranslated admin strings fall back cleanly to English and admin apps without custom help entries fall back to generic tours. Run `pnpm i18n:audit` (or `pnpm i18n:audit -- --strict`) when doing a translation/help polish pass. Use natural Finland-Swedish student-association terminology (for example `gulisar`, `tentbank`, `cent`, `avec`, `Admingrupp`, `Ändringslogg`).
- **Association differences**: add typed options or templates under `associations/` rather than branching on `association.id === "..."`.

## Mechanical checks that protect modularity

`pnpm verify` enforces safety and boundary invariants automatically:

- `tests/unit/feature-registry.test.ts`: feature flags, non-core admin routes, non-core permissions, and sidebar nav alignment.
- `tests/unit/architecture-boundaries.test.ts`: `associations/` isolation, pure `feature.ts` manifests, `src/platform/` composition-root limits, and reviewed cross-feature schema import / mutation boundaries.
- `tests/unit/queue-handler-delegation.test.ts`: keeps `src/platform/jobs/consumer.ts` a thin dispatcher without feature schema imports.
- `tests/unit/gdpr-coverage.test.ts`: enforces GDPR manifest coverage and keeps `gdpr-{export,erasure}.ts` free of cross-feature schema imports.
- `tests/unit/file-size-budgets.test.ts`: enforces line caps on `src/platform/*.ts` and `src/styles/*.css`.
- `tests/unit/admin-copy.test.ts`, `tests/unit/admin-help.test.ts`, and `tests/unit/messages-parity.test.ts`: validate registered translations and help entries while allowing opt-in fallback for new features (full coverage audited via `pnpm i18n:audit`).
