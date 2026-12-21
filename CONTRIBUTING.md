# Contributing

Keep changes focused and easy to review.

- Branch from `main` and open a pull request into `main`.
- Have your pull request reviewed and approved before merging.
- Run `pnpm verify` before pushing (or the targeted test suites while iterating).
- Update docs, translations (`messages/`), migrations (`migrations/`), or config examples when your change affects them.
- **Squash merge into `main`**. Each feature, fix, docs update, or cleanup branch should land as one commit on `main`.
- Give the pull request title a conventional-commit prefix (`feat:`, `fix:`, `docs:`, `ci:`, `chore:`, `refactor:`, `build(deps):`).

## Architecture at a glance

If you are coming from `date-website` (Django), here is where each familiar concept lives in `date-platform`:

| Django concept | DaTe Platform equivalent |
| --- | --- |
| `app/models.py` | `src/features/<name>/schema.ts` (re-exported in `src/platform/database/schema.ts`, migrations via `pnpm db:generate`) |
| `app/forms.py` + `views.py` | `src/features/<name>/validation.ts` + `service.ts` (or `services/*.ts`) + `server-fns.ts` |
| `app/urls.py` + templates | TanStack file routes in `src/routes/<name>/` (public) and `src/routes/admin/<name>.*.tsx` (admin) |
| `app/admin.py` | `src/features/<name>/admin/` panels + app entry in `src/features/admin/apps.ts` |
| `INSTALLED_APPS` + `settings.py` | `associations/schema.ts` (flags) + `src/platform/feature-registry.ts` (routes & permission prefixes) |
| `Meta.permissions` + `@permission_required` | `src/platform/permissions/catalogue.ts` + `requirePermission` in `server-fns.ts` |
| `django-rosetta` / `.po` files | Public UI: `messages/{en,sv,fi}.json` (`pnpm i18n:compile`). Admin UI: `src/features/admin/lexicon/<name>.ts` |
| `agentaccess` (MCP tools) | `src/features/agentaccess/policy/` (scopes & descriptors) + `src/features/agentaccess/services/mcp/` (handlers) |

### Where to go when you want to...

- **Add a table or column**: edit `src/features/<name>/schema.ts`, re-export in `src/platform/database/schema.ts`, index every FK and lookup column, then run `pnpm db:generate && pnpm db:migrate:local`.
- **Add or edit an admin screen**: put DB queries in `src/features/<name>/service.ts`, wrap them with Zod + `requirePermission` in `src/features/<name>/server-fns.ts`, render them in `src/routes/admin/<name>.*.tsx` (remember `remountDeps: ({ params }) => params` on `$id` edit routes), and add Swedish/Finnish strings in `src/features/admin/lexicon/<name>.ts`.
- **Start a brand-new feature**: run `pnpm scaffold:feature -- --name <slug> --title "<Title>" --group Content --dry-run`, follow [`docs/adding-a-feature.md`](./docs/adding-a-feature.md), and check wiring with `pnpm check:feature <slug>`.
- **Verify everything before opening a PR**: run `pnpm verify`. The mechanical tests in `tests/unit/` catch missing feature-registry entries, unguarded admin server functions, missing FK indexes, missing translations, and cross-feature boundary violations.

## Architecture and Workers constraints

Before editing auth, D1 queries, storage, caching, or routes, read [`AGENTS.md`](./AGENTS.md) and the relevant guides in [`docs/README.md`](./docs/README.md). When building a new vertical feature slice and hooking it into the admin workbench, follow [`docs/adding-a-feature.md`](./docs/adding-a-feature.md).

Association-specific behavior belongs in typed configuration under `associations/` rather than hardcoded `association.id === "..."` branches across feature components.

## Licensing

By contributing, you agree that your software source code contributions are
licensed under this repository's `AGPL-3.0-or-later` license. Non-code
materials are governed by [`LICENSE-NOTICE.md`](./LICENSE-NOTICE.md).

For local setup and testing instructions, see [`README.md`](./README.md).
