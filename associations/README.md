# Associations (`associations/`)

Typed multi-association configuration schema, reusable homepage/hero presets, and the generic built-in `default` demo config.

## How real association configs work

- Real association `config.json` files and branding assets (logos, favicons, hero SVGs) live **outside** this repository and are staged at deploy time by `scripts/build-deploy-config.mjs`.
- To preview external associations locally, set `ASSOCIATION_CONFIG_PATH` (single `config.json`) or `ASSOCIATIONS_DIR` (directory of `<id>/config.json` + `<id>/assets/`) in `.dev.vars` before running `pnpm dev`, then open `/?assoc=<id>`.

## Rules

- Model association differences as typed options in `schema.ts` or templates in `homepage-templates.ts` instead of `if (association.id === "...")` branches in feature code.
- Adding a boolean flag to `AssociationFeaturesSchema` requires a matching entry in `src/platform/feature-registry.ts` (enforced by `tests/unit/feature-registry.test.ts`).
- Keep `associations/` free of imports from `src/` so deploy and migration scripts can load schemas cleanly (enforced by `tests/unit/architecture-boundaries.test.ts`).
