# Parity Status

This is the single status tracker for the Django to Workers rewrite. Agents
should start here, then open the linked contract for the area they are working
on.

Last audited against source: 2026-12-20.
The verification results below include the runtime changes from the audits.
Update this tracker whenever runtime code changes.

Start with this document, [cutover-runbook.md](./cutover-runbook.md), and
[data-migration.md](./data-migration.md). Local migration rehearsals establish
what the importer preserves; staging verification is still required before
production cutover.

## How to use this document

1. Find the area in the status matrix.
2. Read its contract in the detail links.
3. Use the next action as the starting point, not as a complete task list.
4. Update the row in the same commit or pull request that changes the status.
5. Do not create another status document. Add a row here if a new area appears.

A status change requires evidence:

- `Parity`: the public surface, admin surface, data migration, and tests are all
  present, and no known behavior gap remains.
- `Partial`: at least one concrete gap remains, listed in
  [Known parity gaps by Django app](#known-parity-gaps-by-django-app). A single
  `Partial` status is not evidence that the area is good enough for cutover.
- `Missing`: no user-facing implementation.
- `Blocked`: cannot proceed without a decision, credential, or external
  resource.

`Tests: Covered` means there are parity and Workers tests for the main path.
`Partial` means only part of the area is covered. `None` means there is no
specific coverage yet.

## Status vocabulary

| Dimension | Values |
|---|---|
| Public | `Parity`, `Partial`, `Missing`, `N/A` |
| Admin | `Parity`, `Partial`, `Missing`, `N/A` |
| Data | `Parity`, `Partial`, `Missing`, `N/A` |
| Tests | `Covered`, `Partial`, `None` |
| Overall | `Parity`, `Partial`, `Missing`, `Blocked` |

## Current priorities

### P0, cutover blockers

1. Tier 1 public-UI security and broken-workflow items (`agentaccess` staff/permission scope gating, `exambank` cookie path & pre-check lockout, `polls` hidden results & attendance gate UI, `ctf` unopened flag/clue hiding & post-end first-blood & CKEditor rendering & login redirect, `lucia` auth gate & `/lucia/candidates` + `/lucia/$slug` routes, `gallery` `canViewGalleryAlbum` fixes, `events` child `originalEventId` isolation & `captchaRequired` & invoiced cancel block + confirmation, `expenses` reviewer list & pre-upload validation & login redirect) are now closed in code and covered by parity and Workers tests.
2. Close remaining release blockers: verify Alumni Google Sheets delivery against a non-production test sheet (live deploy/rollback drills and direct gallery B2 upload are now verified on `prod.datateknologerna.org`).
3. Verify B2 media continuity for the remaining six associations (`kk`, `biocum`, `hf`, `impuls`, `pulterit`, `sf`); `date` public and private B2 reads are verified on `prod.datateknologerna.org`, and all seven scrubbed association dumps (167,799 imported rows total) passed local 2-pass idempotent migration rehearsals with zero SQL or foreign-key errors.
4. Provision staging/rehearsal resources and run browser smoke tests for the remaining six associations before cutting each one over (`date` passed its production rehearsal on `prod.datateknologerna.org`: 40/40 parity routes, legacy 1.5M-iteration PBKDF2 + TOTP sign-in with automatic scrypt upgrade, and outbound password-reset email via Cloudflare Email Sending).
5. Run the staging performance benchmark before promising the admin latency budget.

### P1, operational verification and optional polish

- Run staging performance benchmarking against remote EU D1 (admin bootstrap, mutations, and bounded overview budget).
- Optional polish: per-app admin copy localization (English admin copy is acceptable for board users; shell, navigation, titles, and shared controls are already localized) and contextual help beside dense fields.

## Status matrix

| Area | Public | Admin | Data | Tests | Overall | Next action |
|---|---|---|---|---|---|---|
| [Members and auth](#members-and-auth) | Parity | Partial | Covered | Covered | Partial | Admin member list and detail are permission-gated with the shared filter bar and gated bulk controls; membership types, subscriptions, and payments use list/new/change routes with server search, filters, and guarded deletes. Admin shell, titles, and shared controls are localized; finish domain copy localization. |
| [Groups and permissions](#groups-and-permissions) | N/A | Parity | Covered | Covered | Parity | Staff group list/new/change, permission catalogue, audit log, and server-searched group member picker are migrated; legacy `user.staff_groups_json` column and dual-write sync removed in favor of `staff_group_members`. |
| [Admin shell and dashboard](#admin-shell-and-dashboard) | N/A | Partial | N/A | Covered | Partial | Shared shell, navigation, and shared admin controls are localized in Swedish, English, and Finnish with a shell language switch; remaining work is per-app domain copy localization and built-in guidance. |
| [Events](#events) | Parity | Parity | Covered | Covered | Parity | List, create, and detail tabs are migrated with full admin domain copy localization: details, attendees with server search and pagination, and registration fields each load on demand with gated actions; keep Workers and Playwright tests green. |
| [Billing](#billing) | N/A | Partial | Covered | Covered | Partial | Admin configuration list/new/change and invoice list are migrated with server search, integration and event filters, pagination, and CSV export. Admin shell, titles, and shared controls are localized; finish domain copy localization. |
| [Booking](#booking) | Parity | Partial | Covered | Covered | Partial | Admin rooms, bookings, closures, and settings are migrated: paged lists, per-record change routes, lazy closures tab, multilingual room names and descriptions, and confirmed closure deletes. Admin shell, titles, and shared controls are localized; finish domain copy localization. |
| [Attendance](#attendance) | Parity | Partial | Covered | Covered | Partial | Admin events list/new/change, poll links, and non-member guests sections are migrated with server search and pagination on events, poll links, and guests, focused event change route, and confirmed deletes. Admin shell, titles, and shared controls are localized; finish domain copy localization. |
| [Expenses](#expenses) | Parity | Parity | Covered | Covered | Parity | 5-stage treasurer workflow (pending -> approved/rejected -> signed -> paid) with Unpaid/Paid/All archive tabs, row and bulk step actions, decision date and motivation, reverse-order undo, Treasurer signatures upload/scale/sample PDF preview workbench, board PDF notification and member decision emails, member-only public list with paid/decision banners, and SV/EN/FI admin domain localization using consistent DB-backed permissions. |
| [Polls](#polls) | Parity | Partial | Covered | Covered | Partial | Admin list, create, and change routes are migrated with server filters and pagination, multilingual question and choice editors using a language switch, locked choices after votes, status actions, and confirmed delete. Admin shell, titles, and shared controls are localized; finish domain copy localization. |
| [News and static pages](#news-and-static-pages) | Parity | Partial | Covered | Covered | Partial | News, categories, and static pages use the migrated list/new/change pattern; localize admin copy in the admin localization pass. |
| [Navigation](#navigation) | Parity | Parity | Covered | Covered | Parity | Admin list, new, and change routes are migrated and fully localized with server search, audience filters, pagination, language-switched labels, sibling move controls, and confirmed delete; keep Workers and Playwright tests green. |
| [Gallery](#gallery) | Parity | Partial | Covered | Covered | Partial | Admin list/change migration is complete with a lazy photo grid, server photo search and pagination, and confirmed cover/delete flows (captions removed to match legacy Django); direct B2 upload verified on `prod.datateknologerna.org` after adding the preview origin to B2 CORS. |
| [Archive](#archive) | Parity | Partial | Covered | Covered | Partial | Admin copy is localized. Remaining gap: verify private downloads against staging B2. |
| [Exam bank](#exam-bank) | Parity | Partial | Covered | Covered | Partial | Admin list, create, change, and access settings routes are migrated with server filters and pagination, lazy files tab, uploads, and confirmed deletes. Admin shell, titles, and shared controls are localized; finish domain copy localization. |
| [Publications](#publications) | Parity | Partial | Covered | Covered | Partial | Admin list, create, and change tabs are migrated: server-filtered collection list, language-switched collection titles, lazy issues tab with server search/filters and focused issue editor. Admin shell, titles, and shared controls are localized; finish domain copy localization. |
| [Functionaries](#functionaries) | Parity | Partial | Covered | Covered | Partial | Admin roles, assignments, and history are migrated: paged lists, role change route, assignment add and confirmed delete, language-switched titles, and history selector. Admin shell, titles, and shared controls are localized; finish domain copy localization. |
| [Alumni](#alumni) | Parity | Partial | Covered | Covered | Partial | Admin copy is localized. Remaining gap: verify staging Sheets delivery. |
| [CTF](#ctf) | Parity | Parity | Covered | Covered | Parity | Reference list/change implementation with full admin domain copy localization in Swedish, English, and Finnish; keep Workers and Playwright tests green. |
| [Feedback](#feedback) | Parity | Partial | Covered | Covered | Partial | Admin submissions list and change route, plus settings with language-switched intro copy and server-searched recipient list, are migrated. Admin shell, titles, and shared controls are localized; finish domain copy localization. |
| [Harassment](#harassment) | Parity | Partial | Covered | Covered | Partial | Admin reports list, report change route, and recipients page are migrated with server search, filters, pagination, and a reviewed toggle. Admin shell, titles, and shared controls are localized; finish domain copy localization. |
| [Sponsors](#sponsors) | Parity | Parity | Covered | Covered | Parity | Admin list, create, and change routes are migrated and localized with server search, status filters, pagination, logo upload, and confirmed delete; keep Workers and Playwright tests green. |
| [Instagram](#instagram) | Parity | Partial | Covered | Covered | Partial | Admin list, new, and change routes are migrated with server search, pagination, explicit feature-disabled and permission-denied states, and confirmed delete. Enabled-state browser coverage is in `tests/e2e/admin-feature-enabled.spec.ts` and was run against the kk association preview; admin descriptions, field labels, and messages remain optional English copy. |
| [Klotterplanket](#klotterplanket) | Parity | Partial | Covered | Covered | Partial | Admin list and change routes are migrated with server search, pagination, explicit feature-disabled and permission-denied states, post editing, and confirmed delete. Enabled-state browser coverage is in `tests/e2e/admin-feature-enabled.spec.ts` and was run against the sf association preview; admin descriptions, field labels, and messages remain optional English copy. |
| [Lucia](#lucia) | Parity | Partial | Covered | Covered | Partial | Admin list, new, and change routes are migrated with server search, published/draft filters, pagination, lazy CKEditor profile editor, portrait upload, and confirmed delete. Enabled-state browser coverage is in `tests/e2e/admin-feature-enabled.spec.ts` and was run against the kk association preview; admin descriptions, field labels, and messages remain optional English copy. |
| [Agent access](#agent-access) | Parity | Partial | N/A | Covered | Partial | Admin clients list/new/change, tokens list, agent audit log, and registration settings are migrated with server search, filters, and pagination. Admin shell, titles, and shared controls are localized; finish domain copy localization. |
| [Feeds and legacy URLs](#feeds-and-legacy-urls) | Parity | N/A | N/A | Covered | Parity | No known gap; keep the redirect and feed tests green. |
| [Data migration](#data-migration) | N/A | N/A | Partial | Covered | Partial | P0: verify B2 media continuity per association (all legacy Django content models and permission codenames audited and mapped) |
| [Deployment and cutover](#deployment-and-cutover) | N/A | N/A | N/A | N/A | Partial | P0: `date` EU resources, real secrets, 60-model remote D1 import, rollback drill, and live parity passed on `prod.datateknologerna.org`; provision and rehearse the remaining six associations and commit `date.json` in `infra` when ready for release rollouts |
| [Performance](#performance) | N/A | N/A | N/A | Covered | Partial | P1: EU D1 public cached/uncached latency and Workers bundle guard verified in staging; remaining check is authenticated admin p95 under remote EU D1 |

## Known parity gaps by Django app

Strict parity is not established by a label. Every `Partial` below lists its
remaining verified gaps; only areas verified end-to-end across public UI, admin,
data, and tests remain `Parity`.

| Django app | Strict parity | Concrete gaps |
|---|---|---|
| `agentaccess` | Partial | Admin: separate routes for OAuth clients list/new/change, agent tokens list, agent audit log, and dynamic registration settings; server search, type/status/outcome/tool filters, pagination, token revocation with confirmation, and confirmed client delete; Workers and Playwright tests added. Remaining gap: admin descriptions, field labels, and messages are English; shell, titles, and shared controls are localized. |
| `alumni` | Partial | Admin copy is localized. Remaining gap: production delivery still needs staging Sheets verification. |
| `archive` | Partial | Admin copy is localized. Remaining gap: private downloads still need staging B2 verification. |
| `attendance` | Partial | Admin: events, poll links, and non-member guest sections all use server search, filters where applicable, and pagination; focused event create and change routes, confirmed deletes, and confirmed unlinks; Workers and Playwright tests. Remaining gap: admin descriptions, field labels, and messages are English; shell, titles, and shared controls are localized. |
| `billing` | Partial | Admin: configuration list/new/change and invoice list migration is complete (server-searched and paged configuration list with integration filter, focused configuration change route with price selector JSON validation, price and due date editing, confirmed delete, separate server-searched and paged invoice list with event filter and CSV export, Workers and Playwright tests). Remaining gap: admin descriptions, field labels, and messages are English; shell, titles, and shared controls are localized. |
| `booking` | Partial | Admin: rooms list/new/change, bookings list/change, and settings routes are migrated with server search, filters, and pagination, language-switched room names and descriptions, lazy closures tab with add and confirmed delete, booking cancel/restore actions, rotated-code confirmation, and a separate instructions route; room creation now uses `booking.room.add`; Workers and Playwright tests added. Remaining gap: admin descriptions, field labels, and messages are English; shell, titles, and shared controls are localized. |
| `date` | N/A | Association-specific legacy views and templates are represented by the shared homepage, feeds and redirects rather than an app feature surface. |
| `exambank` | Partial | Admin: list/new/change/settings migration is complete (server-filtered and paged archive list, freshman access filters, Details and lazy Files tabs, server file search and pagination, multi-file upload progress, dedicated access settings route with permission-gated editing, confirmed archive and file deletes, Workers and Playwright tests). Remaining gap: admin descriptions, field labels, and messages are English; shell, titles, and shared controls are localized. |
| `expenses` | Parity | 5-stage treasurer workflow (pending -> approved/rejected -> signed -> paid), Unpaid/Paid/All archive tabs, row and bulk next-step actions, reverse-order undo, Treasurer signatures upload/scale/preview workbench, board PDF email + member decision email, and consistent DB-backed permissions. |
| `feedback` | Partial | Admin: Submissions and Settings sections are migrated. Submissions have server search, contact filters, pagination, and a change route with the full message; settings have language-switched intro copy and server-searched, status-filtered, paged notification recipients with add, pause/activate, and confirmed delete. Workers and Playwright tests added. Remaining gap: admin descriptions, field labels, and messages are English; shell, titles, and shared controls are localized. |
| `functionaries` | Partial | Admin: Roles, Assignments, and History sections are migrated. Roles have server search, section filters, pagination, dedicated new and change routes with language-switched titles, board and tutor flags, assignment counts, and confirmed cascading delete; assignments have server search, role and year filters, pagination, dedicated add route, and confirmed delete; member history has a member selector and language switch. Remaining gap: admin descriptions, field labels, and messages are English; shell, titles, and shared controls are localized. |
| `gallery` | Partial | Admin: list/change migration is complete (server-filtered album list, album change route, lazy photo grid with server search and pagination, cover and confirmed delete flows, Workers and Playwright tests; photo captions removed for legacy parity). Remaining gap: admin descriptions, field labels, and messages are optional English copy; shell, titles, and shared controls are localized. |
| `harassment` | Partial | Admin: Reports and Recipients sections are migrated. Reports have server search, reviewed and contact filters, pagination, and a change route with the full message and reviewed toggle; recipients have server search, status filters, pagination, focused add form, pause/activate, and confirmed delete. Workers and Playwright tests added. Remaining gap: admin descriptions, field labels, and messages are English; shell, titles, and shared controls are localized. |
| `instagram` | Partial | Admin: list/new/change migration is complete (server-searched and paged embed list, separate new and change routes, confirmed delete, explicit feature-disabled and permission-denied states, Workers data tests and Playwright disabled-state tests). Remaining gap: admin descriptions, field labels, and messages remain optional English copy; enabled-state browser coverage is in `tests/e2e/admin-feature-enabled.spec.ts` against a non-date association preview. |
| `klotterplanket` | Partial | Admin: list and change migration is complete (server-searched and paged post list, focused post change route with pseudonym and content editing, confirmed delete, explicit feature-disabled and permission-denied states, Workers data tests and Playwright disabled-state tests). Remaining gap: admin descriptions, field labels, and messages remain optional English copy; enabled-state browser coverage is in `tests/e2e/admin-feature-enabled.spec.ts` against a non-date association preview. |
| `lucia` | Partial | Admin: list/new/change migration is complete (server-searched and paged candidate list with published/draft filters, separate new and change routes, lazy CKEditor profile editor, portrait upload, confirmed delete, explicit feature-disabled and permission-denied states, Workers data tests and Playwright disabled-state tests). Remaining gap: admin descriptions, field labels, and messages remain optional English copy; enabled-state browser coverage is in `tests/e2e/admin-feature-enabled.spec.ts` against a non-date association preview. |
| `members` | Partial | Admin: list and detail use the shared collapsible filter bar, server search and pagination, permission-gated bulk activation and staff-group controls, and route-level permission checks in both loaders, with Workers and Playwright coverage. Remaining gap: admin descriptions, field labels, and messages are English; shell, titles, and shared controls are localized. |
| `news` | Partial | Admin: list/change migration is complete (server list filters and pagination, post change route with one active language editor, category list/new/change routes, Workers and Playwright tests). Remaining gap: admin descriptions, field labels, and messages are English; shell, titles, and shared controls are localized. |
| `polls` | Partial | Admin: list/new/change migration is complete (server-filtered and paged poll list, language switch for questions and choice labels in Swedish, English, and Finnish, one mounted editor, locked choice edits after votes, end/reopen and results visibility actions, confirmed delete, Workers and Playwright tests). Remaining gap: admin descriptions, field labels, and messages are English; shell, titles, and shared controls are localized. |
| `publications` | Partial | Admin: list/new/change migration is complete (server-filtered and paged collection list, language-switched titles, access-mode rules with password and membership type fields, lazy Issues tab with server search, visibility and login filters, focused issue editor, uploads, visibility toggles, and confirmed deletes, Workers and Playwright tests). Remaining gap: admin descriptions, field labels, and messages are English; shell, titles, and shared controls are localized. |
| `social` | Parity | Legacy URL compatibility; no known gap. |
| `core` | N/A | Infrastructure only, not a user-facing app. |

The admin shell is tracked separately in the matrix and has no structural gap
beyond localization and browser smoke coverage.

## Area notes

### Members and auth

The members admin uses the shared collapsible filter bar and server search and
pagination. Bulk activation and staff-group controls are shown only with the
matching permissions, and both list and detail loaders check route permissions
before loading data. Membership types use the list/new/change pattern:
`/admin/membership-types` is a server-searched, profile-filtered, paged list;
`/admin/membership-types/new` and `/admin/membership-types/$typeId` edit the name
and permission profile, with confirmed delete for unused types and a clear
reassignment notice when members still use the type. Subscription plans use the
same pattern: `/admin/subscriptions` is a server-searched, expiry-filtered, paged
plan list; `/admin/subscriptions/new` and
`/admin/subscriptions/$subscriptionId` edit name, EUR price, renewal period, and
lifetime status, with confirmed delete for unused plans and a clear payment
reference notice when payments still use the plan. Subscription payments use the
same pattern: `/admin/payments` is a server-searched, active/expired-filtered,
paged payment list; `/admin/payments/new` records a payment for a member and
plan; and `/admin/payments/$paymentId` edits paid date, expiry, and amount with
confirmed delete.

Signup requires consent and uses the association's D1 membership types and
contact fields. Certificates use permission profiles, expiry dates and a
weekday icon. Local Chromium checks covered TOTP enrollment, regenerated
backup code login and passkey registration, renaming and sign-in. A virtual authenticator verified that registration leaves the last-use field blank and sign-in sets it.

Public signup, login, password reset, authenticated password change, profile,
certificate, 2FA, passkeys, and the security page exist. The admin manages
members (with database-backed groups, effective permissions, superuser direct
grants, SF `Inauta` lifetime scope, audited admin password reset with session
revocation, 2FA device summary & admin disable, and audited GDPR export/erasure),
membership types (`/admin/membership-types`), subscriptions (`/admin/subscriptions`),
and subscription payments (`/admin/payments`). No production association enabled
GitHub login on Django (only QA did), so legacy `github_id` migration is not needed.

Associations may opt into staff MFA enrollment with `requireStaffMfa`. It
defaults to false; when enabled, staff without verified TOTP or a registered
passkey are redirected from `/admin` to `/members/security` and blocked from
agent and OAuth staff surfaces by the shared `canAccessAdmin` gate.

Note on Django `members/views.py::activate`: Django emailed a tokenized
activation link to the board (`EMAIL_HOST_RECEIVER`), not to the applicant.
In Platform 3.0, only authorized staff can activate accounts in `/admin/members`
(the board notification email links directly to `/admin/members/<id>`, avoiding
unauthenticated GET activation links that mail scanners can trigger).

See [permissions-and-groups.md](./permissions-and-groups.md) and
[members.md](./members.md).

### Groups and permissions

Milestones 1, 2, and 3 of the permissions contract are complete: the 7 D1
tables (`0007`), typed permission catalogue, group/direct-grant/audit service,
`permissions:sync` and backfill helpers, single-batch `getCurrentActor`
permission loading, all server guards (`requirePermission` /
`requireAnyPermission`), `/admin` permission-driven navigation, and the Settings
admin screens (`/admin/settings/groups`, `/admin/settings/groups/$groupId`,
`/admin/settings/permissions`, `/admin/settings/audit`, plus member detail
groups, effective permissions panel, and superuser direct grants) are all
implemented and tested. `requireStaffActor`, `canManageResource`, and
`isStaffActor` have been removed and are verified absent by a guard-coverage
test.

The legacy `user.staff_groups_json` column, dual-write sync, `parseStaffGroups`,
and unused `staffScopes` config have been removed so `staff_group_members` and
`member_permissions` are the single source of truth.

The staff group admin now uses the list/new/change pattern: `/admin/settings/groups`
is a server-searched, system/custom-filtered, paged group list;
`/admin/settings/groups/new` creates a group and opens its change page; and
`/admin/settings/groups/$groupId` edits permissions, scopes, and members with a
confirmed delete. The permission catalogue uses server search, area and kind filters, and
pagination; `/admin/settings/audit` uses server search across action, summary,
actor, and target with action, target type, and pagination URL state.

See [permissions-and-groups.md](./permissions-and-groups.md),
[permissions-and-security-map.md](./permissions-and-security-map.md), and
[performance.md](./performance.md).

### Admin shell and dashboard

The admin shell, permission-driven navigation, dark mode, date picker,
dashboard, and main workbenches exist. `getAdminAccessFn` now returns
`permissions: PermissionKey[]` instead of ten area booleans, and the overview
runs a single bounded D1 aggregate batch (scalar counts for authorized sections
only, plus up to four featured events).

The earlier admin UX audit found that most screens were single routes that rendered and edited every record
at once, with client-side filtering over capped lists and no browser coverage.
All admin apps now use the list/change pattern or a paged read-only list. Shared
admin primitives live in `src/components/admin/admin-ui.tsx` and `admin-format.ts`;
CTF is the reference implementation with a paged server-filtered list, a
per-record change route, lazy related-record forms, and Workers plus Playwright
tests. The admin shell, navigation, and shared controls (filters, active filter
chips, pagination, notifications, danger zone, delete confirmation) are localized
through `src/features/admin/copy.ts`, with a shell language switch; every admin
page header eyebrow, the shared list Search button, all standard form Cancel
actions, and empty-state Clear filters buttons are localized through the same
dictionary, and all static page and section titles are localized through the same
dictionary. Shared admin phrase translations now cover common statuses, actions,
field labels, empty states, notices, and delete controls, and common labels are
wired into admin route text across all apps. A localized admin guide opens from
the topbar, explains permissions, search and filters, the list/change model,
language tabs, delete confirmation, and feature-disabled states, and includes
per-screen how-to notes for every admin app. Remaining copy work is mostly
app-specific descriptions, long messages, and placeholders that are not in the
shared phrase dictionary. Per-app descriptions, field labels,
and messages are still being localized.

### Events

Public list (upcoming-first plus recent past), sanitized rich-HTML detail with
banner/background images, signup, change, cancel, and ICS feed work. The public
attendee list shows the answers to registration fields marked public, matching
legacy `public_info`. DaTe events can require acceptance of the same
registration terms and equality-plan links as the legacy signup. The admin
editor covers languages, schedule, registration windows, fields, attendee CRUD
(add/edit/delete synced with the live Durable Object), event deletion
(`events.event.delete`), direct B2 background image upload, publish, and bulk
publish.

The admin list is server-filtered and paged through the shared filter bar
(status, registration, and start-date filters) with permission-gated bulk
publish and billing CSV export, and `/admin/events/new` is a dedicated create
route. The detail route uses URL-backed Details, Attendees, and Registration
fields tabs that load only the active tab's data. Attendees have server search
and 25-row pagination; registration fields open add and edit forms in focused
panels with permission-gated actions. Registration writes its billing job into
the D1 transactional outbox (`job_outbox`) in the same batch so post-commit
Queue/WebSocket hiccups never lose invoices or confirmations (drained every 5
minutes by cron with `outbox:<id>` consumer deduplication and payload scrubbing
on dispatch/failure). Cancellations and GDPR erasures reconcile
`EventRegistrationRoom` Durable Object state (with an `event.reconcile_room`
outbox fallback if DO release fails) and release linked avec seats. The
detail page hides passcode inputs after unlock, shows localized remaining-place
copy, renders `sides` backgrounds, switches Årsfest to `#/attendee-list` on
signup, and applies background images to Tomtejakt/Wappmiddag; Tomtejakt scrolls
as in Django. Management requests guard published sign-up events, honour
members-only login and management-closed states, apply per-event/IP/email rate
limits after captcha, and the token page shows deadlines, closed notices,
confirmation, invoiced-cancel blocking, back links, and stored choice values.

The admin editor also configures legacy event templates (`events/arsfest.html`
and KK gala/seasonal templates), optional external redirect links
(`redirect_link`), and atomic registration-field reordering (Move Up / Move Down
updating `choice_number` in steps of 10). Event billing configuration, invoices,
and CSV export are available in `/admin/billing` and the event list.

### Billing

The billing domain, Finnish 7-3-1 reference number invoice generation, and admin
routes all work and are covered by Workers tests. `/admin/billing` is a
server-searched, integration-filtered, paged configuration list;
`/admin/billing/new` and `/admin/billing/$eventId` edit per-event pricing, due
date, currency, and price selector JSON with confirmed delete; and
`/admin/billing/invoices` is a server-searched, event-filtered, paged invoice
list with per-event CSV export. The mapper imports billing configuration and
invoices.

### Booking

Both mail adapters carry the generated ICS file through the confirmation queue. No calendar account access is needed.

Public room booking works. The form asks for one date plus start and end times
with the shared native date/time picker, offers "Ends next day" and "Multiple
days" for rooms without fixed hours, converts Helsinki wall-clock values to UTC,
and opens anonymous bookings from confirmation links at `/booking/cancel?code=...`.
Both edit forms allow clearing descriptions and preserve legacy blank titles.
Signed-in members use their account email when available. Cancelled rows stay
off the member list. Anonymous visitors unlock one room using Turnstile and
the room code. Rotating that code invalidates the session cookie. Public ranges include Helsinki closure times and show
the end date for overnight bookings. The admin manages rooms, room code
rotation, closures, and room bookings through separate rooms, bookings, and
settings sections: `/admin/booking` is a server-filtered, paged room list;
`/admin/booking/new` and `/admin/booking/$roomId` edit a room with
language-switched names and descriptions, bookable hours, and a lazy Closures
tab; `/admin/booking/bookings` is a server-filtered, paged booking list and
`/admin/booking/bookings/$bookingId` edits one booking with cancel and restore
actions and overlap or closure validation; `/admin/booking/settings` owns the
public booking code instructions.

### Attendance

The staff overview shows a rotating QR code, connection state and permission-scoped corrections. Check-in supports the camera, code links, local return paths and guest names remembered per tab. Browser coverage uses a simulated camera.

Public check-in, TOTP, overview, corrections, CSV, live socket, and the
`/admin/attendance` workbench (attendance events CRUD, guest toggles, live
overview links, non-member management, and attendance poll linking/unlinking
with `attendance.poll.*` permissions) all work.


The admin uses section tabs for attendance events, poll links, and non-member
guests. `/admin/attendance` is a server-filtered, paged events list;
`/admin/attendance/new` and `/admin/attendance/$eventId` edit one event with
schedule, code validity, guest check-in access, check-in links, and a confirmed
delete. `/admin/attendance/polls` links and unlinks polls with check-in
requirements, search across poll and event, and server paging over linked polls;
available polls are queried without loading linked rows. `/admin/attendance/guests`
is a server-searched, paged guest list with confirmed deletes.
### Expenses

Submission, receipt upload, review, signing, and PDF work. The admin uses the
list/change pattern: `/admin/expenses` is a server-searched, status and
signing filtered, paged claim list; `/admin/expenses/$claimId` shows claim
details, receipts, the edit form, review actions, and treasurer signing with
confirmed unsign. Signed claims lock edits and review changes. The public
payment method starts blank with a localized placeholder.

### Polls

Public voting, results, and admin create, edit, status, and delete work. Poll and
archive eligibility now match Django across all five profiles (`freshman`,
`ordinary`, `supporting`, `senior`, `non_voting`), with `members` and
`ordinary_members` polls and archive access no longer requiring an active
subscription, and `voting_members` requiring `ordinary` plus an active
subscription. The mapper now reads Django's integer voting options and imports
restricted-poll voter locks without assigning a choice. `polls.choice.votes`
remains the source for aggregate totals. Unrestricted polls retain Django's
repeat-vote behavior.

The admin uses the reference list/change pattern: `/admin/polls` is a
server-filtered, paged list; `/admin/polls/new` and `/admin/polls/$questionId`
edit the question, voting rules, and choices. One language switch controls the
question and all choice labels so only the active language's inputs mount.
Votes are shown per choice and totals are preserved; choice add and remove lock
after the first vote. End/reopen and results visibility live in the change
header, and deletion uses the confirmed danger strip.

### News and static pages

The main news directory and its count exclude categorized posts. Registration
terms require the association flag. The equality plan renders one heading.
Static pages support public background images (`background_image_key`,
migration `0017`), uploaded in `/admin/pages` through the `staticpages` B2
scope, rendered as a fixed cover background with Open Graph/Twitter image
metadata, and imported from Django `s3_image` (preferred) or `image`.

News, pages, and navigation have CKEditor, full Swedish/English/Finnish language
tabs, filters, bulk publish, post/page delete (`news.post.delete`,
`pages.page.delete`), and news category CRUD (`news.category.*`). Public news,
static pages, events, and CTF render sanitized rich HTML with dedicated
`.rich-content` typography; `/news` supports category filtering, linked author
archive pages (`/news/author/$author`), pagination, and sanitized HTML previews.
Hosted policy pages exist at `/registration-terms` and `/equality-plan` (KV-cached
Markdown rendered safely for DaTe with GitHub fallback).

### Navigation

The navigation builder and public rendering work. The admin uses the reference
list/change pattern: `/admin/navigation` is a server-searched, audience-filtered,
paged list of items with parent context; `/admin/navigation/new` and
`/admin/navigation/$itemId` edit labels through one language switch, parent,
destination, order, and audience, with permission-gated sibling move controls
and a confirmed delete. Items with children show a notice instead of delete.

### Gallery

Album and photo administration, uploads, covers, album editing, draft gating,
confirmed album/photo deletion (`gallery.album.delete`), and public pages work.
Migration `0018` adds `redirect_url`; redirected albums open externally from
`/gallery`. Album detail pages load 12 photos per page with on-demand loading
and sign only the requested page. Authorized staff see "Create new album" on
`/gallery` and upload an album plus photos at `/gallery/upload`.

The admin uses the reference list/change pattern: `/admin/gallery` is a
server-filtered, paged album list with collapsible status and year filters;
`/admin/gallery/new` and `/admin/gallery/$albumId` cover creation and editing
with language-switched album titles. The album change route loads photos on
demand in a 24-item grid with server search and pagination, cover selection,
upload progress, and confirmed deletes (matching legacy Django, gallery photos
do not expose editable caption fields in admin).

### Archive

The localized document table filters by collection and title, sorts and pages in D1, and signs only visible downloads. Anonymous detail visits return through login. The hub respects association capabilities.

Collections, documents, public and private files, admin upload, and collection
edit/delete (`archive.collection.change`/`delete`) work.

The admin uses the reference list/change pattern: `/admin/archive` is a
server-filtered, paged collection list; `/admin/archive/new` and
`/admin/archive/$collectionId` edit a collection with a language switch for
titles, collection type, and freshman access. The change route has Details and
lazy Documents tabs; documents have server search and pagination, multi-file
upload progress, and confirmed deletes.

### Exam bank

Archives, files, password policy, public access, and exam archive edit/delete
(`exambank.archive.change`/`delete`) work.

The admin uses the reference list/change pattern: `/admin/exams` is a
server-filtered, paged archive list; `/admin/exams/new` and
`/admin/exams/$archiveId` edit archives with Details and lazy Files tabs;
`/admin/exams/settings` owns the sign-in and shared password policy. Files
have server search and pagination, multi-file upload progress, and confirmed
deletes. Visitors allowed by the exam bank
gate can create archives at `/archive/exams/archive-upload` and upload exam
files at `/archive/exams/upload/<archive>`; both actions reuse the same access
check as the detail page, and uploaded files use the private `exambank/`
storage prefix. Public exam bank and upload pages are localized in Swedish,
English, and Finnish.

### Publications

The localized issue grid links to a PDF.js reader with actual page counts, zoom and keyboard navigation. Legacy issue URLs resolve through access checks. External issues redirect without framing. Migration `0016` adds descriptions and the passkey usage timestamp. Replay the source import to populate historical values.

Public collections, PDF viewer, rate-limited password unlock (`unlockPublicationCollectionFn`),
login prompts, protected PDF streaming (`/api/v1/publications/:collectionSlug/:issueSlug/file`),
issue-preserving legacy redirects (`?issue=`), resolved cover URLs, non-empty
collection delete protection, and the `/admin/publications` workbench
(collection CRUD, active toggle, access mode & password management, membership-type
allowlists, and issue create/edit/delete) work and are covered by parity and
Workers runtime tests. The Django importer now maps `visibility`, `is_active`
(`0011`), `password_hash`, `ordering`, and `allowed_membership_types` fail-closed.

### Functionaries

Members manage their own role history at `/members/funktionar`. The public list defaults to the current year in Helsinki.

Public listings, functionary admin, and the Functionary history card on
`/admin/members/$memberId` work and are covered by Workers runtime tests. The
admin has Roles, Assignments, and History sections: `/admin/functionaries` is a
server-filtered, paged role list; `/admin/functionaries/new` and
`/admin/functionaries/$roleId` edit roles with language-switched titles, board
and tutor flags, sort order, assignment counts, and a confirmed cascading
delete; `/admin/functionaries/assignments` is a server-filtered, paged
assignment list with role and year filters and a dedicated add route; and
`/admin/functionaries/history` shows one member's roles across years with a
language switch.

### Alumni

Signup, update requests and partial edits require consent. An invalid or expired
link redirects to the request form. A single atomic D1 batch stores the changed
fields and consumes the token. The queue consumer delivers CREATE and UPDATE rows
to the `members` and `audit_log` worksheets using the legacy `ALUMNI_SETTINGS`
JSON (`auth` service account and `sheet` id), generates Finnish reference
numbers, queues welcome/admin notifications, and records `synced_at`. Duplicate
emails are skipped idempotently, retries reuse the stored `sheet_reference`, and
the daily cron handler re-enqueues unsynced submissions. Update-link requests are
queued as `alumni.send_update_token` and only email addresses found in the
members sheet. Migration `0017` adds `sheet_reference`. Credentials still need
to be provisioned per alumni-enabled association before production delivery.

The admin has Mailing list and Submissions sections: `/admin/alumni` is a
server-searched, paged recipient list with a focused add form and confirmed
delete; `/admin/alumni/submissions` is a server-searched, sync-filtered, paged
submission list; and `/admin/alumni/submissions/$submissionId` shows contact,
operation, sync state, sheet reference, and submitted fields, with a
permission-gated mark-synced action.

### CTF

Public events, flags, guesses, and post-mortems work. The admin uses the
reference list/change pattern: `/admin/ctf` is a server-filtered, paged list,
`/admin/ctf/new` creates a CTF, and `/admin/ctf/$ctfId` edits one CTF with
details, flags (including solver and solved-date fields), post-mortem, and a
confirmed delete. Flag and post-mortem editors mount only while their forms are
open. Tests cover the admin list and detail data in Workers and the browser flow
in `tests/e2e/admin-workflows.spec.ts`. Unopened CTFs hide flags/clues/forms, ended CTFs
stop first-blood awards, unauthenticated routes redirect to login, and the
post-mortem view shows stats, clues, flags, and collapsible solutions with
localized copy.

### Feedback

Public intake, admin review, intro copy editing, and recipient management
(`feedback.settings.change`) all work and are covered by Workers runtime tests.
The admin has Submissions and Settings sections: `/admin/feedback` is a
server-searched, contact-filtered, paged submission list;
`/admin/feedback/$submissionId` shows the full message and contact details; and
`/admin/feedback/settings` edits intro copy through one language switch and
manages notification recipients with server search, status filters, pagination,
add, pause/activate, and confirmed delete. The consent checkbox links to
`/pages/registerbeskrivning/`, validation/captcha failures return localized
messages instead of raw Zod errors, and captcha runs after field validation.

### Harassment

Public intake, confidential admin review (`harassment.report.view` /
`harassment.report.change`), and contact recipient management
(`harassment.recipient.change`) all work and are covered by Workers runtime
tests. The admin has Reports and Recipients sections: `/admin/harassment` is a
server-searched, status and contact filtered, paged report list;
`/admin/harassment/$reportId` shows the full message and contact details with a
permission-gated reviewed toggle; and `/admin/harassment/recipients` is a
server-searched, status-filtered, paged recipient list with a focused add form,
pause/activate, and confirmed delete. The form links the consent terms, caps
messages at 1500 characters, requires the consent checkbox, uses
association-specific safety contact copy (including the Impuls variant), and
shows localized validation errors.

### Sponsors

Public banner display and sponsor admin (`ads.banner.view` /
`ads.banner.change`) with direct B2 logo upload and ordering/visibility controls
work and are covered by Workers runtime tests. The admin uses the reference
list/change pattern: `/admin/ads` is a server-searched, status-filtered, paged
sponsor list; `/admin/ads/new` and `/admin/ads/$bannerId` edit name, target
link, logo, sort order, and homepage visibility, with a confirmed delete.

### Instagram

`/admin/instagram` (`instagram.embed.view` / `instagram.embed.change`) is a
server-searched, paged embed list; `/admin/instagram/new` and
`/admin/instagram/$embedId` edit the public post URL and caption with confirmed
delete. Feature-disabled and permission-denied states are separate, and the
feature check happens before any data load. The app is gated by
`features.instagram`, which defaults to off and is disabled for `date`; local
browser coverage verifies the disabled states while Workers tests cover the
paged data.

### Klotterplanket

Public posts/creation and `/admin/klotterplanket` moderation
(`klotterplanket.post.view` / `klotterplanket.post.change` /
`klotterplanket.post.delete`, gated to enabled associations) work and are
covered by Workers runtime tests. `/admin/klotterplanket` is a server-searched,
paged post list; `/admin/klotterplanket/$postId` edits the pseudonym and text
with confirmed delete. Feature-disabled and permission-denied states are
separate and checked before data access. The public form has labeled fields, an
intro notice, localized captcha/validation/error states, a success confirmation,
an empty state, and Europe/Helsinki timestamps.

### Lucia

Public candidate listing and `/admin/lucia` candidate CRUD, portrait B2 upload,
and publish toggles (`lucia.candidate.view` / `lucia.candidate.change`, gated
to enabled associations) work and are covered by Workers runtime tests.

### Agent access

OAuth consent, PKCE S256, MCP tools, personal token management, the staff OAuth
client registry, and the split agent access admin (clients list at
`/admin/settings/agent-access/clients`, new and change client routes, tokens at
`/admin/settings/agent-access/tokens`, audit log at
`/admin/settings/agent-access/audit`, and dynamic registration settings at
`/admin/settings/agent-access/settings`, guarded by `agentaccess.client.*`,
`agentaccess.token.*`, `agentaccess.audit.view`), and staff-toggleable RFC
7591/7592 Dynamic Client Registration
(`/api/v1/oauth/register` and `/api/v1/oauth/register/:clientId`, advertised in
`/.well-known/oauth-authorization-server` when enabled) all work and are covered
by Workers runtime tests. Profile and OAuth pages require active staff and a
2FA-verified session, show the MCP endpoint/privacy notice and per-token TTL and
scope details, and are localized. `agent_handle_mappings` (migration `0018`)
backs `/members/agent-access/handles` with search/token filters and
`members.member.view`-gated identity resolution. Every MCP call reloads the
owner's current permissions and rejects inactive or non-staff owners.

### Feeds and legacy URLs

The news Atom feed, event ICS feed, and legacy redirect map work and are tested.
No known gap.

### Data migration

The mapper now handles real Django dump shapes for auth and memberships:

- integer `permission_profile` values `1..5` (`freshman`, `ordinary`,
  `supporting`, `senior`, `non_voting`), with unknown values warned and skipped
  rather than silently defaulted to `ordinary`
- `contenttypes.contenttype`, `auth.permission`, `auth.group` (including custom
  groups), `staff_group_permissions`, `staff_group_members`, and direct
  `member_permissions`
- `members.subscription` without `membership_type_id` (dropped in migration
  `0008`)
- attendee display names, exam and archive file references, and `ads.AdUrl`
  banner URLs; `0010` separates private and public archive source IDs

The scrubbed DaTe QA export supplied 49,027 rows across 41 models for a local
D1 rehearsal. Source comparisons covered 3,171 attendee names and links, all
209 archive records, 233 exam file references, 8 ads, and 348 payment amounts.
Reapplying the SQL left the database unchanged. Upgrading and reimporting on
a copy of the earlier rehearsal preserved all 206 existing archive IDs and
recovered the three missing records.
The Workers import test also signs in using a synthetic imported Django hash.

Remaining migration gaps:

- Legacy `github_id` values are not imported because no production association
  enabled GitHub login on Django (only QA did).
- `date` staging media is verified against B2 with a read-only key. The other
  six associations' target B2 buckets still need staging verification (all
  seven scrubbed SQL dumps passed local 2-pass idempotent rehearsals with zero
  SQL or FK errors; see [data-migration.md](./data-migration.md)).
- Legacy Django permission codenames across all 23 legacy apps were audited
  against `src/platform/permissions/catalogue.ts` (including `staticpages`,
  `archive`, `feedback`, `harassment`, `functionaries`, `attendance`, `polls`,
  `expenses`, `booking`, `exambank`, `alumni`, and `ctf` aliases). Only
  transient `agentaccess` runtime token/audit models are intentionally unmapped.
- Legacy passwords verify on sign-in. Hashes above the Workers Web Crypto
  PBKDF2 limit use the pure-JS fallback, and the credential is rehashed to
  scrypt after the first successful sign-in.

### Deployment and cutover

Production D1 and KV IDs, Queues, Durable Object namespaces, sender domains,
Turnstile keys, B2 credentials, and `BETTER_AUTH_SECRET` are configured per
association in the external `infra` repository (`workers/date-platform/<target>.json`)
or gitignored `deploy/<target>.json` files (see [cutover-runbook.md](./cutover-runbook.md)).

DaTe production deployment rehearsal (`prod.datateknologerna.org`, `date-platform-date`,
2026-12-19 to 2026-12-20):

- Provisioned EU-jurisdiction D1 (`EEUR`), KV, main Queue, and DLQ; added
  `prod.datateknologerna.org` to the `DaTe` Turnstile widget and to `date-public` /
  `date-private` B2 CORS `allowedOrigins`; bound real runtime secrets blindly via
  `cf workers secrets bulk-edit`.
- Exported 60 installed Django models read-only and imported 49,190 SQL statements
  across 84 shards (`--shard-kb 256`) in 5m 51s with 0 skipped rows and 0
  `PRAGMA foreign_key_check` violations (404 users, 354 events, 3,174 attendees,
  37,164 gallery photos, 6 encrypted TOTP devices).
- Verified 40/40 routes via `scripts/check-parity.mjs`, 0 broken images and 0 CSP
  console errors in Chromium, public B2 media via `media.datateknologerna.org`,
  direct gallery photo upload to B2 via presigned PUT, real mixed-case legacy
  PBKDF2 (1.5M iterations) + TOTP login with automatic scrypt upgrade, outbound
  password-reset email via Cloudflare Email Sending, and live Worker rollback
  (2.6s) + roll-forward (2.1s) via `cf workers deployments create`.
- Public EU TTFB measured on `prod.datateknologerna.org` (10 samples/route):
  `/` p50 46 ms, `/events` p50 41 ms, `/news` p50 40 ms,
  `/publications/publications` p50 100 ms, `/api/v1/health` p50 102 ms.
- Remaining before cutover: verify Alumni Google Sheets against a non-production
  test sheet, measure authenticated `/admin` p95 on remote EU D1, and rehearse
  the remaining six associations.

### Performance

Overall budgets exist for public pages, event registration, and Worker bundle
size. The Workers SSR bundle strips browser-only dependencies (`ckeditor5`,
`pdfjs-dist`, `jsqr`) behind `import.meta.env.SSR` guards and enforces a CI
ceiling (< 12 MB raw / < 3.0 MB gzip; measured upload is 9.75 MiB raw /
2.06 MiB gzip with 305 ms startup). Public cached and uncached EU D1 latencies
were benchmarked in staging (see [performance.md](./performance.md));
authenticated admin p95 and mutation p95 against remote EU D1 remain to be
benchmarked during staging soak testing.

## Detail links

| Topic | Document |
|---|---|
| Members and auth | [members.md](./members.md) |
| Groups and permissions | [permissions-and-groups.md](./permissions-and-groups.md) |
| Permissions and security map | [permissions-and-security-map.md](./permissions-and-security-map.md) |
| Events | [events.md](./events.md) |
| Billing | [billing.md](./billing.md) |
| Content, functionaries, feedback, harassment | [content-and-community.md](./content-and-community.md) |
| Gallery, archive, exam bank, publications, polls | [media-archives-polls.md](./media-archives-polls.md) |
| Booking, expenses, alumni, attendance, CTF, Klotterplanket, Lucia | [association-modules.md](./association-modules.md) |
| Agent access | [agentaccess.md](./agentaccess.md) |
| Feature flags | [feature-flags.md](./feature-flags.md) |
| Data migration | [data-migration.md](./data-migration.md) |
| Cutover & rollback runbook | [cutover-runbook.md](./cutover-runbook.md) |
| Performance budgets | [performance.md](./performance.md) |

## Verification baseline

At the code baseline for this change:

- `pnpm test` (`vitest run`): 71 files, 400 tests passed (including Workers SSR bundle-size guard and public route `head`/OG invariant).
- `pnpm test:workers` (`vitest run --config vitest.workers.config.ts`): 58 files, 197 tests passed.
- `playwright test tests/e2e/admin-workflows.spec.ts`: 103 Chromium tests passed against local D1 with the admin fixture loaded from `tests/e2e/admin-workflows.sql`.
- `playwright test` public + 7-association visual/mobile parity suite: 25 Chromium tests passed (11 public/smoke/language/login + 14 desktop 1440px and mobile 375px checks across `date`, `kk`, `biocum`, `hf`, `impuls`, `pulterit`, and `sf`).
- `playwright test tests/e2e/admin-feature-enabled.spec.ts`: disabled public-route checks and enabled Instagram and Lucia admin checks passed against a kk preview, and the enabled Klotterplanket admin check passed against an sf preview; tests skip when the active association disables the feature.
- `pnpm i18n:compile`, `pnpm typecheck`, `pnpm lint` (Biome, 0 errors/0 warnings), and `pnpm build` passed.
- Scrubbed production-shaped PostgreSQL 18 exports for all seven associations (167,799 imported rows total) passed local 2-pass idempotent rehearsals with zero SQL or foreign-key errors, including local Wrangler D1 runs on `sf` and `pulterit`.
- Staging public latency and Workers bundle benchmarks were measured against remote EU D1; authenticated admin EU D1 p95 and production cutover remain ahead.

## Update protocol

When changing an area:

1. Update its row in the status matrix.
2. Update the one-line next action.
3. Update the area notes if the gap changed.
4. Add the commit or test evidence to the pull request.
5. Update the verification baseline if the test counts changed.

Do not mark an area `Parity` because its backend exists. The row is about the
whole area: public surface, admin surface, data migration, and tests.

Do not mark an area `Blocked` because work is large. `Blocked` means a concrete
external dependency, such as a missing credential, resource, or decision.
