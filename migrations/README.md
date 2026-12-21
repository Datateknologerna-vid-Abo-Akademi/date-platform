# Migrations (`migrations/`)

Drizzle-generated Cloudflare D1 (SQLite) SQL migrations and snapshots.

## Workflow

1. Edit Drizzle tables in `src/features/<name>/schema.ts` (and re-export new schema files from `src/platform/database/schema.ts`).
2. Generate the SQL migration and snapshot:
   ```bash
   pnpm db:generate
   ```
3. Apply locally:
   ```bash
   pnpm db:migrate:local
   ```

## Rules

- **Never edit an already-applied migration.** Always generate a new migration forward.
- **Index every foreign key and lookup/sort column.** `tests/unit/schema-migration-drift.test.ts` verifies snapshots, leading-column FK indexes, and clean replay against Drizzle schemas.
- If a new table has a `user.id` FK or `*email*` column, classify it in `GDPR_TABLE_MANIFEST` in `tests/unit/gdpr-coverage.test.ts`.
