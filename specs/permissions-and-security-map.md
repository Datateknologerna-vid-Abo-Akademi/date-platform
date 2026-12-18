# Permissions and Security Map

Status: current-state map as of 2026-12-16.

This document maps the implemented authorization and security surfaces in the
platform, the boundaries between platform code and Better Auth, the verification
evidence, and the remaining hardening items. It is a map and audit snapshot, not
a second parity tracker. [parity-status.md](./parity-status.md) remains the
single status tracker; this map is linked from that document.

## Summary

Authorization is the most mature part of the platform. Staff permissions use
database-backed groups, direct grants, a typed catalogue, server guards, a
permission-driven admin, and an audit log. Better Auth owns authentication
mechanics, while the platform owns authorization, input handling, uploads,
public abuse controls, content sanitization, and agent/OAuth policy.

Security is layered and tested. Explicit HTTP security headers and
CSP, deliberate Better Auth trusted-origin/cookie settings, and D1-backed
Worker-safe auth rate limiting are implemented, and staff MFA is an
association-owned opt-in policy. The main open items are staging verification for
storage and performance, rate-limit threshold tuning, and an independent security review.

## Responsibility boundary

| Layer | Owner | What it covers | What it does not cover |
|---|---|---|---|
| Authentication | Better Auth | Passwords, sessions, reset tokens, username and email login, optional GitHub, TOTP 2FA, backup codes, passkeys | Staff authorization, admin permissions, upload policy, bot protection, security headers |
| Staff authorization | Platform | Permission catalogue, groups, direct grants, superuser bypass, object scopes, server guards, nav gating | Authentication factors, OAuth scopes |
| Member access rules | Platform | Permission profiles, poll eligibility, archive eligibility, lifetime-member scope | Staff permissions |
| Agent and OAuth access | Platform | OAuth clients, PKCE, token hashing, scoped tokens, live permission reload, audit, Dynamic Client Registration toggle | Browser session authentication |
| Public write protection | Platform | Turnstile checks, password/code attempt lockouts, Zod validation | Login rate limiting, which belongs to the auth layer and edge |
| Uploads | Platform and B2 | Presigned upload policy, MIME/size allowlists, path checks, scope permissions, single-use finalize tokens | Staging B2 verification |
| Output safety | Platform | Allowlisted rich HTML sanitizer, static SVG only for raw asset markup | External content fetched or shown outside allowlisted paths |
| Operations | Platform and Cloudflare | Secret bindings, log redaction, cache safety, same-host WebSocket origin check | Full edge WAF, proxy, and header policy unless configured separately |

## Permissions

### Data model and resolution

The permission schema lives in [schema.ts](../src/platform/permissions/schema.ts)
and contains seven tables: `permissions`, `staff_groups`,
`staff_group_permissions`, `staff_group_members`, `member_permissions`,
`admin_audit_log`, and `permission_seed_state`.

Resolution is implemented in [session.ts](../src/platform/auth/session.ts) and
[index.ts](../src/platform/permissions/index.ts):

- Effective permissions are the union of group grants and direct member grants.
- Superusers bypass checks, but still must be active. Superuser status can only be created, granted, or revoked via the CLI (`pnpm createsuperuser` / `pnpm superuser`), never through the web UI.
- Inactive members are denied.
- Admin access is derived automatically from holding any action permission (excluding pure narrowing scopes) or `is_superuser`.
- Unknown keys fail type checking because guards use the `PermissionKey` union
  derived from the catalogue.
- Actor loading uses one D1 batch for the user row, active subscriptions, group
  permissions, and direct permissions. Bearer-token surfaces reload the actor on
  every call rather than trusting cached grants.

### Catalogue and scopes

The catalogue in [catalogue.ts](../src/platform/permissions/catalogue.ts) has 162
keys and uses `<area>.<resource>.<action>` naming. Actions include ordinary CRUD
verbs plus domain operations such as `publish`, `review`, `sign`,
`manage_groups`, `gdpr_export`, and `gdpr_erase`.

The current object scope is `members.member.manage_lifetime`, which narrows
member administration to lifetime members. Other member-facing eligibility rules
(poll restrictions, archive eligibility, permission profiles) remain separate
domain predicates and are not staff permission keys. This is deliberate: they
describe member entitlements, not staff authorization.

### Enforcement and admin experience

Guards use `requirePermission`, `requireAnyPermission`, `hasPermission`, or
`hasAnyPermission`; admin navigation uses the same catalogue in
[nav.ts](../src/features/admin/nav.ts). Guard usage is checked statically by
[guard-coverage.test.ts](../tests/unit/guard-coverage.test.ts), which also
confirms that legacy helpers (`requireStaffActor`, `canManageResource`,
`isStaffActor`) are gone from `src/`.

The admin includes:

- `/admin/settings/groups`, `/admin/settings/groups/new`, and
  `/admin/settings/groups/$groupId` for group and permission editing, with
  server-searched member candidates.
