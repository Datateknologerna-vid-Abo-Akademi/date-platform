# Contributing

Keep changes focused and easy to review.

- Branch from `main` and open a pull request into `main`.
- Have your pull request reviewed and approved before merging.
- Run `pnpm verify` before pushing (or the targeted test suites while iterating).
- Update docs, translations (`messages/`), migrations (`migrations/`), or config examples when your change affects them.
- **Squash merge into `main`**. Each feature, fix, docs update, or cleanup branch should land as one commit on `main`.
- Give the pull request title a conventional-commit prefix (`feat:`, `fix:`, `docs:`, `ci:`, `chore:`, `refactor:`, `build(deps):`).

## Architecture and Workers constraints

Before editing auth, D1 queries, storage, caching, or routes, read [`AGENTS.md`](./AGENTS.md) and the relevant contract in [`specs/`](./specs/parity-status.md). When building a new vertical feature slice and hooking it into the admin workbench, follow [`specs/adding-a-feature.md`](./specs/adding-a-feature.md).

Association-specific behavior belongs in typed configuration under `associations/` rather than hardcoded `association.id === "..."` branches across feature components.

## Licensing

By contributing, you agree that your software source code contributions are
licensed under this repository's `AGPL-3.0-or-later` license. Non-code
materials are governed by [`LICENSE-NOTICE.md`](./LICENSE-NOTICE.md).

For local setup and testing instructions, see [`README.md`](./README.md).
