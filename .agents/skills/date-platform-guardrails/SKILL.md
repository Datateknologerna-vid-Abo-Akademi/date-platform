---
name: date-platform-guardrails
description: Use when changing date-platform code in historically error-prone areas: auth and feature gates, D1 writes and schema migrations, dynamic routes and caching, storage/uploads, or query-heavy code. Summarizes recurring traps, shared helpers, and the small set of tests that guard them.
---

# Date Platform Guardrails

This is a quick reference for failure classes that have repeated in this
codebase, not a gate on every edit. Docs or copy changes can skip it. For the
current security control map and performance budgets, see
`specs/permissions-and-security-map.md` and `specs/performance.md`.

## Recurring traps

- **Authorization:** admin paths use `requirePermission` or
  `requireAnyPermission` from `src/platform/auth/session.ts`; those helpers
  also enforce feature flags mapped from the permission key. Public and
  self-service paths need their feature flag, input validation, and existing
  rate limit or Turnstile checks. Keep add, change, and publish permissions
  distinct. Do not trust client staff-group input; check the target group's
  permissions (matching by ID or case-insensitive trimmed name, failing closed)
  and last-superuser protection in the same write. Keep Better Auth
  `disableSignUp: true` and `isActive` session hooks intact so `/api/auth/*`
  cannot bypass signup, Turnstile, or deactivation rules.
- **Validation and output:** allowlist input fields, validate dynamic
  registration answers and nested preferences, and pair Zod URL fields with an
  http/https or feature-specific safe-target check (reject `//`, `/\`, and
  control characters). Rich HTML goes through `sanitizeRichHtml` or
  `RichHtmlContent` (never emit double-escaped attribute loops). Do not reflect
  upstream `Content-Type` on the app origin. Escape CSV and Google Sheets
  formula prefixes.
- **Storage and uploads:** pass `isSafeStorageKey` or `assertSafeStorageKey`
  with an explicit feature prefix before signing, reading, or deleting. Use
  `validateDirectUploadRequest`, `UPLOAD_SCOPE_POLICIES`, and required
  `sizeBytes` for upload scopes, keep bucket visibility aligned with the read
  helper, and use `deleteMediaObjectsBestEffort` (concurrency-capped) when
  deleting records or containers.
- **D1 writes:** avoid check-then-write across awaits. Use conditional SQL with
  `RETURNING` or `meta.changes`, a unique constraint plus
  `isUniqueConstraintError` (`src/platform/database/errors.ts`), `db.batch`,
  or `EventRegistrationRoom` for bursty event coordination. Note: Drizzle
  `db.batch` on `LEFT JOIN` queries can collide on shared column names (such as
  `id` or `name`); alias joined columns explicitly or use `Promise.all` for
  independent read joins. Chunk `IN` lists and bulk inserts to <= 50 values,
  enqueue jobs only after commit inside `try/catch`, and keep queue consumers
  idempotent via `claimQueueJob`.
- **Schema and queries:** schema changes go through `pnpm db:generate` with the
  generated SQL and snapshot; never edit an applied migration. Index every
  foreign key column and new lookup/sort, avoid `LOWER(column)` in predicates,
  avoid duplicate indexes, do not put queries in loops, bound list endpoints,
  and register any new `user_id` or `*email*` table in
  `tests/unit/gdpr-coverage.test.ts`. Read `specs/performance.md` before
  changing a hot path.
- **Routes and cache:** dynamic detail routes with form state (admin and
  public) use `remountDeps`; public cache policy lives in
  `src/platform/cache/index.ts` and only anonymous default-locale GET HTML
  belongs in the edge cache. Decode percent-encoding inside `try/catch`
  without throwing, validate redirects by origin (reject `//`, backslashes,
  and control characters), convert Helsinki admin datetime inputs with
  `helsinkiLocalToIso` (never `new Date(val).toISOString()`), and keep
  render-time dates deterministic (`timeZone: "Europe/Helsinki"`).
- **Reuse:** search `src/platform/`, `src/lib/`, and the owning feature before
  adding a helper. The main shared homes are `platform/auth/`,
  `platform/permissions/`, `features.ts`, `platform/security/`,
  `platform/storage/` (`hasB2Credentials`, `deleteMediaObjectsBestEffort`),
  `platform/cache/`, `platform/database/`, `platform/jobs/`, and `src/lib/`
  (`uploads.ts`, `csv-download.ts`). When touching a duplicated utility or
  upload flow, consolidate rather than adding another copy, and remove dead
  helpers or dependencies in the same change.
- **Tests:** for a subtle fix, add a focused regression test in `tests/unit/`,
  `tests/parity/`, or `tests/workers/`. Use adversarial inputs for security
  helpers and more than 100 rows for bulk paths. Run the affected tests, and
  the normal verification from `AGENTS.md` when the change warrants it.

## Existing safety nets

`pnpm test` includes a few mechanical checks:

- `tests/unit/guard-coverage.test.ts`: admin server-function guards and the
  reviewed allowlist for unauthenticated/optional-auth POST handlers.
- `tests/unit/architecture-invariants.test.ts`: admin & public dynamic route
  `remountDeps`, raw HTML/DOM sinks, `decodeURIComponent` wrappers, Helsinki
  datetime serialization, and prefixed `isSafeStorageKey` usage.
- `tests/unit/schema-migration-drift.test.ts`: schema drift, leading-column FK
  indexes, and SQL migration execution against the latest snapshot.
- `tests/unit/gdpr-coverage.test.ts`: GDPR manifest covering every table with a
  `user_id` FK or `*email*` column.
- `tests/unit/deploy-bundle-smoke.test.ts`: executes `build-deploy-config.mjs`
  from the exact `date-platform-bundle` paths listed in `.github/workflows/ci.yml`.

If a legitimate case needs an exception, add it to the reviewed allowlist or
adjust the check with a short reason instead of bypassing it.
