# Messages (`messages/`)

Paraglide JS translation catalogues (`sv.json`, `en.json`, `fi.json`) for **public-facing UI copy** (base locale: `sv`).

## Where different translations live

- **Public UI copy**: here in `messages/{sv,en,fi}.json`. After editing, run `pnpm i18n:compile` to regenerate `src/paraglide/` and use `m.<key>()` in components.
- **Admin UI copy**: TypeScript dictionaries under `src/features/admin/` (`apps.ts` for sidebar/nav/segments, `help/` for contextual guides, `lexicon/<name>.ts` via `defineAdminPhrases` for app strings).
- **User/database content**: per-locale D1 columns (`titleSv`, `titleEn`, `titleFi`, etc.) picked via `pickLocalizedText()`.

## Rules

- `sv.json`, `en.json`, and `fi.json` must have identical keys, identical `{placeholder}` names, non-empty values, and no em/en dashes (enforced by `tests/unit/messages-parity.test.ts`).
