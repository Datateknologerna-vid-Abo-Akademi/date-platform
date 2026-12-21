# Features (`src/features/`)

Each subfolder is a vertical feature slice owning its database tables, validation, business logic, server functions, and domain UI.

## Standard slice layout

- `schema.ts`: Drizzle SQLite tables (re-exported in `src/platform/database/schema.ts`, with explicit indexes on every FK and lookup column).
- `validation.ts`: Zod schemas and allowlisted field parsers.
- `service.ts` (or `services/*.ts` re-exported from `service.ts`): Pure business logic taking `PlatformEnv`.
- `server-fns.ts`: TanStack Start `createServerFn` entrypoints with Zod validation and `requirePermission` / `requireAnyPermission`.
- `admin/` (optional): Admin form fields and sub-panels (keeps route files under ~450 lines).
- `jobs.ts` / `gdpr.ts` (optional): Feature-owned Queue handlers and GDPR export/erasure helpers.

## Rules & commands

- Cross-feature **mutations** must go through exported feature services (enforced by `tests/unit/architecture-boundaries.test.ts`).
- Do not instantiate `createDb(env.DB)` or `createAuth(env)` at module top level; Workers bindings are request-scoped.
- Scaffold a new slice: `pnpm scaffold:feature -- --name <slug> --title "<Title>" --group Content --dry-run`
- Check wiring quickly: `pnpm check:feature <slug>` (or `pnpm check:feature --all`)
- Full guide: [`docs/adding-a-feature.md`](../../docs/adding-a-feature.md)