- `/admin/settings/permissions` for the paged permission catalogue.
- `/admin/settings/audit` for the paged permission audit log.
- Member detail group assignment, direct grants, effective permission display,
  and audited 2FA disable, GDPR export, and GDPR erasure actions.
- A localized shell, navigation, page titles, and shared controls in Swedish,
  English, and Finnish.

### Migration, seeding, and audit

`permissions:sync` and the seed helpers in
[seed.ts](../src/platform/permissions/seed.ts) seed association groups once,
support explicit reset/prune behavior, and resolve legacy Django codenames into
database group and member permission rows. Permission and group mutations write
audit rows atomically with their changes. Safety tests cover system-group
protection, non-escalation, last-superuser protection, last-group-manager
protection, and atomic bulk updates.

## Security controls

| Area | Current control | Evidence | Residual note |
|---|---|---|---|
| Credential storage | Better Auth password hashing, minimum password length, Django `pbkdf2_sha256` verification with lazy upgrade to native scrypt | [auth/index.ts](../src/platform/auth/index.ts), [django-password.ts](../src/platform/auth/django-password.ts) | Imported legacy hashes remain until each member signs in |
| Sessions | Better Auth sessions stored in D1; request-scoped auth factory uses the request D1 binding; explicit trusted origins, secure cookie attributes, same-site cookies, no cross-subdomain cookies, and `cf-connecting-ip` for client IP resolution | [auth/index.ts](../src/platform/auth/index.ts), [security-options.ts](../src/platform/auth/security-options.ts), [auth/schema.ts](../src/platform/auth/schema.ts) | Cookie flags and trusted origins are explicit in auth configuration; verify deployed host origins in staging |
| MFA | TOTP 2FA, backup codes, and WebAuthn passkeys; 2FA-enabled sessions are challenged before session creation; association config can opt into `requireStaffMfa`, which requires verified TOTP or a registered passkey for staff access | [auth/index.ts](../src/platform/auth/index.ts), [passkey.ts](../src/platform/auth/passkey.ts), [session.ts](../src/platform/auth/session.ts), [associations/schema.ts](../associations/schema.ts), [agentaccess/policy.ts](../src/features/agentaccess/policy.ts) | Default is off for every association. No universal staff MFA mandate; each association owns the policy decision |
| Authorization | Typed permission catalogue, deny-by-default SQL-backed resolution, superuser-only bypass, permission-driven navigation, server guards | [permissions/index.ts](../src/platform/permissions/index.ts), [guard-coverage.test.ts](../tests/unit/guard-coverage.test.ts) | Single source of truth in `staff_group_members` and `member_permissions` |
| Public writes and abuse | Turnstile verification on public write surfaces and atomic D1-backed lockouts for event passcodes, exam bank passwords, booking room codes, attendance codes, publication passwords, and poll/feedback rate limits | [security/turnstile.ts](../src/platform/security/turnstile.ts), [auth/rate-limit.ts](../src/platform/auth/rate-limit.ts), feature service files | Rate limits are enabled outside local auth hosts; review thresholds and monitor 429 response volume in staging |
| Auth rate limiting | Better Auth rate limiting with an atomic D1-backed custom storage and path-specific limits for sign-in, 2FA verification, signup, password reset, and passkey sign-in | [rate-limit.ts](../src/platform/auth/rate-limit.ts), [security-options.ts](../src/platform/auth/security-options.ts), [0000_init.sql](../migrations/0000_init.sql) | Apply initial migration to every D1 environment and tune limits after staging traffic observation |
| HTTP security headers | Explicit CSP, HSTS on HTTPS, nosniff, DENY framing, referrer policy, permissions policy, and cross-origin opener policy applied to server responses | [security/headers.ts](../src/platform/security/headers.ts), [server.ts](../src/server.ts) | CSP currently allows inline scripts/styles required by TanStack Start hydration and CKEditor; verify deployed headers and consider nonce-based tightening later |
| Uploads | Scope policy with prefix pinning, path traversal rejection, MIME allowlists, byte limits, permission checks, single-use finalize token, owner binding | [uploads.ts](../src/api/routes/uploads.ts), [storage/uploads.ts](../src/platform/storage/uploads.ts) | Staging verification for private B2 download paths remains |
| Rich text | Allowlisted HTML sanitizer strips active tags, event handlers, and unsafe URLs; raw asset SVG is static | [sanitize-html.ts](../src/platform/security/sanitize-html.ts), [RichHtmlContent.tsx](../src/components/content/RichHtmlContent.tsx) | Keep sanitizer tests updated when editor features change |
| OAuth and agent access | PKCE, hashed bearer tokens, scoped tokens, live actor reload, staff and 2FA checks, sanitized audit arguments, DCR toggle | [agentaccess/service.ts](../src/features/agentaccess/service.ts), [agentaccess/policy.ts](../src/features/agentaccess/policy.ts), [agentaccess/server-fns.ts](../src/features/agentaccess/server-fns.ts) | Verify staging OAuth and MCP smoke tests before production |
| Secrets and logs | Cloudflare bindings and `.dev.vars` locally; audit/log redaction utility; no production PII in tests | [env.ts](../src/platform/env.ts), [security/redaction.ts](../src/platform/security/redaction.ts), [tests/parity/milestone2-auth-redaction-parity.test.ts](../tests/parity/milestone2-auth-redaction-parity.test.ts) | Review logging call sites when adding new diagnostics |
| Cache and origins | Same-host WebSocket origin check in the server entry; cache helpers guard against caching authenticated responses; explicit CSP and security headers on responses | [server.ts](../src/server.ts), [security/headers.ts](../src/platform/security/headers.ts) | Add targeted origin/CSRF regression checks during the continuing security review |
| GDPR and account controls | Audited admin GDPR export/erasure; password reset does not wipe 2FA credentials; passkey origin and counter checks | [members.md](./members.md), [auth/passkey.ts](../src/platform/auth/passkey.ts), Workers permission tests | Continue staging verification for queues and external delivery |

