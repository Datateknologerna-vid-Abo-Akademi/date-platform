# Feature Flags and Composition Spec

`AssociationConfig.features` ([associations/schema.ts](../../associations/schema.ts)) and `FEATURE_REGISTRY` ([src/platform/feature-registry.ts](../../src/platform/feature-registry.ts)) are the single source of truth for toggleable apps and behavioral flags. Associations inherit schema defaults for omitted keys.

## Enforcement Layers

A disabled feature must fail closed at every entry point:

1. **Public pages**: `src/server.ts` returns 404 before rendering; `src/routes/__root.tsx` enforces the same map on client navigation. Public service reads return empty/null and public writes reject.
2. **Public APIs & uploads**: API routes and upload scopes reject disabled features.
3. **Admin UI**: Disabled apps are omitted from the sidebar; direct URLs redirect to `/admin/feature-disabled`.
4. **Admin server functions**: `requirePermission` / `requireAnyPermission` reject permissions owned by a disabled feature (`permissionPrefixes` in `FEATURE_REGISTRY`).
5. **Homepage, MCP, and jobs**: Homepage loaders (`resolveHomepageVisibility`), MCP scopes, and queue consumers check feature flags before querying or running feature work.

Core areas (`members`, `system`, `agentaccess`) are always enabled.

## Feature Matrix

| Flag | Default | Kind | Owned surface |
| --- | --- | --- | --- |
| `news` | `true` | `app` | `/news`, `/api/v1/news`, `/admin/news` |
| `events` | `true` | `app` | `/events`, `/api/v1/events`, `/admin/events` |
| `registrationTerms` | `false` | `app` | `/registration-terms` |
| `polls` | `true` | `app` | `/polls`, `/admin/polls` |
| `pages` | `true` | `app` | `/pages/*`, `/admin/pages` |
| `navigation` | `true` | `app` | Header menu, `/admin/navigation` |
| `ads` | `true` | `app` | Homepage sponsors, `/admin/ads` |
| `gallery` | `true` | `app` | `/gallery`, `/admin/gallery` |
| `archive` | `true` | `app` | `/archive/documents`, `/admin/archive` |
| `exambank` | `true` | `app` | `/archive/exams`, `/admin/exams` |
| `publications` | `true` | `app` | `/publications`, `/api/v1/publications`, `/admin/publications` |
| `billing` | `true` | `app` | `/admin/billing` |
| `booking` | `false` | `app` | `/booking`, `/admin/booking` |
| `expenses` | `false` | `app` | `/expenses`, `/admin/expenses` |
| `alumni` | `false` | `app` | `/alumni/*`, `/admin/alumni` |
| `attendance` | `false` | `app` | `/attendance`, `/admin/attendance` |
| `ctf` | `false` | `app` | `/ctf`, `/admin/ctf` |
| `klotterplanket` | `false` | `app` | `/klotterplanket`, `/admin/klotterplanket` |
| `lucia` | `false` | `app` | `/lucia`, `/admin/lucia` |
| `harassment` | `true` | `app` | `/social/harassment`, `/admin/harassment` |
| `feedback` | `true` | `app` | `/forms`, `/admin/feedback` |
| `functionaries` | `true` | `app` | `/members/functionaries`, `/members/funktionar`, `/admin/functionaries` |
| `instagram` | `false` | `app` | Homepage Instagram embeds, `/admin/instagram` |
| `membersSignup` | `true` | `app` | `/signup` |
| `aprilFools` | `false` | `app` | `/april` and April 1 homepage takeover |
| `lunchWidget` | `false` | `behavior` | Homepage lunch widget |
| `titleShine` | `false` | `behavior` | Homepage and news title shine |
| `staticPageBodyBackground` | `false` | `behavior` | Apply static page background to `document.body` |
| `archiveRequiresEligibility` | `false` | `behavior` | Require `archive_access_eligible` for archive & exam bank |
| `functionariesAnonymousFilters` | `false` | `behavior` | Allow anonymous year/role filters on functionaries |

## Homepage Composition

- Reusable homepage templates live in [associations/homepage-templates.ts](../../associations/homepage-templates.ts) (`bottom-partners`, `sidebar-carousel`, `sidebar-partners`, `instagram-showcase`, `minimal`).
- Associations override section toggles (`homepage.sections`), slot placement (`partners`, `instagram`, `lunchPlacement`, `extrasPlacement`), display styles, and slot ordering via config rather than branching on `association.id`.
- `resolveHomepageVisibility` skips both rendering and D1 queries for disabled sections.
