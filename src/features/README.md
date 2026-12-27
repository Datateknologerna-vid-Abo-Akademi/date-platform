# Features (`src/features/`)

Each subfolder is a vertical feature slice owning its manifest, database tables, validation, business logic, server functions, and domain UI.

## Standard slice layout

- `feature.ts`: Pure declarative manifest (`defineFeature`) registered in `src/features/registry.ts` (wires feature flag routes, permissions, admin sidebar entry, and optional public-admin links in one place).
- `schema.ts`: Drizzle SQLite tables (re-exported in `src/platform/database/schema.ts`, with explicit indexes on every FK and lookup column).
- `validation.ts` (optional): Zod schemas and allowlisted field parsers.
- `service.ts` (or `services/*.ts` re-exported from `service.ts`): Pure business logic taking `PlatformEnv`.
- `server-fns.ts`: TanStack Start `createServerFn` entrypoints with Zod validation and `adminHandler` / `requirePermission` / `requireAnyPermission`.
- `admin/` (optional): Admin form fields and sub-panels.
- `jobs.ts` / `gdpr.ts` (optional): Feature-owned Queue handlers and GDPR export/erasure helpers.

## Rules & commands

- Cross-feature **mutations** must go through exported feature services (enforced by `tests/unit/architecture-boundaries.test.ts`).
- Keep `feature.ts` pure declarative metadata (no schema, service, or UI imports).
- Do not instantiate `createDb(env.DB)` or `createAuth(env)` at module top level; Workers bindings are request-scoped.
- Scaffold a new slice: `pnpm scaffold:feature -- --name <slug> --title "<Title>" --group Community --dry-run`
- Audit optional translation and help coverage: `pnpm i18n:audit` (pass `-- --strict` to exit non-zero on gaps)
- Full guide: [`docs/adding-a-feature.md`](../../docs/adding-a-feature.md)