## Evidence and test coverage

The permission and security areas are exercised by:

- [permissions.test.ts](../tests/unit/permissions.test.ts): permission helpers,
  superuser behavior, inactive denial, lifetime scope, catalogue invariants, and
  legacy codename mapping.
- [guard-coverage.test.ts](../tests/unit/guard-coverage.test.ts): catalogue
  alignment and removal of legacy authorization helpers.
- [permissions-migration.test.ts](../tests/parity/permissions-migration.test.ts):
  Django dump mapping and effective permission sets.
- [permissions-runtime.test.ts](../tests/workers/permissions-runtime.test.ts):
  group and direct-grant unions, revocation, audit rows, seeding, backfill,
  system-group and escalation guards, bulk updates, and permission loading.
- [permissions-audit-admin-runtime.test.ts](../tests/workers/permissions-audit-admin-runtime.test.ts):
  paged catalogue and audit query data.
- [milestone2-auth-redaction-parity.test.ts](../tests/parity/milestone2-auth-redaction-parity.test.ts):
  WebAuthn origin and counter behavior, redaction, and related member rules.
- [sanitize-html.test.ts](../tests/unit/sanitize-html.test.ts) and
  [ckeditor-and-pagination.test.ts](../tests/unit/ckeditor-and-pagination.test.ts):
  rich-text sanitization.
- [agent-access-admin-runtime.test.ts](../tests/workers/agent-access-admin-runtime.test.ts):
  OAuth client, token, and audit admin list data.
- [staff-mfa-policy-runtime.test.ts](../tests/workers/staff-mfa-policy-runtime.test.ts):
  opt-in `requireStaffMfa` actor loading and admin access behavior.
- [auth-rate-limit-runtime.test.ts](../tests/workers/auth-rate-limit-runtime.test.ts):
  D1 atomic consume, blocking, reset, and concurrent rate-limit behavior.
- [auth-security-options.test.ts](../tests/unit/auth-security-options.test.ts):
  trusted origins, cookie attributes, Cloudflare IP header, and rate-limit rules.
- [security-headers.test.ts](../tests/unit/security-headers.test.ts):
  CSP directives, HTTPS-only headers, WebSocket passthrough, and header preservation.

Current verification counts are tracked in [parity-status.md](./parity-status.md#verification-baseline).

## Gaps and next steps

### Before production cutover

1. **Production header verification.** Confirm the implemented CSP, HSTS,
   nosniff, frame-ancestors, referrer policy, permissions policy, and
   cross-origin opener policy on the deployed host and verify Cloudflare does not
   override them. Consider nonce-based CSP tightening after framework support is
   verified.
2. **Rate-limit operations.** Monitor Better Auth 429 responses in staging and
   tune the default and path-specific limits from observed traffic. The
   D1-backed storage is atomic and shared across Workers isolates.
3. **Association MFA rollout.** `requireStaffMfa` is implemented and defaults
   off. Each association chooses whether to enable it. Staff without a second
   factor are redirected to `/members/security` with an enrollment notice when
   they try to open the admin, and agent/OAuth access is blocked through the same
   `canAccessAdmin` gate. Confirm the policy wording with associations and add an
   enabled-state browser test for an opted-in test association.
4. **Operational verification.** Run the staging checks for private B2 downloads,
   external Sheets delivery, queue behavior, and permission-path performance
   described in [parity-status.md](./parity-status.md).

### Continuing review

- Add an explicit threat model and an independent security review before
  production cutover. No such review is recorded in this repository map.
- Extend the audit model if security operations need login-failure and
  rate-limit events; the current audit log covers privilege and group changes
  plus selected member security actions.
- Keep `guard-coverage.test.ts` in the change checklist when adding a
  permission key. Add every new server guard and the matching admin surface in
  the same change.
- Re-run the permission migration and staging checks after any new Django
  permission mapping or association seed change.
