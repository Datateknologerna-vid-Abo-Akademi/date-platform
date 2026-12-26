# Associations (`associations/`)

Typed multi-association configuration schema, reusable homepage/hero presets, and the generic built-in `default` demo config.

## How real association configs work

- Real association `config.json` files and branding assets (logos, favicons, hero SVGs) live **outside** this repository and are staged at deploy time by `scripts/build-deploy-config.mjs`.
- To preview external associations locally with `pnpm dev`:
  - **Drag-and-drop folder (zero config)**: copy or symlink a single `<id>/` folder into `.local/associations/` (auto-activates when one folder is present), symlink a multi-association directory at `.local/associations/`, or place `config.json` + `assets/` in `.local/association/` (gitignored).
  - **Env / `.dev.vars`**: set `ASSOCIATION_CONFIG_PATH` (single `config.json`, optional `ASSOCIATION_ASSETS_DIR`) or `ASSOCIATIONS_DIR` (directory of `<id>/config.json` + `<id>/assets/`) and optional `ASSOCIATION_ID` in `.dev.vars`, `.env.local`, or your shell.
  - Edits to external `config.json` files and `assets/` reload automatically in `pnpm dev`.
  - When multiple associations are loaded, open `/?assoc=<id>` to switch (persisted in a localhost-only `dp_dev_assoc` cookie across navigation, `/admin`, `/api/v1/*`, and `/branding/*`), or `/?assoc=default` / `/?assoc=reset` to return to the default.

## Rules

- Model association differences as typed options in `schema.ts` or templates in `homepage-templates.ts` instead of `if (association.id === "...")` branches in feature code.
- Adding a boolean flag to `AssociationFeaturesSchema` requires a matching entry in `src/platform/feature-registry.ts` (enforced by `tests/unit/feature-registry.test.ts`).
- Keep `associations/` free of imports from `src/` so deploy and migration scripts can load schemas cleanly (enforced by `tests/unit/architecture-boundaries.test.ts`).
