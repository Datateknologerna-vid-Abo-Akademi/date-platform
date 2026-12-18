# Feature Flags and App Modularity

Status: current contract as of 2026-12-17.

`AssociationConfig.features` in [schema.ts](../associations/schema.ts) is the
source of truth for optional apps. An association inherits schema defaults when
it omits a key. The feature flags are intentionally independent: disabling one
app does not require removing its code, database tables, or permissions.

## Enforcement layers

A disabled feature must be unavailable at every entry point:

1. **Public pages.** [server.ts](../src/server.ts) returns 404 for a disabled
   public route before rendering, and [__root.tsx](../src/routes/__root.tsx)
   guards client-side navigation with the same route map. Public service reads
   fail closed with empty results or null, while public submissions reject
   writes.
2. **Public APIs.** Events, news, publications, and upload-scope gates reject
   disabled apps. Upload scopes map to their owning feature, including editor
   uploads by permission feature.
3. **Admin UI.** The sidebar omits disabled apps. A direct admin URL redirects
   to `/admin/feature-disabled`, which explains the association-level setting.
4. **Admin data functions.** `requirePermission` and `requireAnyPermission`
   reject permissions owned by a disabled feature, so the same flag protects
   admin server functions and their underlying data.
5. **Homepage and chrome.** Homepage data, header navigation, sponsor banners,
   and Instagram/booking modules only return data for enabled features. Agent
   access scopes already filter by feature flags.
6. **Jobs and delivery.** Queue consumers check feature flags before enqueueing
   or executing feature-owned work.

Permission keys map to features by app prefix. For example, `news.*` maps to
`news`, `pages.navigation.*` to `navigation`, `pages.page.*` to `pages`, and
`ads.*` to `ads`. Core areas such as members, membership administration,
permissions, audit, settings, and authentication are not feature-flagged because
the admin and account system depends on them.

## Feature matrix

| Feature | Default | Public surface | Admin surface | Notes |
|---|---|---|---|---|
| `news` | true | `/news`, `/news/*`, `/api/v1/news` | `/admin/news` | News posts and categories |
| `events` | true | `/events`, `/events/*`, `/api/v1/events` | `/admin/events` | Public event pages, feeds, registration, and attendee management |
| `registrationTerms` | false | `/registration-terms` | Event registration fields | Optional event registration terms |
| `polls` | true | `/polls`, `/polls/*` | `/admin/polls` | Poll questions and voting |
| `pages` | true | `/pages/*` | `/admin/pages` | Static pages |
| `navigation` | true | Site header navigation | `/admin/navigation` | Independent from static page editing |
| `ads` | true | Homepage sponsor banners | `/admin/ads` | Sponsor banners and partner carousel |
| `gallery` | true | `/gallery`, `/gallery/*` | `/admin/gallery` | Albums and uploads |
| `archive` | true | `/archive/documents`, `/archive/documents/*`, `/archive` card | `/admin/archive` | Member archive documents |
| `exambank` | true | `/archive/exams`, `/archive/exams/*` | `/admin/exams` | Exam bank archives and files |
| `publications` | true | `/publications`, `/publications/*`, `/api/v1/publications` | `/admin/publications` | Publication collections and files |
| `billing` | true | None | `/admin/billing` | Event billing configurations and invoices |
| `booking` | false | `/booking`, `/booking/*` | `/admin/booking` | Room booking |
| `expenses` | false | `/expenses`, `/expenses/*` | `/admin/expenses` | Member expense claims and receipts |
| `alumni` | false | `/alumni/signup`, `/alumni/update`, `/alumni/update/*` | `/admin/alumni` | Alumni signup, updates, and Sheets sync |
| `attendance` | false | `/attendance`, `/attendance/*` | `/admin/attendance` | Meeting attendance and live overview |
| `ctf` | false | `/ctf`, `/ctf/*` | `/admin/ctf` | Capture-the-flag events and post-mortems |
| `klotterplanket` | false | `/klotterplanket` | `/admin/klotterplanket` | Anonymous board |
| `lucia` | false | `/lucia`, `/lucia/*` | `/admin/lucia` | Lucia candidates |
| `harassment` | true | `/social/harassment` | `/admin/harassment` | Harassment reporting and recipients |
| `feedback` | true | `/forms` | `/admin/feedback` | Feedback form and recipients |
| `functionaries` | true | `/members/functionaries`, `/members/funktionar` | `/admin/functionaries` | Functionary directory and history |
| `instagram` | false | Homepage Instagram embeds | `/admin/instagram` | Instagram embeds |
| `lunchWidget` | false | Homepage lunch widget | None | Presentation module only |
| `membersSignup` | true | `/signup` | None | Public membership signup |
| `titleShine` | false | Homepage and news titles | None | Presentation modifier only |
| `aprilFools` | false | `/april` and April 1 homepage takeover | None | Presentation takeover (enabled on `kk`) |
| `staticPageBodyBackground` | false | Static page `document.body` background | None | Presentation modifier (enabled on `pulterit`) |
| `archiveRequiresEligibility` | false | Archive and exam bank access | None | Access-policy modifier |
| `functionariesAnonymousFilters` | false | Functionary directory filters | None | Access-policy modifier |

## Frontend Composition and Reusable Templates

The same mix-and-match philosophy applies to public presentation (mirroring Django's per-association settings and template composition):

- **Reusable templates** live in [homepage-templates.ts](../associations/homepage-templates.ts) (`bottom-partners`, `sidebar-carousel`, `sidebar-partners`, `instagram-showcase`, `minimal`). Associations pick `homepage: { template: "..." }` and override only the fields that differ.
- **Granular section toggles** (`homepage.sections`: `hero`, `about`, `news`, `sidebar`, `events`, `calendar`, `bookings`), **slot placements** (`partners.placement`, `instagram.placement`, `lunchPlacement`, `extrasPlacement`), **display styles** (`partners.style`: `"grid" | "carousel"`, `instagram.style`: `"conveyor" | "grid"`), and **slot ordering** (`sidebarOrder`, `bottomOrder`) let any association mix and match widgets without code forks.
- **Zero-waste loaders**: `resolveHomepageVisibility` is shared between `getHomepageDataFn` and homepage layouts so disabled sections skip both rendering and D1 queries.
- **Adding new forks**: prefer adding a typed option, slot, or template variant in `associations/` over branching on `association.id` inside UI components.

## Tests

- [features.test.ts](../tests/unit/features.test.ts) covers public and admin
  route ownership, permission mapping, and feature-disabled errors.
- [homepage-modularity.test.ts](../tests/unit/homepage-modularity.test.ts) and
  [associations.test.ts](../tests/unit/associations.test.ts) cover homepage
  templates, section toggles, sidebar collapse, Instagram validation/uploads,
  and per-association configs.
- [feature-disable-runtime.test.ts](../tests/workers/feature-disable-runtime.test.ts)
  covers API 404 responses, empty public service reads, and rejected public
  submissions.
- [admin-workflows.spec.ts](../tests/e2e/admin-workflows.spec.ts) covers the
  shared admin feature-disabled page.
- [admin-feature-enabled.spec.ts](../tests/e2e/admin-feature-enabled.spec.ts)
  covers enabled-state admin pages when a non-date association preview enables
  them, plus disabled public-route 404 behavior.
