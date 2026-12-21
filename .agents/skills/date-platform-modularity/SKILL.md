---
name: date-platform-modularity
description: Use when adding a new feature, creating or editing routes, services, UI components, CSS, or translation lexicons, or whenever a file is growing large. Sets file-size budgets by file type, modular vertical-slice conventions, and shared helpers to reuse instead of duplicating boilerplate.
---

# Date Platform Modularity and Reusability

Keep `date-platform` easy to navigate, edit, and extend by keeping files focused, putting domain code in the owning feature slice, and reusing shared platform helpers instead of copy-pasting boilerplate.

## File-size targets by type

Treat these as practical soft caps. When a new file would exceed its target, or when an edit pushes an existing file noticeably past it, split along natural domain boundaries in the same change:

- **Route files (`src/routes/**/*.tsx`)**: aim for **<= 450 lines**. Keep route files focused on `createFileRoute`, `validateSearch`, `loaderDeps`, `loader`, `remountDeps`, and high-level page composition. Extract form sections, tables, bulk actions, and sub-panels into `src/features/<name>/admin/` (for admin routes) or `src/features/<name>/components/` (for public routes).
- **Feature service modules (`src/features/<name>/service.ts`, `services/*.ts`)**: aim for **<= 500 lines**. Once a slice's `service.ts` grows past ~500 lines, split it into cohesive modules under `src/features/<name>/services/*.ts` (for example `shared.ts`, `public.ts`, `administration.ts`) and keep `service.ts` as a thin re-export barrel.
- **UI components and panels (`*.tsx`)**: aim for **<= 400 lines**. Extract distinct sections, dialogs, or tables into focused sibling components rather than nesting multi-hundred-line inline JSX blocks.
- **Platform, policy, copy/lexicon, and stylesheet modules (`src/platform/*`, `src/features/admin/lexicon/*`, `src/styles/*`)**: aim for **<= 500 lines**. Add a feature-scoped module or CSS partial imported in cascade order instead of appending app-specific code to a central monolith.

Do not over-fragment: keep cohesive code together and avoid creating tiny single-use wrapper files or premature abstractions for one call site. Split when a file owns multiple distinct concerns or crosses its size budget.

## Vertical-slice boundaries

- **Own your domain hooks inside `src/features/<name>/`**:
  - Async queue handlers live in `src/features/<name>/jobs.ts` and are dispatched from `src/platform/jobs/consumer.ts` using `runIdempotentQueueJob` (`src/platform/jobs/handler-utils.ts`).
  - GDPR export and erasure logic lives in `src/features/<name>/gdpr.ts` and is orchestrated from `src/features/members/services/gdpr-{export,erasure}.ts`.
  - Admin sub-panels and form fieldsets live in `src/features/<name>/admin/` (which also keeps them covered by `tests/unit/guard-coverage.test.ts`).
  - App-specific admin translations live in a dedicated lexicon module under `src/features/admin/lexicon/<name>.ts` rather than growing `src/features/admin/copy/common.ts`.
- **Cross-feature schema imports are mechanically bounded** (`tests/unit/architecture-boundaries.test.ts`):
  - Cross-cutting orchestrators (`src/platform/jobs/consumer.ts`, `src/features/members/services/gdpr-{export,erasure}.ts`) must stay free of other features' `schema.ts` imports and delegate to `jobs.ts` / `gdpr.ts`.
  - Sanctioned read-only cross-cutting read models (`src/features/admin-overview/service.ts`, `src/features/agentaccess/services/mcp/*`, `src/platform/seo/crawl.ts`) and reviewed domain pairs (`events`/`billing`, `attendance`/`polls`, `publications`/`members`) may import foreign schemas for read queries and Drizzle FKs, but cross-feature mutations must go through exported feature services (except reviewed D1 atomic batch cascades).
  - `associations/` must never import from `src/` so association schemas remain safe for standalone deploy and migration scripts.
- **Never hardcode raw SQL table or column strings** across features. Derive table and column names from Drizzle schema definitions (`getTableName(table)` and column `.name`, as in `src/features/admin-overview/service.ts`).

## Reuse before writing new code

Check these shared homes before writing new helpers or scaffolding:

- **Starting a new feature slice**: run `pnpm scaffold:feature -- --name <slug> --title "<Title>" --group <Workspace|Content|Community|Finance|Settings>` (supports `--dry-run`), follow `docs/adding-a-feature.md`, and run `pnpm check:feature <slug>`.
- **Feature flags and route/permission gating**: register every flag once in `FEATURE_REGISTRY` (`src/platform/feature-registry.ts`); `src/platform/features.ts` derives public routes, admin routes, and permission prefixes from it automatically.
- **Permissions**: declare CRUD resources with `defineResourcePermissions` / `definePermission` (`src/platform/permissions/builders.ts`) in `src/platform/permissions/catalogue.ts` instead of hand-writing repetitive objects.
- **Admin UI chrome**: reuse `AdminPageHeader`, `AdminFilterBar`, `AdminSection`, `AdminEmptyState`, `AdminPagination`, `AdminNotice`, `AdminStatusBadge`, `AdminDangerZone`, and `AdminDeleteAction` from `src/components/admin/admin-ui.tsx`, plus `onAdminRowClick` (`clickable-row.ts`) and `LanguageTabs` (`language-tabs.tsx`).
- **Admin CRUD state**: reuse `parseAdminPageParam` and `useAdminListSearch` (`src/components/admin/list-search.ts`) on paginated list routes, and `useAdminFormAction` (`src/components/admin/use-admin-form-action.ts`) for form save/delete `busy`/`notice`/`error` state.
- **Admin translations**: define colocated `{ sv, fi }` entries with `defineAdminPhrases` / `splitAdminPhrases` (`src/features/admin/copy/phrases.ts`). Use natural Finland-Swedish student-association terminology (for example `gulisar`, `tentbank`, `cent`, `avec`, `Admingrupp`, `Ändringslogg`).
- **Association differences**: add typed options or templates under `associations/` rather than branching on `association.id === "..."`.

## Mechanical checks that protect modularity

`pnpm verify` enforces key boundaries automatically:

- `tests/unit/feature-registry.test.ts`: feature flags, non-core admin routes, non-core permissions, and sidebar nav alignment.
- `tests/unit/architecture-boundaries.test.ts`: `associations/` isolation, `src/platform/` composition-root limits, and reviewed cross-feature schema import / mutation boundaries.
- `tests/unit/queue-handler-delegation.test.ts`: keeps `src/platform/jobs/consumer.ts` a thin dispatcher without feature schema imports.
- `tests/unit/gdpr-coverage.test.ts`: enforces GDPR manifest coverage and keeps `gdpr-{export,erasure}.ts` free of cross-feature schema imports.
- `tests/unit/admin-copy.test.ts` and `tests/unit/messages-parity.test.ts`: enforces `en`/`sv`/`fi` parity and catches untranslated `translateAdminPhrase` literals and `<Admin*>` static props.
